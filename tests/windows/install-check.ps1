# 설치 파일을 실제로 설치하고, 켜고, 파일 연결로 영상을 열고, 닫고, 덮어 설치하고, 제거한다.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Bin, [string]$Previous)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$Setup = (Resolve-Path $Setup).Path
$Bin = (Resolve-Path $Bin).Path
$script:failed = 0

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class Win {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static string[] Titles(int[] pids) {
    var found = new List<string>();
    var wanted = new HashSet<int>(pids);
    EnumWindows((h, p) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (IsWindowVisible(h) && wanted.Contains((int)pid)) {
        var t = new StringBuilder(512); GetWindowText(h, t, 512);
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        found.Add(c + " | " + t);
      }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Info {
    public int size; public uint mask; public IntPtr hwnd; public string verb; public string file; public string args; public string dir;
    public int show; public IntPtr inst; public IntPtr idlist; public string cls; public IntPtr key; public uint hot; public IntPtr icon; public IntPtr process;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ShellExecuteExW(ref Info i);
  // 탐색기의 '연결 프로그램 → 싹싹플레이어'와 같은 길로 연다.
  public static void OpenWith(string progId, string file) {
    var i = new Info(); i.size = Marshal.SizeOf(i); i.mask = 0x1 | 0x400; i.cls = progId; i.verb = "open"; i.file = file; i.show = 1;
    if (!ShellExecuteExW(ref i)) throw new Win32Exception(Marshal.GetLastWin32Error());
  }
}
'@

function Check([string]$Name, [bool]$Ok, [string]$Proof) {
  if (-not $Ok) { $script:failed += 1 }
  Write-Host ("{0} | {1} | {2}" -f $(if ($Ok) { 'PASS' } else { 'FAIL' }), $Name, $Proof)
}
function Wait-Until([scriptblock]$Test, [int]$Seconds) {
  $until = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $until) { if (& $Test) { return $true }; Start-Sleep -Milliseconds 400 }
  return [bool](& $Test)
}
function Get-Entry {
  Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -like '싹싹플레이어*' } | Select-Object -First 1
}
function Get-Player { @(Get-Process -Name '싹싹플레이어' -ErrorAction SilentlyContinue) }
function Get-Main { Get-Player | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
function Get-Titles { $ids = @(Get-Player | ForEach-Object Id); if ($ids.Count) { [Win]::Titles([int[]]$ids) } else { @() } }
function Ask-Mpv { node "$PSScriptRoot/mpv-pipe.js" path duration time-pos width height sub-text vo-configured | ConvertFrom-Json }
function Install([string]$Label, [string]$File = $Setup) {
  $p = Start-Process -FilePath $File -ArgumentList '/S' -PassThru
  if (-not $p.WaitForExit(240000)) {
    Write-Host ('setup is still open: ' + ([Win]::Titles([int[]]@($p.Id)) -join ' ; '))
    $p.Kill(); Check $Label $false 'timeout'; return
  }
  $e = Get-Entry
  $script:exe = if ($e) { Join-Path (Split-Path -Parent ($e.UninstallString -replace '^"([^"]+)".*$', '$1')) '싹싹플레이어.exe' } else { '' }
  Check $Label ($p.ExitCode -eq 0 -and $script:exe -and (Test-Path -LiteralPath $script:exe)) "exit $($p.ExitCode), version $($e.DisplayVersion), $script:exe"
}
function Start-And-Watch([string]$Label) {
  Start-Process -FilePath $script:exe
  $shown = Wait-Until { $null -ne (Get-Main) } 40
  $ids = @(Get-Player | ForEach-Object Id)
  Start-Sleep -Seconds 20
  $left = @(Get-Player | ForEach-Object Id)
  $titles = Get-Titles
  $dialogs = @($titles | Where-Object { $_ -like '#32770*' })
  Check $Label ($shown -and $ids.Count -gt 0 -and @($ids | Where-Object { $_ -notin $left }).Count -le 1 -and (Get-Main) -and (Get-Main).Responding -and $dialogs.Count -eq 0) "windows: $($titles -join ' ; ')"
}
function Close-Player([string]$Label) {
  $main = Get-Main
  if (-not $main) { Check $Label $false 'no window'; return }
  [void]$main.CloseMainWindow()
  $how = 'not closed'
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($main.MainWindowHandle)
  $name = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '종료')
  $button = $null
  for ($i = 0; $i -lt 20 -and -not $button; $i += 1) {
    Start-Sleep -Milliseconds 400
    try { $button = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $name) } catch { $button = $null }
  }
  if ($button) {
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $how = 'pressed the quit button'
  } else {
    [void][Win]::SetForegroundWindow($main.MainWindowHandle); [System.Windows.Forms.SendKeys]::SendWait('{TAB}{ENTER}'); $how = 'tab + enter'
  }
  $gone = Wait-Until { (Get-Player).Count -eq 0 } 20
  $mpv = @(Get-Process -Name mpv, ffmpeg, ffprobe -ErrorAction SilentlyContinue)
  Check $Label ($gone -and $mpv.Count -eq 0) "$how, player processes $((Get-Player).Count), left helpers $($mpv.Count)"
  if (-not $gone) { Get-Player | Stop-Process -Force; Start-Sleep -Seconds 2 }
}
function Check-Playing([string]$Label, [string]$File, [double]$Seconds) {
  $script:now = $null
  $ok = Wait-Until { $script:now = Ask-Mpv; $script:now.player -and $script:now.player.path -eq $File -and $script:now.player.'time-pos' -gt 0 } 30
  $a = $script:now; Start-Sleep -Seconds 2; $b = Ask-Mpv
  $mains = @(Get-CimInstance Win32_Process -Filter "Name='싹싹플레이어.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' }).Count
  $moved = $b.player.'time-pos' - $a.player.'time-pos'
  Check $Label ($ok -and $a.count -eq 1 -and $mains -eq 1 -and $moved -gt 1 -and [math]::Abs($b.player.duration - $Seconds) -lt 0.2 -and $b.player.'vo-configured') `
    "path $($b.player.path), $($b.player.width)x$($b.player.height), length $($b.player.duration), moved $([math]::Round($moved, 2)) s in 2 s, app copies $mains, mpv $($a.count)"
}

$dir = Join-Path $env:RUNNER_TEMP '영상 모음 (확인) 100%'
[void](New-Item -ItemType Directory -Force $dir)
$one = Join-Path $dir '첫 번째 영상.mp4'
$two = Join-Path $dir '둘째 & 영상.mkv'
& "$Bin/ffmpeg.exe" -v error -y -f lavfi -i testsrc2=s=640x360:r=25:d=60 -f lavfi -i sine=440:d=60 -c:v libopenh264 -b:v 1M -c:a aac $one
& "$Bin/ffmpeg.exe" -v error -y -f lavfi -i testsrc2=s=480x270:r=25:d=50 -f lavfi -i sine=440:d=50 -c:v libopenh264 -b:v 1M -c:a aac $two

Install 'silent install'
$ext = Get-ItemProperty 'HKCU:\Software\Classes\.mp4\OpenWithProgids' -ErrorAction SilentlyContinue
$cmd = (Get-Item 'HKCU:\Software\Classes\Ssgkimchi.SsakPlayer.mp4\shell\open\command' -ErrorAction SilentlyContinue)?.GetValue('')
Check 'file association is registered' ($ext -and $ext.PSObject.Properties['Ssgkimchi.SsakPlayer.mp4'] -and $cmd -eq "`"$script:exe`" `"%1`"") "$cmd"
Start-And-Watch 'first start stays up 20 s'
[Win]::OpenWith('Ssgkimchi.SsakPlayer.mp4', $one)
Check-Playing 'association opens in the running copy' $one 60
[Win]::OpenWith('Ssgkimchi.SsakPlayer.mkv', $two)
Check-Playing 'second file replaces the first in the same window' $two 50
Close-Player 'closes normally'
[Win]::OpenWith('Ssgkimchi.SsakPlayer.mp4', $one)
Check-Playing 'association starts the app and plays' $one 60
Close-Player 'closes while playing'
$mine = Join-Path (Split-Path $script:exe) '내 메모.txt'
Set-Content -LiteralPath $mine -Value 'keep' -Encoding utf8
Install 'install over it'
Start-And-Watch 'start after install over'
Close-Player 'closes after install over'
Check 'own file in the folder survives install over' (Test-Path -LiteralPath $mine) $mine
function Uninstall([string]$Label, [string]$Expected) {
  $un = (Get-Entry).UninstallString -replace '^"([^"]+)".*$', '$1'
  $p = Start-Process -FilePath $un -ArgumentList '/S', '/currentuser' -PassThru; [void]$p.WaitForExit(120000)
  $gone = Wait-Until { -not (Test-Path -LiteralPath $script:exe) -and -not (Get-Entry) } 90
  $left = @(Get-ChildItem -LiteralPath (Split-Path $script:exe) -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object Name) -join ', '
  $assoc = Test-Path 'HKCU:\Software\Classes\Ssgkimchi.SsakPlayer.mp4'
  Check $Label ($gone -and -not $assoc -and $left -eq $Expected) "app removed $gone, association left $assoc, files left: $left"
}
Uninstall 'uninstall' '내 메모.txt'
# 직접 넣은 파일이 남은 폴더에는 설치하지 않는 것이 정해진 동작이다(안전한-업데이트.md). 값만 적어 둔다.
$p = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru; [void]$p.WaitForExit(240000)
Write-Host "INFO | install while an own file is left in the folder | exit $($p.ExitCode)"
if ($p.ExitCode -ne 0) { Remove-Item -LiteralPath $mine }
Install 'install once more'
Start-And-Watch 'start after the last install'
Close-Player 'closes at the end'
if ($Previous) {
  # 지금 배포판을 쓰던 PC: 그 위에 새 판을 덮어 설치하고, 지운 뒤 다시 설치한다.
  $Previous = (Resolve-Path $Previous).Path
  Uninstall 'uninstall again' ''
  Install 'published version installed' $Previous
  Install 'new version over the published one'
  Start-And-Watch 'start after updating from the published version'
  Close-Player 'closes after updating'
  # 지금 배포판이 남기는 elevate.exe 는 출처를 확인할 수 없어 새 판도 지우지 않는다. 다음 설치를 막지 않는지만 본다.
  Uninstall 'uninstall after updating (elevate.exe is known to stay)' 'elevate.exe'
  Install 'new version again after that'
  Uninstall 'uninstall once more' 'elevate.exe'
  Remove-Item -LiteralPath (Split-Path $script:exe) -Recurse
  Install 'published version installed again' $Previous
  Uninstall 'uninstall the published version (elevate.exe is known to stay)' 'elevate.exe'
  Install 'new version after the published one was uninstalled'
  Start-And-Watch 'start after that'
  Close-Player 'closes after that'
}
Write-Host "failed: $script:failed"
exit $(if ($script:failed) { 1 } else { 0 })

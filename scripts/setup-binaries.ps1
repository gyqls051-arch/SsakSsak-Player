# 싹싹김치 플레이어 - 번들 바이너리 설치 (버전 고정 + SHA-256 검증)
#
#   npm run setup:bin    고정된 파일을 내려받아 resources/bin/ 에 배치
#   npm run verify:bin   이미 배치된 폴더가 잠금 파일과 정확히 같은지만 검사 (패키징 직전에 자동 실행)
#   ... -VerifyOnly -BinDir <폴더>   다른 폴더(설치본에 담긴 bin 등)를 검사
#
# 버전 · 주소 · 해시의 원본은 scripts/binaries.lock.json 하나다.
#  - 해시가 다른 압축 파일은 풀지도 배치하지도 않는다 (fail-closed).
#  - 잠금 파일에 적힌 이름만 꺼내고, 그 이름만 교체한다. 교체 전 파일은 지우지 않고 resources/bin-backup/ 으로 옮긴다.
#  - 목록에 없는 파일이 있으면 아무것도 바꾸지 않고 멈춘다. 이 스크립트는 남의 파일을 지우지 않는다.
param(
    [switch]$VerifyOnly,
    [string]$BinDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($BinDir -and -not $VerifyOnly) {
    throw '-BinDir 는 검사(-VerifyOnly)에만 쓸 수 있습니다. 설치는 항상 이 저장소의 resources/bin 에만 합니다.'
}

$resources = Join-Path (Split-Path -Parent $PSScriptRoot) 'resources'
if (-not $BinDir) { $BinDir = Join-Path $resources 'bin' }
$lock = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'binaries.lock.json') -Raw -Encoding utf8 | ConvertFrom-Json

# 이름 → SHA-256. 이 목록이 설치 · 교체 · 패키징이 허용되는 전부다.
$binaries = [ordered]@{}
foreach ($archive in $lock.archives) {
    foreach ($entry in $archive.files.PSObject.Properties) { $binaries[$entry.Name] = $entry.Value }
}
$licenses = [ordered]@{}
foreach ($entry in $lock.licenses.PSObject.Properties) { $licenses[$entry.Name] = $entry.Value }
foreach ($name in @($binaries.Keys) + @($licenses.Keys)) {
    if ($name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { throw "잠금 파일에 허용되지 않는 파일 이름이 있습니다: $name" }
}
foreach ($hash in @($binaries.Values) + @($licenses.Values) + @($lock.archives.sha256)) {
    if ($hash -cnotmatch '^[0-9a-f]{64}$') { throw "잠금 파일의 SHA-256 형식이 잘못됐습니다: $hash" }
}

# 문제가 있으면 설명을, 정상이면 $null 을 돌려준다.
function Get-HashProblem([string]$Path, [string]$Expected) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return "파일 없음: $Path" }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $Expected) { return "SHA-256 불일치: $Path`n  기대값 $Expected`n  실제값 $actual" }
    return $null
}

# 라이선스 전문은 git 이 줄바꿈을 바꿀 수 있어 LF 로 맞춘 내용의 해시를 비교한다.
function Get-LicenseProblem([string]$Path, [string]$Expected) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return "라이선스 전문 없음: $Path" }
    $text = [System.IO.File]::ReadAllText($Path).Replace("`r`n", "`n")
    $bytes = [System.Security.Cryptography.SHA256]::HashData([System.Text.UTF8Encoding]::new($false).GetBytes($text))
    if ([System.Convert]::ToHexString($bytes).ToLowerInvariant() -ne $Expected) { return "라이선스 전문이 잠금 파일과 다름: $Path" }
    return $null
}

# 숨김 파일 · 하위 폴더 · 링크까지 포함해 목록에 없는 것을 모두 찾는다.
# (mpv 는 실행 파일 옆의 설정 폴더도 읽으므로 실행 파일만 검사해서는 부족하다.)
function Get-UnexpectedEntries {
    if (-not (Test-Path -LiteralPath $BinDir)) { return }
    $dir = Get-Item -LiteralPath $BinDir -Force
    if ($dir.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { "링크로 연결된 폴더: $BinDir"; return }
    $allowed = @($binaries.Keys) + @($licenses.Keys) + '.gitkeep'
    foreach ($item in Get-ChildItem -LiteralPath $BinDir -Force) {
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { "링크: $($item.FullName)" }
        elseif ($item.PSIsContainer) { "목록에 없는 폴더: $($item.FullName)" }
        elseif ($item.Name -notin $allowed) { "목록에 없는 파일: $($item.FullName)" }
    }
}

function Get-LicenseProblems {
    foreach ($name in $licenses.Keys) { Get-LicenseProblem (Join-Path $BinDir $name) $licenses[$name] }
}

function Assert-BinDir {
    $problems = @(
        @(Get-UnexpectedEntries)
        @(Get-LicenseProblems)
        @(foreach ($name in $binaries.Keys) { Get-HashProblem (Join-Path $BinDir $name) $binaries[$name] })
    ) | Where-Object { $_ }
    if ($problems) {
        throw "번들 바이너리 검증 실패 — 'npm run setup:bin' 을 다시 실행하세요.`n$($problems -join "`n")"
    }
}

# 교체하다 실패했을 때 되돌린다. 내가 배치한 그대로인 파일만 지우고, 빈 자리에만 백업을 돌려놓는다.
# 확인한 뒤 지우기 전에 바뀔 수 있으므로, 먼저 백업 폴더의 새 이름으로 옮긴 다음 그 파일을 확인한다.
# Placing 은 배치하다 실패한 이름이다. 그 자리에 있는 파일은 내 것이 아니므로 지우지 않는다.
# 되돌리지 못한 파일은 현재 파일과 백업을 모두 남기고 그 위치를 돌려준다.
function Undo-Placement([string[]]$Placed, [string[]]$BackedUp, [string]$Placing) {
    $foreign = @{} # 옮기고 보니 내가 배치한 파일이 아니었던 것
    foreach ($name in $Placed) {
        $target = Join-Path $BinDir $name
        if (-not (Test-Path -LiteralPath $target)) { continue }
        $aside = Join-Path $backup "$name.undo-$([guid]::NewGuid().ToString('N'))"
        try {
            New-Item -ItemType Directory -Path $backup -Force | Out-Null
            Move-Item -LiteralPath $target -Destination $aside
        } catch {
            Write-Warning "되돌리는 중 옮기지 못했습니다: $target ($($_.Exception.Message))"
            continue
        }
        $problem = try { Get-HashProblem $aside $binaries[$name] } catch { $_.Exception.Message }
        if ($problem) { $foreign[$name] = $aside; continue }
        try { Remove-Item -LiteralPath $aside -Force } catch {
            Write-Warning "되돌리는 중 지우지 못했습니다: $aside ($($_.Exception.Message))"
        }
    }
    foreach ($name in @($Placed) + @($BackedUp) + $Placing | Where-Object { $_ } | Select-Object -Unique) {
        $target = Join-Path $BinDir $name
        $saved = Join-Path $backup $name
        $hasBackup = $name -in $BackedUp
        if ($hasBackup -and -not $foreign[$name] -and -not (Test-Path -LiteralPath $target)) {
            try {
                Move-Item -LiteralPath $saved -Destination $target # 그새 생긴 파일이 있으면 실패한다
                $hasBackup = $false
                continue
            } catch {
                Write-Warning "백업을 되돌리지 못했습니다: $saved ($($_.Exception.Message))"
            }
        }
        if (Test-Path -LiteralPath $target) { "  현재 파일: $target" }
        if ($foreign[$name]) { "  바뀐 파일(옮겨 둠): $($foreign[$name]) — 원래 위치: $target" }
        if ($hasBackup) { "  이전 파일(백업): $saved" }
    }
}

if ($VerifyOnly) {
    Assert-BinDir
    Write-Host "[verify] 바이너리 $($binaries.Count)개와 라이선스 $($licenses.Count)개가 잠금 파일과 정확히 일치합니다: $BinDir"
    exit 0
}

# 내려받거나 바꾸기 전에 먼저 멈춘다.
$blocked = @(@(Get-UnexpectedEntries) + @(Get-LicenseProblems) | Where-Object { $_ })
if ($blocked.Count -gt 0) {
    throw "아무것도 바꾸지 않고 멈췄습니다. 아래 항목을 직접 확인해 다른 곳으로 옮기거나 되돌린 뒤 다시 실행하세요.`n$($blocked -join "`n")"
}

New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
# 이름만 바꿔 배치할 수 있게 같은 드라이브에 준비한다.
$staging = Join-Path $resources ".bin-staging-$([guid]::NewGuid().ToString('N'))"
$backup = Join-Path $resources "bin-backup\$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')"
New-Item -ItemType Directory -Path $staging | Out-Null

try {
    # 1) 전부 내려받아 검증까지 끝낸다. 여기서 실패하면 resources/bin 은 그대로다.
    $ready = @()
    foreach ($archive in $lock.archives) {
        $names = @($archive.files.PSObject.Properties.Name)
        $outdated = @($names | Where-Object { Get-HashProblem (Join-Path $BinDir $_) $binaries[$_] })
        if ($outdated.Count -eq 0) {
            Write-Host "[skip] $($archive.id) $($archive.version) — 이미 검증된 파일이 있습니다"
            continue
        }

        Write-Host "[$($archive.id)] $($archive.version) 내려받는 중…"
        $zip = Join-Path $staging "$($archive.id).zip"
        Invoke-WebRequest -Uri $archive.url -OutFile $zip -MaximumRetryCount 3 -RetryIntervalSec 5
        $problem = Get-HashProblem $zip $archive.sha256
        if ($problem) { throw "[$($archive.id)] 내려받은 파일을 신뢰할 수 없어 중단합니다.`n$problem" }
        Write-Host "[$($archive.id)] SHA-256 확인 완료"

        # 압축 전체를 풀지 않고 필요한 이름만, 정해 둔 자리로 꺼낸다 (압축 안의 경로는 쓰지 않는다).
        $reader = [System.IO.Compression.ZipFile]::OpenRead($zip)
        try {
            foreach ($name in $outdated) {
                $found = @($reader.Entries | Where-Object { $_.Name -eq $name })
                if ($found.Count -ne 1) { throw "[$($archive.id)] $name 을(를) 압축 파일에서 하나로 특정할 수 없습니다 ($($found.Count)개)" }
                $staged = Join-Path $staging $name
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($found[0], $staged, $false)
                $problem = Get-HashProblem $staged $binaries[$name]
                if ($problem) { throw "[$($archive.id)] $problem" }
                $ready += $name
            }
        } finally {
            $reader.Dispose()
        }
    }

    # 2) 목록에 있는 이름만 하나씩 교체한다. 도중에 실패하면 바꾼 만큼 되돌린다.
    #    실제로 성공한 이동만 기록하고, 되돌릴 때는 그 기록에 있는 파일만 건드린다.
    $backedUp = @()
    $placed = @()
    $placing = $null
    try {
        foreach ($name in $ready) {
            $target = Join-Path $BinDir $name
            if (Test-Path -LiteralPath $target) {
                New-Item -ItemType Directory -Path $backup -Force | Out-Null
                Move-Item -LiteralPath $target -Destination (Join-Path $backup $name)
                $backedUp += $name
            }
            $placing = $name
            Move-Item -LiteralPath (Join-Path $staging $name) -Destination $target # 이미 있으면 실패한다
            $placed += $name
            $placing = $null
        }
        Assert-BinDir
    } catch {
        $failure = $_
        $conflicts = @(Undo-Placement $placed $backedUp $placing)
        if ($conflicts.Count -eq 0) { throw $failure }
        throw "$($failure.Exception.Message)`n`n설치하는 사이 다른 프로그램이 같은 이름의 파일을 만들거나 바꿔서 자동으로 되돌리지 못했습니다.`n이 스크립트가 배치하지 않은 파일은 아래 위치에 남겨 두었습니다. 확인해 직접 정리한 뒤 다시 실행하세요.`n$($conflicts -join "`n")"
    }
} finally {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}

if (Test-Path -LiteralPath $backup) {
    Write-Host "바꾸기 전 파일은 지우지 않고 옮겨 두었습니다: $backup"
}
Write-Host "셋업 완료. 'npm run dev' 로 시작하세요." -ForegroundColor Green

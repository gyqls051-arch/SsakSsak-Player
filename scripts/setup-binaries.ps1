# 싹싹김치 플레이어 - 번들 바이너리 설치 (버전 고정 + SHA-256 검증)
#
#   npm run setup:bin    고정된 파일을 내려받아 resources/bin/ 에 배치
#   npm run verify:bin   이미 배치된 파일의 해시만 검사 (패키징 직전에 자동 실행)
#
# 버전 · 주소 · 해시의 원본은 scripts/binaries.lock.json 하나다.
# 해시가 다르면 그 압축 파일은 풀지도 배치하지도 않고 실패한다 (fail-closed).
param(
    [switch]$VerifyOnly,
    [string]$BinDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
if (-not $BinDir) { $BinDir = Join-Path $root 'resources\bin' }
$lock = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'binaries.lock.json') -Raw -Encoding utf8 | ConvertFrom-Json

function Get-Sha256([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# 문제가 있으면 설명을, 정상이면 $null 을 돌려준다.
function Get-HashProblem([string]$Path, [string]$Expected) {
    if ($Expected -notmatch '^[0-9a-f]{64}$') { return "잠금 파일의 SHA-256 형식이 잘못됨: $Path" }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return "파일 없음: $Path" }
    $actual = Get-Sha256 $Path
    if ($actual -ne $Expected) { return "SHA-256 불일치: $Path`n  기대값 $Expected`n  실제값 $actual" }
    return $null
}

function Get-InstalledProblems($Archive) {
    foreach ($entry in $Archive.files.PSObject.Properties) {
        $problem = Get-HashProblem (Join-Path $BinDir $entry.Name) $entry.Value
        if ($problem) { $problem }
    }
}

# 잠금 파일에 없는 실행 파일이 남아 있으면 그대로 설치본에 들어가므로 함께 막는다.
function Get-UnexpectedBinaries {
    if (-not (Test-Path -LiteralPath $BinDir)) { return }
    $expected = @($lock.archives | ForEach-Object { $_.files.PSObject.Properties.Name })
    Get-ChildItem -LiteralPath $BinDir -File |
        Where-Object { $_.Extension -in '.exe', '.dll', '.com' -and $_.Name -notin $expected }
}

if ($VerifyOnly) {
    $problems = @($lock.archives | ForEach-Object { Get-InstalledProblems $_ })
    $problems += @(Get-UnexpectedBinaries | ForEach-Object { "잠금 파일에 없는 실행 파일: $($_.FullName)" })
    if ($problems.Count -gt 0) {
        throw "번들 바이너리 검증 실패 — 'npm run setup:bin' 을 다시 실행하세요.`n$($problems -join "`n")"
    }
    Write-Host '[verify] 모든 번들 바이너리가 고정된 SHA-256 과 일치합니다.'
    exit 0
}

New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) "ssakssak-bin-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $tmpDir | Out-Null

try {
    foreach ($archive in $lock.archives) {
        if (@(Get-InstalledProblems $archive).Count -eq 0) {
            Write-Host "[skip] $($archive.id) $($archive.version) — 이미 검증된 파일이 있습니다"
            continue
        }

        Write-Host "[$($archive.id)] $($archive.version) 내려받는 중…"
        $zip = Join-Path $tmpDir "$($archive.id).zip"
        Invoke-WebRequest -Uri $archive.url -OutFile $zip -MaximumRetryCount 3 -RetryIntervalSec 5

        # 압축을 풀기 전에 먼저 검증한다.
        $problem = Get-HashProblem $zip $archive.sha256
        if ($problem) { throw "[$($archive.id)] 내려받은 파일을 신뢰할 수 없어 중단합니다.`n$problem" }
        Write-Host "[$($archive.id)] SHA-256 확인 완료"

        $extract = Join-Path $tmpDir $archive.id
        Expand-Archive -LiteralPath $zip -DestinationPath $extract

        # 전부 확인한 뒤에만 배치한다 (일부만 바뀐 상태를 남기지 않음).
        $copies = foreach ($entry in $archive.files.PSObject.Properties) {
            $found = @(Get-ChildItem -LiteralPath $extract -Recurse -File -Filter $entry.Name)
            if ($found.Count -ne 1) { throw "[$($archive.id)] $($entry.Name) 을(를) 압축 파일에서 찾을 수 없습니다" }
            $problem = Get-HashProblem $found[0].FullName $entry.Value
            if ($problem) { throw "[$($archive.id)] $problem" }
            @{ From = $found[0].FullName; To = Join-Path $BinDir $entry.Name }
        }
        foreach ($copy in $copies) { Copy-Item -LiteralPath $copy.From -Destination $copy.To -Force }
        Write-Host "[$($archive.id)] -> $BinDir"
    }

    foreach ($stale in @(Get-UnexpectedBinaries)) {
        Write-Host "[clean] 이전 버전 파일 제거: $($stale.Name)"
        Remove-Item -LiteralPath $stale.FullName -Force
    }
} finally {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
}

$problems = @($lock.archives | ForEach-Object { Get-InstalledProblems $_ })
if ($problems.Count -gt 0) { throw "배치 후 검증 실패:`n$($problems -join "`n")" }
Write-Host "셋업 완료. 'npm run dev' 로 시작하세요." -ForegroundColor Green

param(
    [ValidateSet('All', 'ARM64', 'x64')]
    [string]$Arch = 'All'
)

$ErrorActionPreference = 'Stop'

function Get-PeMachine([string]$path) {
    $b = [System.IO.File]::ReadAllBytes($path)
    if ($b.Length -lt 64 -or $b[0] -ne 0x4D -or $b[1] -ne 0x5A) { return 0 }
    $pe = [BitConverter]::ToInt32($b, 60)
    if ($pe + 6 -gt $b.Length) { return 0 }
    return [BitConverter]::ToUInt16($b, $pe + 4)
}

function Copy-ArchMatchedDlls([string]$srcDir, [string]$dstDir, [uint16]$expectedMachine) {
    if (!(Test-Path $srcDir)) { return }
    Get-ChildItem $srcDir -Filter '*.dll' | ForEach-Object {
        $m = Get-PeMachine $_.FullName
        if ($m -eq $expectedMachine) {
            Copy-Item $_.FullName $dstDir -Force
        }
    }
}

# 1. Build latest Swift Core + WinUI 3 Release
& "$PSScriptRoot\build.ps1" -Arch $Arch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$distRoot = "$PSScriptRoot\dist"
New-Item -ItemType Directory -Force -Path $distRoot | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

$buildArm64 = ($Arch -eq 'All' -or $Arch -eq 'ARM64')
$buildX64 = ($Arch -eq 'All' -or $Arch -eq 'x64')

if ($buildArm64) {
    $binDir = "$PSScriptRoot\ShorePrismApp\bin\ARM64\Release\net10.0-windows10.0.19041.0\win-arm64"
    $swiftRuntimeDir = "$env:LOCALAPPDATA\Programs\Swift\Runtimes\6.4.4\usr\bin"
    $stageDir = "$distRoot\ShorePrism-win-arm64"
    $zipPath = "$distRoot\ShorePrism-win-arm64-portable.zip"

    Write-Host "[Package ARM64] Staging portable bundle..." -ForegroundColor Cyan
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    Copy-Item "$binDir\*" $stageDir -Recurse -Force -Exclude '*.pdb'
    if (Test-Path "$PSScriptRoot\install.ps1") { Copy-Item "$PSScriptRoot\install.ps1" $stageDir -Force }

    # Copy ONLY genuine ARM64 (0xAA64) Swift + VC++ CRT DLLs (never accidentally copy x64 vcruntime140_1.dll)
    Copy-ArchMatchedDlls $swiftRuntimeDir $stageDir 0xAA64
    $vcArm64 = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft Visual Studio\2022" -Recurse -Directory -Filter "Microsoft.VC143.CRT" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\arm64\\Microsoft\.VC143\.CRT$' -and $_.FullName -notmatch 'onecore' } |
        Select-Object -First 1 -ExpandProperty FullName
    if ($vcArm64) { Copy-ArchMatchedDlls $vcArm64 $stageDir 0xAA64 }

    # Architecture Gate: verify MarkViewWinCore.dll is genuinely ARM64 (0xAA64)
    $coreArch = Get-PeMachine "$stageDir\MarkViewWinCore.dll"
    if ($coreArch -ne 0xAA64) { throw "ARM64 gate failed: MarkViewWinCore.dll has machine 0x$($coreArch.ToString('X4'))" }

    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    Write-Host "[Package ARM64] Compressing $zipPath ..." -ForegroundColor Cyan
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
    $zipMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
    Write-Host "ARM64 Portable ZIP ready: $zipPath ($zipMB MB)" -ForegroundColor Green
}

if ($buildX64) {
    $binDir = "$PSScriptRoot\ShorePrismApp\bin\x64\Release\net10.0-windows10.0.19041.0\win-x64"
    $stageDir = "$distRoot\ShorePrism-win-x64"
    $zipPath = "$distRoot\ShorePrism-win-x64-portable.zip"

    Write-Host "[Package x64] Staging self-contained portable bundle (static Swift Core + VC++ x64 CRT)..." -ForegroundColor Cyan
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    Copy-Item "$binDir\*" $stageDir -Recurse -Force -Exclude '*.pdb'
    if (Test-Path "$PSScriptRoot\install.ps1") { Copy-Item "$PSScriptRoot\install.ps1" $stageDir -Force }

    # Copy ONLY genuine x64 (0x8664) VC++ CRT DLLs
    $vcX64 = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft Visual Studio\2022" -Recurse -Directory -Filter "Microsoft.VC143.CRT" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\Microsoft\.VC143\.CRT$' -and $_.FullName -notmatch 'onecore' } |
        Select-Object -First 1 -ExpandProperty FullName
    if ($vcX64) { Copy-ArchMatchedDlls $vcX64 $stageDir 0x8664 }

    # Architecture Gate: verify MarkViewWinCore.dll is genuinely x64 (0x8664)
    $coreArch = Get-PeMachine "$stageDir\MarkViewWinCore.dll"
    if ($coreArch -ne 0x8664) { throw "x64 gate failed: MarkViewWinCore.dll has machine 0x$($coreArch.ToString('X4'))" }

    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    Write-Host "[Package x64] Compressing $zipPath ..." -ForegroundColor Cyan
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
    $zipMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
    Write-Host "x64 Portable ZIP ready: $zipPath ($zipMB MB)" -ForegroundColor Green
}

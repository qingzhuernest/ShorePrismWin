param(
    [ValidateSet('All', 'ARM64', 'x64', 'x86')]
    [string]$Arch = 'All'
)

$ErrorActionPreference = 'Stop'

# Refresh environment variables so Swift & .NET are available
foreach ($scope in 'Machine','User') {
    foreach ($kv in [System.Environment]::GetEnvironmentVariables($scope).GetEnumerator()) {
        if ($kv.Key -ne 'Path') { Set-Item -Path "Env:$($kv.Key)" -Value $kv.Value }
    }
}
$env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
$dotnet = "$env:LOCALAPPDATA\Microsoft\dotnet\dotnet.exe"
if (!(Test-Path $dotnet)) { $dotnet = 'dotnet' }

$buildArm64 = ($Arch -eq 'All' -or $Arch -eq 'ARM64')
$buildX64 = ($Arch -eq 'All' -or $Arch -eq 'x64')
$buildX86 = ($Arch -eq 'All' -or $Arch -eq 'x86')

if ($buildArm64) {
    Write-Host "[ARM64 1/3] Building Swift ARM64 Core (MarkViewWinCore.dll)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\MarkViewWinCore"
    swift build -c release --build-system native --scratch-path .build-arm64 --triple aarch64-unknown-windows-msvc `
        -Xswiftc -gnone `
        -Xswiftc -file-prefix-map -Xswiftc "$PSScriptRoot\MarkViewWinCore=." `
        -Xswiftc -file-prefix-map -Xswiftc "$env:LOCALAPPDATA=." `
        -Xlinker /DEBUG:NONE
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Write-Host "[ARM64 2/3] Running ARM64 Swift Core Benchmark..." -ForegroundColor Cyan
    & "$PSScriptRoot\MarkViewWinCore\.build-arm64\aarch64-unknown-windows-msvc\release\MarkViewWinBench.exe"
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location

    Write-Host "[ARM64 3/3] Publishing trimmed WinUI 3 ARM64 App (ShorePrism.exe)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\ShorePrismApp"
    & $dotnet publish -c Release -p:Platform=ARM64
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

if ($buildX64) {
    Write-Host "[x64 1/3] Building statically-linked Swift x64 Core (MarkViewWinCore.dll)..." -ForegroundColor Cyan
    $staticLibDir = "$env:LOCALAPPDATA\Programs\Swift\Platforms\6.4.4\Windows.platform\Developer\SDKs\Windows.sdk\usr\lib\swift_static\windows\x86_64"
    Push-Location "$PSScriptRoot\MarkViewWinCore"
    swift build -c release --build-system native --scratch-path .build-x64-static --triple x86_64-unknown-windows-msvc `
        -Xswiftc -static-stdlib `
        -Xswiftc -gnone `
        -Xswiftc -file-prefix-map -Xswiftc "$PSScriptRoot\MarkViewWinCore=." `
        -Xswiftc -file-prefix-map -Xswiftc "$env:LOCALAPPDATA=." `
        -Xlinker /DEBUG:NONE `
        -Xlinker "/LIBPATH:$staticLibDir" `
        -Xlinker /NODEFAULTLIB:xml2.lib `
        -Xlinker /OPT:REF `
        -Xlinker /OPT:ICF `
        -Xlinker libxml2s.lib `
        -Xlinker zlibstatic.lib `
        -Xlinker Synchronization.lib `
        -Xlinker ws2_32.lib `
        -Xlinker bcrypt.lib `
        -Xlinker crypt32.lib `
        -Xlinker shell32.lib `
        -Xlinker ole32.lib `
        -Xlinker rpcrt4.lib `
        -Xlinker userenv.lib `
        -Xlinker pathcch.lib `
        -Xlinker shlwapi.lib `
        -Xlinker advapi32.lib
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }

    Write-Host "[x64 2/3] Running x64 Swift Core Benchmark..." -ForegroundColor Cyan
    & "$PSScriptRoot\MarkViewWinCore\.build-x64-static\x86_64-unknown-windows-msvc\release\MarkViewWinBench.exe"
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location

    Write-Host "[x64 3/3] Publishing WinUI 3 x64 App (ShorePrism.exe)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\ShorePrismApp"
    & $dotnet publish -c Release -p:Platform=x64
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

if ($buildX86) {
    Write-Host "[x86 1/2] Building statically-linked Swift 32-bit x86 Core (MarkViewWinCore.dll)..." -ForegroundColor Cyan
    $staticLibDirX86 = "$env:LOCALAPPDATA\Programs\Swift\Platforms\6.4.4\Windows.platform\Developer\SDKs\Windows.sdk\usr\lib\swift_static\windows\i686"
    Push-Location "$PSScriptRoot\MarkViewWinCore"
    swift build -c release --product MarkViewWinCore --build-system native --scratch-path .build-x86-static --triple i686-unknown-windows-msvc `
        -Xswiftc -static-stdlib `
        -Xswiftc -gnone `
        -Xswiftc -file-prefix-map -Xswiftc "$PSScriptRoot\MarkViewWinCore=." `
        -Xswiftc -file-prefix-map -Xswiftc "$env:LOCALAPPDATA=." `
        -Xlinker /DEBUG:NONE `
        -Xlinker "/LIBPATH:$staticLibDirX86" `
        -Xlinker /NODEFAULTLIB:xml2.lib `
        -Xlinker /OPT:REF `
        -Xlinker /OPT:ICF `
        -Xlinker libxml2s.lib `
        -Xlinker zlibstatic.lib `
        -Xlinker Synchronization.lib `
        -Xlinker ws2_32.lib `
        -Xlinker bcrypt.lib `
        -Xlinker crypt32.lib `
        -Xlinker shell32.lib `
        -Xlinker ole32.lib `
        -Xlinker rpcrt4.lib `
        -Xlinker userenv.lib `
        -Xlinker pathcch.lib `
        -Xlinker shlwapi.lib `
        -Xlinker advapi32.lib
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location

    Write-Host "[x86 2/2] Publishing WinUI 3 32-bit x86 App (ShorePrism.exe)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\ShorePrismApp"
    & $dotnet publish -c Release -p:Platform=x86
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

Write-Host "Build completed ($Arch)!" -ForegroundColor Green

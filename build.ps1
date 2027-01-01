param(
    [ValidateSet('All', 'ARM64', 'x64')]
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

if ($buildArm64) {
    Write-Host "[ARM64 1/3] Building statically-linked Swift ARM64 Core (FoundationEssentials, zero ICU)..." -ForegroundColor Cyan
    $staticArm64 = "$env:LOCALAPPDATA\Programs\Swift\Platforms\6.4.4\Windows.platform\Developer\SDKs\Windows.sdk\usr\lib\swift_static\windows\aarch64"
    Push-Location "$PSScriptRoot\MarkViewWinCore"
    swift build -c release --build-system native --scratch-path .build-arm64-static --triple aarch64-unknown-windows-msvc `
        -Xswiftc -static-stdlib `
        -Xswiftc -gnone `
        -Xswiftc -file-prefix-map -Xswiftc "$PSScriptRoot\MarkViewWinCore=." `
        -Xswiftc -file-prefix-map -Xswiftc "$env:LOCALAPPDATA=." `
        -Xlinker /DEBUG:NONE `
        -Xlinker "/LIBPATH:$staticArm64" `
        -Xlinker /OPT:REF `
        -Xlinker /OPT:ICF `
        -Xlinker Synchronization.lib `
        -Xlinker bcrypt.lib `
        -Xlinker shell32.lib `
        -Xlinker ole32.lib `
        -Xlinker rpcrt4.lib `
        -Xlinker userenv.lib `
        -Xlinker pathcch.lib `
        -Xlinker shlwapi.lib `
        -Xlinker advapi32.lib
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Write-Host "[ARM64 2/3] Running ARM64 Swift Core Benchmark..." -ForegroundColor Cyan
    & "$PSScriptRoot\MarkViewWinCore\.build-arm64-static\aarch64-unknown-windows-msvc\release\MarkViewWinBench.exe"
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location

    Write-Host "[ARM64 3/3] Publishing lean WinUI 3 ARM64 App (ShorePrism.exe)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\ShorePrismApp"
    & $dotnet publish -c Release -p:Platform=ARM64
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

if ($buildX64) {
    Write-Host "[x64 1/3] Building statically-linked Swift x64 Core (FoundationEssentials, zero ICU)..." -ForegroundColor Cyan
    $staticLibDir = "$env:LOCALAPPDATA\Programs\Swift\Platforms\6.4.4\Windows.platform\Developer\SDKs\Windows.sdk\usr\lib\swift_static\windows\x86_64"
    Push-Location "$PSScriptRoot\MarkViewWinCore"
    swift build -c release --build-system native --scratch-path .build-x64-static --triple x86_64-unknown-windows-msvc `
        -Xswiftc -static-stdlib `
        -Xswiftc -gnone `
        -Xswiftc -file-prefix-map -Xswiftc "$PSScriptRoot\MarkViewWinCore=." `
        -Xswiftc -file-prefix-map -Xswiftc "$env:LOCALAPPDATA=." `
        -Xlinker /DEBUG:NONE `
        -Xlinker "/LIBPATH:$staticLibDir" `
        -Xlinker /OPT:REF `
        -Xlinker /OPT:ICF `
        -Xlinker Synchronization.lib `
        -Xlinker bcrypt.lib `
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

    Write-Host "[x64 3/3] Publishing lean WinUI 3 x64 App (ShorePrism.exe)..." -ForegroundColor Cyan
    Push-Location "$PSScriptRoot\ShorePrismApp"
    & $dotnet publish -c Release -p:Platform=x64
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
    Pop-Location
}

Write-Host "Build completed ($Arch)!" -ForegroundColor Green

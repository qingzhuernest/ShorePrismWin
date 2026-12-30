param(
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$installDir = if ($isAdmin) { "$env:ProgramFiles\ShorePrism" } else { "$env:LOCALAPPDATA\Programs\ShorePrism" }
$exePath = "$installDir\ShorePrism.exe"
$icoPath = "$installDir\Assets\ShorePrism.ico"

$userStartShortcut = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk"
$commonStartShortcut = "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk"
$uninstallReg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism"
$appPathsReg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\ShorePrism.exe"
$fileVerbReg = "HKCU:\Software\Classes\*\shell\ShorePrism"
$dirVerbReg = "HKCU:\Software\Classes\Directory\shell\ShorePrism"

if ($Uninstall) {
    Get-Process -Name "ShorePrism" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 500
    if (Test-Path $installDir) { Remove-Item $installDir -Recurse -Force }
    foreach ($lnk in @($userStartShortcut, $commonStartShortcut)) {
        if (Test-Path $lnk) { Remove-Item $lnk -Force }
    }
    foreach ($rk in @($uninstallReg, $appPathsReg, $fileVerbReg, $dirVerbReg)) {
        if (Test-Path $rk) { Remove-Item $rk -Recurse -Force }
    }
    Write-Host "ShorePrism uninstalled cleanly." -ForegroundColor Green
    exit 0
}

# Pick architecture-matched bundle (works both from repo root dist\ and inside an extracted portable folder)
$osArch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
$srcDir = if ($osArch -eq 'Arm64' -and (Test-Path "$PSScriptRoot\dist\ShorePrism-win-arm64\ShorePrism.exe")) {
    "$PSScriptRoot\dist\ShorePrism-win-arm64"
} elseif (Test-Path "$PSScriptRoot\dist\ShorePrism-win-x64\ShorePrism.exe") {
    "$PSScriptRoot\dist\ShorePrism-win-x64"
} elseif (Test-Path "$PSScriptRoot\ShorePrism.exe") {
    $PSScriptRoot
} else {
    throw "Cannot locate built ShorePrism bundle. Run .\package-portable.ps1 first."
}

Write-Host "[Install] Stopping running ShorePrism instances (if any)..." -ForegroundColor Cyan
Get-Process -Name "ShorePrism" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500

Write-Host "[Install] Installing ShorePrism ($osArch) to $installDir ..." -ForegroundColor Cyan
if (Test-Path $installDir) { Remove-Item "$installDir\*" -Recurse -Force }
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Copy-Item "$srcDir\*" $installDir -Recurse -Force

# 1. Start Menu Shortcut
$targetShortcut = if ($isAdmin) { $commonStartShortcut } else { $userStartShortcut }
if ($isAdmin -and (Test-Path $userStartShortcut)) { Remove-Item $userStartShortcut -Force }
$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($targetShortcut)
$sc.TargetPath = $exePath
$sc.WorkingDirectory = $installDir
$sc.IconLocation = $icoPath
$sc.Description = "ShorePrism 本地全格式文件查看与离线工具箱"
$sc.Save()

# 2. Windows Installed Apps (Settings -> Apps -> Installed Apps)
New-Item -Path $uninstallReg -Force | Out-Null
Set-ItemProperty -Path $uninstallReg -Name "DisplayName" -Value "ShorePrism"
Set-ItemProperty -Path $uninstallReg -Name "DisplayVersion" -Value "2.4.1"
Set-ItemProperty -Path $uninstallReg -Name "Publisher" -Value "Markshore"
Set-ItemProperty -Path $uninstallReg -Name "DisplayIcon" -Value $icoPath
Set-ItemProperty -Path $uninstallReg -Name "InstallLocation" -Value $installDir
Set-ItemProperty -Path $uninstallReg -Name "UninstallString" -Value "powershell.exe -ExecutionPolicy Bypass -File `"$installDir\install.ps1`" -Uninstall"
Set-ItemProperty -Path $uninstallReg -Name "NoModify" -Value 1 -Type DWord
Set-ItemProperty -Path $uninstallReg -Name "NoRepair" -Value 1 -Type DWord

# Copy install.ps1 into installDir so standard Windows Uninstall works self-contained
Copy-Item $PSCommandPath "$installDir\install.ps1" -Force

# 3. App Paths (Win+R -> shoreprism)
New-Item -Path $appPathsReg -Force | Out-Null
Set-ItemProperty -Path $appPathsReg -Name "(default)" -Value $exePath
Set-ItemProperty -Path $appPathsReg -Name "Path" -Value $installDir

# 4. Windows Explorer Right-Click Context Menu ("用 ShorePrism 打开")
foreach ($verbKey in @($fileVerbReg, $dirVerbReg)) {
    New-Item -Path "$verbKey\command" -Force | Out-Null
    Set-ItemProperty -Path $verbKey -Name "(default)" -Value "用 ShorePrism 打开"
    Set-ItemProperty -Path $verbKey -Name "Icon" -Value $icoPath
    Set-ItemProperty -Path "$verbKey\command" -Name "(default)" -Value "`"$exePath`" `"%1`""
}

Write-Host "Installed successfully to: $exePath" -ForegroundColor Green

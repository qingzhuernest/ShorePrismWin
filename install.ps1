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
$dirBgVerbReg = "HKCU:\Software\Classes\Directory\Background\shell\ShorePrism"
$appClassReg = "HKCU:\Software\Classes\Applications\ShorePrism.exe"
$progIdReg = "HKCU:\Software\Classes\ShorePrism.File"

if ($Uninstall) {
    Get-Process -Name "ShorePrism" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 500
    if (Test-Path $installDir) { Remove-Item $installDir -Recurse -Force }
    foreach ($lnk in @($userStartShortcut, $commonStartShortcut)) {
        if (Test-Path $lnk) { Remove-Item $lnk -Force }
    }
    foreach ($rk in @($uninstallReg, $appPathsReg, $fileVerbReg, $dirVerbReg, $dirBgVerbReg, $appClassReg, $progIdReg)) {
        if (Test-Path -LiteralPath $rk) { Remove-Item -LiteralPath $rk -Recurse -Force }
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
Set-ItemProperty -Path $uninstallReg -Name "DisplayVersion" -Value "2.4.2"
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

# 4. Windows Explorer Right-Click Context Menu ("用 ShorePrism 打开") & Top-Level "打开方式" (Open With)
foreach ($verbKey in @($fileVerbReg, $dirVerbReg)) {
    New-Item -Path "$verbKey\command" -Force | Out-Null
    Set-ItemProperty -LiteralPath $verbKey -Name "(default)" -Value "用 ShorePrism 打开"
    Set-ItemProperty -LiteralPath $verbKey -Name "Icon" -Value $icoPath
    Set-ItemProperty -LiteralPath "$verbKey\command" -Name "(default)" -Value "`"$exePath`" `"%1`""
}
New-Item -Path "$dirBgVerbReg\command" -Force | Out-Null
Set-ItemProperty -LiteralPath $dirBgVerbReg -Name "(default)" -Value "用 ShorePrism 打开此文件夹"
Set-ItemProperty -LiteralPath $dirBgVerbReg -Name "Icon" -Value $icoPath
Set-ItemProperty -LiteralPath "$dirBgVerbReg\command" -Name "(default)" -Value "`"$exePath`" `"%V`""

# Register Applications\ShorePrism.exe & ProgID so ShorePrism appears directly in Win11 top-level "打开方式"
New-Item -Path "$appClassReg\shell\open\command" -Force | Out-Null
New-Item -Path "$appClassReg\DefaultIcon" -Force | Out-Null
New-Item -Path "$appClassReg\SupportedTypes" -Force | Out-Null
Set-ItemProperty -LiteralPath $appClassReg -Name "FriendlyAppName" -Value "ShorePrism"
Set-ItemProperty -LiteralPath "$appClassReg\DefaultIcon" -Name "(default)" -Value $icoPath
Set-ItemProperty -LiteralPath "$appClassReg\shell\open" -Name "FriendlyAppName" -Value "ShorePrism"
Set-ItemProperty -LiteralPath "$appClassReg\shell\open\command" -Name "(default)" -Value "`"$exePath`" `"%1`""

New-Item -Path "$progIdReg\shell\open\command" -Force | Out-Null
New-Item -Path "$progIdReg\DefaultIcon" -Force | Out-Null
Set-ItemProperty -LiteralPath $progIdReg -Name "(default)" -Value "ShorePrism 文档"
Set-ItemProperty -LiteralPath "$progIdReg\DefaultIcon" -Name "(default)" -Value $icoPath
Set-ItemProperty -LiteralPath "$progIdReg\shell\open\command" -Name "(default)" -Value "`"$exePath`" `"%1`""

$exts = @('.pdf','.md','.markdown','.txt','.log','.json','.jsonl','.csv','.tsv','.xml','.yaml','.yml','.toml','.ini',
          '.docx','.xlsx','.pptx','.odt','.ods','.odp','.rtf','.epub','.eml','.ipynb','.svg',
          '.png','.jpg','.jpeg','.webp','.gif','.bmp','.tif','.tiff','.ico',
          '.mp3','.wav','.flac','.ogg','.mp4','.webm','.mkv',
          '.zip','.tar','.gz','.tgz','.7z','.rar','.sqlite','.sqlite3','.db','.ttf','.otf','.ttc',
          '.diff','.patch','.srt','.vtt','.lrc','.pem','.crt','.cer','.jwt','.spvault',
          '.cs','.swift','.py','.js','.ts','.html','.css','.c','.cpp','.h','.rs','.go','.java','.sql','.ps1','.sh')
foreach ($e in $exts) {
    Set-ItemProperty -LiteralPath "$appClassReg\SupportedTypes" -Name $e -Value ""
    $owp = "HKCU:\Software\Classes\$e\OpenWithProgids"
    New-Item -Path $owp -Force | Out-Null
    Set-ItemProperty -LiteralPath $owp -Name "ShorePrism.File" -Value ""
}

# Notify Windows Explorer immediately (SHCNE_ASSOCCHANGED)
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class ShellRefresh { [DllImport("shell32.dll")] public static extern void SHChangeNotify(int id, int flags, IntPtr a, IntPtr b); }' -ErrorAction SilentlyContinue
[ShellRefresh]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "Installed successfully to: $exePath" -ForegroundColor Green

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

function Copy-ArchMatchedDlls([string]$srcDir, [string]$dstDir, [uint16]$expectedMachine, [string[]]$onlyNames) {
    if (!(Test-Path $srcDir)) { return }
    Get-ChildItem $srcDir -Filter '*.dll' | ForEach-Object {
        if ($onlyNames -and ($_.Name -notin $onlyNames)) { return }
        $m = Get-PeMachine $_.FullName
        if ($m -eq $expectedMachine) {
            Copy-Item $_.FullName $dstDir -Force
        }
    }
}

function Remove-UnusedSdkBloat([string]$stageDir) {
    $removePatterns = @(
        'onnxruntime*', 'DirectML*', 'Microsoft.Windows.AI*', 'Microsoft.Windows.Widgets*',
        'Microsoft.Windows.Management*', 'Microsoft.Windows.PushNotifications*', 'Microsoft.Windows.BadgeNotifications*',
        'Microsoft.Windows.AppNotifications*', 'Workloads*.dll',
        'Microsoft.DiaSymReader.Native*', 'mscordaccore*', 'mscordbi*', 'createdump.exe',
        '*.winmd', '*.pdb', '*.xml'
    )
    foreach ($pat in $removePatterns) {
        Get-ChildItem $stageDir -Filter $pat -ErrorAction SilentlyContinue | Remove-Item -Force
    }
    if (Test-Path "$stageDir\NpuDetect") { Remove-Item "$stageDir\NpuDetect" -Recurse -Force }
    if (Test-Path "$stageDir\Assets\ShorePrism_Fluent_1024.png") { Remove-Item "$stageDir\Assets\ShorePrism_Fluent_1024.png" -Force }

    # Keep only Chinese & English locale satellite folders + app asset folders
    $keepDirs = @('Assets', 'WebSandbox', 'zh-CN', 'zh-Hans', 'zh-TW', 'en-US')
    Get-ChildItem $stageDir -Directory | Where-Object { $_.Name -notin $keepDirs } | Remove-Item -Recurse -Force
}

# Load Win32 Cabinet.dll LZMS solid payload packer
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

public static class SolidSetupPacker {
    [DllImport("Cabinet.dll", SetLastError = true)]
    static extern bool CreateCompressor(uint alg, IntPtr alloc, out IntPtr h);
    [DllImport("Cabinet.dll", SetLastError = true)]
    static extern bool Compress(IntPtr h, byte[] src, UIntPtr srcLen, byte[] dst, UIntPtr dstCap, out UIntPtr compLen);
    [DllImport("Cabinet.dll", SetLastError = true)]
    static extern bool CloseCompressor(IntPtr h);

    public static void BuildSelfExtractingExe(string stubExePath, string stageDir, string outExePath, int chunkMB = 64) {
        var allFiles = Directory.GetFiles(stageDir, "*", SearchOption.AllDirectories)
            .Select(full => new {
                Full = full,
                Rel = full.Substring(stageDir.Length).TrimStart('\\', '/'),
                Ext = Path.GetExtension(full).ToLowerInvariant(),
                Len = new FileInfo(full).Length
            })
            .OrderBy(x => x.Ext)
            .ThenBy(x => x.Rel, StringComparer.OrdinalIgnoreCase)
            .ToList();

        byte[] rawConcat;
        using (var rawMs = new MemoryStream()) {
            foreach (var f in allFiles) {
                var bytes = File.ReadAllBytes(f.Full);
                rawMs.Write(bytes, 0, bytes.Length);
            }
            rawConcat = rawMs.ToArray();
        }

        int chunkSize = chunkMB * 1024 * 1024;
        var chunks = new List<Tuple<int, byte[]>>();
        for (int off = 0; off < rawConcat.Length; off += chunkSize) {
            int len = Math.Min(chunkSize, rawConcat.Length - off);
            var slice = new byte[len];
            Buffer.BlockCopy(rawConcat, off, slice, 0, len);

            IntPtr comp;
            if (!CreateCompressor(5, IntPtr.Zero, out comp))
                throw new InvalidOperationException("CreateCompressor failed: " + Marshal.GetLastWin32Error());
            try {
                UIntPtr need;
                Compress(comp, slice, (UIntPtr)len, null, UIntPtr.Zero, out need);
                var dst = new byte[(ulong)need];
                UIntPtr actual;
                if (!Compress(comp, slice, (UIntPtr)len, dst, need, out actual))
                    throw new InvalidOperationException("Compress failed: " + Marshal.GetLastWin32Error());
                var trimmed = new byte[(int)(ulong)actual];
                Buffer.BlockCopy(dst, 0, trimmed, 0, trimmed.Length);
                chunks.Add(Tuple.Create(len, trimmed));
            } finally {
                CloseCompressor(comp);
            }
        }

        byte[] chunksStreamBytes;
        using (var cms = new MemoryStream())
        using (var cbw = new BinaryWriter(cms, Encoding.UTF8)) {
            foreach (var ch in chunks) {
                cbw.Write(ch.Item1);
                cbw.Write(ch.Item2.Length);
                cbw.Write(ch.Item2);
            }
            cbw.Flush();
            chunksStreamBytes = cms.ToArray();
        }

        byte[] sha256;
        using (var hasher = SHA256.Create()) {
            sha256 = hasher.ComputeHash(chunksStreamBytes);
        }

        byte[] stubBytes = File.ReadAllBytes(stubExePath);
        using (var outFs = new FileStream(outExePath, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var bw = new BinaryWriter(outFs, Encoding.UTF8)) {
            bw.Write(stubBytes);
            long payloadStart = outFs.Position;

            bw.Write(Encoding.ASCII.GetBytes("SPPKG241"));
            bw.Write(sha256);
            bw.Write(allFiles.Count);
            foreach (var f in allFiles) {
                bw.Write(f.Rel);
                bw.Write(f.Len);
            }
            bw.Write(chunks.Count);
            bw.Write(chunksStreamBytes);

            long payloadLen = outFs.Position - payloadStart;
            bw.Write(payloadStart);
            bw.Write(payloadLen);
            bw.Write(Encoding.ASCII.GetBytes("SPSFX241"));
        }
    }
}
"@

# 1. Build lean Swift Core (zero ICU) + framework-dependent WinUI 3 Release
& "$PSScriptRoot\build.ps1" -Arch $Arch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$distRoot = "$PSScriptRoot\dist"
New-Item -ItemType Directory -Force -Path $distRoot | Out-Null

# Clean obsolete portable ZIPs and legacy x86 clutter
Get-ChildItem $distRoot -Filter '*-portable.zip' -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item "$distRoot\ShorePrism-Setup-x86.exe" -Force -ErrorAction SilentlyContinue
Remove-Item "$distRoot\ShorePrism-win-x86" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "$distRoot\ShorePrism-Win7-x86" -Recurse -Force -ErrorAction SilentlyContinue

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (!(Test-Path $csc)) { throw "csc.exe not found at $csc" }
$icoFile = "$PSScriptRoot\ShorePrismApp\Assets\ShorePrism.ico"

$uninstallBin = "$distRoot\Uninstall.exe"
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /debug- "/win32icon:$icoFile" "/out:$uninstallBin" "$PSScriptRoot\installer\ShorePrismUninstall.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$vcMinimal = @('vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll')
$buildArm64 = ($Arch -eq 'All' -or $Arch -eq 'ARM64')
$buildX64 = ($Arch -eq 'All' -or $Arch -eq 'x64')

if ($buildArm64) {
    $pubDir = "$PSScriptRoot\ShorePrismApp\bin\ARM64\Release\net10.0-windows10.0.19041.0\win-arm64\publish"
    $stageDir = "$distRoot\.stage-arm64"
    $setupStub = "$distRoot\setup-stub-arm64.exe"
    $setupPath = "$distRoot\ShorePrism-Setup-arm64.exe"

    Write-Host "[Package ARM64] Staging lean bundle..." -ForegroundColor Cyan
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    Copy-Item "$pubDir\*" $stageDir -Recurse -Force -Exclude '*.pdb'
    Copy-Item $uninstallBin "$stageDir\Uninstall.exe" -Force

    $vcArm64 = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft Visual Studio\2022" -Recurse -Directory -Filter "Microsoft.VC143.CRT" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\arm64\\Microsoft\.VC143\.CRT$' -and $_.FullName -notmatch 'onecore' } |
        Select-Object -First 1 -ExpandProperty FullName
    if ($vcArm64) { Copy-ArchMatchedDlls $vcArm64 $stageDir 0xAA64 $vcMinimal }

    Remove-UnusedSdkBloat $stageDir

    $coreArch = Get-PeMachine "$stageDir\MarkViewWinCore.dll"
    if ($coreArch -ne 0xAA64) { throw "ARM64 gate failed: MarkViewWinCore.dll has machine 0x$($coreArch.ToString('X4'))" }
    $rawMB = [math]::Round((Get-ChildItem $stageDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)

    Write-Host "[Package ARM64] Building lean single-file installer $setupPath (raw $rawMB MB)..." -ForegroundColor Cyan
    & $csc /nologo /target:winexe /platform:anycpu /optimize+ /debug- /define:TARGET_ARM64 "/win32icon:$icoFile" "/out:$setupStub" "$PSScriptRoot\installer\ShorePrismSetup.cs"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    [SolidSetupPacker]::BuildSelfExtractingExe($setupStub, $stageDir, $setupPath)
    Remove-Item $setupStub -Force
    Remove-Item $stageDir -Recurse -Force
    Remove-Item "$distRoot\ShorePrism-win-arm64" -Recurse -Force -ErrorAction SilentlyContinue
    $setupMB = [math]::Round((Get-Item $setupPath).Length / 1MB, 2)
    Write-Host "ARM64 Setup Installer ready: $setupPath ($setupMB MB)" -ForegroundColor Green
}

if ($buildX64) {
    $pubDir = "$PSScriptRoot\ShorePrismApp\bin\x64\Release\net10.0-windows10.0.19041.0\win-x64\publish"
    $stageDir = "$distRoot\.stage-x64"
    $setupStub = "$distRoot\setup-stub-x64.exe"
    $setupPath = "$distRoot\ShorePrism-Setup-x64.exe"

    Write-Host "[Package x64] Staging lean bundle..." -ForegroundColor Cyan
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    Copy-Item "$pubDir\*" $stageDir -Recurse -Force -Exclude '*.pdb'
    Copy-Item $uninstallBin "$stageDir\Uninstall.exe" -Force

    $vcX64 = Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft Visual Studio\2022" -Recurse -Directory -Filter "Microsoft.VC143.CRT" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\Microsoft\.VC143\.CRT$' -and $_.FullName -notmatch 'onecore' } |
        Select-Object -First 1 -ExpandProperty FullName
    if ($vcX64) { Copy-ArchMatchedDlls $vcX64 $stageDir 0x8664 $vcMinimal }

    Remove-UnusedSdkBloat $stageDir

    $coreArch = Get-PeMachine "$stageDir\MarkViewWinCore.dll"
    if ($coreArch -ne 0x8664) { throw "x64 gate failed: MarkViewWinCore.dll has machine 0x$($coreArch.ToString('X4'))" }
    $rawMB = [math]::Round((Get-ChildItem $stageDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)

    Write-Host "[Package x64] Building lean single-file installer $setupPath (raw $rawMB MB)..." -ForegroundColor Cyan
    & $csc /nologo /target:winexe /platform:anycpu /optimize+ /debug- /define:TARGET_X64 "/win32icon:$icoFile" "/out:$setupStub" "$PSScriptRoot\installer\ShorePrismSetup.cs"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    [SolidSetupPacker]::BuildSelfExtractingExe($setupStub, $stageDir, $setupPath)
    Remove-Item $setupStub -Force
    Remove-Item $stageDir -Recurse -Force
    Remove-Item "$distRoot\ShorePrism-win-x64" -Recurse -Force -ErrorAction SilentlyContinue
    $setupMB = [math]::Round((Get-Item $setupPath).Length / 1MB, 2)
    Write-Host "x64 Setup Installer ready: $setupPath ($setupMB MB)" -ForegroundColor Green
}

Remove-Item $uninstallBin -Force -ErrorAction SilentlyContinue

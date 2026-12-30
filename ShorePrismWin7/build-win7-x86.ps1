$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path $PSScriptRoot -Parent
$distRoot = "$repoRoot\dist"
$stageDir = "$distRoot\ShorePrism-Win7-x86"
$setupExe = "$distRoot\ShorePrism-Setup-Win7-x86.exe"
$zipPath = "$distRoot\ShorePrism-Win7-x86-portable.zip"
$icoFile = "$repoRoot\ShorePrismApp\Assets\ShorePrism.ico"

# Use 32-bit .NET Framework 4.x csc.exe so output is genuine PE32 (0x014C) targeting .NET 4.0+ (Windows 7 compatible)
$csc = "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if (!(Test-Path $csc)) { $csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" }

New-Item -ItemType Directory -Force -Path $distRoot | Out-Null
if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$stageDir\Assets" | Out-Null

Write-Host "[Win7 x86 1/4] Compiling ShorePrism.exe (32-bit x86, .NET Framework 4.0+ / Win7 compatible)..." -ForegroundColor Cyan
& $csc /nologo /target:winexe /platform:x86 /optimize+ /debug- `
    "/win32icon:$icoFile" `
    "/out:$stageDir\ShorePrism.exe" `
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Xml.dll /r:System.Security.dll `
    "$PSScriptRoot\ShorePrismEngineWin7.cs" "$PSScriptRoot\ShorePrismAppWin7.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[Win7 x86 2/4] Compiling 32-bit Uninstall.exe & bundling Assets + optional PdfPig net462 plugin..." -ForegroundColor Cyan
& $csc /nologo /target:winexe /platform:x86 /optimize+ /debug- `
    "/win32icon:$icoFile" `
    "/out:$stageDir\Uninstall.exe" `
    "$repoRoot\installer\ShorePrismUninstall.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Copy-Item $icoFile "$stageDir\Assets\ShorePrism.ico" -Force

# Bundle optional PdfPig net462 plugin DLLs (dynamically loaded on Win7 SP1 with .NET 4.6.2+, graceful .NET 4.0 fallback otherwise)
$pdfPigCache = "$env:TEMP\sp_pdfpig_net462\bin\Release\net462"
if (Test-Path $pdfPigCache) {
    Get-ChildItem $pdfPigCache -Filter "*.dll" | Where-Object { $_.Name -ne "Helper.dll" } | ForEach-Object {
        Copy-Item $_.FullName $stageDir -Force
    }
}

Write-Host "[Win7 x86 3/4] Compiling GZip self-extracting 32-bit Setup (ZERO Win8/Win10 APIs)..." -ForegroundColor Cyan
$setupStub = "$distRoot\setup-stub-win7-x86.exe"
& $csc /nologo /target:winexe /platform:x86 /optimize+ /debug- `
    "/win32icon:$icoFile" `
    "/out:$setupStub" `
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    "$PSScriptRoot\ShorePrismSetupWin7.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

public static class Win7GzipPacker {
    public static void Pack(string stubExe, string stageDir, string outExe) {
        var files = Directory.GetFiles(stageDir, "*", SearchOption.AllDirectories)
            .Select(f => new {
                Full = f,
                Rel = f.Substring(stageDir.Length).TrimStart('\\', '/'),
                Len = new FileInfo(f).Length
            })
            .OrderBy(x => x.Rel, StringComparer.OrdinalIgnoreCase)
            .ToList();

        byte[] gzBytes;
        using (var ms = new MemoryStream()) {
            using (var gz = new GZipStream(ms, CompressionMode.Compress, true)) {
                foreach (var f in files) {
                    var b = File.ReadAllBytes(f.Full);
                    gz.Write(b, 0, b.Length);
                }
            }
            gzBytes = ms.ToArray();
        }

        byte[] sha;
        using (var h = SHA256.Create()) sha = h.ComputeHash(gzBytes);

        byte[] stub = File.ReadAllBytes(stubExe);
        using (var fs = new FileStream(outExe, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var bw = new BinaryWriter(fs, Encoding.UTF8)) {
            bw.Write(stub);
            long payloadStart = fs.Position;
            bw.Write(Encoding.ASCII.GetBytes("SPW7PKG1"));
            bw.Write(sha);
            bw.Write(files.Count);
            foreach (var f in files) {
                bw.Write(f.Rel);
                bw.Write(f.Len);
            }
            bw.Write(gzBytes);
            long payloadLen = fs.Position - payloadStart;
            bw.Write(payloadStart);
            bw.Write(payloadLen);
            bw.Write(Encoding.ASCII.GetBytes("SPW7GZ24"));
        }
    }
}
"@

[Win7GzipPacker]::Pack($setupStub, $stageDir, $setupExe)
Remove-Item $setupStub -Force -ErrorAction SilentlyContinue

# Verify PE Machine == 0x014C (32-bit x86) on all 3 EXEs
foreach ($exeCheck in @("$stageDir\ShorePrism.exe", "$stageDir\Uninstall.exe", $setupExe)) {
    $b = [System.IO.File]::ReadAllBytes($exeCheck)
    $pe = [BitConverter]::ToInt32($b, 60)
    $mach = [BitConverter]::ToUInt16($b, $pe + 4)
    if ($mach -ne 0x014C) { throw "PE 32-bit gate failed for $exeCheck (0x$($mach.ToString('X4')))" }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)

$setupMB = [math]::Round((Get-Item $setupExe).Length / 1MB, 2)
$zipMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Host "[Win7 x86 4/4] Ready!" -ForegroundColor Green
Write-Host "  Setup Installer : $setupExe ($setupMB MB, PE32 0x014C)" -ForegroundColor Green
Write-Host "  Portable ZIP    : $zipPath ($zipMB MB)" -ForegroundColor Green

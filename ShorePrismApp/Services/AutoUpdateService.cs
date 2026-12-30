using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Microsoft.UI.Xaml;

namespace ShorePrismApp.Services;

public sealed record AppPreferences(
    string Theme = "Default",
    bool AutoCheckUpdates = true,
    string UpdateRepo = "qingzhuernest/ShorePrismWin",
    string Language = "auto"
);

public sealed record UpdateCheckResult(
    bool HasUpdate,
    string CurrentVersion,
    string LatestVersion,
    string AssetName,
    string DownloadUrl,
    long SizeBytes,
    string? ExpectedSha256,
    string ReleaseNotes,
    string HtmlUrl
);

/// <summary>
/// Native GitHub Releases Auto-Updater & Preferences Manager:
/// - Persists theme & auto-update toggle in %LOCALAPPDATA%\ShorePrism\settings.json
/// - Queries GitHub Releases API for architecture-matched Setup.exe (preferred, smaller LZMS package) or portable ZIP
/// - Verifies downloaded package against SHA-256 (GitHub asset digest or SHA256SUMS.txt)
/// - Performs silent in-place upgrade & self-restart via ShorePrism-Setup-{arch}.exe /SILENT /RESTART
/// </summary>
public static class AutoUpdateService
{
    public const string CurrentVersion = "2.4.3";

    private static readonly string AppDataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "ShorePrism"
    );

    private static readonly string SettingsPath = Path.Combine(AppDataDir, "settings.json");

    private static readonly HttpClient Http = CreateHttpClient();

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(12) };
        client.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("ShorePrism-Windows", CurrentVersion));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        return client;
    }

    // MARK: 1. App Preferences

    public static AppPreferences LoadPreferences()
    {
        try
        {
            if (!File.Exists(SettingsPath)) return new AppPreferences();
            var json = File.ReadAllText(SettingsPath);
            return JsonSerializer.Deserialize<AppPreferences>(json) ?? new AppPreferences();
        }
        catch
        {
            return new AppPreferences();
        }
    }

    public static void SavePreferences(AppPreferences prefs)
    {
        try
        {
            Directory.CreateDirectory(AppDataDir);
            var json = JsonSerializer.Serialize(prefs, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(SettingsPath, json, new UTF8Encoding(false));
        }
        catch { }
    }

    public static ElementTheme ParseTheme(string? name) => name switch
    {
        "Light" => ElementTheme.Light,
        "Dark" => ElementTheme.Dark,
        _ => ElementTheme.Default
    };

    public static string SerializeTheme(ElementTheme theme) => theme switch
    {
        ElementTheme.Light => "Light",
        ElementTheme.Dark => "Dark",
        _ => "Default"
    };

    // MARK: 2. Check for Updates via GitHub Releases API

    public static async Task<UpdateCheckResult> CheckForUpdateAsync(CancellationToken ct = default)
    {
        var prefs = LoadPreferences();
        var repo = string.IsNullOrWhiteSpace(prefs.UpdateRepo) ? "qingzhuernest/ShorePrismWin" : prefs.UpdateRepo.Trim();
        var apiUrl = $"https://api.github.com/repos/{repo}/releases/latest";

        using var resp = await Http.GetAsync(apiUrl, ct);
        resp.EnsureSuccessStatusCode();

        var rawJson = await resp.Content.ReadAsStringAsync(ct);
        using var doc = JsonDocument.Parse(rawJson);
        var root = doc.RootElement;

        var tagName = root.TryGetProperty("tag_name", out var tEl) ? (tEl.GetString() ?? "") : "";
        var cleanLatest = tagName.Trim().TrimStart('v', 'V');
        var htmlUrl = root.TryGetProperty("html_url", out var hEl) ? (hEl.GetString() ?? "") : $"https://github.com/{repo}/releases";
        var body = root.TryGetProperty("body", out var bEl) ? (bEl.GetString() ?? "") : "";

        var arch = RuntimeInformation.ProcessArchitecture;
        string preferredSetup = arch switch
        {
            Architecture.Arm64 => "ShorePrism-Setup-arm64.exe",
            Architecture.X86 => "ShorePrism-Setup-x86.exe",
            _ => "ShorePrism-Setup-x64.exe"
        };
        string fallbackZip = arch switch
        {
            Architecture.Arm64 => "ShorePrism-win-arm64-portable.zip",
            Architecture.X86 => "ShorePrism-win-x86-portable.zip",
            _ => "ShorePrism-win-x64-portable.zip"
        };

        string chosenAsset = "";
        string downloadUrl = "";
        long sizeBytes = 0;
        string? expectedSha256 = null;
        string? sumsUrl = null;

        if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var candidate in new[] { preferredSetup, fallbackZip })
            {
                foreach (var asset in assetsEl.EnumerateArray())
                {
                    var name = asset.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? "") : "";
                    var url = asset.TryGetProperty("browser_download_url", out var uEl) ? (uEl.GetString() ?? "") : "";
                    if (string.Equals(name, "SHA256SUMS.txt", StringComparison.OrdinalIgnoreCase))
                        sumsUrl = url;

                    if (string.Equals(name, candidate, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(url))
                    {
                        chosenAsset = name;
                        downloadUrl = url;
                        if (asset.TryGetProperty("size", out var sEl) && sEl.TryGetInt64(out var sz)) sizeBytes = sz;
                        if (asset.TryGetProperty("digest", out var dEl))
                        {
                            var dig = dEl.GetString() ?? "";
                            if (dig.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
                                expectedSha256 = dig[7..].Trim().ToLowerInvariant();
                        }
                        break;
                    }
                }
                if (!string.IsNullOrEmpty(downloadUrl)) break;
            }
        }

        bool isNewer = IsNewerVersion(cleanLatest, CurrentVersion) && !string.IsNullOrEmpty(downloadUrl);

        if (isNewer && string.IsNullOrEmpty(expectedSha256) && !string.IsNullOrEmpty(sumsUrl))
        {
            try
            {
                var sumsText = await Http.GetStringAsync(sumsUrl, ct);
                expectedSha256 = ParseSha256FromSums(sumsText, chosenAsset);
            }
            catch { }
        }

        return new UpdateCheckResult(
            isNewer,
            CurrentVersion,
            string.IsNullOrEmpty(cleanLatest) ? CurrentVersion : cleanLatest,
            chosenAsset,
            downloadUrl,
            sizeBytes,
            expectedSha256,
            body,
            htmlUrl
        );
    }

    public static bool IsNewerVersion(string candidate, string current)
    {
        static Version? ParseVer(string s)
        {
            var clean = s.Trim().TrimStart('v', 'V').Split('-', '+')[0];
            return Version.TryParse(clean, out var v) ? v : null;
        }
        var vCand = ParseVer(candidate);
        var vCurr = ParseVer(current);
        if (vCand is null || vCurr is null) return false;
        return vCand > vCurr;
    }

    public static string? ParseSha256FromSums(string sumsContent, string fileName)
    {
        foreach (var rawLine in sumsContent.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (!rawLine.Contains(fileName, StringComparison.OrdinalIgnoreCase)) continue;
            var tok = rawLine.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
            if (tok is { Length: 64 } && tok.All(Uri.IsHexDigit))
                return tok.ToLowerInvariant();
        }
        return null;
    }

    // MARK: 3. Download, Verify SHA-256 & Apply Silent Update

    public static async Task DownloadAndApplyUpdateAsync(
        UpdateCheckResult update,
        IProgress<string>? progress = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrEmpty(update.DownloadUrl))
            throw new InvalidOperationException(L.S("未找到适用于当前架构的更新安装包。", "No update package found for the current architecture."));

        var workDir = Path.Combine(Path.GetTempPath(), $"ShorePrismUpdate_{Guid.NewGuid():N}");
        Directory.CreateDirectory(workDir);
        var pkgPath = Path.Combine(workDir, update.AssetName);

        using var dlClient = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        dlClient.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("ShorePrism-Windows", CurrentVersion));

        progress?.Report(L.S($"正在下载 v{update.LatestVersion} 安装包...", $"Downloading v{update.LatestVersion} installer..."));
        using (var resp = await dlClient.GetAsync(update.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, ct))
        {
            resp.EnsureSuccessStatusCode();
            long total = resp.Content.Headers.ContentLength ?? update.SizeBytes;
            await using var netStream = await resp.Content.ReadAsStreamAsync(ct);
            await using var outFs = File.Create(pkgPath);

            var buffer = new byte[128 * 1024];
            long received = 0;
            int read;
            var lastReport = Stopwatch.StartNew();

            while ((read = await netStream.ReadAsync(buffer, ct)) > 0)
            {
                await outFs.WriteAsync(buffer.AsMemory(0, read), ct);
                received += read;
                if (lastReport.ElapsedMilliseconds >= 180)
                {
                    if (total > 0)
                        progress?.Report(L.S(
                            $"正在下载 v{update.LatestVersion}：{received / 1048576.0:F1} / {total / 1048576.0:F1} MB ({received * 100 / total}%)",
                            $"Downloading v{update.LatestVersion}: {received / 1048576.0:F1} / {total / 1048576.0:F1} MB ({received * 100 / total}%)"));
                    else
                        progress?.Report(L.S(
                            $"正在下载 v{update.LatestVersion}：{received / 1048576.0:F1} MB...",
                            $"Downloading v{update.LatestVersion}: {received / 1048576.0:F1} MB..."));
                    lastReport.Restart();
                }
            }
        }

        // Mandatory SHA-256 verification when digest is available
        if (!string.IsNullOrEmpty(update.ExpectedSha256))
        {
            progress?.Report(L.S("正在校验安装包 SHA-256 完整性...", "Verifying installer SHA-256 integrity..."));
            string actualHash = await Task.Run(() =>
            {
                using var fs = File.OpenRead(pkgPath);
                return Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
            }, ct);

            if (!string.Equals(actualHash, update.ExpectedSha256, StringComparison.OrdinalIgnoreCase))
            {
                try { Directory.Delete(workDir, true); } catch { }
                throw new InvalidDataException(L.S(
                    $"安装包 SHA-256 校验未通过（预期 {update.ExpectedSha256[..12]}…，实际 {actualHash[..12]}…），已中止更新。",
                    $"SHA-256 verification failed (expected {update.ExpectedSha256[..12]}…, actual {actualHash[..12]}…). Update aborted."));
            }
        }

        var appDir = AppContext.BaseDirectory.TrimEnd('\\', '/');
        int currentPid = Environment.ProcessId;
        bool needsElevation = NeedsElevationForDirectory(appDir);

        // Path A: Native Setup.exe silent in-place upgrade
        if (pkgPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            progress?.Report(L.S("正在启动静默升级并重启应用...", "Starting silent upgrade and restarting app..."));
            var psi = new ProcessStartInfo(pkgPath)
            {
                Arguments = $"/SILENT /WAITPID={currentPid} /DIR=\"{appDir}\" /RESTART",
                UseShellExecute = true
            };
            if (needsElevation) psi.Verb = "runas";
            Process.Start(psi);
            Application.Current.Exit();
            return;
        }

        // Path B: Portable ZIP fallback
        progress?.Report(L.S("正在解包准备热更新...", "Extracting update package..."));
        var extractDir = Path.Combine(workDir, "staged");
        await Task.Run(() => ZipFile.ExtractToDirectory(pkgPath, extractDir, overwriteFiles: true), ct);

        string payloadDir = extractDir;
        if (!File.Exists(Path.Combine(payloadDir, "ShorePrism.exe")))
        {
            var subDirs = Directory.GetDirectories(extractDir);
            if (subDirs.Length == 1 && File.Exists(Path.Combine(subDirs[0], "ShorePrism.exe")))
                payloadDir = subDirs[0];
        }
        if (!File.Exists(Path.Combine(payloadDir, "ShorePrism.exe")))
        {
            try { Directory.Delete(workDir, true); } catch { }
            throw new InvalidDataException(L.S("更新包结构异常，未找到 ShorePrism.exe。", "Invalid update package: ShorePrism.exe not found."));
        }

        var scriptPath = Path.Combine(workDir, "apply-update.ps1");
        string psScript = $$"""
            $ErrorActionPreference = 'SilentlyContinue'
            Wait-Process -Id {{currentPid}} -Timeout 25
            Start-Sleep -Milliseconds 500
            $src = '{{payloadDir.Replace("'", "''")}}'
            $dst = '{{appDir.Replace("'", "''")}}'
            for ($attempt = 1; $attempt -le 4; $attempt++) {
                Copy-Item "$src\*" $dst -Recurse -Force
                if ($?) { break }
                Start-Sleep -Milliseconds 600
            }
            $uninst = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism'
            if (Test-Path $uninst) {
                Set-ItemProperty -Path $uninst -Name 'DisplayVersion' -Value '{{update.LatestVersion.Replace("'", "''")}}'
            }
            Start-Process -FilePath "$dst\ShorePrism.exe"
            Start-Sleep -Seconds 2
            Remove-Item '{{workDir.Replace("'", "''")}}' -Recurse -Force
            """;

        await File.WriteAllTextAsync(scriptPath, psScript, new UTF8Encoding(true), ct);

        var psPsi = new ProcessStartInfo("powershell.exe")
        {
            Arguments = $"-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"{scriptPath}\"",
            UseShellExecute = needsElevation,
            CreateNoWindow = !needsElevation
        };
        if (needsElevation) psPsi.Verb = "runas";

        Process.Start(psPsi);
        Application.Current.Exit();
    }

    private static bool NeedsElevationForDirectory(string dir)
    {
        var progFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        if (!dir.StartsWith(progFiles, StringComparison.OrdinalIgnoreCase)) return false;
        using var identity = WindowsIdentity.GetCurrent();
        var principal = new WindowsPrincipal(identity);
        return !principal.IsInRole(WindowsBuiltInRole.Administrator);
    }
}

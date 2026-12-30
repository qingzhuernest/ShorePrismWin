using ShorePrismApp.Services;

namespace ShorePrismApp.ViewModels;

public enum UniversalViewMode
{
    Rendered,
    Source,
    Binary
}

public sealed class OpenTabViewModel
{
    public Guid Id { get; } = Guid.NewGuid();
    public string FilePath { get; }
    public FileInspectionResult Inspection { get; private set; }
    public string ActiveRoute { get; private set; }
    public UniversalViewMode ViewMode { get; private set; }
    public bool ForceRawSource { get; private set; }
    public string? AutoFallbackNotice { get; private set; }
    private readonly HashSet<string> _failedRoutes = new(StringComparer.OrdinalIgnoreCase);

    public OpenTabViewModel(string filePath)
    {
        FilePath = filePath;
        Inspection = SwiftCoreBridge.InspectFile(filePath) ?? new FileInspectionResult(
            filePath,
            System.IO.Path.GetFileName(filePath),
            System.IO.Path.GetExtension(filePath).TrimStart('.').ToLowerInvariant(),
            0, "0 B", "Unknown", "application/octet-stream", "",
            "hexFallback", ["hexFallback"], true, false, false
        );
        ActiveRoute = Inspection.RecommendedRoute;
        ViewMode = ActiveRoute == "hexFallback" ? UniversalViewMode.Binary : UniversalViewMode.Rendered;
    }

    public string Title => string.IsNullOrEmpty(Inspection.FileName) ? FilePath : Inspection.FileName;

    public string RouteBadge => ActiveRoute switch
    {
        "svg" => "SVG",
        "image" => "IMAGE",
        "pdf" => "PDF",
        "office" => "OFFICE",
        "epub" => "EPUB",
        "email" => "EMAIL",
        "html" => "HTML",
        "media" => "MEDIA",
        "archive" => "ARCHIVE",
        "package" => "FOLDER",
        "structuredText" => "TEXT",
        "webSandbox" => "SANDBOX",
        "hexFallback" => "HEX",
        _ => ActiveRoute.ToUpperInvariant()
    };

    public void SetUniversalMode(UniversalViewMode mode)
    {
        _failedRoutes.Clear();
        AutoFallbackNotice = null;
        ViewMode = mode;

        switch (mode)
        {
            case UniversalViewMode.Rendered:
                ForceRawSource = false;
                ActiveRoute = Inspection.RecommendedRoute;
                break;

            case UniversalViewMode.Source:
                ForceRawSource = true;
                if (Inspection.IsDirectoryPackage)
                {
                    ActiveRoute = "package";
                }
                else if (Inspection.IsZipContainer && Inspection.RecommendedRoute != "structuredText")
                {
                    ActiveRoute = "archive";
                }
                else
                {
                    ActiveRoute = "structuredText";
                }
                break;

            case UniversalViewMode.Binary:
                ForceRawSource = false;
                ActiveRoute = Inspection.IsDirectoryPackage ? "package" : "hexFallback";
                break;
        }
    }

    public void SwitchRoute(string route, bool forceRaw = false)
    {
        AutoFallbackNotice = null;
        ActiveRoute = route;
        ForceRawSource = forceRaw;
        ViewMode = route switch
        {
            "hexFallback" => UniversalViewMode.Binary,
            "structuredText" when forceRaw => UniversalViewMode.Source,
            _ => UniversalViewMode.Rendered
        };
    }

    public bool TriggerAutoFallback(string failedRoute, string? reason = null)
    {
        if (!string.Equals(ActiveRoute, failedRoute, StringComparison.OrdinalIgnoreCase))
            return false;

        _failedRoutes.Add(failedRoute);
        string[] chain = Inspection.IsDirectoryPackage
            ? ["package"]
            : ["webSandbox", "hexFallback"];

        var next = chain.FirstOrDefault(r => !_failedRoutes.Contains(r));
        if (next is null) return false;

        ActiveRoute = next;
        ForceRawSource = false;
        if (next == "hexFallback") ViewMode = UniversalViewMode.Binary;

        AutoFallbackNotice = string.IsNullOrWhiteSpace(reason)
            ? L.S($"{failedRoute} 无法解析，已自动回退至 {next}", $"{failedRoute} could not render; switched automatically to {next}")
            : L.S($"{failedRoute} 无法解析（{reason}），已自动回退至 {next}", $"{failedRoute} could not render ({reason}); switched automatically to {next}");
        return true;
    }

    public void RefreshFromDisk()
    {
        _failedRoutes.Clear();
        AutoFallbackNotice = null;
        var updated = SwiftCoreBridge.InspectFile(FilePath);
        if (updated is not null)
        {
            Inspection = updated;
        }
    }
}

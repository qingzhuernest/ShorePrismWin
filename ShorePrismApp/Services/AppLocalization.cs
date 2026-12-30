using System.Globalization;
using ShorePrismApp.Services;

namespace ShorePrismApp.Services;

/// <summary>
/// Centralized bilingual localization (Auto System Follow / 简体中文 / English) synchronized with SwiftCore L10n.
/// </summary>
public static class L
{
    public static string Mode { get; private set; } = "auto";
    public static bool IsChinese { get; private set; } = true;
    public static event Action? LanguageChanged;

    public static void Initialize(string? savedMode)
    {
        SetMode(savedMode ?? "auto", notify: false);
    }

    public static void SetMode(string mode, bool notify = true)
    {
        Mode = mode is "zh" or "en" ? mode : "auto";
        IsChinese = Mode switch
        {
            "zh" => true,
            "en" => false,
            _ => CultureInfo.CurrentUICulture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase)
        };

        try
        {
            SwiftCoreBridge.SetLanguage(Mode == "auto" ? (IsChinese ? "zh" : "en") : Mode);
        }
        catch { }

        if (notify) LanguageChanged?.Invoke();
    }

    public static string S(string zh, string en) => IsChinese ? zh : en;
}

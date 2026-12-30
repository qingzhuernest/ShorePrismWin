using Microsoft.UI.Xaml;
using ShorePrismApp.Services;

namespace ShorePrismApp;

public partial class App : Application
{
    public static MainWindow? MainWindowInstance { get; private set; }
    private readonly string[] _launchArgs;
    private static readonly string CrashLog = Path.Combine(Path.GetTempPath(), "shoreprism_crash.log");

    public App()
    {
        _launchArgs = Environment.GetCommandLineArgs().Skip(1).ToArray();
        UnhandledException += (_, e) => LogError("App.UnhandledException", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => LogError("AppDomain.UnhandledException", e.ExceptionObject as Exception);
        InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        SwiftCoreBridge.SetLanguage("system");
        var window = new MainWindow(_launchArgs);
        MainWindowInstance = window;
        window.Activate();
    }

    internal static void LogError(string where, Exception? ex)
    {
        try
        {
            File.AppendAllText(CrashLog, $"[{DateTime.Now:O}] {where}: {ex}\n\n");
        }
        catch { }
    }
}

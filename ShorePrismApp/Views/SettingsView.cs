using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Windows 11 Fluent Settings page: Theme switcher, Bilingual Language switcher (Auto/中文/English),
/// native GitHub Releases Auto-Updater, keyboard shortcuts, and about.
/// </summary>
public sealed class SettingsView : Grid
{
    private readonly Action<ElementTheme> _onThemeChanged;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");
    private readonly ScrollViewer _scrollViewer = new() { Padding = new Thickness(28, 20, 28, 32) };
    private InfoBar _updateInfoBar = new() { IsOpen = false };
    private Button _checkUpdateBtn = new();
    private Button _applyUpdateBtn = new() { Visibility = Visibility.Collapsed };
    private ElementTheme _currentTheme;
    private UpdateCheckResult? _pendingUpdate;

    public SettingsView(ElementTheme currentTheme, Action<ElementTheme> onThemeChanged)
    {
        _currentTheme = currentTheme;
        _onThemeChanged = onThemeChanged;
        Children.Add(_scrollViewer);
        Rebuild();
    }

    public void Rebuild()
    {
        _updateInfoBar = new InfoBar { IsOpen = false };
        _checkUpdateBtn = new Button { Content = L.S("检查更新", "Check for Updates") };
        _applyUpdateBtn = new Button { Content = L.S("立即下载并重启更新", "Download & Restart"), Visibility = Visibility.Collapsed };
        _scrollViewer.Content = BuildContent(_currentTheme);
        if (_pendingUpdate is not null && _pendingUpdate.HasUpdate)
        {
            SetDiscoveredUpdate(_pendingUpdate);
        }
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    public void SetDiscoveredUpdate(UpdateCheckResult update)
    {
        _pendingUpdate = update;
        _applyUpdateBtn.Content = L.S($"更新至 v{update.LatestVersion} 并重启", $"Update to v{update.LatestVersion} & Restart");
        _applyUpdateBtn.Visibility = update.HasUpdate ? Visibility.Visible : Visibility.Collapsed;
        if (update.HasUpdate)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Informational;
            _updateInfoBar.Title = L.S($"发现新版本 v{update.LatestVersion}", $"New Version Available: v{update.LatestVersion}");
            _updateInfoBar.Message = string.IsNullOrWhiteSpace(update.ReleaseNotes)
                ? $"{update.AssetName} ({update.SizeBytes / 1048576.0:F1} MB)"
                : update.ReleaseNotes.Split('\n').FirstOrDefault(l => !string.IsNullOrWhiteSpace(l) && !l.StartsWith('#'))?.Trim() ?? update.AssetName;
            _updateInfoBar.IsOpen = true;
        }
    }

    private UIElement BuildContent(ElementTheme currentTheme)
    {
        var prefs = AutoUpdateService.LoadPreferences();
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var root = new StackPanel { Spacing = 18, MaxWidth = 760, HorizontalAlignment = HorizontalAlignment.Left };

        root.Children.Add(new TextBlock { Text = L.S("设置", "Settings"), FontSize = 22, FontWeight = FontWeights.SemiBold });

        // 1. Appearance & Language Card
        var appStack = new StackPanel { Spacing = 14 };

        var themeCombo = new ComboBox { Width = 190 };
        themeCombo.Items.Add(L.S("跟随系统", "Follow System"));
        themeCombo.Items.Add(L.S("浅色", "Light"));
        themeCombo.Items.Add(L.S("深色", "Dark"));
        themeCombo.SelectedIndex = currentTheme switch
        {
            ElementTheme.Light => 1,
            ElementTheme.Dark => 2,
            _ => 0
        };
        themeCombo.SelectionChanged += (_, _) =>
        {
            var next = themeCombo.SelectedIndex switch
            {
                1 => ElementTheme.Light,
                2 => ElementTheme.Dark,
                _ => ElementTheme.Default
            };
            _currentTheme = next;
            var cur = AutoUpdateService.LoadPreferences();
            AutoUpdateService.SavePreferences(cur with { Theme = AutoUpdateService.SerializeTheme(next) });
            _onThemeChanged(next);
        };

        appStack.Children.Add(MakeSettingRow(
            L.S("应用主题", "App Theme"),
            L.S("选择浅色、深色或跟随 Windows 系统设置", "Choose Light, Dark, or follow Windows system theme"),
            themeCombo,
            secondary));

        appStack.Children.Add(new Border { Height = 1, Background = ThemeBrush("DividerStrokeColorDefaultBrush") });

        var langCombo = new ComboBox { Width = 190 };
        langCombo.Items.Add(L.S("跟随系统 (Auto)", "Follow System (Auto)"));
        langCombo.Items.Add("简体中文");
        langCombo.Items.Add("English");
        langCombo.SelectedIndex = L.Mode switch
        {
            "zh" => 1,
            "en" => 2,
            _ => 0
        };
        langCombo.SelectionChanged += (_, _) =>
        {
            var nextMode = langCombo.SelectedIndex switch
            {
                1 => "zh",
                2 => "en",
                _ => "auto"
            };
            if (nextMode == L.Mode) return;
            var cur = AutoUpdateService.LoadPreferences();
            AutoUpdateService.SavePreferences(cur with { Language = nextMode });
            L.SetMode(nextMode, notify: true);
        };

        appStack.Children.Add(MakeSettingRow(
            L.S("界面语言", "Display Language"),
            L.S("实时切换界面与解析引擎语言，无需重启应用", "Switch interface and parser language immediately without restarting"),
            langCombo,
            secondary));

        root.Children.Add(MakeCard(appStack));

        // 2. Auto-Update Card
        var updateStack = new StackPanel { Spacing = 12 };
        var autoToggle = new ToggleSwitch
        {
            OnContent = L.S("启动时检查", "Check on startup"),
            OffContent = L.S("仅手动检查", "Manual only"),
            IsOn = prefs.AutoCheckUpdates
        };
        autoToggle.Toggled += (_, _) =>
        {
            var cur = AutoUpdateService.LoadPreferences();
            AutoUpdateService.SavePreferences(cur with { AutoCheckUpdates = autoToggle.IsOn });
        };

        updateStack.Children.Add(MakeSettingRow(
            L.S("版本与自动更新", "Version & Auto-Update"),
            L.S($"当前版本 v{AutoUpdateService.CurrentVersion} · 自动匹配系统架构并校验 SHA-256 完整性", $"Current v{AutoUpdateService.CurrentVersion} · Architecture-matched with SHA-256 verification"),
            autoToggle,
            secondary));

        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        _checkUpdateBtn.Click += (_, _) => _ = RunCheckUpdateAsync();
        _applyUpdateBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _applyUpdateBtn.Click += (_, _) => _ = RunApplyUpdateAsync();
        btnRow.Children.Add(_checkUpdateBtn);
        btnRow.Children.Add(_applyUpdateBtn);
        updateStack.Children.Add(btnRow);
        updateStack.Children.Add(_updateInfoBar);
        root.Children.Add(MakeCard(updateStack));

        // 3. Shortcuts Reference Card
        var scStack = new StackPanel { Spacing = 8 };
        scStack.Children.Add(new TextBlock { Text = L.S("快捷键速查", "Keyboard Shortcuts"), FontWeight = FontWeights.SemiBold, FontSize = 14 });
        var shortcuts = new (string Key, string Desc)[]
        {
            ("Ctrl + O", L.S("打开文件", "Open File")),
            ("Ctrl + Shift + O", L.S("打开文件夹", "Open Folder")),
            ("Ctrl + L", L.S("按路径打开", "Open Path")),
            ("Ctrl + V", L.S("直接打开剪贴板中的图片、文本、JSON/CSV 或文件", "Open image, text, JSON/CSV, or files from clipboard")),
            ("Ctrl + F", L.S("在当前 PDF / 文本 / 表格 / 归档 / Hex 中查找", "Find in current PDF / code / table / archive / hex")),
            ("Ctrl + W", L.S("关闭当前标签", "Close current tab")),
            ("Ctrl + 1", L.S("切换到预览视图", "Switch to Preview view")),
            ("Ctrl + 2", L.S("切换到源码 / 包结构视图", "Switch to Source / Package view")),
            ("Ctrl + 3", L.S("切换到十六进制与反汇编视图", "Switch to Hex & Disassembly view")),
            ("Ctrl + Alt + I", L.S("显示或隐藏右侧文件信息面板", "Toggle file Inspector drawer")),
            ("F5", L.S("重新加载当前文件", "Reload current file"))
        };

        foreach (var (k, d) in shortcuts)
        {
            var g = new Grid { Padding = new Thickness(0, 2, 0, 2) };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(160) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var kt = new TextBlock { Text = k, FontFamily = _monoFont, FontSize = 12, Foreground = secondary };
            var dt = new TextBlock { Text = d, FontSize = 12.5 };
            Grid.SetColumn(kt, 0);
            Grid.SetColumn(dt, 1);
            g.Children.Add(kt);
            g.Children.Add(dt);
            scStack.Children.Add(g);
        }
        root.Children.Add(MakeCard(scStack));

        // 4. About Card
        var aboutStack = new StackPanel { Spacing = 6 };
        aboutStack.Children.Add(new TextBlock { Text = L.S("关于 ShorePrism", "About ShorePrism"), FontWeight = FontWeights.SemiBold, FontSize = 14 });
        aboutStack.Children.Add(new TextBlock
        {
            Text = L.S(
                $"版本 {AutoUpdateService.CurrentVersion} · 本地全格式文件查看与工具箱。所有文件解析、PDF 转换、压缩解压、流式加密与哈希校验均在本机完成，不上传任何文件内容。",
                $"Version {AutoUpdateService.CurrentVersion} · Offline universal file viewer and desktop toolkit. All parsing, PDF conversion, archiving, streaming encryption, and checksums run locally without uploading any data."),
            FontSize = 12.5,
            Foreground = secondary,
            TextWrapping = TextWrapping.Wrap
        });
        root.Children.Add(MakeCard(aboutStack));

        return root;
    }

    private static Grid MakeSettingRow(string title, string subtitle, FrameworkElement control, Brush secondary)
    {
        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(new StackPanel
        {
            Spacing = 2,
            VerticalAlignment = VerticalAlignment.Center,
            Children =
            {
                new TextBlock { Text = title, FontWeight = FontWeights.SemiBold },
                new TextBlock { Text = subtitle, FontSize = 12, Foreground = secondary, TextWrapping = TextWrapping.Wrap }
            }
        });
        Grid.SetColumn(control, 1);
        row.Children.Add(control);
        return row;
    }

    private async Task RunCheckUpdateAsync()
    {
        _checkUpdateBtn.IsEnabled = false;
        _updateInfoBar.Severity = InfoBarSeverity.Informational;
        _updateInfoBar.Title = L.S("正在检查更新", "Checking for Updates");
        _updateInfoBar.Message = L.S("正在连接 GitHub Releases 获取最新版本信息...", "Connecting to GitHub Releases...");
        _updateInfoBar.IsOpen = true;

        try
        {
            var res = await AutoUpdateService.CheckForUpdateAsync();
            if (res.HasUpdate)
            {
                SetDiscoveredUpdate(res);
            }
            else
            {
                _pendingUpdate = null;
                _applyUpdateBtn.Visibility = Visibility.Collapsed;
                _updateInfoBar.Severity = InfoBarSeverity.Success;
                _updateInfoBar.Title = L.S("已是最新版本", "Up to Date");
                _updateInfoBar.Message = L.S($"当前运行的 v{AutoUpdateService.CurrentVersion} 已是最新发布版本。", $"You are running the latest release (v{AutoUpdateService.CurrentVersion}).");
                _updateInfoBar.IsOpen = true;
            }
        }
        catch (Exception ex)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Warning;
            _updateInfoBar.Title = L.S("无法检查更新", "Update Check Failed");
            _updateInfoBar.Message = L.S($"请检查网络连接后重试（{ex.Message}）。", $"Please check your network connection ({ex.Message}).");
            _updateInfoBar.IsOpen = true;
        }
        finally
        {
            _checkUpdateBtn.IsEnabled = true;
        }
    }

    private async Task RunApplyUpdateAsync()
    {
        if (_pendingUpdate is null) return;
        _checkUpdateBtn.IsEnabled = false;
        _applyUpdateBtn.IsEnabled = false;
        _updateInfoBar.Severity = InfoBarSeverity.Informational;
        _updateInfoBar.Title = L.S("正在更新", "Updating");
        _updateInfoBar.IsOpen = true;

        try
        {
            var prog = new Progress<string>(msg => _updateInfoBar.Message = msg);
            await AutoUpdateService.DownloadAndApplyUpdateAsync(_pendingUpdate, prog);
        }
        catch (Exception ex)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Error;
            _updateInfoBar.Title = L.S("更新失败", "Update Failed");
            _updateInfoBar.Message = ex.Message;
            _checkUpdateBtn.IsEnabled = true;
            _applyUpdateBtn.IsEnabled = true;
        }
    }

    private static Border MakeCard(UIElement child) => new()
    {
        CornerRadius = new CornerRadius(8),
        Padding = new Thickness(16),
        BorderThickness = new Thickness(1),
        BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
        Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
        Child = child
    };
}

using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Windows 11 Fluent Settings page: Theme switcher, native GitHub Releases Auto-Updater, keyboard shortcuts, and about.
/// </summary>
public sealed class SettingsView : Grid
{
    private readonly Action<ElementTheme> _onThemeChanged;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");
    private readonly InfoBar _updateInfoBar = new() { IsOpen = false };
    private readonly Button _checkUpdateBtn = new() { Content = "检查更新" };
    private readonly Button _applyUpdateBtn = new() { Content = "立即下载并重启更新", Visibility = Visibility.Collapsed };
    private UpdateCheckResult? _pendingUpdate;

    public SettingsView(ElementTheme currentTheme, Action<ElementTheme> onThemeChanged)
    {
        _onThemeChanged = onThemeChanged;
        Children.Add(new ScrollViewer
        {
            Padding = new Thickness(28, 20, 28, 32),
            Content = BuildContent(currentTheme)
        });
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    public void SetDiscoveredUpdate(UpdateCheckResult update)
    {
        _pendingUpdate = update;
        _applyUpdateBtn.Content = $"更新至 v{update.LatestVersion} 并重启";
        _applyUpdateBtn.Visibility = update.HasUpdate ? Visibility.Visible : Visibility.Collapsed;
        if (update.HasUpdate)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Informational;
            _updateInfoBar.Title = $"发现新版本 v{update.LatestVersion}";
            _updateInfoBar.Message = string.IsNullOrWhiteSpace(update.ReleaseNotes)
                ? $"安装包：{update.AssetName} ({update.SizeBytes / 1048576.0:F1} MB)"
                : update.ReleaseNotes.Split('\n').FirstOrDefault(l => !string.IsNullOrWhiteSpace(l) && !l.StartsWith('#'))?.Trim() ?? update.AssetName;
            _updateInfoBar.IsOpen = true;
        }
    }

    private UIElement BuildContent(ElementTheme currentTheme)
    {
        var prefs = AutoUpdateService.LoadPreferences();
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var root = new StackPanel { Spacing = 18, MaxWidth = 760, HorizontalAlignment = HorizontalAlignment.Left };

        root.Children.Add(new TextBlock { Text = "设置", FontSize = 22, FontWeight = FontWeights.SemiBold });

        // 1. Appearance Card
        var themeCombo = new ComboBox { Width = 180 };
        themeCombo.Items.Add("跟随系统");
        themeCombo.Items.Add("浅色");
        themeCombo.Items.Add("深色");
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
            var cur = AutoUpdateService.LoadPreferences();
            AutoUpdateService.SavePreferences(cur with { Theme = AutoUpdateService.SerializeTheme(next) });
            _onThemeChanged(next);
        };

        var appearanceRow = new Grid();
        appearanceRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        appearanceRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        appearanceRow.Children.Add(new StackPanel
        {
            Spacing = 2,
            VerticalAlignment = VerticalAlignment.Center,
            Children =
            {
                new TextBlock { Text = "应用主题", FontWeight = FontWeights.SemiBold },
                new TextBlock { Text = "选择浅色、深色或跟随 Windows 系统设置", FontSize = 12, Foreground = secondary }
            }
        });
        Grid.SetColumn(themeCombo, 1);
        appearanceRow.Children.Add(themeCombo);
        root.Children.Add(MakeCard(appearanceRow));

        // 2. Auto-Update Card
        var updateStack = new StackPanel { Spacing = 12 };
        var autoCheckRow = new Grid();
        autoCheckRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        autoCheckRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        autoCheckRow.Children.Add(new StackPanel
        {
            Spacing = 2,
            VerticalAlignment = VerticalAlignment.Center,
            Children =
            {
                new TextBlock { Text = "版本与自动更新", FontWeight = FontWeights.SemiBold },
                new TextBlock { Text = $"当前版本 v{AutoUpdateService.CurrentVersion} · 自动匹配当前系统架构并校验 SHA-256 完整性", FontSize = 12, Foreground = secondary }
            }
        });

        var autoToggle = new ToggleSwitch
        {
            OnContent = "启动时检查",
            OffContent = "仅手动检查",
            IsOn = prefs.AutoCheckUpdates
        };
        autoToggle.Toggled += (_, _) =>
        {
            var cur = AutoUpdateService.LoadPreferences();
            AutoUpdateService.SavePreferences(cur with { AutoCheckUpdates = autoToggle.IsOn });
        };
        Grid.SetColumn(autoToggle, 1);
        autoCheckRow.Children.Add(autoToggle);
        updateStack.Children.Add(autoCheckRow);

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
        scStack.Children.Add(new TextBlock { Text = "快捷键速查", FontWeight = FontWeights.SemiBold, FontSize = 14 });
        var shortcuts = new (string Key, string Desc)[]
        {
            ("Ctrl + O", "打开文件"),
            ("Ctrl + Shift + O", "打开文件夹"),
            ("Ctrl + L", "按路径打开"),
            ("Ctrl + V", "直接打开剪贴板中的图片、文本、JSON/CSV 或文件"),
            ("Ctrl + F", "在当前 PDF / 文本 / 表格 / 归档 / Hex 中查找"),
            ("Ctrl + W", "关闭当前标签"),
            ("Ctrl + 1", "切换到预览视图"),
            ("Ctrl + 2", "切换到源码 / 包结构视图"),
            ("Ctrl + 3", "切换到十六进制与反汇编视图"),
            ("Ctrl + Alt + I", "显示或隐藏右侧文件信息面板"),
            ("F5", "重新加载当前文件")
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
        aboutStack.Children.Add(new TextBlock { Text = "关于 ShorePrism", FontWeight = FontWeights.SemiBold, FontSize = 14 });
        aboutStack.Children.Add(new TextBlock
        {
            Text = $"版本 {AutoUpdateService.CurrentVersion} · 本地全格式文件查看与工具箱。所有文件解析、PDF 转换、压缩解压、流式加密与哈希校验均在本机完成，不上传任何文件内容。",
            FontSize = 12.5,
            Foreground = secondary,
            TextWrapping = TextWrapping.Wrap
        });
        root.Children.Add(MakeCard(aboutStack));

        return root;
    }

    private async Task RunCheckUpdateAsync()
    {
        _checkUpdateBtn.IsEnabled = false;
        _updateInfoBar.Severity = InfoBarSeverity.Informational;
        _updateInfoBar.Title = "正在检查更新";
        _updateInfoBar.Message = "正在连接 GitHub Releases 获取最新版本信息...";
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
                _updateInfoBar.Title = "已是最新版本";
                _updateInfoBar.Message = $"当前运行的 v{AutoUpdateService.CurrentVersion} 已是最新发布版本。";
                _updateInfoBar.IsOpen = true;
            }
        }
        catch (Exception ex)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Warning;
            _updateInfoBar.Title = "无法检查更新";
            _updateInfoBar.Message = $"请检查网络连接后重试（{ex.Message}）。";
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
        _updateInfoBar.Title = "正在更新";
        _updateInfoBar.IsOpen = true;

        try
        {
            var prog = new Progress<string>(msg => _updateInfoBar.Message = msg);
            await AutoUpdateService.DownloadAndApplyUpdateAsync(_pendingUpdate, prog);
        }
        catch (Exception ex)
        {
            _updateInfoBar.Severity = InfoBarSeverity.Error;
            _updateInfoBar.Title = "更新失败";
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

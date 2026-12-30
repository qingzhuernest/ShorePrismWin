using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;
using ShorePrismApp.ViewModels;
using ShorePrismApp.Views;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Streams;
using Windows.System;
using WinRT.Interop;

namespace ShorePrismApp;

public sealed partial class MainWindow : Window
{
    private readonly Dictionary<TabViewItem, OpenTabViewModel> _tabMap = new();
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");
    private readonly ToolsView _toolsView;
    private readonly SettingsView _settingsView;

    public MainWindow(string[] launchArgs)
    {
        InitializeComponent();

        try
        {
            if (Microsoft.UI.Composition.SystemBackdrops.MicaController.IsSupported())
            {
                SystemBackdrop = new MicaBackdrop();
            }
        }
        catch { }

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        try
        {
            var icoPath = Path.Combine(AppContext.BaseDirectory, "Assets", "ShorePrism.ico");
            if (File.Exists(icoPath))
            {
                AppWindow.SetIcon(icoPath);
            }
        }
        catch { }

        var savedPrefs = AutoUpdateService.LoadPreferences();
        L.Initialize(savedPrefs.Language);
        RootGrid.RequestedTheme = AutoUpdateService.ParseTheme(savedPrefs.Theme);

        _toolsView = new ToolsView(() => WindowNative.GetWindowHandle(this), OpenPath);
        ToolsPageHost.Children.Add(_toolsView);

        _settingsView = new SettingsView(RootGrid.RequestedTheme, theme =>
        {
            RootGrid.RequestedTheme = theme;
        });
        SettingsPageHost.Children.Add(_settingsView);

        L.LanguageChanged += OnLanguageChanged;
        ApplyLocalization();

        SetupKeyboardAccelerators();
        RefreshRecentList();
        NavView.SelectedItem = NavHomeItem;

        if (savedPrefs.AutoCheckUpdates)
        {
            _ = CheckUpdateSilentlyOnStartupAsync();
        }

        foreach (var arg in launchArgs)
        {
            if (File.Exists(arg) || Directory.Exists(arg))
            {
                OpenPath(arg);
            }
        }
    }

    private void SetupKeyboardAccelerators()
    {
        void Bind(VirtualKey key, VirtualKeyModifiers mods, Action action)
        {
            var acc = new KeyboardAccelerator { Key = key, Modifiers = mods };
            acc.Invoked += (_, args) =>
            {
                args.Handled = true;
                action();
            };
            RootGrid.KeyboardAccelerators.Add(acc);
        }

        Bind(VirtualKey.O, VirtualKeyModifiers.Control, OpenFileDialogAndLoad);
        Bind(VirtualKey.O, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, OpenFolderDialogAndLoad);
        Bind(VirtualKey.L, VirtualKeyModifiers.Control, () => _ = ShowOpenPathDialogAsync());
        var pasteAcc = new KeyboardAccelerator { Key = VirtualKey.V, Modifiers = VirtualKeyModifiers.Control };
        pasteAcc.Invoked += (s, args) =>
        {
            var focused = RootGrid.XamlRoot is not null ? FocusManager.GetFocusedElement(RootGrid.XamlRoot) : null;
            if (focused is TextBox or PasswordBox or RichEditBox)
            {
                args.Handled = false;
                return;
            }
            if (focused is DependencyObject dep && FindAncestorTextInput(dep))
            {
                args.Handled = false;
                return;
            }
            args.Handled = true;
            _ = PasteFromClipboardAsync();
        };
        RootGrid.KeyboardAccelerators.Add(pasteAcc);
        Bind(VirtualKey.F, VirtualKeyModifiers.Control, () =>
        {
            if (CurrentTabItem?.Content is Grid g)
            {
                foreach (var child in g.Children)
                {
                    if (child is IFindableView findable) { findable.FocusFind(); break; }
                }
            }
        });
        Bind(VirtualKey.W, VirtualKeyModifiers.Control, () => { if (CurrentTabItem is not null) CloseTab(CurrentTabItem); });
        Bind(VirtualKey.Number1, VirtualKeyModifiers.Control, () => SwitchCurrentMode(UniversalViewMode.Rendered));
        Bind(VirtualKey.Number2, VirtualKeyModifiers.Control, () => SwitchCurrentMode(UniversalViewMode.Source));
        Bind(VirtualKey.Number3, VirtualKeyModifiers.Control, () => SwitchCurrentMode(UniversalViewMode.Binary));
        Bind(VirtualKey.I, VirtualKeyModifiers.Control | VirtualKeyModifiers.Menu, () => { if (CurrentTab is not null) ToggleInspector(); });
        Bind(VirtualKey.W, VirtualKeyModifiers.Control | VirtualKeyModifiers.Menu, () =>
        {
            if (CurrentTabItem is not null && CurrentTab is not null && CurrentTab.Inspection.AvailableRoutes.Contains("webSandbox"))
            {
                CurrentTab.SwitchRoute(CurrentTab.ActiveRoute == "webSandbox" ? CurrentTab.Inspection.RecommendedRoute : "webSandbox");
                RenderTabContent(CurrentTabItem, CurrentTab);
            }
        });
        Bind(VirtualKey.F5, VirtualKeyModifiers.None, () =>
        {
            if (CurrentTabItem is not null && CurrentTab is not null)
            {
                CurrentTab.RefreshFromDisk();
                RenderTabContent(CurrentTabItem, CurrentTab);
            }
        });
    }

    private TabViewItem? CurrentTabItem => MainTabView.SelectedItem as TabViewItem;
    private OpenTabViewModel? CurrentTab => CurrentTabItem is not null && _tabMap.TryGetValue(CurrentTabItem, out var vm) ? vm : null;

    private void QuickLangMenuBtn_Click(object sender, RoutedEventArgs e)
    {
        var nextMode = L.IsChinese ? "en" : "zh";
        var cur = AutoUpdateService.LoadPreferences();
        AutoUpdateService.SavePreferences(cur with { Language = nextMode });
        L.SetMode(nextMode, notify: true);
    }

    private void OnLanguageChanged()
    {
        ApplyLocalization();
        _settingsView.Rebuild();
        _toolsView.Rebuild();
        foreach (var kv in _tabMap)
        {
            kv.Value.RefreshFromDisk();
            kv.Key.ContextFlyout = BuildTabContextFlyout(kv.Value);
        }
        if (CurrentTabItem is not null && CurrentTab is not null)
        {
            RenderTabContent(CurrentTabItem, CurrentTab);
        }
        else
        {
            SyncChromeForTab(null);
        }
    }

    private void ApplyLocalization()
    {
        NavHomeItem.Content = L.S("首页", "Home");
        NavViewerItem.Content = L.S("查看器", "Viewer");
        NavToolsHeader.Content = L.S("工具", "Tools");
        NavToolPdfItem.Content = L.S("PDF 转换", "PDF Tools");
        NavToolArchiveItem.Content = L.S("压缩与解压", "Archive");
        NavToolConvertItem.Content = L.S("图片与表格", "Image & Table");
        NavToolVaultItem.Content = L.S("加密保险库", "Crypto Vault");
        NavToolHashItem.Content = L.S("哈希校验", "Hash & Verify");
        NavToolDiffItem.Content = L.S("双文件对比", "File Diff");
        if (NavView.SettingsItem is NavigationViewItem si) si.Content = L.S("设置", "Settings");

        HomeSubtitleText.Text = L.S(
            "本地全格式文件查看与桌面工具箱。支持文档、表格、数据库、归档、代码、媒体及二进制离线查看，并提供 PDF 转换、表格导出、压缩解压与文件加密等本地能力。",
            "Offline universal file viewer and desktop toolkit. Inspect documents, tables, databases, archives, source code, media, and binaries locally with built-in PDF conversion, archiving, and encryption.");
        HomeQuickActionsHeader.Text = L.S("快捷操作", "Quick Actions");
        QuickOpenFileTitle.Text = L.S("打开文件", "Open File");
        QuickOpenFileDesc.Text = L.S("预览任意本地文件 (Ctrl+O)", "Preview any local file (Ctrl+O)");
        QuickOpenFolderTitle.Text = L.S("打开文件夹", "Open Folder");
        QuickOpenFolderDesc.Text = L.S("层级目录树浏览 (Ctrl+Shift+O)", "Browse directory tree (Ctrl+Shift+O)");
        QuickPdfTitle.Text = L.S("PDF 转换", "PDF Tools");
        QuickPdfDesc.Text = L.S("PDF 转表格/Word · 合并与拆分", "PDF to Excel/Word · Merge & Split");
        QuickArchiveTitle.Text = L.S("压缩与解压", "Archive");
        QuickArchiveDesc.Text = L.S("打包 ZIP 或提取常见归档", "Pack ZIP or extract archives");
        QuickConvertTitle.Text = L.S("图片与表格", "Image & Table");
        QuickConvertDesc.Text = L.S("批量图片互转 · CSV 转 Excel", "Batch images · CSV to Excel");
        QuickVaultTitle.Text = L.S("加密保险库", "Crypto Vault");
        QuickVaultDesc.Text = L.S("口令 + 密钥文件 AES-256 加密", "Passphrase + keyfile AES-256");

        HomeFormatsHeader.Text = L.S("支持格式", "Supported Formats");
        FmtDocTitle.Text = L.S("文档与电子书", "Documents & E-Books");
        FmtDocDesc.Text = L.S("PDF（原生阅读/OCR/转 Word）、DOCX/XLSX/PPTX、ODT/ODS/ODP、EPUB、EML、Markdown、HTML", "PDF (Reader/OCR/to Word), DOCX/XLSX/PPTX, ODT/ODS/ODP, EPUB, EML, Markdown, HTML");
        FmtDataTitle.Text = L.S("表格、数据库与代码", "Tables, Databases & Code");
        FmtDataDesc.Text = L.S("SQLite 3（SQL 控制台/导出 Excel）、CSV/TSV/JSONL（筛选/排序/统计）、Jupyter (.ipynb)、SVG、语法高亮源码", "SQLite 3 (SQL Console/Export Excel), CSV/TSV/JSONL, Jupyter (.ipynb), SVG, Syntax-Highlighted Code");
        FmtBinTitle.Text = L.S("归档、加密与二进制", "Archives, Vaults & Binaries");
        FmtBinDesc.Text = L.S("ZIP/ZIP64、TAR/GZ、7z、RAR、.spvault/.mvenc 加密容器、Windows PE/ELF/Mach-O/WASM 反汇编与 Hex", "ZIP/ZIP64, TAR/GZ, 7z, RAR, .spvault/.mvenc Vaults, PE/ELF/Mach-O/WASM Disassembly & Hex");
        FmtMediaTitle.Text = L.S("图像与音视频", "Images, Fonts & Media");
        FmtMediaDesc.Text = L.S("PNG、JPEG、WebP、GIF、BMP、ICO、TIFF、TTF/OTF 字体、MP4、MOV、MP3、WAV、FLAC 等", "PNG, JPEG, WebP, GIF, BMP, ICO, TIFF, TTF/OTF Fonts, MP4, MOV, MP3, WAV, FLAC");

        HomeRecentHeader.Text = L.S("最近打开", "Recent Files");
        ClearRecentBtn.Content = L.S("清除列表", "Clear");
        EmptyRecentText.Text = L.S("暂无记录。打开或拖入文件后将显示在这里。", "No recent files yet. Open or drop files here.");

        EmptyViewerTitle.Text = L.S("当前没有打开的文件", "No Open Files");
        EmptyViewerSub.Text = L.S("点击下方按钮或直接将文件拖入窗口即可查看", "Choose a file below or drag and drop into this window");
        EmptyOpenFileBtn.Content = L.S("打开文件", "Open File");
        EmptyOpenFolderBtn.Content = L.S("打开文件夹", "Open Folder");

        OpenBtnText.Text = L.S("打开", "Open");
        MenuOpenFileItem.Text = L.S("打开文件…", "Open File…");
        MenuOpenFolderItem.Text = L.S("打开文件夹…", "Open Folder…");
        MenuOpenPathItem.Text = L.S("按路径打开…", "Open Path…");
        MenuPasteOpenItem.Text = L.S("粘贴剪贴板打开", "Open from Clipboard");
        ModeRenderedBtnText.Text = L.S("预览", "Preview");
        ExitHexBtnText.Text = L.S("返回预览", "Back to Preview");
        InspectorBtnText.Text = L.S("信息", "Inspector");

        HexMenuBtn.Text = L.S("以十六进制查看", "View as Hex");
        WebSandboxBtn.Text = L.S("网页视图", "Web View");
        HashFileMenuBtn.Text = L.S("计算文件哈希", "Compute File Hash");
        DiffFileMenuBtn.Text = L.S("作为对比基准文件…", "Compare with Another File…");
        RevealBtn.Text = L.S("在资源管理器中显示", "Show in Explorer");
        CopyPathBtn.Text = L.S("复制文件路径", "Copy File Path");
        RefreshBtn.Text = L.S("重新加载", "Reload");
        QuickLangMenuBtn.Text = L.IsChinese ? "Switch to English" : "切换为简体中文";

        ToolTipService.SetToolTip(ModeRenderedBtn, L.S("预览视图 (Ctrl+1)", "Preview (Ctrl+1)"));
        ToolTipService.SetToolTip(ModeSourceBtn, L.S("源码 / 包结构 (Ctrl+2)", "Source / Package (Ctrl+2)"));
        ToolTipService.SetToolTip(ExitHexBtn, L.S("退出十六进制，返回正常视图 (Ctrl+1)", "Exit Hex View (Ctrl+1)"));
        ToolTipService.SetToolTip(InspectorToggleBtn, L.S("文件信息面板 (Ctrl+Alt+I)", "File Inspector (Ctrl+Alt+I)"));
        ToolTipService.SetToolTip(MoreActionsBtn, L.S("更多操作", "More Actions"));
    }

    private void AppTitleBar_PaneToggleRequested(TitleBar sender, object args)
    {
        NavView.IsPaneOpen = !NavView.IsPaneOpen;
    }

    private void NavigateTo(string pageTag)
    {
        bool isTool = pageTag.StartsWith("tool_", StringComparison.Ordinal);
        HomePage.Visibility = pageTag == "home" ? Visibility.Visible : Visibility.Collapsed;
        ViewerPage.Visibility = pageTag == "viewer" ? Visibility.Visible : Visibility.Collapsed;
        ToolsPageHost.Visibility = isTool ? Visibility.Visible : Visibility.Collapsed;
        SettingsPageHost.Visibility = pageTag == "settings" ? Visibility.Visible : Visibility.Collapsed;

        if (pageTag == "home") RefreshRecentList();
        else if (isTool)
        {
            int idx = pageTag switch
            {
                "tool_archive" => 1,
                "tool_convert" => 2,
                "tool_vault" => 3,
                "tool_hash" => 4,
                "tool_diff" => 5,
                _ => 0
            };
            _toolsView.SelectToolTab(idx);
        }
    }

    private void NavView_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.IsSettingsSelected)
        {
            NavigateTo("settings");
            return;
        }
        if (args.SelectedItem is NavigationViewItem item && item.Tag is string tag)
        {
            NavigateTo(tag);
        }
    }

    private void OpenToolsTab(int tabIndex, string? seedPath = null)
    {
        var navItem = tabIndex switch
        {
            1 => NavToolArchiveItem,
            2 => NavToolConvertItem,
            3 => NavToolVaultItem,
            4 => NavToolHashItem,
            5 => NavToolDiffItem,
            _ => NavToolPdfItem
        };
        NavView.SelectedItem = navItem;
        NavigateTo((string)navItem.Tag);
        _toolsView.SelectToolTab(tabIndex, seedPath);
    }

    private void UpdateTabsBadge()
    {
        int count = MainTabView.TabItems.Count;
        OpenTabsBadge.Value = count;
        OpenTabsBadge.Visibility = count > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void ShowError(string message)
    {
        GlobalInfoBar.Title = L.S("提示", "Notice");
        GlobalInfoBar.Message = message;
        GlobalInfoBar.Severity = InfoBarSeverity.Error;
        GlobalInfoBar.IsOpen = true;
    }

    private void RefreshRecentList()
    {
        var items = RecentFilesService.Load();
        RecentListView.Items.Clear();

        if (items.Count == 0)
        {
            EmptyRecentText.Visibility = Visibility.Visible;
            RecentListView.Visibility = Visibility.Collapsed;
            ClearRecentBtn.Visibility = Visibility.Collapsed;
            return;
        }

        EmptyRecentText.Visibility = Visibility.Collapsed;
        RecentListView.Visibility = Visibility.Visible;
        ClearRecentBtn.Visibility = Visibility.Visible;

        foreach (var entry in items)
        {
            var row = new Grid { Padding = new Thickness(4, 6, 4, 6), Tag = entry.Path };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(28) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var icon = new FontIcon
            {
                Glyph = entry.IsDirectory ? "\uE8B7" : "\uE8A5",
                FontSize = 15,
                VerticalAlignment = VerticalAlignment.Center
            };
            var textStack = new StackPanel { Spacing = 1 };
            textStack.Children.Add(new TextBlock
            {
                Text = entry.Name,
                FontWeight = FontWeights.Medium,
                TextTrimming = TextTrimming.CharacterEllipsis
            });
            textStack.Children.Add(new TextBlock
            {
                Text = entry.Path,
                FontSize = 11.5,
                Opacity = 0.65,
                TextTrimming = TextTrimming.CharacterEllipsis
            });

            Grid.SetColumn(icon, 0);
            Grid.SetColumn(textStack, 1);
            row.Children.Add(icon);
            row.Children.Add(textStack);

            RecentListView.Items.Add(new ListViewItem { Content = row, Tag = entry.Path });
        }
    }

    public void OpenPath(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) return;
        path = path.Trim().Trim('"');
        if (!File.Exists(path) && !Directory.Exists(path))
        {
            ShowError(L.S($"路径不存在：{path}", $"Path not found: {path}"));
            return;
        }

        GlobalInfoBar.IsOpen = false;
        RecentFilesService.Record(path);
        RefreshRecentList();

        NavView.SelectedItem = NavViewerItem;
        NavigateTo("viewer");

        foreach (var kv in _tabMap)
        {
            if (string.Equals(kv.Value.FilePath, path, StringComparison.OrdinalIgnoreCase))
            {
                MainTabView.SelectedItem = kv.Key;
                return;
            }
        }

        var vm = new OpenTabViewModel(path);
        var tab = new TabViewItem
        {
            Header = vm.Title,
            IconSource = new FontIconSource { Glyph = vm.Inspection.IsDirectoryPackage ? "\uE8B7" : "\uE8A5" },
            ContextFlyout = BuildTabContextFlyout(vm)
        };

        _tabMap[tab] = vm;
        MainTabView.TabItems.Add(tab);
        MainTabView.SelectedItem = tab;
        UpdateTabsBadge();

        ViewerEmptyHint.Visibility = Visibility.Collapsed;
        MainTabView.Visibility = Visibility.Visible;

        RenderTabContent(tab, vm);
        SyncChromeForTab(vm);
    }

    private MenuFlyout BuildTabContextFlyout(OpenTabViewModel vm)
    {
        var menu = new MenuFlyout();
        var closeSelf = new MenuFlyoutItem { Text = L.S("关闭标签", "Close Tab") };
        closeSelf.Click += (_, _) =>
        {
            var kv = _tabMap.FirstOrDefault(x => x.Value == vm);
            if (kv.Key is not null) CloseTab(kv.Key);
        };
        var closeOthers = new MenuFlyoutItem { Text = L.S("关闭其他标签", "Close Other Tabs") };
        closeOthers.Click += (_, _) =>
        {
            var others = _tabMap.Where(x => x.Value != vm).Select(x => x.Key).ToList();
            foreach (var t in others) CloseTab(t);
        };
        var reveal = new MenuFlyoutItem { Text = L.S("在资源管理器中显示", "Show in Explorer") };
        reveal.Click += (_, _) =>
        {
            try { Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{vm.FilePath}\"") { UseShellExecute = true }); } catch { }
        };
        var copy = new MenuFlyoutItem { Text = L.S("复制路径", "Copy Path") };
        copy.Click += (_, _) =>
        {
            var dp = new DataPackage();
            dp.SetText(vm.FilePath);
            Clipboard.SetContent(dp);
        };
        menu.Items.Add(closeSelf);
        menu.Items.Add(closeOthers);
        menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(reveal);
        menu.Items.Add(copy);
        return menu;
    }

    private void RenderTabContent(TabViewItem tab, OpenTabViewModel vm)
    {
        var container = new Grid();
        container.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        container.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        if (!string.IsNullOrEmpty(vm.AutoFallbackNotice))
        {
            var bar = new InfoBar
            {
                IsOpen = true,
                Severity = InfoBarSeverity.Informational,
                Message = vm.AutoFallbackNotice,
                IsClosable = true
            };
            Grid.SetRow(bar, 0);
            container.Children.Add(bar);
        }

        void HandleFallback(string reason)
        {
            DispatcherQueue.TryEnqueue(() =>
            {
                if (vm.TriggerAutoFallback(vm.ActiveRoute, reason))
                {
                    RenderTabContent(tab, vm);
                    if (CurrentTab == vm) SyncChromeForTab(vm);
                }
            });
        }

        IntPtr GetHwnd() => WindowNative.GetWindowHandle(this);

        UIElement viewer = vm.ActiveRoute switch
        {
            "hexFallback" => new HexAndDisasmView(vm.FilePath),
            "archive" => new ArchiveAndFolderView(vm.FilePath, isFolder: false, OpenPath, GetHwnd),
            "package" => new ArchiveAndFolderView(vm.FilePath, isFolder: true, OpenPath, GetHwnd),
            "image" => new ImageMediaNativeView(vm.FilePath, isMedia: false, GetHwnd, HandleFallback),
            "media" => new ImageMediaNativeView(vm.FilePath, isMedia: true, GetHwnd, HandleFallback),
            "font" => new FontNativeView(vm.FilePath),
            "sqlite" => new SqliteNativeView(vm.FilePath, GetHwnd),
            "vault" => new VaultNativeView(vm.FilePath, GetHwnd, OpenPath, () =>
            {
                vm.SwitchRoute("webSandbox");
                RenderTabContent(tab, vm);
            }),
            "pdf" => new PdfNativeView(vm.FilePath, GetHwnd, OpenPath, HandleFallback),
            "webSandbox" or "html" => new WebSandboxView(vm.FilePath, HandleFallback),
            _ => new SourceAndStructuredView(vm.FilePath, vm.ActiveRoute, GetHwnd, vm.ForceRawSource, HandleFallback, OpenPath)
        };

        Grid.SetRow((FrameworkElement)viewer, 1);
        container.Children.Add(viewer);
        tab.Content = container;
        SyncChromeForTab(vm);
    }

    private static bool HasRichTextRenderer(string ext) =>
        ext.ToLowerInvariant() is "md" or "markdown" or "csv" or "tsv" or "jsonl" or "ndjson" or "json" or "geojson" or "har" or "ipynb" or "rtf" or "diff" or "patch" or "srt" or "vtt" or "lrc" or "pem" or "crt" or "cer" or "jwt";

    private void SyncChromeForTab(OpenTabViewModel? vm)
    {
        if (vm is null)
        {
            Title = "ShorePrism";
            AppTitleBar.Subtitle = string.Empty;
            ModeSep.Visibility = Visibility.Collapsed;
            ModeRenderedBtn.Visibility = Visibility.Collapsed;
            ModeSourceBtn.Visibility = Visibility.Collapsed;
            ExitHexBtn.Visibility = Visibility.Collapsed;
            PrimaryToolSep.Visibility = Visibility.Collapsed;
            CurrentFileToolBtn.Visibility = Visibility.Collapsed;
            InspectorSep.Visibility = Visibility.Collapsed;
            InspectorToggleBtn.Visibility = Visibility.Collapsed;

            HexMenuBtn.Visibility = Visibility.Collapsed;
            WebSandboxBtn.Visibility = Visibility.Collapsed;
            HashFileMenuBtn.Visibility = Visibility.Collapsed;
            DiffFileMenuBtn.Visibility = Visibility.Collapsed;
            ToolSep.Visibility = Visibility.Collapsed;
            RevealBtn.Visibility = Visibility.Collapsed;
            CopyPathBtn.Visibility = Visibility.Collapsed;
            RefreshBtn.Visibility = Visibility.Collapsed;

            InspectorDrawer.Visibility = Visibility.Collapsed;
            InspectorColumn.Width = new GridLength(0);
            InspectorToggleBtn.IsChecked = false;

            StatusLeftText.Text = string.Empty;
            StatusRightText.Text = string.Empty;
            InspectorContentPanel.Children.Clear();
            return;
        }

        var insp = vm.Inspection;
        bool isFolder = insp.IsDirectoryPackage;
        bool isNativeHexFile = insp.RecommendedRoute == "hexFallback";
        bool inTemporaryHex = !isFolder && !isNativeHexFile && vm.ActiveRoute == "hexFallback";

        // Only show [预览] + [源码/包结构] on the primary bar when the file genuinely has TWO everyday reading views!
        bool hasDualEverydayViews = !isFolder && !isNativeHexFile &&
            ((insp.IsZipContainer && insp.RecommendedRoute != "archive") ||
             (!insp.IsBinary && (insp.RecommendedRoute != "structuredText" || HasRichTextRenderer(insp.FileExtension))));

        if (inTemporaryHex)
        {
            ModeSep.Visibility = Visibility.Visible;
            ModeRenderedBtn.Visibility = Visibility.Collapsed;
            ModeSourceBtn.Visibility = Visibility.Collapsed;
            ExitHexBtn.Visibility = Visibility.Visible;
        }
        else if (hasDualEverydayViews)
        {
            ModeSep.Visibility = Visibility.Visible;
            ModeRenderedBtn.Visibility = Visibility.Visible;
            ModeSourceBtn.Visibility = Visibility.Visible;
            ExitHexBtn.Visibility = Visibility.Collapsed;
            ModeSourceBtnText.Text = insp.IsZipContainer ? L.S("包结构", "Package") : L.S("源码", "Source");
            ModeRenderedBtn.IsChecked = vm.ViewMode != UniversalViewMode.Source;
            ModeSourceBtn.IsChecked = vm.ViewMode == UniversalViewMode.Source;
        }
        else
        {
            // Single-view everyday files (PDF, Image, Video, Audio, Archive, SQLite, Font, Vault, plain Code/Txt, Folder, or native PE/Hex):
            // NO useless [预览] / [十六进制] toggle pair cluttering the primary bar!
            ModeSep.Visibility = Visibility.Collapsed;
            ModeRenderedBtn.Visibility = Visibility.Collapsed;
            ModeSourceBtn.Visibility = Visibility.Collapsed;
            ExitHexBtn.Visibility = Visibility.Collapsed;
        }

        // Context-specific primary action button ONLY when a dedicated domain tool exists
        string? dedicatedToolLabel = insp.RecommendedRoute switch
        {
            "pdf" => L.S("PDF 转换工具", "PDF Tools"),
            "archive" => L.S("解压此归档", "Extract Archive"),
            "package" => L.S("压缩此文件夹", "Zip Folder"),
            "image" => L.S("图片格式转换", "Convert Image"),
            "vault" => L.S("加密 / 解密", "Encrypt / Decrypt"),
            "structuredText" when insp.FileExtension is "csv" or "tsv" or "jsonl" or "ndjson" => L.S("表格转 Excel", "Export Excel"),
            _ => null
        };

        if (dedicatedToolLabel is not null)
        {
            PrimaryToolSep.Visibility = Visibility.Visible;
            CurrentFileToolBtnText.Text = dedicatedToolLabel;
            CurrentFileToolBtn.Visibility = Visibility.Visible;
        }
        else
        {
            PrimaryToolSep.Visibility = Visibility.Collapsed;
            CurrentFileToolBtn.Visibility = Visibility.Collapsed;
        }

        InspectorSep.Visibility = Visibility.Visible;
        InspectorToggleBtn.Visibility = Visibility.Visible;
        InspectorToggleBtn.IsChecked = InspectorDrawer.Visibility == Visibility.Visible;

        // Secondary overflow (...) commands: power-user Hex inspection, Hash, Diff, Explorer actions
        HexMenuBtn.Visibility = (!isFolder && !isNativeHexFile && !inTemporaryHex) ? Visibility.Visible : Visibility.Collapsed;
        WebSandboxBtn.Visibility = (insp.AvailableRoutes.Contains("webSandbox") && vm.ActiveRoute != "webSandbox") ? Visibility.Visible : Visibility.Collapsed;
        HashFileMenuBtn.Visibility = !isFolder ? Visibility.Visible : Visibility.Collapsed;
        DiffFileMenuBtn.Visibility = (!isFolder && !insp.IsBinary) ? Visibility.Visible : Visibility.Collapsed;
        ToolSep.Visibility = Visibility.Visible;
        RevealBtn.Visibility = Visibility.Visible;
        CopyPathBtn.Visibility = Visibility.Visible;
        RefreshBtn.Visibility = Visibility.Visible;

        Title = $"{vm.Title} — ShorePrism";
        AppTitleBar.Subtitle = vm.Title;

        StatusLeftText.Text = $"{insp.DetectedFormatName}  ·  {insp.FormattedSize}  ·  {vm.FilePath}";
        StatusRightText.Text = insp.MagicSummary;
        PopulateInspector(vm);
    }

    private void PopulateInspector(OpenTabViewModel vm)
    {
        InspectorContentPanel.Children.Clear();
        var insp = vm.Inspection;

        InspectorContentPanel.Children.Add(new TextBlock
        {
            Text = L.S("文件信息", "File Info"),
            FontSize = 14,
            FontWeight = FontWeights.SemiBold
        });

        void AddRow(string label, string value)
        {
            InspectorContentPanel.Children.Add(new StackPanel
            {
                Spacing = 2,
                Children =
                {
                    new TextBlock { Text = label, FontSize = 11.5, Opacity = 0.65 },
                    new TextBlock { Text = value, FontFamily = _monoFont, FontSize = 12, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true }
                }
            });
        }

        AddRow(L.S("名称", "Name"), insp.FileName);
        AddRow(L.S("格式", "Format"), insp.DetectedFormatName);
        AddRow(L.S("大小", "Size"), $"{insp.FormattedSize} ({insp.FileSize:N0} B)");
        AddRow("MIME", insp.MimeType);
        AddRow(L.S("文件头", "Header"), insp.MagicSummary);
        AddRow(L.S("路径", "Path"), insp.Path);

        if (!insp.IsDirectoryPackage && insp.FileSize > 0 && insp.FileSize <= 256L * 1024 * 1024 && File.Exists(insp.Path))
        {
            var shaValueTb = new TextBlock
            {
                Text = L.S("正在计算…", "Computing…"),
                FontFamily = _monoFont,
                FontSize = 11.5,
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true
            };
            InspectorContentPanel.Children.Add(new StackPanel
            {
                Spacing = 2,
                Children =
                {
                    new TextBlock { Text = "SHA-256", FontSize = 11.5, Opacity = 0.65 },
                    shaValueTb
                }
            });
            var targetPath = insp.Path;
            _ = Task.Run(() =>
            {
                try
                {
                    using var fs = File.OpenRead(targetPath);
                    return Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
                }
                catch { return "—"; }
            }).ContinueWith(t =>
            {
                DispatcherQueue.TryEnqueue(() => shaValueTb.Text = t.Result);
            });
        }

        // Only show alternative route buttons in Inspector if there are non-hex alternatives (avoid pushing useless Hex buttons onto everyday files)
        var meaningfulRoutes = insp.AvailableRoutes.Where(r => r != "hexFallback").ToList();
        if (meaningfulRoutes.Count > 1)
        {
            InspectorContentPanel.Children.Add(new TextBlock
            {
                Text = L.S("视图切换", "Switch View"),
                FontSize = 12,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 8, 0, 2)
            });

            var routesWrap = new StackPanel { Spacing = 6 };
            foreach (var route in meaningfulRoutes)
            {
                var btn = new Button
                {
                    Content = route == vm.ActiveRoute ? $"✓ {RouteDisplayName(route)}" : RouteDisplayName(route),
                    HorizontalAlignment = HorizontalAlignment.Stretch
                };
                btn.Click += (_, _) =>
                {
                    vm.SwitchRoute(route, forceRaw: route == "structuredText" && insp.RecommendedRoute != "structuredText");
                    if (CurrentTabItem is not null) RenderTabContent(CurrentTabItem, vm);
                };
                routesWrap.Children.Add(btn);
            }
            InspectorContentPanel.Children.Add(routesWrap);
        }
    }

    private static string RouteDisplayName(string route) => route switch
    {
        "svg" => L.S("SVG 矢量", "SVG Vector"),
        "image" => L.S("图像", "Image"),
        "pdf" => L.S("PDF 文档", "PDF Document"),
        "office" => L.S("Office 文档", "Office Document"),
        "epub" => L.S("EPUB 电子书", "EPUB E-Book"),
        "email" => L.S("邮件", "Email"),
        "html" => L.S("HTML 网页", "HTML Page"),
        "media" => L.S("音视频", "Audio / Video"),
        "font" => L.S("字体标本", "Font Specimen"),
        "sqlite" => L.S("SQLite 数据库", "SQLite Database"),
        "vault" => L.S("加密保险库", "Crypto Vault"),
        "archive" => L.S("归档目录", "Archive Contents"),
        "package" => L.S("文件夹目录", "Folder Tree"),
        "structuredText" => L.S("文本 / 源码", "Text / Source"),
        "webSandbox" => L.S("网页视图", "Web View"),
        "hexFallback" => L.S("十六进制", "Hex Dump"),
        _ => route
    };

    private void SwitchCurrentMode(UniversalViewMode mode)
    {
        if (CurrentTabItem is null || CurrentTab is null)
        {
            SyncChromeForTab(null);
            return;
        }
        var insp = CurrentTab.Inspection;
        if (insp.IsDirectoryPackage || insp.RecommendedRoute == "hexFallback")
        {
            SyncChromeForTab(CurrentTab);
            return;
        }
        if (mode == UniversalViewMode.Source && insp.IsBinary && !insp.IsZipContainer)
        {
            SyncChromeForTab(CurrentTab);
            return;
        }
        if (CurrentTab.ViewMode == mode && ((mode == UniversalViewMode.Binary) == (CurrentTab.ActiveRoute == "hexFallback")))
        {
            // Re-sync toggle checked state so clicking an already-active AppBarToggleButton never unchecks it!
            SyncChromeForTab(CurrentTab);
            return;
        }
        CurrentTab.SetUniversalMode(mode);
        RenderTabContent(CurrentTabItem, CurrentTab);
    }

    private void CloseTab(TabViewItem tab)
    {
        _tabMap.Remove(tab);
        MainTabView.TabItems.Remove(tab);
        UpdateTabsBadge();
        if (MainTabView.TabItems.Count == 0)
        {
            MainTabView.Visibility = Visibility.Collapsed;
            ViewerEmptyHint.Visibility = Visibility.Visible;
            SyncChromeForTab(null);
        }
    }

    private void ToggleInspector()
    {
        bool open = InspectorDrawer.Visibility != Visibility.Visible;
        InspectorDrawer.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        InspectorColumn.Width = open ? new GridLength(300) : new GridLength(0);
        InspectorToggleBtn.IsChecked = open;
    }

    // MARK: Native Win32 Dialogs & Actions

    private void OpenFileDialogAndLoad()
    {
        try
        {
            var hwnd = WindowNative.GetWindowHandle(this);
            var files = NativeFileDialog.PickFiles(hwnd, L.S("打开文件", "Open File"));
            foreach (var f in files) OpenPath(f);
        }
        catch (Exception ex) { ShowError(L.S($"无法打开文件选择器：{ex.Message}", $"Could not open file picker: {ex.Message}")); }
    }

    private void OpenFolderDialogAndLoad()
    {
        try
        {
            var hwnd = WindowNative.GetWindowHandle(this);
            var folder = NativeFileDialog.PickFolder(hwnd, L.S("打开文件夹", "Open Folder"));
            if (!string.IsNullOrEmpty(folder)) OpenPath(folder);
        }
        catch (Exception ex) { ShowError(L.S($"无法打开文件夹选择器：{ex.Message}", $"Could not open folder picker: {ex.Message}")); }
    }

    private async Task CheckUpdateSilentlyOnStartupAsync()
    {
        try
        {
            await Task.Delay(2500);
            var update = await AutoUpdateService.CheckForUpdateAsync();
            if (!update.HasUpdate) return;

            _settingsView.SetDiscoveredUpdate(update);
            GlobalInfoBar.Severity = InfoBarSeverity.Informational;
            GlobalInfoBar.Title = L.S($"发现新版本 v{update.LatestVersion}", $"Update available: v{update.LatestVersion}");
            GlobalInfoBar.Message = L.S("可在设置中一键下载校验并自动重启完成更新。", "Open Settings to download, verify SHA-256, and restart to update.");
            var goUpdateBtn = new Button { Content = L.S("前往更新", "Go to Update") };
            goUpdateBtn.Click += (_, _) =>
            {
                GlobalInfoBar.IsOpen = false;
                GlobalInfoBar.ActionButton = null;
                NavView.SelectedItem = NavView.SettingsItem;
                NavigateTo("settings");
            };
            GlobalInfoBar.ActionButton = goUpdateBtn;
            GlobalInfoBar.IsOpen = true;
        }
        catch
        {
            // Silent when offline or unreachable — never disturb offline users
        }
    }

    private async Task ShowOpenPathDialogAsync()
    {
        var input = new TextBox { PlaceholderText = L.S(@"例如 D:\Documents\report.pdf", @"e.g. D:\Documents\report.pdf"), MinWidth = 380 };
        var dlg = new ContentDialog
        {
            Title = L.S("按路径打开", "Open Path"),
            Content = input,
            PrimaryButtonText = L.S("打开", "Open"),
            CloseButtonText = L.S("取消", "Cancel"),
            DefaultButton = ContentDialogButton.Primary,
            XamlRoot = RootGrid.XamlRoot
        };
        var result = await dlg.ShowAsync();
        if (result == ContentDialogResult.Primary && !string.IsNullOrWhiteSpace(input.Text))
        {
            OpenPath(input.Text);
        }
    }

    private static bool FindAncestorTextInput(DependencyObject? cur)
    {
        while (cur is not null)
        {
            if (cur is TextBox or PasswordBox or RichEditBox or AutoSuggestBox) return true;
            cur = VisualTreeHelper.GetParent(cur);
        }
        return false;
    }

    private async Task PasteFromClipboardAsync()
    {
        try
        {
            var content = Clipboard.GetContent();
            if (content.Contains(StandardDataFormats.StorageItems))
            {
                var items = await content.GetStorageItemsAsync();
                foreach (var item in items)
                {
                    if (item is StorageFile sf) OpenPath(sf.Path);
                    else if (item is StorageFolder sd) OpenPath(sd.Path);
                }
                return;
            }

            var stageDir = Path.Combine(Path.GetTempPath(), "ShorePrismClipboard");
            Directory.CreateDirectory(stageDir);
            var stamp = DateTime.Now.ToString("HHmmss");

            if (content.Contains(StandardDataFormats.Bitmap))
            {
                var bmpRef = await content.GetBitmapAsync();
                using var inStream = await bmpRef.OpenReadAsync();
                var decoder = await BitmapDecoder.CreateAsync(inStream);
                using var softBmp = await decoder.GetSoftwareBitmapAsync();
                var imgPath = Path.Combine(stageDir, L.S($"剪贴板图片_{stamp}.png", $"ClipboardImage_{stamp}.png"));
                var folder = await StorageFolder.GetFolderFromPathAsync(stageDir);
                var outFile = await folder.CreateFileAsync(Path.GetFileName(imgPath), CreationCollisionOption.ReplaceExisting);
                using (var outStream = await outFile.OpenAsync(FileAccessMode.ReadWrite))
                {
                    var enc = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, outStream);
                    enc.SetSoftwareBitmap(softBmp);
                    await enc.FlushAsync();
                }
                OpenPath(imgPath);
                return;
            }

            if (content.Contains(StandardDataFormats.Text))
            {
                var txt = await content.GetTextAsync();
                if (string.IsNullOrWhiteSpace(txt)) return;
                var trimmed = txt.Trim();
                if ((trimmed.Length <= 512 && !trimmed.Contains('\n')) && (File.Exists(trimmed.Trim('"')) || Directory.Exists(trimmed.Trim('"'))))
                {
                    OpenPath(trimmed.Trim('"'));
                    return;
                }

                string ext = ".txt";
                if ((trimmed.StartsWith('{') && trimmed.EndsWith('}')) || (trimmed.StartsWith('[') && trimmed.EndsWith(']'))) ext = ".json";
                else if (trimmed.StartsWith("diff --git") || trimmed.StartsWith("--- ") && trimmed.Contains("\n+++ ")) ext = ".diff";
                else if (trimmed.StartsWith("<svg", StringComparison.OrdinalIgnoreCase)) ext = ".svg";
                else if (trimmed.StartsWith("<?xml", StringComparison.OrdinalIgnoreCase)) ext = ".xml";
                else if (trimmed.StartsWith("# ") || trimmed.Contains("\n## ") || trimmed.Contains("```")) ext = ".md";
                else if (trimmed.Contains(',') && trimmed.Split('\n').Length >= 2 && trimmed.Split('\n')[0].Split(',').Length >= 2) ext = ".csv";

                var txtPath = Path.Combine(stageDir, L.S($"剪贴板内容_{stamp}{ext}", $"ClipboardText_{stamp}{ext}"));
                await File.WriteAllTextAsync(txtPath, txt, new UTF8Encoding(false));
                OpenPath(txtPath);
            }
        }
        catch (Exception ex)
        {
            ShowError(L.S($"无法读取剪贴板：{ex.Message}", $"Could not read clipboard: {ex.Message}"));
        }
    }

    private void OpenFileBtn_Click(object sender, RoutedEventArgs e) => OpenFileDialogAndLoad();
    private void OpenFolderBtn_Click(object sender, RoutedEventArgs e) => OpenFolderDialogAndLoad();
    private void OpenPathDialog_Click(object sender, RoutedEventArgs e) => _ = ShowOpenPathDialogAsync();
    private void PasteClipboard_Click(object sender, RoutedEventArgs e) => _ = PasteFromClipboardAsync();
    private void QuickPdfTool_Click(object sender, RoutedEventArgs e) => OpenToolsTab(0);
    private void QuickArchiveTool_Click(object sender, RoutedEventArgs e) => OpenToolsTab(1);
    private void QuickConvertTool_Click(object sender, RoutedEventArgs e) => OpenToolsTab(2);
    private void QuickVaultTool_Click(object sender, RoutedEventArgs e) => OpenToolsTab(3);

    private void CurrentFileToolBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTab is not { } vm) return;
        var insp = vm.Inspection;
        int tabIdx = insp.RecommendedRoute switch
        {
            "pdf" => 0,
            "archive" or "package" => 1,
            "image" => 2,
            "structuredText" when insp.FileExtension is "csv" or "tsv" or "jsonl" or "ndjson" => 2,
            "vault" => 3,
            _ => 4
        };
        OpenToolsTab(tabIdx, vm.FilePath);
    }

    private void HashFileMenuBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTab is { } vm) OpenToolsTab(4, vm.FilePath);
    }

    private void DiffFileMenuBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTab is { } vm) OpenToolsTab(5, vm.FilePath);
    }

    private void MainTabView_AddTabButtonClick(TabView sender, object args) => OpenFileDialogAndLoad();
    private void MainTabView_TabCloseRequested(TabView sender, TabViewTabCloseRequestedEventArgs args) => CloseTab(args.Tab);
    private void MainTabView_SelectionChanged(object sender, SelectionChangedEventArgs e) => SyncChromeForTab(CurrentTab);
    private void ModeRenderedBtn_Click(object sender, RoutedEventArgs e) => SwitchCurrentMode(UniversalViewMode.Rendered);
    private void ModeSourceBtn_Click(object sender, RoutedEventArgs e) => SwitchCurrentMode(UniversalViewMode.Source);
    private void ModeBinaryBtn_Click(object sender, RoutedEventArgs e) => SwitchCurrentMode(UniversalViewMode.Binary);
    private void InspectorToggleBtn_Click(object sender, RoutedEventArgs e) => ToggleInspector();

    private void RecentListView_ItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is FrameworkElement { Tag: string path }) OpenPath(path);
    }

    private void ClearRecentBtn_Click(object sender, RoutedEventArgs e)
    {
        RecentFilesService.Clear();
        RefreshRecentList();
    }

    private void WebSandboxBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTabItem is null || CurrentTab is null) return;
        CurrentTab.SwitchRoute("webSandbox");
        RenderTabContent(CurrentTabItem, CurrentTab);
    }

    private void RevealBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTab is not { } vm) return;
        try { Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{vm.FilePath}\"") { UseShellExecute = true }); } catch { }
    }

    private void CopyPathBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTab is not { } vm) return;
        var dp = new DataPackage();
        dp.SetText(vm.FilePath);
        Clipboard.SetContent(dp);
        StatusRightText.Text = L.S("已复制路径", "Path copied");
    }

    private void RefreshBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CurrentTabItem is null || CurrentTab is null) return;
        CurrentTab.RefreshFromDisk();
        RenderTabContent(CurrentTabItem, CurrentTab);
    }

    private void RootGrid_DragOver(object sender, DragEventArgs e)
    {
        if (e.DataView.Contains(StandardDataFormats.StorageItems))
            e.AcceptedOperation = DataPackageOperation.Copy;
    }

    private async void RootGrid_Drop(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        var items = await e.DataView.GetStorageItemsAsync();
        foreach (var item in items)
        {
            if (item is StorageFile sf) OpenPath(sf.Path);
            else if (item is StorageFolder sd) OpenPath(sd.Path);
        }
    }
}

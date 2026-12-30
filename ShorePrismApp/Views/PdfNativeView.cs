using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using ShorePrismApp.Services;
using Windows.Data.Pdf;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;

namespace ShorePrismApp.Views;

/// <summary>
/// Pure WinUI 3 Native Offline PDF Viewer backed by Windows.Data.Pdf.PdfDocument + Windows.Media.Ocr.OcrEngine:
/// - Zero WebView2 RAM overhead, 100% offline
/// - Password-protected PDF unlock
/// - Left thumbnail sidebar, page navigation, zoom, 90-degree rotation
/// - Export current page / all pages to PNG
/// - Built-in Windows offline OCR text extraction
/// - One-click switch to Web PDF Studio for PDF-to-Word/Excel/merge/split/watermark
/// </summary>
public sealed class PdfNativeView : Grid, IFindableView
{
    private readonly string _filePath;
    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string> _onOpenPath;
    private readonly Action<string>? _onFallback;

    private PdfDocument? _pdfDoc;
    private string? _unlockedPassword;
    private uint _currentPageIndex = 0;
    private double _zoomScale = 1.5;
    private int _rotationSteps = 0; // 0,1,2,3 * 90 deg

    private Grid? _toolbar;
    private Grid? _findBar;
    private AutoSuggestBox? _findBox;
    private TextBlock? _findStatusText;
    private Button? _findPrevBtn;
    private Button? _findNextBtn;
    private List<(uint OneBasedPage, int MatchCount)> _searchHits = [];
    private int _searchHitCursor = -1;

    private StackPanel? _navPanel;
    private Button? _prevBtn;
    private Button? _nextBtn;
    private ColumnDefinition? _thumbCol;
    private Border? _thumbBorder;
    private SelectorBar? _sidebarSelector;
    private readonly ListView _outlineList = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(6), Visibility = Visibility.Collapsed };
    private List<DesktopDocumentEngine.PdfOutlineEntry> _outlineEntries = [];

    private MenuFlyoutItem? _mAllPng;
    private MenuFlyoutItem? _mAllJpg;
    private MenuFlyoutItem? _mXlsxPerPage;
    private MenuFlyoutItem? _mSplitPdf;

    public void FocusFind()
    {
        if (_pdfDoc is null || _findBar is null || _findBox is null) return;
        _findBar.Visibility = Visibility.Visible;
        _findBox.Focus(FocusState.Programmatic);
    }

    private readonly ListView _thumbList = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(6) };
    private readonly Image _pageImage = new() { Stretch = Stretch.Uniform, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly ScrollViewer _pageScroller = new()
    {
        ZoomMode = ZoomMode.Enabled,
        MinZoomFactor = 0.25f,
        MaxZoomFactor = 5.0f,
        HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
        VerticalScrollBarVisibility = ScrollBarVisibility.Auto
    };
    private readonly TextBox _pageJumpBox = new() { Width = 54, HorizontalTextAlignment = TextAlignment.Center };
    private readonly TextBlock _pageTotalText = new() { VerticalAlignment = VerticalAlignment.Center, FontSize = 12.5 };
    private readonly TextBlock _zoomText = new() { VerticalAlignment = VerticalAlignment.Center, FontSize = 12, Width = 46, HorizontalTextAlignment = TextAlignment.Center };
    private readonly InfoBar _infoBar = new() { IsOpen = false };
    private readonly ProgressRing _spinner = new() { IsActive = true, Width = 28, Height = 28 };
    private readonly StackPanel _passwordPanel = new()
    {
        Visibility = Visibility.Collapsed,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        Spacing = 12,
        MaxWidth = 340
    };
    private readonly PasswordBox _passwordBox = new() { PlaceholderText = L.S("输入 PDF 打开密码...", "Enter PDF password...") };
    private bool _suppressThumbSelection;

    public PdfNativeView(string filePath, Func<IntPtr> getHwnd, Action<string> onOpenPath, Action<string>? onFallback = null)
    {
        _filePath = filePath;
        _getHwnd = getHwnd;
        _onOpenPath = onOpenPath;
        _onFallback = onFallback;
        BuildLayout();
        Loaded += OnLoaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildLayout()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        // Top PDF Toolbar (hidden while loading or password-locked)
        var bar = new Grid
        {
            Padding = new Thickness(12, 6, 12, 6),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Visibility = Visibility.Collapsed
        };
        _toolbar = bar;
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var navPanel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        _navPanel = navPanel;
        var prevBtn = new Button { Content = L.S("上一页", "Prev") };
        _prevBtn = prevBtn;
        prevBtn.Click += (_, _) => _ = GoToPageAsync(_currentPageIndex > 0 ? _currentPageIndex - 1 : 0);
        var nextBtn = new Button { Content = L.S("下一页", "Next") };
        _nextBtn = nextBtn;
        nextBtn.Click += (_, _) =>
        {
            if (_pdfDoc is not null && _currentPageIndex + 1 < _pdfDoc.PageCount)
                _ = GoToPageAsync(_currentPageIndex + 1);
        };
        _pageJumpBox.KeyDown += (_, args) =>
        {
            if (args.Key == Windows.System.VirtualKey.Enter && uint.TryParse(_pageJumpBox.Text.Trim(), out var p) && _pdfDoc is not null && p >= 1 && p <= _pdfDoc.PageCount)
            {
                _ = GoToPageAsync(p - 1);
            }
        };
        _pageTotalText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");

        navPanel.Children.Add(prevBtn);
        navPanel.Children.Add(_pageJumpBox);
        navPanel.Children.Add(_pageTotalText);
        navPanel.Children.Add(nextBtn);
        Grid.SetColumn(navPanel, 0);
        bar.Children.Add(navPanel);

        var zoomPanel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, HorizontalAlignment = HorizontalAlignment.Center };
        var zoomOutBtn = new Button { Content = "−" };
        zoomOutBtn.Click += (_, _) => { _zoomScale = Math.Max(0.5, _zoomScale - 0.25); _ = RenderCurrentPageAsync(); };
        var zoomInBtn = new Button { Content = "+" };
        zoomInBtn.Click += (_, _) => { _zoomScale = Math.Min(3.5, _zoomScale + 0.25); _ = RenderCurrentPageAsync(); };
        var rotateBtn = new Button { Content = L.S("旋转 90°", "Rotate 90°") };
        rotateBtn.Click += (_, _) => { _rotationSteps = (_rotationSteps + 1) % 4; _ = RenderCurrentPageAsync(); };
        _zoomText.Text = "150%";
        _zoomText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");

        zoomPanel.Children.Add(zoomOutBtn);
        zoomPanel.Children.Add(_zoomText);
        zoomPanel.Children.Add(zoomInBtn);
        zoomPanel.Children.Add(rotateBtn);
        Grid.SetColumn(zoomPanel, 1);
        bar.Children.Add(zoomPanel);

        var actionsPanel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var findToggleBtn = new Button { Content = L.S("查找", "Find") };
        ToolTipService.SetToolTip(findToggleBtn, L.S("全文查找文字 (Ctrl+F)", "Find text in PDF (Ctrl+F)"));
        findToggleBtn.Click += (_, _) =>
        {
            if (_findBar is null) return;
            if (_findBar.Visibility == Visibility.Visible) _findBar.Visibility = Visibility.Collapsed;
            else FocusFind();
        };

        var ocrBtn = new Button { Content = L.S("OCR 文字", "OCR Text") };
        ToolTipService.SetToolTip(ocrBtn, L.S("离线识别当前页文字", "Run offline OCR on current page"));
        ocrBtn.Click += (_, _) => _ = RunOcrCurrentPageAsync();

        var exportMenu = new MenuFlyout();
        var mCurrPng = new MenuFlyoutItem { Text = L.S("导出当前页为 PNG", "Export Current Page as PNG") };
        mCurrPng.Click += (_, _) => _ = ExportCurrentPagePngAsync();
        var mAllPng = new MenuFlyoutItem { Text = L.S("批量导出全部页为 PNG", "Export All Pages as PNG") };
        _mAllPng = mAllPng;
        mAllPng.Click += (_, _) => _ = ExportAllPagesAsync("png");
        var mAllJpg = new MenuFlyoutItem { Text = L.S("批量导出全部页为 JPEG", "Export All Pages as JPEG") };
        _mAllJpg = mAllJpg;
        mAllJpg.Click += (_, _) => _ = ExportAllPagesAsync("jpg");
        var mDocx = new MenuFlyoutItem { Text = L.S("转为 Word (.docx)", "Convert to Word (.docx)") };
        mDocx.Click += (_, _) => _ = ExportPdfOcrDocumentAsync("docx");
        var mMd = new MenuFlyoutItem { Text = L.S("转为 Markdown (.md)", "Convert to Markdown (.md)") };
        mMd.Click += (_, _) => _ = ExportPdfOcrDocumentAsync("md");
        var mXlsxMerged = new MenuFlyoutItem { Text = L.S("提取表格转为 Excel (.xlsx · 合并表)", "Extract Table to Excel (.xlsx · Merged)") };
        mXlsxMerged.Click += (_, _) => _ = ExportPdfTableAsync("xlsx", splitSheets: false);
        var mXlsxPerPage = new MenuFlyoutItem { Text = L.S("提取表格转为 Excel (.xlsx · 按页分表)", "Extract Table to Excel (.xlsx · Per Page)") };
        _mXlsxPerPage = mXlsxPerPage;
        mXlsxPerPage.Click += (_, _) => _ = ExportPdfTableAsync("xlsx", splitSheets: true);
        var mCsv = new MenuFlyoutItem { Text = L.S("提取表格转为 CSV (.csv)", "Extract Table to CSV (.csv)") };
        mCsv.Click += (_, _) => _ = ExportPdfTableAsync("csv", splitSheets: false);
        var mSplit = new MenuFlyoutItem { Text = L.S("按页拆分为单页 PDF", "Split into Single-Page PDFs") };
        _mSplitPdf = mSplit;
        mSplit.Click += (_, _) => _ = RunSplitSinglePagesAsync();
        var mSlim = new MenuFlyoutItem { Text = L.S("压缩瘦身另存 PDF (150 DPI)", "Compress PDF (150 DPI)") };
        mSlim.Click += (_, _) => _ = RunCompressPdfAsync();

        exportMenu.Items.Add(mCurrPng);
        exportMenu.Items.Add(mAllPng);
        exportMenu.Items.Add(mAllJpg);
        exportMenu.Items.Add(new MenuFlyoutSeparator());
        exportMenu.Items.Add(mXlsxMerged);
        exportMenu.Items.Add(mXlsxPerPage);
        exportMenu.Items.Add(mCsv);
        exportMenu.Items.Add(new MenuFlyoutSeparator());
        exportMenu.Items.Add(mDocx);
        exportMenu.Items.Add(mMd);
        exportMenu.Items.Add(new MenuFlyoutSeparator());
        exportMenu.Items.Add(mSplit);
        exportMenu.Items.Add(mSlim);

        var exportDrop = new DropDownButton { Content = L.S("转换与导出", "Convert & Export"), Flyout = exportMenu };

        actionsPanel.Children.Add(findToggleBtn);
        actionsPanel.Children.Add(ocrBtn);
        actionsPanel.Children.Add(exportDrop);
        Grid.SetColumn(actionsPanel, 2);
        bar.Children.Add(actionsPanel);

        Grid.SetRow(bar, 0);
        Children.Add(bar);

        // Collapsible Ctrl+F In-Document Find Bar
        var findBar = new Grid
        {
            Padding = new Thickness(12, 6, 12, 6),
            ColumnSpacing = 8,
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Visibility = Visibility.Collapsed
        };
        _findBar = findBar;
        findBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        findBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        findBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        findBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var findBox = new AutoSuggestBox
        {
            PlaceholderText = L.S("在整本 PDF 中查找文字…", "Find text in PDF…"),
            QueryIcon = new SymbolIcon(Symbol.Find),
            Width = 260
        };
        _findBox = findBox;
        var findPrev = new Button { Content = L.S("上一页命中", "Prev Match"), Visibility = Visibility.Collapsed };
        var findNext = new Button { Content = L.S("下一页命中", "Next Match"), Visibility = Visibility.Collapsed };
        var findStatus = new TextBlock { VerticalAlignment = VerticalAlignment.Center, FontSize = 12, Foreground = ThemeBrush("TextFillColorSecondaryBrush") };
        var findClose = new Button { Content = L.S("关闭", "Close") };
        _findPrevBtn = findPrev;
        _findNextBtn = findNext;
        _findStatusText = findStatus;

        findBox.QuerySubmitted += (s, args) => _ = ExecutePdfFindAsync(nextIfSame: true);
        findBox.TextChanged += (s, args) => { if (args.Reason == AutoSuggestionBoxTextChangeReason.UserInput) _ = ExecutePdfFindAsync(nextIfSame: false); };
        findPrev.Click += (_, _) => JumpSearchHit(_searchHitCursor - 1);
        findNext.Click += (_, _) => JumpSearchHit(_searchHitCursor + 1);
        findClose.Click += (_, _) => findBar.Visibility = Visibility.Collapsed;

        var findNav = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        findNav.Children.Add(findPrev);
        findNav.Children.Add(findNext);

        Grid.SetColumn(findBox, 0);
        Grid.SetColumn(findNav, 1);
        Grid.SetColumn(findStatus, 2);
        Grid.SetColumn(findClose, 3);
        findBar.Children.Add(findBox);
        findBar.Children.Add(findNav);
        findBar.Children.Add(findStatus);
        findBar.Children.Add(findClose);

        Grid.SetRow(findBar, 1);
        Children.Add(findBar);

        Grid.SetRow(_infoBar, 2);
        Children.Add(_infoBar);

        // Main Split: Left Sidebar (TOC Bookmarks + Thumbnails, hidden on 1-page PDFs without outline) + Right Page Canvas
        var split = new Grid();
        _thumbCol = new ColumnDefinition { Width = new GridLength(0) };
        split.ColumnDefinitions.Add(_thumbCol);
        split.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var sidebarGrid = new Grid();
        sidebarGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidebarGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var sbSelector = new SelectorBar { Visibility = Visibility.Collapsed, Margin = new Thickness(4, 2, 4, 0) };
        sbSelector.Items.Add(new SelectorBarItem { Text = L.S("目录", "Outline") });
        sbSelector.Items.Add(new SelectorBarItem { Text = L.S("缩略图", "Pages") });
        sbSelector.SelectionChanged += (_, _) =>
        {
            bool showOutline = sbSelector.Items.IndexOf(sbSelector.SelectedItem) == 0;
            _outlineList.Visibility = showOutline ? Visibility.Visible : Visibility.Collapsed;
            _thumbList.Visibility = showOutline ? Visibility.Collapsed : Visibility.Visible;
        };
        _sidebarSelector = sbSelector;

        _outlineList.SelectionChanged += (_, _) =>
        {
            if (_outlineList.SelectedItem is ListViewItem { Tag: uint targetOneBased } && _pdfDoc is not null)
            {
                uint idx = Math.Min(targetOneBased - 1, _pdfDoc.PageCount - 1);
                _ = GoToPageAsync(idx);
            }
        };

        Grid.SetRow(sbSelector, 0);
        Grid.SetRow(_outlineList, 1);
        Grid.SetRow(_thumbList, 1);
        sidebarGrid.Children.Add(sbSelector);
        sidebarGrid.Children.Add(_outlineList);
        sidebarGrid.Children.Add(_thumbList);

        var thumbBorder = new Border
        {
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 1, 0),
            Visibility = Visibility.Collapsed,
            Child = sidebarGrid
        };
        _thumbBorder = thumbBorder;
        _thumbList.SelectionChanged += (_, _) =>
        {
            if (!_suppressThumbSelection && _thumbList.SelectedIndex >= 0)
            {
                _ = GoToPageAsync((uint)_thumbList.SelectedIndex);
            }
        };
        Grid.SetColumn(thumbBorder, 0);
        split.Children.Add(thumbBorder);

        var canvasHost = new Grid { Padding = new Thickness(16) };
        _pageScroller.Content = new Border
        {
            CornerRadius = new CornerRadius(4),
            BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(1),
            Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Child = _pageImage
        };
        canvasHost.Children.Add(_pageScroller);
        canvasHost.Children.Add(_spinner);

        // Password Unlock Card
        _passwordPanel.Children.Add(new TextBlock { Text = L.S("此 PDF 受密码保护", "This PDF is password protected"), FontSize = 16, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
        _passwordPanel.Children.Add(_passwordBox);
        var unlockBtn = new Button
        {
            Content = L.S("解锁并打开", "Unlock & Open"),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            HorizontalAlignment = HorizontalAlignment.Center
        };
        unlockBtn.Click += (_, _) => _ = LoadPdfAsync(_passwordBox.Password);
        _passwordPanel.Children.Add(unlockBtn);
        canvasHost.Children.Add(_passwordPanel);

        Grid.SetColumn(canvasHost, 1);
        split.Children.Add(canvasHost);

        Grid.SetRow(split, 3);
        Children.Add(split);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        await LoadPdfAsync(null);
    }

    private async Task LoadPdfAsync(string? password)
    {
        _spinner.IsActive = true;
        _spinner.Visibility = Visibility.Visible;
        _passwordPanel.Visibility = Visibility.Collapsed;
        _infoBar.IsOpen = false;

        try
        {
            var file = await StorageFile.GetFileFromPathAsync(_filePath);
            _pdfDoc = string.IsNullOrEmpty(password)
                ? await PdfDocument.LoadFromFileAsync(file)
                : await PdfDocument.LoadFromFileAsync(file, password);
            _unlockedPassword = password;

            _pageTotalText.Text = L.S($"/ {_pdfDoc.PageCount} 页", $"/ {_pdfDoc.PageCount}");
            _currentPageIndex = 0;

            _outlineEntries = await Task.Run(() => DesktopDocumentEngine.ExtractPdfOutline(_filePath, _unlockedPassword));
            bool hasOutline = _outlineEntries.Count > 0;
            bool multiPage = _pdfDoc.PageCount > 1;
            bool showSidebar = multiPage || hasOutline;

            if (_toolbar is not null) _toolbar.Visibility = Visibility.Visible;
            if (_navPanel is not null) _navPanel.Visibility = multiPage ? Visibility.Visible : Visibility.Collapsed;
            if (_thumbCol is not null) _thumbCol.Width = showSidebar ? new GridLength(hasOutline ? 200 : 165) : new GridLength(0);
            if (_thumbBorder is not null) _thumbBorder.Visibility = showSidebar ? Visibility.Visible : Visibility.Collapsed;

            PopulateOutlineList();
            if (_sidebarSelector is not null)
            {
                _sidebarSelector.Visibility = (hasOutline && multiPage) ? Visibility.Visible : Visibility.Collapsed;
                if (hasOutline)
                {
                    _sidebarSelector.SelectedItem = _sidebarSelector.Items[0];
                    _outlineList.Visibility = Visibility.Visible;
                    _thumbList.Visibility = Visibility.Collapsed;
                }
                else
                {
                    _outlineList.Visibility = Visibility.Collapsed;
                    _thumbList.Visibility = Visibility.Visible;
                }
            }

            var multiVis = multiPage ? Visibility.Visible : Visibility.Collapsed;
            if (_mAllPng is not null) _mAllPng.Visibility = multiVis;
            if (_mAllJpg is not null) _mAllJpg.Visibility = multiVis;
            if (_mXlsxPerPage is not null) _mXlsxPerPage.Visibility = multiVis;
            if (_mSplitPdf is not null) _mSplitPdf.Visibility = multiVis;

            if (multiPage) await PopulateThumbnailsAsync();
            await RenderCurrentPageAsync();
        }
        catch (Exception ex) when ((uint)ex.HResult == 0x8007052B || ex.Message.Contains("password", StringComparison.OrdinalIgnoreCase))
        {
            _passwordPanel.Visibility = Visibility.Visible;
            if (!string.IsNullOrEmpty(password))
            {
                ShowNotice(InfoBarSeverity.Error, L.S("密码不正确，请重试。", "Incorrect password. Please try again."));
            }
        }
        catch (Exception ex)
        {
            _onFallback?.Invoke(L.S($"Windows PDF 渲染失败: {ex.Message}", $"Windows PDF render failed: {ex.Message}"));
        }
        finally
        {
            _spinner.IsActive = false;
            _spinner.Visibility = Visibility.Collapsed;
        }
    }

    private async Task PopulateThumbnailsAsync()
    {
        if (_pdfDoc is null) return;
        _thumbList.Items.Clear();
        uint count = Math.Min(_pdfDoc.PageCount, 60u);

        for (uint i = 0; i < count; i++)
        {
            var sp = new StackPanel { Spacing = 4, HorizontalAlignment = HorizontalAlignment.Center, Padding = new Thickness(4) };
            var thumbImg = new Image { Width = 110, Height = 148, Stretch = Stretch.Uniform };
            var label = new TextBlock { Text = L.S($"第 {i + 1} 页", $"Page {i + 1}"), FontSize = 11, HorizontalAlignment = HorizontalAlignment.Center, Foreground = ThemeBrush("TextFillColorSecondaryBrush") };

            sp.Children.Add(new Border
            {
                CornerRadius = new CornerRadius(4),
                BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
                BorderThickness = new Thickness(1),
                Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
                Child = thumbImg
            });
            sp.Children.Add(label);
            _thumbList.Items.Add(new ListViewItem { Content = sp, HorizontalContentAlignment = HorizontalAlignment.Center });

            // Render compact thumbnail asynchronously
            try
            {
                using var page = _pdfDoc.GetPage(i);
                using var stream = new InMemoryRandomAccessStream();
                await page.RenderToStreamAsync(stream, new PdfPageRenderOptions { DestinationWidth = 140 });
                stream.Seek(0);
                var bmp = new BitmapImage();
                await bmp.SetSourceAsync(stream);
                thumbImg.Source = bmp;
            }
            catch { }
        }

        _suppressThumbSelection = true;
        if (_thumbList.Items.Count > 0) _thumbList.SelectedIndex = 0;
        _suppressThumbSelection = false;
    }

    private async Task GoToPageAsync(uint pageIndex)
    {
        if (_pdfDoc is null || pageIndex >= _pdfDoc.PageCount) return;
        _currentPageIndex = pageIndex;
        if (pageIndex < (uint)_thumbList.Items.Count)
        {
            _suppressThumbSelection = true;
            _thumbList.SelectedIndex = (int)pageIndex;
            _suppressThumbSelection = false;
        }
        await RenderCurrentPageAsync();
    }

    private async Task RenderCurrentPageAsync()
    {
        if (_pdfDoc is null || _currentPageIndex >= _pdfDoc.PageCount) return;
        _pageJumpBox.Text = (_currentPageIndex + 1).ToString();
        _zoomText.Text = $"{Math.Round(_zoomScale * 100)}%";
        if (_prevBtn is not null) _prevBtn.IsEnabled = _currentPageIndex > 0;
        if (_nextBtn is not null) _nextBtn.IsEnabled = _currentPageIndex + 1 < _pdfDoc.PageCount;

        try
        {
            using var page = _pdfDoc.GetPage(_currentPageIndex);
            var size = page.Size;
            uint destW = (uint)Math.Clamp(size.Width * _zoomScale, 300, 4096);
            uint destH = (uint)Math.Clamp(size.Height * _zoomScale, 300, 4096);

            using var stream = new InMemoryRandomAccessStream();
            await page.RenderToStreamAsync(stream, new PdfPageRenderOptions
            {
                DestinationWidth = destW,
                DestinationHeight = destH
            });
            stream.Seek(0);

            var bmp = new BitmapImage();
            await bmp.SetSourceAsync(stream);
            _pageImage.Source = bmp;
            _pageImage.RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5);
            _pageImage.RenderTransform = _rotationSteps == 0 ? null : new RotateTransform { Angle = _rotationSteps * 90 };
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"页面渲染失败：{ex.Message}", $"Page render failed: {ex.Message}"));
        }
    }

    private async Task RunOcrCurrentPageAsync()
    {
        if (_pdfDoc is null || _currentPageIndex >= _pdfDoc.PageCount) return;
        ShowNotice(InfoBarSeverity.Informational, L.S($"正在识别第 {_currentPageIndex + 1} 页文字...", $"Running OCR on page {_currentPageIndex + 1}..."));
        try
        {
            var ocrEngine = OcrEngine.TryCreateFromUserProfileLanguages()
                ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("zh-Hans-CN"))
                ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"));

            if (ocrEngine is null)
            {
                ShowNotice(InfoBarSeverity.Warning, L.S("当前系统未安装可用的 Windows OCR 语言包。", "No Windows OCR language pack is installed."));
                return;
            }

            using var page = _pdfDoc.GetPage(_currentPageIndex);
            using var stream = new InMemoryRandomAccessStream();
            await page.RenderToStreamAsync(stream, new PdfPageRenderOptions
            {
                DestinationWidth = (uint)Math.Clamp(page.Size.Width * 2.2, 800, 3200)
            });
            stream.Seek(0);

            var decoder = await BitmapDecoder.CreateAsync(stream);
            using var softBmp = await decoder.GetSoftwareBitmapAsync();
            var result = await ocrEngine.RecognizeAsync(softBmp);
            var text = string.Join(Environment.NewLine, result.Lines.Select(l => l.Text));

            _infoBar.IsOpen = false;
            var box = new TextBox
            {
                Text = string.IsNullOrWhiteSpace(text) ? L.S("（未识别到文字）", "(No text recognized)") : text,
                AcceptsReturn = true,
                IsReadOnly = true,
                TextWrapping = TextWrapping.Wrap,
                MinWidth = 460,
                MaxHeight = 360
            };
            var dlg = new ContentDialog
            {
                Title = L.S($"第 {_currentPageIndex + 1} 页 OCR 识别结果", $"Page {_currentPageIndex + 1} OCR Result"),
                Content = new ScrollViewer { Content = box },
                PrimaryButtonText = L.S("复制文字", "Copy Text"),
                CloseButtonText = L.S("关闭", "Close"),
                XamlRoot = XamlRoot
            };
            var choice = await dlg.ShowAsync();
            if (choice == ContentDialogResult.Primary && !string.IsNullOrWhiteSpace(text))
            {
                var dp = new Windows.ApplicationModel.DataTransfer.DataPackage();
                dp.SetText(text);
                Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(dp);
                ShowNotice(InfoBarSeverity.Success, L.S("已复制识别文字到剪贴板。", "OCR text copied to clipboard."));
            }
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"OCR 识别失败：{ex.Message}", $"OCR failed: {ex.Message}"));
        }
    }

    private async Task ExportCurrentPagePngAsync()
    {
        if (_pdfDoc is null || _currentPageIndex >= _pdfDoc.PageCount) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择导出 PNG 的保存目录", "Select Output Folder for PNG"));
        if (string.IsNullOrEmpty(outDir)) return;

        try
        {
            var stem = Path.GetFileNameWithoutExtension(_filePath);
            var outName = $"{stem}_p{_currentPageIndex + 1}.png";
            using var page = _pdfDoc.GetPage(_currentPageIndex);
            var folder = await StorageFolder.GetFolderFromPathAsync(outDir);
            var dstFile = await folder.CreateFileAsync(outName, CreationCollisionOption.ReplaceExisting);
            using var outStream = await dstFile.OpenAsync(FileAccessMode.ReadWrite);
            await page.RenderToStreamAsync(outStream, new PdfPageRenderOptions
            {
                DestinationWidth = (uint)Math.Clamp(page.Size.Width * 2.5, 1000, 4096)
            });
            ShowNotice(InfoBarSeverity.Success, L.S($"已导出：{Path.Combine(outDir, outName)}", $"Exported: {Path.Combine(outDir, outName)}"));
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"导出失败：{ex.Message}", $"Export failed: {ex.Message}"));
        }
    }

    private async Task ExportAllPagesAsync(string format)
    {
        if (_pdfDoc is null) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择批量导出图片的保存目录", "Select Output Folder for Images"));
        if (string.IsNullOrEmpty(outDir)) return;

        var subDir = Path.Combine(outDir, $"{Path.GetFileNameWithoutExtension(_filePath)}_pages");
        ShowNotice(InfoBarSeverity.Informational, L.S($"正在导出全部 {_pdfDoc.PageCount} 页为 {format.ToUpperInvariant()}...", $"Exporting all {_pdfDoc.PageCount} pages as {format.ToUpperInvariant()}..."));
        try
        {
            var prog = new Progress<(int Done, int Total, string Status)>(p => ShowNotice(InfoBarSeverity.Informational, p.Status));
            int count = await DesktopDocumentEngine.ExportPdfPagesToImagesAsync(_filePath, subDir, format, 200, null, _unlockedPassword, prog);
            ShowNotice(InfoBarSeverity.Success, L.S($"已导出 {count} 页图片至：{subDir}", $"Exported {count} page(s) to: {subDir}"));
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"批量导出失败：{ex.Message}", $"Batch export failed: {ex.Message}"));
        }
    }

    private async Task ExportPdfOcrDocumentAsync(string kind)
    {
        if (_pdfDoc is null) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S($"选择 {kind.ToUpperInvariant()} 保存目录", $"Select Output Folder for {kind.ToUpperInvariant()}"));
        if (string.IsNullOrEmpty(outDir)) return;

        var outPath = Path.Combine(outDir, $"{Path.GetFileNameWithoutExtension(_filePath)}.{kind}");
        ShowNotice(InfoBarSeverity.Informational, L.S($"正在离线识别全部 {_pdfDoc.PageCount} 页并生成 .{kind}...", $"Converting all {_pdfDoc.PageCount} pages to .{kind}..."));
        try
        {
            var prog = new Progress<(int Done, int Total, string Status)>(p => ShowNotice(InfoBarSeverity.Informational, p.Status));
            await DesktopDocumentEngine.ConvertPdfViaOcrAsync(_filePath, outPath, kind, null, _unlockedPassword, prog);
            ShowNotice(InfoBarSeverity.Success, L.S($"已生成：{outPath}", $"Saved: {outPath}"), openPath: outPath);
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"转换失败：{ex.Message}", $"Conversion failed: {ex.Message}"));
        }
    }

    private async Task ExportPdfTableAsync(string format, bool splitSheets, bool forceOcr = false, string? reuseOutDir = null)
    {
        if (_pdfDoc is null) return;
        var outDir = reuseOutDir ?? NativeFileDialog.PickFolder(_getHwnd(), L.S($"选择 {format.ToUpperInvariant()} 表格保存目录", $"Select Output Folder for {format.ToUpperInvariant()} Table"));
        if (string.IsNullOrEmpty(outDir)) return;

        var outPath = Path.Combine(outDir, $"{Path.GetFileNameWithoutExtension(_filePath)}.{format}");
        ShowNotice(InfoBarSeverity.Informational, forceOcr
            ? L.S($"正在使用纯离线 OCR 重新识别全部 {_pdfDoc.PageCount} 页表格...", $"Re-extracting table across {_pdfDoc.PageCount} pages via offline OCR...")
            : L.S($"正在识别坐标并提取全部 {_pdfDoc.PageCount} 页表格...", $"Extracting table across {_pdfDoc.PageCount} pages..."));
        try
        {
            var prog = new Progress<(int Done, int Total, string Status)>(p => ShowNotice(InfoBarSeverity.Informational, p.Status));
            var res = await DesktopDocumentEngine.ConvertPdfToTableAsync(_filePath, outPath, format, splitSheets, null, _unlockedPassword, prog, forceOcr);
            ShowNotice(res.Audit.AllPassed ? InfoBarSeverity.Success : InfoBarSeverity.Warning,
                L.S($"已提取 {res.RowCount} 行 × {res.ColumnCount} 列（{(res.Audit.AllPassed ? "自检通过" : $"{res.Audit.Warnings.Count} 项提示")}）：{res.OutputPath}",
                    $"Extracted {res.RowCount} rows × {res.ColumnCount} cols ({(res.Audit.AllPassed ? "Audit passed" : $"{res.Audit.Warnings.Count} warning(s)")}): {res.OutputPath}"),
                openPath: res.OutputPath);
            if (XamlRoot is not null)
            {
                await PdfAuditDialog.ShowAsync(XamlRoot, _filePath, res, _unlockedPassword, _onOpenPath,
                    () => ExportPdfTableAsync(format, splitSheets, forceOcr: true, reuseOutDir: outDir));
            }
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"PDF 转表格失败：{ex.Message}", $"PDF to table failed: {ex.Message}"));
        }
    }

    private void PopulateOutlineList()
    {
        _outlineList.Items.Clear();
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        foreach (var entry in _outlineEntries)
        {
            var g = new Grid { Padding = new Thickness(entry.Level * 12, 2, 4, 2) };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var t = new TextBlock { Text = entry.Title, FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis };
            var p = new TextBlock { Text = $"P.{entry.OneBasedPage}", FontSize = 11, Foreground = secondary, Margin = new Thickness(6, 0, 0, 0) };
            Grid.SetColumn(t, 0);
            Grid.SetColumn(p, 1);
            g.Children.Add(t);
            g.Children.Add(p);
            _outlineList.Items.Add(new ListViewItem { Content = g, Tag = entry.OneBasedPage });
        }
    }

    private string _lastQuery = string.Empty;

    private async Task ExecutePdfFindAsync(bool nextIfSame)
    {
        var q = _findBox?.Text?.Trim() ?? string.Empty;
        if (string.IsNullOrEmpty(q))
        {
            _lastQuery = string.Empty;
            _searchHits.Clear();
            _searchHitCursor = -1;
            if (_findStatusText is not null) _findStatusText.Text = string.Empty;
            if (_findPrevBtn is not null) _findPrevBtn.Visibility = Visibility.Collapsed;
            if (_findNextBtn is not null) _findNextBtn.Visibility = Visibility.Collapsed;
            return;
        }

        if (nextIfSame && string.Equals(q, _lastQuery, StringComparison.OrdinalIgnoreCase) && _searchHits.Count > 0)
        {
            JumpSearchHit(_searchHitCursor + 1);
            return;
        }

        _lastQuery = q;
        var hits = await Task.Run(() => DesktopDocumentEngine.SearchPdfPages(_filePath, q, _unlockedPassword));
        if (!string.Equals(_lastQuery, q, StringComparison.Ordinal)) return;

        _searchHits = hits;
        var navVis = hits.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
        if (_findPrevBtn is not null) _findPrevBtn.Visibility = navVis;
        if (_findNextBtn is not null) _findNextBtn.Visibility = navVis;

        if (hits.Count == 0)
        {
            _searchHitCursor = -1;
            if (_findStatusText is not null) _findStatusText.Text = L.S("未找到匹配文字（若为纯扫描页请点「OCR 文字」）", "No matches found (try OCR Text for scanned pages)");
        }
        else
        {
            JumpSearchHit(0);
        }
    }

    private void JumpSearchHit(int cursor)
    {
        if (_searchHits.Count == 0 || _pdfDoc is null) return;
        _searchHitCursor = (cursor % _searchHits.Count + _searchHits.Count) % _searchHits.Count;
        var (oneBasedPage, countOnPage) = _searchHits[_searchHitCursor];
        int totalMatches = _searchHits.Sum(h => h.MatchCount);
        if (_findStatusText is not null)
            _findStatusText.Text = L.S($"命中 {_searchHits.Count} 页（共 {totalMatches} 处）· 当前第 {oneBasedPage} 页（{countOnPage} 处）",
                $"Matched {_searchHits.Count} page(s) ({totalMatches} hits) · Page {oneBasedPage} ({countOnPage} hit(s))");
        _ = GoToPageAsync(Math.Min(oneBasedPage - 1, _pdfDoc.PageCount - 1));
    }

    private async Task RunSplitSinglePagesAsync()
    {
        if (_pdfDoc is null) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择拆分 PDF 保存目录", "Select Output Folder for Split PDFs"));
        if (string.IsNullOrEmpty(outDir)) return;
        ShowNotice(InfoBarSeverity.Informational, L.S($"正在无损拆分 {_pdfDoc.PageCount} 页 PDF...", $"Splitting {_pdfDoc.PageCount}-page PDF..."));
        try
        {
            var (target, count, _) = await DesktopDocumentEngine.SplitOrExtractPdfAsync(_filePath, outDir, null, splitIntoSinglePages: true, _unlockedPassword);
            ShowNotice(InfoBarSeverity.Success, L.S($"已无损拆分为 {count} 个单页 PDF：{target}", $"Split into {count} single-page PDFs: {target}"), openPath: target);
        }
        catch (Exception ex) { ShowNotice(InfoBarSeverity.Error, L.S($"拆分失败：{ex.Message}", $"Split failed: {ex.Message}")); }
    }

    private async Task RunCompressPdfAsync()
    {
        if (_pdfDoc is null) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择压缩后 PDF 保存目录", "Select Output Folder for Compressed PDF"));
        if (string.IsNullOrEmpty(outDir)) return;
        var outPath = Path.Combine(outDir, $"{Path.GetFileNameWithoutExtension(_filePath)}_slim.pdf");
        ShowNotice(InfoBarSeverity.Informational, L.S("正在压缩 PDF...", "Compressing PDF..."));
        try
        {
            var prog = new Progress<(int Done, int Total, string Status)>(p => ShowNotice(InfoBarSeverity.Informational, p.Status));
            await DesktopDocumentEngine.CompressPdfAsync(_filePath, outPath, 150, 0.75, _unlockedPassword, prog);
            long inLen = new FileInfo(_filePath).Length;
            long outLen = new FileInfo(outPath).Length;
            ShowNotice(InfoBarSeverity.Success, L.S($"压缩完成：{inLen:N0} B → {outLen:N0} B（{outPath}）", $"Compressed: {inLen:N0} B → {outLen:N0} B ({outPath})"), openPath: outPath);
        }
        catch (Exception ex) { ShowNotice(InfoBarSeverity.Error, L.S($"压缩失败：{ex.Message}", $"Compression failed: {ex.Message}")); }
    }

    private void ShowNotice(InfoBarSeverity severity, string message, string? openPath = null)
    {
        _infoBar.Severity = severity;
        _infoBar.Message = message;
        if (!string.IsNullOrEmpty(openPath))
        {
            var openBtn = new Button { Content = L.S("打开结果", "Open Result") };
            openBtn.Click += (_, _) => _onOpenPath(openPath);
            _infoBar.ActionButton = openBtn;
        }
        else
        {
            _infoBar.ActionButton = null;
        }
        _infoBar.IsOpen = true;
    }
}

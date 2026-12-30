using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics.Imaging;
using Windows.Storage;

namespace ShorePrismApp.Views;

/// <summary>
/// Streamlined Windows 11 Desktop Tools Workbench (Fluent Cards + Strict Contextual Visibility):
/// 0. PDF Tools (PDF -> Excel/CSV with 4-dim Audit, Word/MD, PNG/JPEG, Lossless Split/Extract/Unlock, Slim, and Multi-PDF+Image Lossless Merge)
/// 1. Compress & Extract (UTF-8 ZIP packaging, multi-format extraction with smart anti-nesting)
/// 2. Image, Table & Text Conversion (Batch Image Convert, CSV/JSONL -> Excel .xlsx, UTF-8/BOM/GB18030/UTF-16LE, JSON Pretty)
/// 3. Native Encryption Vault (.spvault AES-256-GCM + Keyfile)
/// 4. File Checksums & Integrity (SHA-256, SHA3-256, MD5 with 1-click copy & live Expected Hash Comparison)
/// 5. Dual-File Diff Comparison (LCS line-by-line diff + .diff export)
/// </summary>
public sealed class ToolsView : Grid
{
    static ToolsView()
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
    }

    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string> _onOpenInViewer;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private readonly Grid _tabContentHost = new();
    private readonly TextBlock _pageTitleText = new() { FontSize = 22, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 4) };
    private UIElement? _pdfPanel;
    private UIElement? _archivePanel;
    private UIElement? _convertPanel;
    private UIElement? _vaultPanel;
    private UIElement? _hashPanel;
    private UIElement? _diffPanel;

    // Vault tab controls
    private string? _vaultTargetPath;
    private readonly TextBlock _vaultTargetText = new() { Text = "尚未选择要加密/解密的文件或文件夹" };
    private readonly PasswordBox _vaultPwBox = new() { PlaceholderText = "输入口令（支持中英文，可与密钥文件组合）", Width = 320 };
    private readonly List<string> _vaultKeyfiles = [];
    private readonly TextBlock _vaultKeyfilesText = new() { Text = "未添加密钥文件（可选，支持图片/音频/PDF等任意文件）" };
    private readonly Button _vaultClearKfBtn = new() { Content = "清除密钥文件", Visibility = Visibility.Collapsed };
    private readonly Button _vaultEncBtn = new() { Content = "加密为 .spvault…", Visibility = Visibility.Collapsed };
    private readonly Button _vaultDecBtn = new() { Content = "解密还原 .spvault…", Visibility = Visibility.Collapsed };
    private readonly InfoBar _vaultInfo = new() { IsOpen = false };

    // PDF tab controls
    private string? _pdfSourcePath;
    private readonly TextBlock _pdfSelectedText = new() { Text = "尚未选择 PDF 文件" };
    private readonly ComboBox _pdfTargetCombo = new() { Width = 260 };
    private readonly TextBox _pdfRangeBox = new() { PlaceholderText = "页码范围（留空=全部，如 1-5, 8）", Width = 220, Visibility = Visibility.Collapsed };
    private readonly PasswordBox _pdfPasswordBox = new() { PlaceholderText = "原 PDF 密码（无密码留空）", Width = 220, Visibility = Visibility.Collapsed };
    private readonly Button _pdfRunBtn = new() { Content = "选择保存目录并执行…", Visibility = Visibility.Collapsed };
    private readonly InfoBar _pdfInfo = new() { IsOpen = false };
    private readonly List<string> _mergeInputs = [];
    private readonly TextBlock _mergeInputsText = new() { Text = "尚未选择待合并的 PDF 或图片" };
    private readonly Button _mergeClearBtn = new() { Content = "清空", Visibility = Visibility.Collapsed };
    private readonly Button _mergeRunBtn = new() { Content = "无损合并为单个 PDF…", Visibility = Visibility.Collapsed };

    // Archive tab controls
    private readonly List<string> _compressInputs = [];
    private readonly ListView _compressInputList = new() { MaxHeight = 140, Visibility = Visibility.Collapsed };
    private readonly Button _compressClearBtn = new() { Content = "清空", Visibility = Visibility.Collapsed };
    private readonly StackPanel _compressRunRow = new() { Orientation = Orientation.Horizontal, Spacing = 10, Visibility = Visibility.Collapsed };
    private readonly TextBox _archiveNameBox = new() { PlaceholderText = "例如 archive.zip", Text = "archive.zip" };
    private readonly InfoBar _archiveInfo = new() { IsOpen = false };
    private string? _extractArchivePath;
    private readonly TextBlock _extractSelectedText = new() { Text = "尚未选择归档文件" };
    private readonly CheckBox _flattenExtractCheck = new() { Content = "智能消除冗余双层同名文件夹套娃", IsChecked = true, Visibility = Visibility.Collapsed };
    private readonly Button _extractRunBtn = new() { Content = "选择目录并解压…", Visibility = Visibility.Collapsed };

    // Convert tab controls
    private readonly List<string> _convertInputs = [];
    private readonly TextBlock _convertSelectedText = new() { Text = "尚未选择文件（支持多选图片批量转换）" };
    private readonly ComboBox _convertTargetCombo = new() { Width = 270, Visibility = Visibility.Collapsed };
    private readonly Button _convertRunBtn = new() { Content = "开始转换", Visibility = Visibility.Collapsed };
    private readonly InfoBar _convertInfo = new() { IsOpen = false };

    // Hash tab controls
    private string? _hashInputPath;
    private readonly TextBlock _hashSelectedText = new() { Text = "尚未选择文件" };
    private readonly StackPanel _hashResultPanel = new() { Spacing = 8 };
    private readonly ProgressRing _hashSpinner = new() { IsActive = false, Width = 20, Height = 20, Visibility = Visibility.Collapsed };
    private readonly TextBox _expectedHashBox = new() { PlaceholderText = "粘贴预期哈希值（SHA-256 / SHA3-256 / MD5）自动比对…", Visibility = Visibility.Collapsed };
    private readonly InfoBar _hashCompareBar = new() { IsOpen = false, IsClosable = false };
    private string _lastSha256 = "", _lastSha3 = "", _lastMd5 = "";

    // Diff tab controls
    private string? _diffPathA, _diffPathB;
    private string _lastUnifiedDiff = "";
    private readonly TextBlock _diffFileAText = new() { Text = "文件 A：尚未选择" };
    private readonly TextBlock _diffFileBText = new() { Text = "文件 B：尚未选择" };
    private readonly Button _diffRunBtn = new() { Content = "开始对比", Visibility = Visibility.Collapsed };
    private readonly Button _diffExportBtn = new() { Content = "导出 .diff 补丁…", Visibility = Visibility.Collapsed };
    private readonly TextBlock _diffStatsText = new() { FontSize = 12.5, VerticalAlignment = VerticalAlignment.Center };
    private readonly ListView _diffListView = new() { SelectionMode = ListViewSelectionMode.None, MaxHeight = 460, Visibility = Visibility.Collapsed };
    private readonly InfoBar _diffInfo = new() { IsOpen = false };

    public ToolsView(Func<IntPtr> getHwnd, Action<string> onOpenInViewer)
    {
        _getHwnd = getHwnd;
        _onOpenInViewer = onOpenInViewer;
        BuildLayout();
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    public void SelectToolTab(int index, string? seedPath = null)
    {
        _tabContentHost.Children.Clear();
        (_pageTitleText.Text, var target) = index switch
        {
            1 => ("压缩与解压", _archivePanel),
            2 => ("图片与表格转换", _convertPanel),
            3 => ("加密保险库", _vaultPanel),
            4 => ("哈希与完整性校验", _hashPanel),
            5 => ("双文件差异对比", _diffPanel),
            _ => ("PDF 转换与处理", _pdfPanel)
        };
        if (target is not null) _tabContentHost.Children.Add(target);

        if (string.IsNullOrEmpty(seedPath) || (!File.Exists(seedPath) && !Directory.Exists(seedPath))) return;

        var ext = Path.GetExtension(seedPath).ToLowerInvariant();
        if (index == 0 && ext == ".pdf")
        {
            SetPdfSource(seedPath);
        }
        else if (index == 1)
        {
            if (File.Exists(seedPath) && IsArchiveExt(seedPath))
            {
                SetExtractSource(seedPath);
            }
            else if (!_compressInputs.Contains(seedPath, StringComparer.OrdinalIgnoreCase))
            {
                _compressInputs.Add(seedPath);
                RefreshCompressList();
            }
        }
        else if (index == 2 && File.Exists(seedPath))
        {
            SetConvertInputs([seedPath]);
        }
        else if (index == 3)
        {
            SetVaultTarget(seedPath);
        }
        else if (index == 4 && File.Exists(seedPath))
        {
            _hashInputPath = seedPath;
            _hashSelectedText.Text = seedPath;
            _ = ComputeHashesAsync(seedPath);
        }
        else if (index == 5 && File.Exists(seedPath))
        {
            _diffPathA = seedPath;
            _diffFileAText.Text = $"文件 A：{seedPath}";
            UpdateDiffButtons();
        }
    }

    private void SetPdfSource(string path)
    {
        _pdfSourcePath = path;
        _pdfSelectedText.Text = path;
        _pdfRangeBox.Visibility = Visibility.Visible;
        _pdfPasswordBox.Visibility = Visibility.Visible;
        _pdfRunBtn.Visibility = Visibility.Visible;
    }

    private void SetExtractSource(string path)
    {
        _extractArchivePath = path;
        _extractSelectedText.Text = path;
        _flattenExtractCheck.Visibility = Visibility.Visible;
        _extractRunBtn.Visibility = Visibility.Visible;
    }

    private void SetConvertInputs(IReadOnlyList<string> files)
    {
        _convertInputs.Clear();
        _convertInputs.AddRange(files);
        bool hasFiles = _convertInputs.Count > 0;
        _convertSelectedText.Text = !hasFiles
            ? "尚未选择文件（支持多选图片批量转换）"
            : (_convertInputs.Count == 1 ? _convertInputs[0] : $"已选择 {_convertInputs.Count} 个文件（首个：{Path.GetFileName(_convertInputs[0])}）");
        _convertTargetCombo.Visibility = hasFiles ? Visibility.Visible : Visibility.Collapsed;
        _convertRunBtn.Visibility = hasFiles ? Visibility.Visible : Visibility.Collapsed;

        if (!hasFiles) return;

        var firstExt = Path.GetExtension(_convertInputs[0]).ToLowerInvariant();
        _convertTargetCombo.Items.Clear();
        if (firstExt is ".png" or ".jpg" or ".jpeg" or ".webp" or ".bmp" or ".tif" or ".tiff" or ".gif" or ".ico")
        {
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "图片批量 → PNG (.png)", Tag = "img_png" });
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "图片批量 → JPEG (.jpg)", Tag = "img_jpg" });
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "图片批量 → BMP (.bmp)", Tag = "img_bmp" });
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "图片批量 → TIFF (.tif)", Tag = "img_tif" });
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "图片批量 → 单页 PDF (.pdf)", Tag = "img_pdf" });
        }
        else if (firstExt is ".csv" or ".tsv" or ".jsonl" or ".ndjson")
        {
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "表格 → Excel 工作簿 (.xlsx)", Tag = "table_xlsx" });
            AddTextEncodingOptions();
        }
        else if (firstExt is ".json" or ".geojson" or ".har")
        {
            _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "JSON → 格式化缩进 (.pretty.json)", Tag = "json_pretty" });
            AddTextEncodingOptions();
        }
        else
        {
            AddTextEncodingOptions();
        }
        _convertTargetCombo.SelectedIndex = 0;
    }

    private void AddTextEncodingOptions()
    {
        _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "文本 → UTF-8 无 BOM (LF)", Tag = "txt_utf8_lf" });
        _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "文本 → UTF-8 带 BOM (CRLF)", Tag = "txt_utf8bom_crlf" });
        _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "文本 → GB18030 / GBK (CRLF)", Tag = "txt_gb18030" });
        _convertTargetCombo.Items.Add(new ComboBoxItem { Content = "文本 → UTF-16 LE (CRLF)", Tag = "txt_utf16le" });
    }

    private void SetVaultTarget(string path)
    {
        _vaultTargetPath = path;
        _vaultTargetText.Text = path;
        bool isVaultFile = File.Exists(path) && path.EndsWith(".spvault", StringComparison.OrdinalIgnoreCase);
        _vaultEncBtn.Visibility = isVaultFile ? Visibility.Collapsed : Visibility.Visible;
        _vaultDecBtn.Visibility = isVaultFile ? Visibility.Visible : Visibility.Collapsed;
    }

    private static bool IsArchiveExt(string path) =>
        Path.GetExtension(path).ToLowerInvariant() is ".zip" or ".tar" or ".gz" or ".tgz" or ".7z" or ".rar" or ".xz" or ".bz2" or ".zst";

    private void BuildLayout()
    {
        Padding = new Thickness(28, 18, 28, 16);
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        _pdfPanel = BuildPdfContent();
        _archivePanel = BuildArchiveContent();
        _convertPanel = BuildConvertContent();
        _vaultPanel = BuildVaultContent();
        _hashPanel = BuildHashContent();
        _diffPanel = BuildDiffContent();

        Grid.SetRow(_pageTitleText, 0);
        Grid.SetRow(_tabContentHost, 1);
        Children.Add(_pageTitleText);
        Children.Add(_tabContentHost);
        SelectToolTab(0);
    }

    private static Border MakeCard(UIElement content) => new()
    {
        CornerRadius = new CornerRadius(8),
        Padding = new Thickness(16),
        BorderThickness = new Thickness(1),
        BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
        Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
        Child = content
    };

    // MARK: 1. Native Desktop PDF Tools

    private UIElement BuildPdfContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 800, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        stack.Children.Add(_pdfInfo);

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _pdfSelectedText.Foreground = secondary;
        _mergeInputsText.Foreground = secondary;

        // Card A: PDF -> Excel / CSV / Word / Markdown / PNG / JPEG / Split / Extract / Slim
        var convStack = new StackPanel { Spacing = 10 };
        convStack.Children.Add(new TextBlock { Text = "PDF 离线转换、拆分与压缩", FontSize = 15, FontWeight = FontWeights.SemiBold });
        convStack.Children.Add(new TextBlock { Text = "本地直接将 PDF 转为 Excel 表格（含四维质量自检与 OCR 抽样核验）、CSV、Word (.docx)、Markdown、高清图片，或按页码无损拆分、脱密另存与压缩瘦身。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });
        convStack.Children.Add(_pdfSelectedText);

        _pdfTargetCombo.Items.Add("转为 Excel 表格 (.xlsx · 坐标分列合并)");
        _pdfTargetCombo.Items.Add("转为 Excel 表格 (.xlsx · 按页分工作表)");
        _pdfTargetCombo.Items.Add("转为 CSV 表格 (.csv · 坐标分列)");
        _pdfTargetCombo.Items.Add("转为 Word 文档 (.docx)");
        _pdfTargetCombo.Items.Add("转为 Markdown (.md)");
        _pdfTargetCombo.Items.Add("批量导出为高清 PNG 图片");
        _pdfTargetCombo.Items.Add("批量导出为 JPEG 图片");
        _pdfTargetCombo.Items.Add("无损拆分为多个单页 PDF");
        _pdfTargetCombo.Items.Add("按页码无损提取 / 移除密码另存 PDF");
        _pdfTargetCombo.Items.Add("压缩瘦身 PDF (150 DPI 重采样)");
        _pdfTargetCombo.SelectedIndex = 0;

        var row1 = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var pickPdfBtn = new Button { Content = "选择 PDF…" };
        pickPdfBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择 PDF 文件");
            if (files.Count > 0) SetPdfSource(files[0]);
        };
        row1.Children.Add(pickPdfBtn);
        row1.Children.Add(_pdfTargetCombo);
        convStack.Children.Add(row1);

        var row2 = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        row2.Children.Add(_pdfRangeBox);
        row2.Children.Add(_pdfPasswordBox);
        convStack.Children.Add(row2);

        _pdfRunBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _pdfRunBtn.Click += (_, _) => _ = RunPdfConvertAsync();
        convStack.Children.Add(_pdfRunBtn);
        stack.Children.Add(MakeCard(convStack));

        // Card B: Lossless Multi-PDF + Image Merger
        var mergeStack = new StackPanel { Spacing = 10 };
        mergeStack.Children.Add(new TextBlock { Text = "合并多份 PDF 与图片", FontSize = 15, FontWeight = FontWeights.SemiBold });
        mergeStack.Children.Add(new TextBlock { Text = "按添加顺序将多份 PDF（无损保留原矢量文字）与 PNG / JPEG / BMP / TIFF 图片合并为一个标准 PDF 文档。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });
        mergeStack.Children.Add(_mergeInputsText);

        var mRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var pickMergeBtn = new Button { Content = "添加 PDF 或图片…" };
        pickMergeBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择要合并的 PDF 或图片");
            if (files.Count > 0)
            {
                foreach (var f in files)
                    if (!_mergeInputs.Contains(f, StringComparer.OrdinalIgnoreCase)) _mergeInputs.Add(f);
                RefreshMergeInputs();
            }
        };
        _mergeClearBtn.Click += (_, _) => { _mergeInputs.Clear(); RefreshMergeInputs(); };
        _mergeRunBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _mergeRunBtn.Click += (_, _) => _ = RunMergePdfsAndImagesAsync();
        mRow.Children.Add(pickMergeBtn);
        mRow.Children.Add(_mergeClearBtn);
        mRow.Children.Add(_mergeRunBtn);
        mergeStack.Children.Add(mRow);
        stack.Children.Add(MakeCard(mergeStack));

        return new ScrollViewer { Content = stack };
    }

    private void RefreshMergeInputs()
    {
        bool has = _mergeInputs.Count > 0;
        _mergeInputsText.Text = !has
            ? "尚未选择待合并的 PDF 或图片"
            : $"已按顺序添加 {_mergeInputs.Count} 个文件：{string.Join(" → ", _mergeInputs.Take(4).Select(Path.GetFileName))}{(_mergeInputs.Count > 4 ? " …" : "")}";
        _mergeClearBtn.Visibility = has ? Visibility.Visible : Visibility.Collapsed;
        _mergeRunBtn.Visibility = has ? Visibility.Visible : Visibility.Collapsed;
    }

    private async Task RunPdfConvertAsync(bool forceOcr = false, string? reuseOutDir = null)
    {
        if (string.IsNullOrEmpty(_pdfSourcePath) || !File.Exists(_pdfSourcePath))
        {
            ShowBar(_pdfInfo, InfoBarSeverity.Warning, "请先选择一个 PDF 文件。");
            return;
        }
        var outDir = reuseOutDir ?? NativeFileDialog.PickFolder(_getHwnd(), "选择输出保存目录");
        if (string.IsNullOrEmpty(outDir)) return;

        int mode = _pdfTargetCombo.SelectedIndex;
        var range = _pdfRangeBox.Text.Trim();
        var pw = string.IsNullOrEmpty(_pdfPasswordBox.Password) ? null : _pdfPasswordBox.Password;
        var stem = Path.GetFileNameWithoutExtension(_pdfSourcePath);
        var prog = new Progress<(int Done, int Total, string Status)>(p => ShowBar(_pdfInfo, InfoBarSeverity.Informational, p.Status));

        try
        {
            if (mode is 0 or 1 or 2)
            {
                var fmt = mode == 2 ? "csv" : "xlsx";
                var splitSheets = mode == 1;
                var outPath = Path.Combine(outDir, $"{stem}.{fmt}");
                ShowBar(_pdfInfo, InfoBarSeverity.Informational, forceOcr ? $"正在使用纯离线 OCR 重转 .{fmt}..." : $"正在识别坐标并提取表格为 .{fmt}...");
                var res = await DesktopDocumentEngine.ConvertPdfToTableAsync(_pdfSourcePath, outPath, fmt, splitSheets, range, pw, prog, forceOcr);
                ShowBar(_pdfInfo, res.Audit.AllPassed ? InfoBarSeverity.Success : InfoBarSeverity.Warning,
                    $"表格提取完成（{res.RowCount} 行 × {res.ColumnCount} 列 · {(res.Audit.AllPassed ? "自检通过" : $"{res.Audit.Warnings.Count} 项提示")}）：{res.OutputPath}",
                    openPath: res.OutputPath);
                if (XamlRoot is not null)
                {
                    await PdfAuditDialog.ShowAsync(XamlRoot, _pdfSourcePath, res, pw, _onOpenInViewer,
                        () => RunPdfConvertAsync(forceOcr: true, reuseOutDir: outDir));
                }
            }
            else if (mode == 3 || mode == 4)
            {
                var kind = mode == 3 ? "docx" : "md";
                var outPath = Path.Combine(outDir, $"{stem}.{kind}");
                ShowBar(_pdfInfo, InfoBarSeverity.Informational, $"正在识别并生成 .{kind}...");
                await DesktopDocumentEngine.ConvertPdfViaOcrAsync(_pdfSourcePath, outPath, kind, range, pw, prog);
                ShowBar(_pdfInfo, InfoBarSeverity.Success, $"转换完成：{outPath}", openPath: outPath);
            }
            else if (mode == 5 || mode == 6)
            {
                var fmt = mode == 5 ? "png" : "jpg";
                var subDir = Path.Combine(outDir, $"{stem}_{fmt}");
                ShowBar(_pdfInfo, InfoBarSeverity.Informational, "正在批量导出 PDF 页面...");
                int n = await DesktopDocumentEngine.ExportPdfPagesToImagesAsync(_pdfSourcePath, subDir, fmt, 200, range, pw, prog);
                ShowBar(_pdfInfo, InfoBarSeverity.Success, $"已导出 {n} 页图片至：{subDir}", openPath: subDir);
            }
            else if (mode == 7 || mode == 8)
            {
                bool splitSingles = mode == 7;
                ShowBar(_pdfInfo, InfoBarSeverity.Informational, splitSingles ? "正在无损拆分为单页 PDF..." : "正在无损提取 PDF 页面...");
                var suffix = (!string.IsNullOrEmpty(pw) && string.IsNullOrEmpty(range)) ? "_unlocked" : "_extracted";
                var (target, cnt, _) = await DesktopDocumentEngine.SplitOrExtractPdfAsync(_pdfSourcePath, outDir, range, splitSingles, pw, suffix);
                ShowBar(_pdfInfo, InfoBarSeverity.Success, splitSingles ? $"已拆分为 {cnt} 个单页 PDF：{target}" : $"已无损保存 {cnt} 页 PDF：{target}", openPath: target);
            }
            else
            {
                var outPath = Path.Combine(outDir, $"{stem}_slim.pdf");
                ShowBar(_pdfInfo, InfoBarSeverity.Informational, "正在压缩瘦身 PDF...");
                await DesktopDocumentEngine.CompressPdfAsync(_pdfSourcePath, outPath, 150, 0.75, pw, prog);
                long inB = new FileInfo(_pdfSourcePath).Length, outB = new FileInfo(outPath).Length;
                ShowBar(_pdfInfo, InfoBarSeverity.Success, $"压缩完成：{inB:N0} B → {outB:N0} B（{outPath}）", openPath: outPath);
            }
        }
        catch (Exception ex)
        {
            ShowBar(_pdfInfo, InfoBarSeverity.Error, $"处理失败：{ex.Message}");
        }
    }

    private async Task RunMergePdfsAndImagesAsync()
    {
        if (_mergeInputs.Count == 0) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), "选择合并 PDF 保存目录");
        if (string.IsNullOrEmpty(outDir)) return;

        var outPath = Path.Combine(outDir, $"合并文档_{_mergeInputs.Count}项.pdf");
        ShowBar(_pdfInfo, InfoBarSeverity.Informational, "正在无损合并 PDF 与图片...");
        try
        {
            var prog = new Progress<string>(s => ShowBar(_pdfInfo, InfoBarSeverity.Informational, s));
            var pw = string.IsNullOrEmpty(_pdfPasswordBox.Password) ? null : _pdfPasswordBox.Password;
            var (savedPath, totalPages) = await DesktopDocumentEngine.MergePdfsAndImagesAsync(_mergeInputs, outPath, pw, prog);
            ShowBar(_pdfInfo, InfoBarSeverity.Success, $"合并完成（共 {totalPages} 页）：{savedPath}", openPath: savedPath);
        }
        catch (Exception ex)
        {
            ShowBar(_pdfInfo, InfoBarSeverity.Error, $"合并失败：{ex.Message}");
        }
    }

    // MARK: 2. Compress & Extract

    private UIElement BuildArchiveContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 800, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _extractSelectedText.Foreground = secondary;
        stack.Children.Add(_archiveInfo);

        var compStack = new StackPanel { Spacing = 10 };
        compStack.Children.Add(new TextBlock { Text = "创建 ZIP 压缩包", FontSize = 15, FontWeight = FontWeights.SemiBold });
        compStack.Children.Add(new TextBlock { Text = "打包多个文件或文件夹为标准 UTF-8 ZIP 归档，不修改原文件。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });

        var compBtns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var addFilesBtn = new Button { Content = "添加文件…" };
        addFilesBtn.Click += (_, _) =>
        {
            foreach (var f in NativeFileDialog.PickFiles(_getHwnd(), "选择要压缩的文件"))
                if (!_compressInputs.Contains(f, StringComparer.OrdinalIgnoreCase)) _compressInputs.Add(f);
            RefreshCompressList();
        };
        var addFolderBtn = new Button { Content = "添加文件夹…" };
        addFolderBtn.Click += (_, _) =>
        {
            var dir = NativeFileDialog.PickFolder(_getHwnd(), "选择要压缩的文件夹");
            if (!string.IsNullOrEmpty(dir) && !_compressInputs.Contains(dir, StringComparer.OrdinalIgnoreCase))
            {
                _compressInputs.Add(dir);
                RefreshCompressList();
            }
        };
        _compressClearBtn.Click += (_, _) => { _compressInputs.Clear(); RefreshCompressList(); };
        compBtns.Children.Add(addFilesBtn);
        compBtns.Children.Add(addFolderBtn);
        compBtns.Children.Add(_compressClearBtn);
        compStack.Children.Add(compBtns);
        compStack.Children.Add(_compressInputList);

        _archiveNameBox.Width = 260;
        var createZipBtn = new Button { Content = "选择目录并压缩…", Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        createZipBtn.Click += (_, _) => _ = RunCompressAsync();
        _compressRunRow.Children.Add(_archiveNameBox);
        _compressRunRow.Children.Add(createZipBtn);
        compStack.Children.Add(_compressRunRow);
        stack.Children.Add(MakeCard(compStack));

        var extStack = new StackPanel { Spacing = 10 };
        extStack.Children.Add(new TextBlock { Text = "解压归档文件", FontSize = 15, FontWeight = FontWeights.SemiBold });
        extStack.Children.Add(new TextBlock { Text = "支持 ZIP、TAR、TAR.GZ、7z、RAR、XZ、ZST 等常见归档格式。", FontSize = 12.5, Foreground = secondary });
        extStack.Children.Add(_extractSelectedText);
        extStack.Children.Add(_flattenExtractCheck);

        var extBtns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var pickArcBtn = new Button { Content = "选择压缩包…" };
        pickArcBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择归档文件");
            if (files.Count > 0) SetExtractSource(files[0]);
        };
        _extractRunBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _extractRunBtn.Click += (_, _) => _ = RunExtractAsync();
        extBtns.Children.Add(pickArcBtn);
        extBtns.Children.Add(_extractRunBtn);
        extStack.Children.Add(extBtns);
        stack.Children.Add(MakeCard(extStack));

        return new ScrollViewer { Content = stack };
    }

    private void RefreshCompressList()
    {
        _compressInputList.Items.Clear();
        foreach (var item in _compressInputs)
            _compressInputList.Items.Add(new TextBlock { Text = item, FontFamily = _monoFont, FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis });

        var vis = _compressInputs.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        _compressClearBtn.Visibility = vis;
        _compressInputList.Visibility = vis;
        _compressRunRow.Visibility = vis;

        if (_compressInputs.Count == 1)
        {
            var baseName = Path.GetFileNameWithoutExtension(_compressInputs[0].TrimEnd('\\', '/'));
            if (!string.IsNullOrEmpty(baseName)) _archiveNameBox.Text = $"{baseName}.zip";
        }
    }

    private async Task RunCompressAsync()
    {
        if (_compressInputs.Count == 0) { ShowBar(_archiveInfo, InfoBarSeverity.Warning, "请先添加文件或文件夹。"); return; }
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), "选择 ZIP 保存目录");
        if (string.IsNullOrEmpty(outDir)) return;

        var name = _archiveNameBox.Text.Trim();
        if (string.IsNullOrEmpty(name)) name = "archive.zip";
        if (!name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) name += ".zip";
        var outPath = Path.Combine(outDir, name);

        ShowBar(_archiveInfo, InfoBarSeverity.Informational, "正在压缩...");
        var inputs = _compressInputs.ToList();
        try
        {
            await Task.Run(() =>
            {
                if (File.Exists(outPath)) File.Delete(outPath);
                using var archive = ZipFile.Open(outPath, ZipArchiveMode.Create, Encoding.UTF8);
                foreach (var src in inputs)
                {
                    if (File.Exists(src)) archive.CreateEntryFromFile(src, Path.GetFileName(src), CompressionLevel.Optimal);
                    else if (Directory.Exists(src))
                    {
                        var rootName = Path.GetFileName(src.TrimEnd('\\', '/'));
                        foreach (var file in Directory.EnumerateFiles(src, "*", SearchOption.AllDirectories))
                        {
                            var rel = Path.GetRelativePath(src, file).Replace('\\', '/');
                            archive.CreateEntryFromFile(file, $"{rootName}/{rel}", CompressionLevel.Optimal);
                        }
                    }
                }
            });
            ShowBar(_archiveInfo, InfoBarSeverity.Success, $"压缩完成：{outPath}", openPath: outPath);
        }
        catch (Exception ex) { ShowBar(_archiveInfo, InfoBarSeverity.Error, $"压缩失败：{ex.Message}"); }
    }

    private async Task RunExtractAsync()
    {
        if (string.IsNullOrEmpty(_extractArchivePath) || !File.Exists(_extractArchivePath)) { ShowBar(_archiveInfo, InfoBarSeverity.Warning, "请先选择归档文件。"); return; }
        var targetRoot = NativeFileDialog.PickFolder(_getHwnd(), "选择解压目录");
        if (string.IsNullOrEmpty(targetRoot)) return;

        var stem = Path.GetFileNameWithoutExtension(_extractArchivePath);
        var outDir = Path.Combine(targetRoot, stem);
        Directory.CreateDirectory(outDir);
        bool flatten = _flattenExtractCheck.IsChecked == true;
        ShowBar(_archiveInfo, InfoBarSeverity.Informational, "正在解压...");
        var arcPath = _extractArchivePath;
        try
        {
            await Task.Run(() =>
            {
                if (arcPath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                    ZipFile.ExtractToDirectory(arcPath, outDir, Encoding.UTF8, overwriteFiles: true);
                else
                {
                    var psi = new ProcessStartInfo("tar.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true };
                    psi.ArgumentList.Add("-xf"); psi.ArgumentList.Add(arcPath); psi.ArgumentList.Add("-C"); psi.ArgumentList.Add(outDir);
                    using var p = Process.Start(psi)!;
                    var err = p.StandardError.ReadToEnd();
                    p.WaitForExit();
                    if (p.ExitCode != 0) throw new InvalidOperationException(string.IsNullOrWhiteSpace(err) ? $"退出码 {p.ExitCode}" : err.Trim());
                }

                // Smart anti-nesting: if outDir contains ONLY 1 subfolder and 0 loose files, lift its contents up!
                if (flatten)
                {
                    var files = Directory.GetFiles(outDir);
                    var subDirs = Directory.GetDirectories(outDir);
                    if (files.Length == 0 && subDirs.Length == 1)
                    {
                        var inner = subDirs[0];
                        var tempHold = Path.Combine(targetRoot, $".sp_flat_{Guid.NewGuid():N}");
                        Directory.Move(inner, tempHold);
                        foreach (var f in Directory.GetFiles(tempHold))
                            File.Move(f, Path.Combine(outDir, Path.GetFileName(f)), overwrite: true);
                        foreach (var d in Directory.GetDirectories(tempHold))
                        {
                            var dstSub = Path.Combine(outDir, Path.GetFileName(d));
                            if (Directory.Exists(dstSub)) Directory.Delete(dstSub, true);
                            Directory.Move(d, dstSub);
                        }
                        Directory.Delete(tempHold, true);
                    }
                }
            });
            ShowBar(_archiveInfo, InfoBarSeverity.Success, $"解压完成：{outDir}", openPath: outDir);
        }
        catch (Exception ex) { ShowBar(_archiveInfo, InfoBarSeverity.Error, $"解压失败：{ex.Message}"); }
    }

    // MARK: 3. Batch Image, Table & Text Conversion

    private UIElement BuildConvertContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 800, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _convertSelectedText.Foreground = secondary;
        stack.Children.Add(_convertInfo);

        var cardStack = new StackPanel { Spacing = 12 };
        cardStack.Children.Add(new TextBlock { Text = "批量图片、表格与文本编码转换", FontSize = 15, FontWeight = FontWeights.SemiBold });
        cardStack.Children.Add(new TextBlock { Text = "支持多张图片批量互转、CSV / TSV / JSONL 一键转为真 Excel (.xlsx) 工作簿、文本编码（UTF-8 / UTF-8 BOM / GB18030 / UTF-16LE）与 JSON 格式化。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });
        cardStack.Children.Add(_convertSelectedText);

        var pickBtn = new Button { Content = "选择文件（可多选）…" };
        pickBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择源文件");
            if (files.Count > 0) SetConvertInputs(files);
        };

        _convertRunBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _convertRunBtn.Click += (_, _) => _ = RunConvertAsync();

        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        row.Children.Add(pickBtn);
        row.Children.Add(_convertTargetCombo);
        row.Children.Add(_convertRunBtn);
        cardStack.Children.Add(row);

        stack.Children.Add(MakeCard(cardStack));
        return new ScrollViewer { Content = stack };
    }

    private async Task RunConvertAsync()
    {
        if (_convertInputs.Count == 0) { ShowBar(_convertInfo, InfoBarSeverity.Warning, "请先选择需要转换的文件。"); return; }
        var modeTag = (_convertTargetCombo.SelectedItem as ComboBoxItem)?.Tag as string ?? "txt_utf8_lf";
        ShowBar(_convertInfo, InfoBarSeverity.Informational, "正在转换...");

        try
        {
            string? lastOut = null;
            int ok = 0;

            foreach (var src in _convertInputs)
            {
                if (!File.Exists(src)) continue;
                var dir = Path.GetDirectoryName(src) ?? Environment.GetFolderPath(Environment.SpecialFolder.Desktop);
                var stem = Path.GetFileNameWithoutExtension(src);

                if (modeTag == "img_pdf")
                {
                    var outPath = Path.Combine(dir, $"{stem}.pdf");
                    await DesktopDocumentEngine.MergeImagesToPdfAsync([src], outPath);
                    lastOut = outPath;
                }
                else if (modeTag.StartsWith("img_", StringComparison.Ordinal))
                {
                    Guid encoderId = modeTag switch { "img_png" => BitmapEncoder.PngEncoderId, "img_jpg" => BitmapEncoder.JpegEncoderId, "img_bmp" => BitmapEncoder.BmpEncoderId, _ => BitmapEncoder.TiffEncoderId };
                    string ext = modeTag switch { "img_png" => ".png", "img_jpg" => ".jpg", "img_bmp" => ".bmp", _ => ".tif" };
                    var outPath = Path.Combine(dir, $"{stem}_converted{ext}");
                    var srcFile = await StorageFile.GetFileFromPathAsync(src);
                    using var inStream = await srcFile.OpenAsync(FileAccessMode.Read);
                    var decoder = await BitmapDecoder.CreateAsync(inStream);
                    using var softBmp = await decoder.GetSoftwareBitmapAsync();
                    var folder = await StorageFolder.GetFolderFromPathAsync(dir);
                    var dstFile = await folder.CreateFileAsync(Path.GetFileName(outPath), CreationCollisionOption.ReplaceExisting);
                    using var outStream = await dstFile.OpenAsync(FileAccessMode.ReadWrite);
                    var encoder = await BitmapEncoder.CreateAsync(encoderId, outStream);
                    encoder.SetSoftwareBitmap(softBmp);
                    await encoder.FlushAsync();
                    lastOut = outPath;
                }
                else if (modeTag == "table_xlsx")
                {
                    var table = SwiftCoreBridge.ParseCsv(src, 10000) ?? throw new InvalidOperationException("无法解析表格数据");
                    var outPath = Path.Combine(dir, $"{stem}.xlsx");
                    DesktopDocumentEngine.WriteXlsx(outPath, stem, table.Headers, table.Rows);
                    lastOut = outPath;
                }
                else if (modeTag.StartsWith("txt_", StringComparison.Ordinal))
                {
                    var preview = SwiftCoreBridge.ReadTextPreview(src, 32 * 1024 * 1024);
                    var text = preview?.Text ?? await File.ReadAllTextAsync(src);
                    bool crlf = modeTag != "txt_utf8_lf";
                    var norm = text.Replace("\r\n", "\n").Replace("\r", "\n");
                    if (crlf) norm = norm.Replace("\n", "\r\n");

                    var (enc, tagLabel) = modeTag switch
                    {
                        "txt_utf8bom_crlf" => ((Encoding)new UTF8Encoding(true), "utf8bom"),
                        "txt_gb18030" => (Encoding.GetEncoding("GB18030"), "gb18030"),
                        "txt_utf16le" => (Encoding.Unicode, "utf16le"),
                        _ => (new UTF8Encoding(false), "utf8")
                    };
                    var outPath = Path.Combine(dir, $"{stem}_{tagLabel}{Path.GetExtension(src)}");
                    await File.WriteAllBytesAsync(outPath, enc.GetPreamble().Concat(enc.GetBytes(norm)).ToArray());
                    lastOut = outPath;
                }
                else
                {
                    var raw = await File.ReadAllTextAsync(src);
                    using var doc = System.Text.Json.JsonDocument.Parse(raw);
                    var pretty = System.Text.Json.JsonSerializer.Serialize(doc, new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
                    var outPath = Path.Combine(dir, $"{stem}.pretty.json");
                    await File.WriteAllTextAsync(outPath, pretty, new UTF8Encoding(false));
                    lastOut = outPath;
                }
                ok++;
            }

            ShowBar(_convertInfo, InfoBarSeverity.Success, ok == 1 ? $"转换完成：{lastOut}" : $"批量完成 {ok} 个文件（最新：{lastOut}）", openPath: lastOut);
        }
        catch (Exception ex) { ShowBar(_convertInfo, InfoBarSeverity.Error, $"转换失败：{ex.Message}"); }
    }

    // MARK: 4. Native Encryption Vault (.spvault)

    private UIElement BuildVaultContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 800, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _vaultTargetText.Foreground = secondary;
        _vaultKeyfilesText.Foreground = secondary;
        stack.Children.Add(_vaultInfo);

        var card = new StackPanel { Spacing = 12 };
        card.Children.Add(new TextBlock { Text = "文件 / 文件夹流式加密与解密 (.spvault)", FontSize = 15, FontWeight = FontWeights.SemiBold });
        card.Children.Add(new TextBlock
        {
            Text = "采用 PBKDF2-SHA512 (200,000 轮) + AES-256-GCM 1 MB 分块认证加密，支持中英文口令与任意密钥文件（图片、PDF、音频等）双因素组合，全程本地处理不修改原文件。",
            FontSize = 12.5,
            Foreground = secondary,
            TextWrapping = TextWrapping.Wrap
        });
        card.Children.Add(_vaultTargetText);

        var pickRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var pickFileBtn = new Button { Content = "选择文件…" };
        pickFileBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择要加密或解密的文件");
            if (files.Count > 0) SetVaultTarget(files[0]);
        };
        var pickFolderBtn = new Button { Content = "选择文件夹…" };
        pickFolderBtn.Click += (_, _) =>
        {
            var dir = NativeFileDialog.PickFolder(_getHwnd(), "选择要加密的文件夹");
            if (!string.IsNullOrEmpty(dir)) SetVaultTarget(dir);
        };
        pickRow.Children.Add(pickFileBtn);
        pickRow.Children.Add(pickFolderBtn);
        card.Children.Add(pickRow);

        card.Children.Add(_vaultPwBox);
        card.Children.Add(_vaultKeyfilesText);

        var kfRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var addKfBtn = new Button { Content = "添加密钥文件…" };
        addKfBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择任意密钥文件");
            if (files.Count > 0)
            {
                _vaultKeyfiles.AddRange(files);
                _vaultKeyfilesText.Text = $"已添加 {_vaultKeyfiles.Count} 个密钥文件";
                _vaultClearKfBtn.Visibility = Visibility.Visible;
            }
        };
        _vaultClearKfBtn.Click += (_, _) => { _vaultKeyfiles.Clear(); _vaultKeyfilesText.Text = "未添加密钥文件（可选）"; _vaultClearKfBtn.Visibility = Visibility.Collapsed; };
        kfRow.Children.Add(addKfBtn);
        kfRow.Children.Add(_vaultClearKfBtn);
        card.Children.Add(kfRow);

        var actionRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(0, 4, 0, 0) };
        _vaultEncBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _vaultEncBtn.Click += (_, _) => _ = RunVaultEncryptAsync();
        _vaultDecBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _vaultDecBtn.Click += (_, _) => _ = RunVaultDecryptAsync();
        actionRow.Children.Add(_vaultEncBtn);
        actionRow.Children.Add(_vaultDecBtn);
        card.Children.Add(actionRow);

        stack.Children.Add(MakeCard(card));
        return new ScrollViewer { Content = stack };
    }

    private async Task RunVaultEncryptAsync()
    {
        if (string.IsNullOrEmpty(_vaultTargetPath) || (!File.Exists(_vaultTargetPath) && !Directory.Exists(_vaultTargetPath)))
        {
            ShowBar(_vaultInfo, InfoBarSeverity.Warning, "请先选择要加密的文件或文件夹。");
            return;
        }
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), "选择加密文件保存目录");
        if (string.IsNullOrEmpty(outDir)) return;

        var baseName = Path.GetFileName(_vaultTargetPath.TrimEnd('\\', '/'));
        var outPath = Path.Combine(outDir, $"{baseName}.spvault");
        ShowBar(_vaultInfo, InfoBarSeverity.Informational, "正在加密...");
        try
        {
            var prog = new Progress<string>(m => ShowBar(_vaultInfo, InfoBarSeverity.Informational, m));
            await DesktopCryptoVault.EncryptAsync(_vaultTargetPath, outPath, _vaultPwBox.Password, _vaultKeyfiles, prog);
            ShowBar(_vaultInfo, InfoBarSeverity.Success, $"加密完成：{outPath}", openPath: outPath);
        }
        catch (Exception ex) { ShowBar(_vaultInfo, InfoBarSeverity.Error, $"加密失败：{ex.Message}"); }
    }

    private async Task RunVaultDecryptAsync()
    {
        if (string.IsNullOrEmpty(_vaultTargetPath) || !File.Exists(_vaultTargetPath))
        {
            ShowBar(_vaultInfo, InfoBarSeverity.Warning, "请先选择一个 .spvault 加密文件。");
            return;
        }
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), "选择解密输出目录");
        if (string.IsNullOrEmpty(outDir)) return;

        ShowBar(_vaultInfo, InfoBarSeverity.Informational, "正在解密...");
        try
        {
            var prog = new Progress<string>(m => ShowBar(_vaultInfo, InfoBarSeverity.Informational, m));
            var res = await DesktopCryptoVault.DecryptAsync(_vaultTargetPath, outDir, _vaultPwBox.Password, _vaultKeyfiles, prog);
            ShowBar(_vaultInfo, InfoBarSeverity.Success, $"解密完成：{res}", openPath: res);
        }
        catch (Exception ex) { ShowBar(_vaultInfo, InfoBarSeverity.Error, ex.Message); }
    }

    // MARK: 5. File Checksums, Copy & Live Expected Hash Compare

    private UIElement BuildHashContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 800, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _hashSelectedText.Foreground = secondary;

        var cardStack = new StackPanel { Spacing = 12 };
        cardStack.Children.Add(new TextBlock { Text = "文件哈希计算与预期值比对", FontSize = 15, FontWeight = FontWeights.SemiBold });
        cardStack.Children.Add(new TextBlock { Text = "流式计算 SHA-256、SHA3-256、MD5 摘要，检出魔数头与香农信息熵，并支持粘贴官方哈希一键自动核验。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });

        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        var pickBtn = new Button { Content = "选择文件并校验…", Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        pickBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择要校验的文件");
            if (files.Count > 0) { _hashInputPath = files[0]; _hashSelectedText.Text = _hashInputPath; _ = ComputeHashesAsync(_hashInputPath); }
        };
        row.Children.Add(pickBtn);
        row.Children.Add(_hashSpinner);
        row.Children.Add(_hashSelectedText);

        _expectedHashBox.FontFamily = _monoFont;
        _expectedHashBox.TextChanged += (_, _) => UpdateExpectedHashComparison();

        cardStack.Children.Add(row);
        cardStack.Children.Add(_hashResultPanel);
        cardStack.Children.Add(_expectedHashBox);
        cardStack.Children.Add(_hashCompareBar);

        stack.Children.Add(MakeCard(cardStack));
        return new ScrollViewer { Content = stack };
    }

    private void UpdateExpectedHashComparison()
    {
        var raw = (_expectedHashBox.Text ?? string.Empty).Trim().Replace(" ", "").Replace("-", "");
        if (string.IsNullOrEmpty(raw) || string.IsNullOrEmpty(_lastSha256))
        {
            _hashCompareBar.IsOpen = false;
            return;
        }

        string? matchedAlg = null;
        if (string.Equals(raw, _lastSha256, StringComparison.OrdinalIgnoreCase)) matchedAlg = "SHA-256";
        else if (string.Equals(raw, _lastSha3, StringComparison.OrdinalIgnoreCase)) matchedAlg = "SHA3-256";
        else if (string.Equals(raw, _lastMd5, StringComparison.OrdinalIgnoreCase)) matchedAlg = "MD5";

        _hashCompareBar.Severity = matchedAlg is not null ? InfoBarSeverity.Success : InfoBarSeverity.Error;
        _hashCompareBar.Title = matchedAlg is not null ? $"哈希完全一致 ({matchedAlg})" : "哈希不匹配";
        _hashCompareBar.Message = matchedAlg is not null
            ? "输入的摘要与当前文件完全吻合，文件完整未被篡改。"
            : "输入的摘要与当前文件的 SHA-256 / SHA3-256 / MD5 均不一致。";
        _hashCompareBar.IsOpen = true;
    }

    private async Task ComputeHashesAsync(string path)
    {
        _hashSpinner.IsActive = true;
        _hashSpinner.Visibility = Visibility.Visible;
        _hashResultPanel.Children.Clear();
        _expectedHashBox.Visibility = Visibility.Collapsed;
        _hashCompareBar.IsOpen = false;
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");

        try
        {
            var (sha256, md5, sha3, insp, bin) = await Task.Run(() =>
            {
                string s256, m5;
                using (var fs = File.OpenRead(path)) s256 = Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
                using (var fs = File.OpenRead(path)) m5 = Convert.ToHexString(MD5.HashData(fs)).ToLowerInvariant();
                return (s256, m5, SwiftCoreBridge.ComputeFileSha3_256(path), SwiftCoreBridge.InspectFile(path), SwiftCoreBridge.AnalyzeBinary(path));
            });

            _lastSha256 = sha256;
            _lastSha3 = sha3;
            _lastMd5 = md5;

            void AddRow(string label, string val, bool allowCopy = false)
            {
                var g = new Grid { Padding = new Thickness(0, 3, 0, 3), ColumnSpacing = 8 };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(105) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                var l = new TextBlock { Text = label, FontSize = 12, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center };
                var v = new TextBlock { Text = val, FontFamily = _monoFont, FontSize = 12, IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center };
                Grid.SetColumn(l, 0);
                Grid.SetColumn(v, 1);
                g.Children.Add(l);
                g.Children.Add(v);

                if (allowCopy && !string.IsNullOrEmpty(val))
                {
                    var cp = new Button { Content = "复制", Padding = new Thickness(8, 2, 8, 2), FontSize = 11.5 };
                    cp.Click += (_, _) => { var dp = new DataPackage(); dp.SetText(val); Clipboard.SetContent(dp); };
                    Grid.SetColumn(cp, 2);
                    g.Children.Add(cp);
                }
                _hashResultPanel.Children.Add(g);
            }

            if (insp is not null)
            {
                AddRow("格式 / 大小", $"{insp.DetectedFormatName}  ·  {insp.FormattedSize} ({insp.FileSize:N0} B)");
                AddRow("文件头魔数", insp.MagicSummary);
            }
            if (bin is not null) AddRow("香农熵", $"{bin.Entropy:F3} / 8.00 ({bin.EntropyAssessment})");
            AddRow("SHA-256", sha256, allowCopy: true);
            AddRow("SHA3-256", sha3, allowCopy: true);
            AddRow("MD5", md5, allowCopy: true);

            _expectedHashBox.Visibility = Visibility.Visible;
            UpdateExpectedHashComparison();
        }
        catch (Exception ex) { _hashResultPanel.Children.Add(new TextBlock { Text = $"计算失败：{ex.Message}" }); }
        finally { _hashSpinner.IsActive = false; _hashSpinner.Visibility = Visibility.Collapsed; }
    }

    // MARK: 6. Native Dual-File Diff Comparison

    private UIElement BuildDiffContent()
    {
        var stack = new StackPanel { Spacing = 16, MaxWidth = 880, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 12, 0, 24) };
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _diffFileAText.Foreground = secondary;
        _diffFileBText.Foreground = secondary;
        stack.Children.Add(_diffInfo);

        var card = new StackPanel { Spacing = 10 };
        card.Children.Add(new TextBlock { Text = "双文件逐行差异对比 (Unified Diff)", FontSize = 15, FontWeight = FontWeights.SemiBold });
        card.Children.Add(new TextBlock { Text = "选择两个文本、代码或配置文件，在本地使用 LCS 算法逐行比对新增与删除项，支持导出标准 .diff 补丁文件。", FontSize = 12.5, Foreground = secondary, TextWrapping = TextWrapping.Wrap });
        card.Children.Add(_diffFileAText);
        card.Children.Add(_diffFileBText);

        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var pickABtn = new Button { Content = "选择文件 A…" };
        pickABtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择基准文件 A");
            if (files.Count > 0) { _diffPathA = files[0]; _diffFileAText.Text = $"文件 A：{_diffPathA}"; UpdateDiffButtons(); }
        };
        var pickBBtn = new Button { Content = "选择文件 B…" };
        pickBBtn.Click += (_, _) =>
        {
            var files = NativeFileDialog.PickFiles(_getHwnd(), "选择对比文件 B");
            if (files.Count > 0) { _diffPathB = files[0]; _diffFileBText.Text = $"文件 B：{_diffPathB}"; UpdateDiffButtons(); }
        };

        _diffRunBtn.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        _diffRunBtn.Click += (_, _) => _ = RunDiffCompareAsync();
        _diffExportBtn.Click += (_, _) => ExportDiffFile();

        btnRow.Children.Add(pickABtn);
        btnRow.Children.Add(pickBBtn);
        btnRow.Children.Add(_diffRunBtn);
        btnRow.Children.Add(_diffExportBtn);
        btnRow.Children.Add(_diffStatsText);
        card.Children.Add(btnRow);
        card.Children.Add(_diffListView);

        stack.Children.Add(MakeCard(card));
        return new ScrollViewer { Content = stack };
    }

    private void UpdateDiffButtons()
    {
        bool ready = !string.IsNullOrEmpty(_diffPathA) && File.Exists(_diffPathA) && !string.IsNullOrEmpty(_diffPathB) && File.Exists(_diffPathB);
        _diffRunBtn.Visibility = ready ? Visibility.Visible : Visibility.Collapsed;
    }

    private async Task RunDiffCompareAsync()
    {
        if (string.IsNullOrEmpty(_diffPathA) || string.IsNullOrEmpty(_diffPathB)) return;
        var pA = _diffPathA;
        var pB = _diffPathB;
        try
        {
            var (added, removed, rows, unified) = await Task.Run(() =>
            {
                var tA = SwiftCoreBridge.ReadTextPreview(pA, 4 * 1024 * 1024)?.Text ?? File.ReadAllText(pA);
                var tB = SwiftCoreBridge.ReadTextPreview(pB, 4 * 1024 * 1024)?.Text ?? File.ReadAllText(pB);
                return DesktopDocumentEngine.ComputeLineDiff(tA, tB, Path.GetFileName(pA), Path.GetFileName(pB));
            });

            _lastUnifiedDiff = unified;
            _diffStatsText.Text = added == 0 && removed == 0 ? "两文件内容完全一致" : $"+{added} 新增  /  -{removed} 删除";
            _diffExportBtn.Visibility = (added > 0 || removed > 0) ? Visibility.Visible : Visibility.Collapsed;

            var addBg = ThemeBrush("SystemFillColorSuccessBackgroundBrush");
            var delBg = ThemeBrush("SystemFillColorCriticalBackgroundBrush");
            _diffListView.Items.Clear();

            foreach (var (kind, line) in rows.Take(3000))
            {
                Brush? bg = kind == '+' ? addBg : (kind == '-' ? delBg : null);
                var tb = new TextBlock
                {
                    Text = $"{kind} {line}",
                    FontFamily = _monoFont,
                    FontSize = 12,
                    IsTextSelectionEnabled = true
                };
                _diffListView.Items.Add(new ListViewItem
                {
                    Content = new Border { Background = bg, Padding = new Thickness(8, 1, 8, 1), Child = tb },
                    MinHeight = 20,
                    Padding = new Thickness(0)
                });
            }
            _diffListView.Visibility = Visibility.Visible;
        }
        catch (Exception ex)
        {
            ShowBar(_diffInfo, InfoBarSeverity.Error, $"对比失败：{ex.Message}");
        }
    }

    private void ExportDiffFile()
    {
        if (string.IsNullOrEmpty(_lastUnifiedDiff)) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), "选择 .diff 补丁保存目录");
        if (string.IsNullOrEmpty(outDir)) return;
        try
        {
            var nameA = Path.GetFileNameWithoutExtension(_diffPathA ?? "a");
            var nameB = Path.GetFileNameWithoutExtension(_diffPathB ?? "b");
            var outPath = Path.Combine(outDir, $"{nameA}_vs_{nameB}.diff");
            File.WriteAllText(outPath, _lastUnifiedDiff, new UTF8Encoding(false));
            ShowBar(_diffInfo, InfoBarSeverity.Success, $"已保存补丁：{outPath}", openPath: outPath);
        }
        catch (Exception ex)
        {
            ShowBar(_diffInfo, InfoBarSeverity.Error, $"保存失败：{ex.Message}");
        }
    }

    private void ShowBar(InfoBar bar, InfoBarSeverity severity, string msg, string? openPath = null)
    {
        bar.Severity = severity;
        bar.Message = msg;
        bar.IsOpen = true;
        if (!string.IsNullOrEmpty(openPath))
        {
            var btn = new Button { Content = "打开结果" };
            btn.Click += (_, _) => _onOpenInViewer(openPath);
            bar.ActionButton = btn;
        }
        else bar.ActionButton = null;
    }
}

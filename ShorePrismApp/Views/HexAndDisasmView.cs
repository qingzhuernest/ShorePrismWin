using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Fluent 2 WinUI 3 Binary Workbench using SelectorBar & ThemeResources:
/// Paginated mmap Hex/ASCII + Live Data Inspector + PE/ELF/Mach-O/WASM Structure + ARM64/x86_64 Disassembler + Strings.
/// </summary>
public sealed class HexAndDisasmView : Grid, IFindableView
{
    public void FocusFind()
    {
        if ((_selectorBar.SelectedItem as SelectorBarItem)?.Tag as string == "strings")
            _stringsFilterBox.Focus(FocusState.Programmatic);
        else
        {
            SelectTab(0);
            _searchBox.Focus(FocusState.Programmatic);
        }
    }
    private readonly string _filePath;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private long _currentRow = 0;
    private long _totalRows = 0;
    private long _fileSize = 0;
    private const int PageSize = 128;

    private BinaryStructureInfo? _structure;
    private string _disasmArch = "arm64";
    private long _disasmOffset = 0;
    private ulong _disasmVA = 0;

    private readonly SelectorBar _selectorBar = new();
    private SelectorBarItem? _structureTabItem;
    private readonly Grid _contentHost = new();
    private UIElement? _hexPanel;
    private UIElement? _disasmPanel;
    private UIElement? _structurePanel;
    private UIElement? _stringsPanel;

    private readonly ListView _hexList = new();
    private Button? _hexPrevBtn;
    private Button? _hexNextBtn;
    private readonly TextBlock _pageInfoText = new();
    private readonly TextBox _offsetBox = new() { PlaceholderText = "0x0", Width = 110 };
    private readonly TextBox _searchBox = new() { PlaceholderText = L.S("Hex (50 4B) 或 UTF-8...", "Hex (50 4B) or UTF-8..."), Width = 200 };
    private readonly TextBlock _statusText = new() { FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
    private readonly StackPanel _inspectorPanel = new() { Spacing = 4 };

    private readonly ListView _disasmList = new();
    private readonly ComboBox _archCombo = new() { Width = 155 };
    private readonly StackPanel _sectionButtonsPanel = new() { Orientation = Orientation.Horizontal, Spacing = 6 };

    private readonly StackPanel _structureSummaryPanel = new() { Spacing = 6 };
    private readonly ListView _sectionsList = new();

    private readonly ListView _stringsList = new();
    private readonly AutoSuggestBox _stringsFilterBox = new()
    {
        PlaceholderText = L.S("筛选可打印字符串...", "Filter printable strings..."),
        QueryIcon = new SymbolIcon(Symbol.Find),
        Width = 280
    };
    private List<ExtractedStringEntry> _allStrings = [];

    public HexAndDisasmView(string filePath)
    {
        _filePath = filePath;
        BuildLayout();
        Loaded += OnLoaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void SelectTab(int index)
    {
        if (index >= 0 && index < _selectorBar.Items.Count)
        {
            _selectorBar.SelectedItem = _selectorBar.Items[index];
        }
    }

    private void BuildLayout()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        _hexPanel = BuildHexContent();
        _disasmPanel = BuildDisasmContent();
        _structurePanel = BuildStructureContent();
        _stringsPanel = BuildStringsContent();

        _selectorBar.Margin = new Thickness(8, 2, 8, 0);
        _selectorBar.Items.Add(new SelectorBarItem { Text = "Hex / ASCII", Tag = "hex" });
        _selectorBar.Items.Add(new SelectorBarItem { Text = L.S("反汇编 (ARM64 / x86_64)", "Disassembly (ARM64 / x86_64)"), Tag = "disasm" });
        _structureTabItem = new SelectorBarItem { Text = L.S("结构与区段", "Sections"), Tag = "struct", Visibility = Visibility.Collapsed };
        _selectorBar.Items.Add(_structureTabItem);
        _selectorBar.Items.Add(new SelectorBarItem { Text = L.S("可打印字符串", "Strings"), Tag = "strings" });
        _selectorBar.SelectionChanged += (_, _) =>
        {
            var tag = (_selectorBar.SelectedItem as SelectorBarItem)?.Tag as string;
            _contentHost.Children.Clear();
            var target = tag switch { "disasm" => _disasmPanel, "struct" => _structurePanel, "strings" => _stringsPanel, _ => _hexPanel };
            if (target is not null) _contentHost.Children.Add(target);
        };
        _selectorBar.SelectedItem = _selectorBar.Items[0];

        var barHost = new Border
        {
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Child = _selectorBar
        };
        Grid.SetRow(barHost, 0);
        Grid.SetRow(_contentHost, 1);
        Children.Add(barHost);
        Children.Add(_contentHost);
    }

    private UIElement BuildHexContent()
    {
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var toolbar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Padding = new Thickness(12, 8, 12, 8),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };

        var prevBtn = new Button { Content = L.S("上页", "Prev"), Visibility = Visibility.Collapsed };
        _hexPrevBtn = prevBtn;
        prevBtn.Click += (_, _) => LoadHexPage(Math.Max(0, _currentRow - PageSize));

        var nextBtn = new Button { Content = L.S("下页", "Next"), Visibility = Visibility.Collapsed };
        _hexNextBtn = nextBtn;
        nextBtn.Click += (_, _) => LoadHexPage(Math.Min(Math.Max(0, _totalRows - PageSize), _currentRow + PageSize));

        var jumpBtn = new Button { Content = L.S("跳转", "Go") };
        jumpBtn.Click += (_, _) => JumpToOffsetText(_offsetBox.Text);

        var searchBtn = new Button { Content = L.S("查找", "Find") };
        searchBtn.Click += (_, _) => RunHexSearch();

        _pageInfoText.VerticalAlignment = VerticalAlignment.Center;
        _pageInfoText.FontFamily = _monoFont;
        _pageInfoText.FontSize = 12;
        _pageInfoText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");
        _statusText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");

        toolbar.Children.Add(prevBtn);
        toolbar.Children.Add(nextBtn);
        toolbar.Children.Add(_offsetBox);
        toolbar.Children.Add(jumpBtn);
        toolbar.Children.Add(_searchBox);
        toolbar.Children.Add(searchBtn);
        toolbar.Children.Add(_pageInfoText);
        toolbar.Children.Add(_statusText);

        Grid.SetRow(toolbar, 0);
        root.Children.Add(toolbar);

        var body = new Grid();
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(290) });

        _hexList.SelectionMode = ListViewSelectionMode.Single;
        _hexList.SelectionChanged += OnHexItemSelected;
        Grid.SetColumn(_hexList, 0);
        body.Children.Add(_hexList);

        var inspectorBorder = new Border
        {
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderThickness = new Thickness(1, 0, 0, 0),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            Padding = new Thickness(12, 10, 12, 12),
            Child = new ScrollViewer { Content = _inspectorPanel }
        };
        Grid.SetColumn(inspectorBorder, 1);
        body.Children.Add(inspectorBorder);

        Grid.SetRow(body, 1);
        root.Children.Add(body);
        return root;
    }

    private UIElement BuildDisasmContent()
    {
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var bar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Padding = new Thickness(12, 8, 12, 8),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        _archCombo.Items.Add("arm64");
        _archCombo.Items.Add("x86_64");
        _archCombo.SelectedIndex = 0;
        _archCombo.SelectionChanged += (_, _) =>
        {
            if (_archCombo.SelectedItem is string a)
            {
                _disasmArch = a;
                LoadDisassembly();
            }
        };

        var prevDis = new Button { Content = L.S("上段", "Prev") };
        prevDis.Click += (_, _) =>
        {
            long step = _disasmArch == "arm64" ? 400 : 256;
            _disasmOffset = Math.Max(0, _disasmOffset - step);
            LoadDisassembly();
        };

        var nextDis = new Button { Content = L.S("下段", "Next") };
        nextDis.Click += (_, _) =>
        {
            long step = _disasmArch == "arm64" ? 400 : 256;
            _disasmOffset = Math.Min(Math.Max(0, _fileSize - 4), _disasmOffset + step);
            LoadDisassembly();
        };

        bar.Children.Add(new TextBlock { Text = L.S("架构", "Arch"), VerticalAlignment = VerticalAlignment.Center, Foreground = ThemeBrush("TextFillColorSecondaryBrush") });
        bar.Children.Add(_archCombo);
        bar.Children.Add(prevDis);
        bar.Children.Add(nextDis);
        bar.Children.Add(new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Content = _sectionButtonsPanel
        });

        Grid.SetRow(bar, 0);
        root.Children.Add(bar);

        Grid.SetRow(_disasmList, 1);
        root.Children.Add(_disasmList);
        return root;
    }

    private UIElement BuildStructureContent()
    {
        var root = new Grid { Padding = new Thickness(16) };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        Grid.SetRow(_structureSummaryPanel, 0);
        root.Children.Add(_structureSummaryPanel);

        _sectionsList.Margin = new Thickness(0, 12, 0, 0);
        _sectionsList.SelectionChanged += (_, _) =>
        {
            if (_sectionsList.SelectedItem is ListViewItem { Tag: BinarySectionInfo sec })
            {
                _disasmOffset = sec.FileOffset;
                _disasmVA = sec.VirtualAddress;
                LoadDisassembly();
                LoadHexPage(sec.FileOffset / 16);
                SelectTab(sec.IsExecutable ? 1 : 0);
            }
        };
        Grid.SetRow(_sectionsList, 1);
        root.Children.Add(_sectionsList);
        return root;
    }

    private UIElement BuildStringsContent()
    {
        var root = new Grid { Padding = new Thickness(16) };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var bar = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 0, 0, 8) };
        _stringsFilterBox.TextChanged += (_, _) => ApplyStringsFilter();
        bar.Children.Add(_stringsFilterBox);
        Grid.SetRow(bar, 0);
        root.Children.Add(bar);

        _stringsList.SelectionChanged += OnStringSelected;
        Grid.SetRow(_stringsList, 1);
        root.Children.Add(_stringsList);
        return root;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        await Task.Run(() =>
        {
            _structure = SwiftCoreBridge.AnalyzeBinary(_filePath);
            _allStrings = SwiftCoreBridge.ExtractStrings(_filePath, 5, 600);
        });

        LoadHexPage(0);
        LoadDataInspector(0);
        PopulateStructure();
        ApplyStringsFilter();
    }

    private void LoadHexPage(long startRow)
    {
        var page = SwiftCoreBridge.GetHexRows(_filePath, Math.Max(0, startRow), PageSize);
        if (page is null)
        {
            _statusText.Text = L.S("无法映射文件", "Could not map file");
            return;
        }
        _currentRow = page.StartRow;
        _totalRows = page.TotalRows;
        _fileSize = page.FileSize;
        _pageInfoText.Text = L.S($"第 {_currentRow + 1} / {Math.Max(1, _totalRows)} 行 · {page.FileSize:N0} B", $"Row {_currentRow + 1} / {Math.Max(1, _totalRows)} · {page.FileSize:N0} B");

        var multiPageVis = _totalRows > PageSize ? Visibility.Visible : Visibility.Collapsed;
        if (_hexPrevBtn is not null) { _hexPrevBtn.Visibility = multiPageVis; _hexPrevBtn.IsEnabled = _currentRow > 0; }
        if (_hexNextBtn is not null) { _hexNextBtn.Visibility = multiPageVis; _hexNextBtn.IsEnabled = _currentRow + PageSize < _totalRows; }

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var accent = ThemeBrush("AccentTextFillColorPrimaryBrush");

        _hexList.Items.Clear();
        foreach (var row in page.Rows)
        {
            var grid = new Grid { Padding = new Thickness(6, 1, 6, 1) };
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(88) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(415) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var offTb = new TextBlock { Text = row.OffsetHex, FontFamily = _monoFont, FontSize = 12.5, Foreground = secondary };
            var hexTb = new TextBlock { Text = row.HexColumns, FontFamily = _monoFont, FontSize = 12.5 };
            var ascTb = new TextBlock { Text = row.AsciiColumn, FontFamily = _monoFont, FontSize = 12.5, Foreground = accent };

            Grid.SetColumn(offTb, 0); Grid.SetColumn(hexTb, 1); Grid.SetColumn(ascTb, 2);
            grid.Children.Add(offTb); grid.Children.Add(hexTb); grid.Children.Add(ascTb);

            _hexList.Items.Add(new ListViewItem { Content = grid, Tag = row, MinHeight = 22, Padding = new Thickness(0) });
        }
    }

    private void OnHexItemSelected(object sender, SelectionChangedEventArgs e)
    {
        if (_hexList.SelectedItem is ListViewItem { Tag: HexRow row })
        {
            LoadDataInspector(row.Id);
        }
    }

    private void LoadDataInspector(long offset)
    {
        _inspectorPanel.Children.Clear();
        _inspectorPanel.Children.Add(new TextBlock
        {
            Text = L.S($"数据检视 @ 0x{offset:X8}", $"Data Inspector @ 0x{offset:X8}"),
            FontWeight = FontWeights.SemiBold,
            FontSize = 13,
            Margin = new Thickness(0, 0, 0, 6)
        });

        var info = SwiftCoreBridge.InspectBytes(_filePath, offset);
        if (info is null)
        {
            _inspectorPanel.Children.Add(new TextBlock { Text = L.S("无数据", "No data"), Foreground = ThemeBrush("TextFillColorTertiaryBrush") });
            return;
        }

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        void AddField(string label, string val)
        {
            var sp = new Grid { Margin = new Thickness(0, 1, 0, 1) };
            sp.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(95) });
            sp.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var l = new TextBlock { Text = label, FontSize = 11.5, Foreground = secondary };
            var v = new TextBlock { Text = val, FontFamily = _monoFont, FontSize = 11.5, IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap };
            Grid.SetColumn(l, 0); Grid.SetColumn(v, 1);
            sp.Children.Add(l); sp.Children.Add(v);
            _inspectorPanel.Children.Add(sp);
        }

        AddField("Bits", info.BinaryBits);
        AddField("Int8 / UInt8", $"{info.Int8Val} / {info.UInt8Val}");
        AddField("Int16 LE", info.Int16LE);
        AddField("UInt16 LE", info.UInt16LE);
        AddField("Int32 LE", info.Int32LE);
        AddField("UInt32 LE", info.UInt32LE);
        AddField("Int32 BE", info.Int32BE);
        AddField("Int64 LE", info.Int64LE);
        AddField("Float32", info.Float32LE);
        AddField("Float64", info.Float64LE);
        AddField("UTF-8", info.Utf8Preview);
        AddField("UTF-16LE", info.Utf16LEPreview);
        if (!string.IsNullOrEmpty(info.UnixTimestamp)) AddField("Unix Time", info.UnixTimestamp);
        AddField("ARM64", info.Arm64Instruction);
        AddField("x86_64", info.X86Instruction);
    }

    private void JumpToOffsetText(string raw)
    {
        var s = raw.Trim();
        if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) s = s[2..];
        if (long.TryParse(s, System.Globalization.NumberStyles.HexNumber, null, out var off) && off >= 0)
        {
            LoadHexPage(off / 16);
            LoadDataInspector(off);
            _statusText.Text = L.S($"已跳转至 0x{off:X}", $"Jumped to 0x{off:X}");
        }
        else
        {
            _statusText.Text = L.S("无效十六进制偏移", "Invalid hex offset");
        }
    }

    private void RunHexSearch()
    {
        var q = _searchBox.Text.Trim();
        if (string.IsNullOrEmpty(q)) return;
        var res = SwiftCoreBridge.SearchHex(_filePath, q, _currentRow * 16);
        if (res is { Found: true })
        {
            LoadHexPage(res.Offset / 16);
            LoadDataInspector(res.Offset);
            _statusText.Text = L.S($"命中 @ 0x{res.Offset:X}", $"Found @ 0x{res.Offset:X}");
        }
        else
        {
            _statusText.Text = L.S("未找到匹配字节", "Pattern not found");
        }
    }

    private void PopulateStructure()
    {
        _structureSummaryPanel.Children.Clear();
        _sectionsList.Items.Clear();
        _sectionButtonsPanel.Children.Clear();

        if (_structure is null) return;
        if (_structureTabItem is not null)
        {
            _structureTabItem.Visibility = _structure.Sections.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        }

        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var execBrush = ThemeBrush("SystemFillColorSuccessBrush");

        _structureSummaryPanel.Children.Add(new TextBlock
        {
            Text = $"{_structure.FormatName}  ·  {_structure.Architecture}  ·  {_structure.FileType}",
            FontSize = 15,
            FontWeight = FontWeights.SemiBold
        });

        var wrap = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        foreach (var kv in _structure.SummaryFields)
        {
            wrap.Children.Add(new Border
            {
                Padding = new Thickness(12, 8, 12, 8),
                CornerRadius = new CornerRadius(6),
                BorderThickness = new Thickness(1),
                BorderBrush = cardStroke,
                Background = cardBg,
                Child = new StackPanel
                {
                    Children =
                    {
                        new TextBlock { Text = kv.Key, FontSize = 11, Foreground = secondary },
                        new TextBlock { Text = kv.Value, FontFamily = _monoFont, FontSize = 12.5, FontWeight = FontWeights.SemiBold }
                    }
                }
            });
        }
        _structureSummaryPanel.Children.Add(new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Content = wrap
        });

        foreach (var sec in _structure.Sections)
        {
            var row = new Grid { Padding = new Thickness(8, 4, 8, 4) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(160) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(110) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(130) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(100) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(70) });

            var t0 = new TextBlock { Text = sec.DisplayName, FontFamily = _monoFont, FontWeight = sec.IsExecutable ? FontWeights.Bold : FontWeights.Normal };
            var t1 = new TextBlock { Text = sec.OffsetHex, FontFamily = _monoFont };
            var t2 = new TextBlock { Text = sec.VirtualAddrHex, FontFamily = _monoFont };
            var t3 = new TextBlock { Text = $"{sec.Size:N0} B", FontFamily = _monoFont };
            var t4 = new TextBlock { Text = sec.FlagsBadge, FontFamily = _monoFont, Foreground = sec.IsExecutable ? execBrush : secondary };

            Grid.SetColumn(t0, 0); Grid.SetColumn(t1, 1); Grid.SetColumn(t2, 2); Grid.SetColumn(t3, 3); Grid.SetColumn(t4, 4);
            row.Children.Add(t0); row.Children.Add(t1); row.Children.Add(t2); row.Children.Add(t3); row.Children.Add(t4);
            _sectionsList.Items.Add(new ListViewItem { Content = row, Tag = sec });

            if (sec.Size > 0 && _sectionButtonsPanel.Children.Count < 8)
            {
                var btn = new Button { Content = sec.SectionName, FontSize = 11.5 };
                btn.Click += (_, _) =>
                {
                    _disasmOffset = sec.FileOffset;
                    _disasmVA = sec.VirtualAddress;
                    LoadDisassembly();
                };
                _sectionButtonsPanel.Children.Add(btn);
            }
        }

        _disasmArch = _structure.SuggestedArch == "x86_64" ? "x86_64" : "arm64";
        _archCombo.SelectedItem = _disasmArch;
        _disasmOffset = _structure.CodeSectionOffset;
        _disasmVA = _structure.CodeVirtualAddress;
        LoadDisassembly();
    }

    private void LoadDisassembly()
    {
        var lines = SwiftCoreBridge.Disassemble(_filePath, _disasmOffset, _disasmVA, _disasmArch, 180);
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var tertiary = ThemeBrush("TextFillColorTertiaryBrush");
        var accent = ThemeBrush("AccentTextFillColorPrimaryBrush");
        var branchBrush = ThemeBrush("SystemFillColorCautionBrush");

        _disasmList.Items.Clear();
        foreach (var l in lines)
        {
            var g = new Grid { Padding = new Thickness(8, 2, 8, 2) };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(110) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(135) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(85) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(240) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var c0 = new TextBlock { Text = l.AddressHex, FontFamily = _monoFont, FontSize = 12, Foreground = secondary };
            var c1 = new TextBlock { Text = l.BytesHex, FontFamily = _monoFont, FontSize = 12, Foreground = tertiary };
            var c2 = new TextBlock { Text = l.Mnemonic, FontFamily = _monoFont, FontSize = 12.5, FontWeight = FontWeights.SemiBold, Foreground = l.IsBranch ? branchBrush : accent };
            var c3 = new TextBlock { Text = l.Operands, FontFamily = _monoFont, FontSize = 12.5 };
            var c4 = new TextBlock { Text = string.IsNullOrEmpty(l.Comment) ? "" : $"; {l.Comment}", FontFamily = _monoFont, FontSize = 12, Foreground = secondary };

            Grid.SetColumn(c0, 0); Grid.SetColumn(c1, 1); Grid.SetColumn(c2, 2); Grid.SetColumn(c3, 3); Grid.SetColumn(c4, 4);
            g.Children.Add(c0); g.Children.Add(c1); g.Children.Add(c2); g.Children.Add(c3); g.Children.Add(c4);
            _disasmList.Items.Add(new ListViewItem { Content = g, MinHeight = 22, Padding = new Thickness(0) });
        }
    }

    private void ApplyStringsFilter()
    {
        var q = _stringsFilterBox.Text.Trim();
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _stringsList.Items.Clear();
        var filtered = string.IsNullOrEmpty(q)
            ? _allStrings
            : _allStrings.Where(s => s.Text.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();

        foreach (var entry in filtered.Take(500))
        {
            var g = new Grid { Padding = new Thickness(6, 2, 6, 2) };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(105) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var c0 = new TextBlock { Text = entry.OffsetHex, FontFamily = _monoFont, FontSize = 12, Foreground = secondary };
            var c1 = new TextBlock { Text = entry.Text, FontFamily = _monoFont, FontSize = 12.5, TextTrimming = TextTrimming.CharacterEllipsis };
            Grid.SetColumn(c0, 0); Grid.SetColumn(c1, 1);
            g.Children.Add(c0); g.Children.Add(c1);
            _stringsList.Items.Add(new ListViewItem { Content = g, Tag = entry, MinHeight = 24, Padding = new Thickness(0) });
        }
    }

    private void OnStringSelected(object sender, SelectionChangedEventArgs e)
    {
        if (_stringsList.SelectedItem is ListViewItem { Tag: ExtractedStringEntry entry })
        {
            LoadHexPage(entry.Id / 16);
            LoadDataInspector(entry.Id);
            SelectTab(0);
        }
    }
}

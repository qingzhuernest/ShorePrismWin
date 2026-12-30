using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Clean, high-capability Desktop Table Viewer (CSV / TSV / JSONL / XLSX / ODS):
/// - Real-time search filter across all columns
/// - Click any column header to sort ascending / descending (numeric-aware)
/// - Column statistics flyout (count, non-empty, numeric min/max/avg)
/// - One-click native desktop export to Excel (.xlsx), CSV (UTF-8 BOM), JSON, or Markdown table
/// </summary>
public sealed class NativeTableView : Grid, IFindableView
{
    public void FocusFind() => _searchBox.Focus(FocusState.Programmatic);
    private readonly string _title;
    private readonly string _sourcePath;
    private readonly Func<IntPtr> _getHwnd;
    private readonly List<string> _headers;
    private readonly List<List<string>> _allRows;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private int _sortCol = -1;
    private bool _sortAsc = true;
    private List<List<string>> _filteredRows;

    private readonly AutoSuggestBox _searchBox = new()
    {
        PlaceholderText = L.S("筛选表格行...", "Filter rows..."),
        QueryIcon = new SymbolIcon(Symbol.Find),
        Width = 220
    };
    private readonly TextBlock _statsText = new() { VerticalAlignment = VerticalAlignment.Center, FontSize = 12 };
    private readonly InfoBar _infoBar = new() { IsOpen = false };
    private readonly StackPanel _headerRowPanel = new() { Orientation = Orientation.Horizontal };
    private readonly ListView _rowsList = new() { SelectionMode = ListViewSelectionMode.Single };

    public NativeTableView(string title, string sourcePath, Func<IntPtr> getHwnd, List<string> headers, List<List<string>> rows)
    {
        _title = title;
        _sourcePath = sourcePath;
        _getHwnd = getHwnd;
        _headers = headers;
        _allRows = rows;
        _filteredRows = rows;
        BuildLayout();
        RenderRows();
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildLayout()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        // Top clean toolbar
        var bar = new Grid
        {
            Padding = new Thickness(12, 8, 12, 8),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _searchBox.Visibility = _allRows.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        _searchBox.TextChanged += (_, _) => ApplyFilterAndSort();
        _statsText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");
        _statsText.Margin = new Thickness(14, 0, 14, 0);

        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };

        // Column Statistics Flyout Button (hidden on empty tables)
        var statsBtn = new Button
        {
            Content = L.S("列统计", "Column Stats"),
            Visibility = _allRows.Count > 0 ? Visibility.Visible : Visibility.Collapsed
        };
        statsBtn.Click += (_, _) => ShowStatsFlyout(statsBtn);

        // Clean Export Dropdown Menu (keeps UI uncluttered!)
        var exportMenu = new MenuFlyout();
        var expXlsx = new MenuFlyoutItem { Text = L.S("导出为 Excel (.xlsx)", "Export as Excel (.xlsx)") };
        expXlsx.Click += (_, _) => ExportTable("xlsx");
        var expCsv = new MenuFlyoutItem { Text = L.S("导出为 CSV (UTF-8 BOM)", "Export as CSV (UTF-8 BOM)") };
        expCsv.Click += (_, _) => ExportTable("csv");
        var expJson = new MenuFlyoutItem { Text = L.S("导出为 JSON (.json)", "Export as JSON (.json)") };
        expJson.Click += (_, _) => ExportTable("json");
        var expMd = new MenuFlyoutItem { Text = L.S("导出为 Markdown 表格 (.md)", "Export as Markdown (.md)") };
        expMd.Click += (_, _) => ExportTable("md");
        var expSql = new MenuFlyoutItem { Text = L.S("导出为 SQL INSERT (.sql)", "Export as SQL INSERT (.sql)") };
        expSql.Click += (_, _) => ExportTable("sql");
        exportMenu.Items.Add(expXlsx);
        exportMenu.Items.Add(expCsv);
        exportMenu.Items.Add(expJson);
        exportMenu.Items.Add(expMd);
        exportMenu.Items.Add(expSql);

        var exportBtn = new DropDownButton { Content = L.S("导出", "Export"), Flyout = exportMenu };

        actions.Children.Add(statsBtn);
        actions.Children.Add(exportBtn);

        Grid.SetColumn(_searchBox, 0);
        Grid.SetColumn(_statsText, 1);
        Grid.SetColumn(actions, 2);
        bar.Children.Add(_searchBox);
        bar.Children.Add(_statsText);
        bar.Children.Add(actions);

        Grid.SetRow(bar, 0);
        Children.Add(bar);

        Grid.SetRow(_infoBar, 1);
        Children.Add(_infoBar);

        // Scrollable Table Body (sticky header + virtualized ListView)
        var tableGrid = new Grid();
        tableGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        tableGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        BuildHeaderRow();
        var headerBorder = new Border
        {
            Background = ThemeBrush("SubtleFillColorSecondaryBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Padding = new Thickness(12, 0, 12, 0),
            Child = _headerRowPanel
        };
        Grid.SetRow(headerBorder, 0);
        Grid.SetRow(_rowsList, 1);
        tableGrid.Children.Add(headerBorder);
        tableGrid.Children.Add(_rowsList);

        var hScroll = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Content = tableGrid
        };
        Grid.SetRow(hScroll, 2);
        Children.Add(hScroll);
    }

    private int ColCount => Math.Min(Math.Max(_headers.Count, _allRows.FirstOrDefault()?.Count ?? 0), 30);

    private void BuildHeaderRow()
    {
        _headerRowPanel.Children.Clear();
        // Row number column
        _headerRowPanel.Children.Add(new TextBlock
        {
            Text = "#",
            Width = 48,
            FontSize = 11.5,
            FontWeight = FontWeights.SemiBold,
            Foreground = ThemeBrush("TextFillColorTertiaryBrush"),
            VerticalAlignment = VerticalAlignment.Center,
            Padding = new Thickness(4, 6, 4, 6)
        });

        for (int c = 0; c < ColCount; c++)
        {
            int colIdx = c;
            var colName = c < _headers.Count && !string.IsNullOrEmpty(_headers[c]) ? _headers[c] : L.S($"列 {c + 1}", $"Col {c + 1}");
            var arrow = _sortCol == colIdx ? (_sortAsc ? " ▲" : " ▼") : "";
            var btn = new Button
            {
                Content = colName + arrow,
                Width = 156,
                HorizontalContentAlignment = HorizontalAlignment.Left,
                Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent),
                BorderThickness = new Thickness(0),
                FontSize = 12,
                FontWeight = FontWeights.SemiBold,
                Padding = new Thickness(6, 5, 6, 5)
            };
            btn.Click += (_, _) =>
            {
                if (_sortCol == colIdx) _sortAsc = !_sortAsc;
                else { _sortCol = colIdx; _sortAsc = true; }
                BuildHeaderRow();
                ApplyFilterAndSort();
            };
            _headerRowPanel.Children.Add(btn);
        }
    }

    private void ApplyFilterAndSort()
    {
        var q = _searchBox.Text.Trim();
        IEnumerable<List<string>> seq = _allRows;
        if (!string.IsNullOrEmpty(q))
        {
            seq = seq.Where(r => r.Any(cell => cell.Contains(q, StringComparison.OrdinalIgnoreCase)));
        }

        if (_sortCol >= 0)
        {
            seq = _sortAsc
                ? seq.OrderBy(r => GetCell(r, _sortCol), SmartCellComparer.Instance)
                : seq.OrderByDescending(r => GetCell(r, _sortCol), SmartCellComparer.Instance);
        }

        _filteredRows = seq.ToList();
        RenderRows();
    }

    private void RenderRows()
    {
        _statsText.Text = _filteredRows.Count == _allRows.Count
            ? L.S($"{_title} · {ColCount} 列 × {_allRows.Count:N0} 行（点击列头排序）", $"{_title} · {ColCount} cols × {_allRows.Count:N0} rows (click header to sort)")
            : L.S($"筛选命中 {_filteredRows.Count:N0} / {_allRows.Count:N0} 行", $"Matched {_filteredRows.Count:N0} / {_allRows.Count:N0} rows");

        var tertiary = ThemeBrush("TextFillColorTertiaryBrush");
        var divider = ThemeBrush("DividerStrokeColorDefaultBrush");

        _rowsList.Items.Clear();
        int cap = Math.Min(_filteredRows.Count, 1000);
        for (int i = 0; i < cap; i++)
        {
            var r = _filteredRows[i];
            var rowPanel = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                BorderBrush = divider,
                BorderThickness = new Thickness(0, 0, 0, 1)
            };
            rowPanel.Children.Add(new TextBlock
            {
                Text = (i + 1).ToString(),
                Width = 48,
                FontFamily = _monoFont,
                FontSize = 11.5,
                Foreground = tertiary,
                Padding = new Thickness(4, 5, 4, 5)
            });

            for (int c = 0; c < ColCount; c++)
            {
                rowPanel.Children.Add(new TextBlock
                {
                    Text = GetCell(r, c),
                    Width = 156,
                    FontSize = 12,
                    Padding = new Thickness(6, 5, 6, 5),
                    TextTrimming = TextTrimming.CharacterEllipsis,
                    IsTextSelectionEnabled = true
                });
            }
            _rowsList.Items.Add(new ListViewItem { Content = rowPanel, MinHeight = 28, Padding = new Thickness(12, 0, 12, 0) });
        }
    }

    private void ShowStatsFlyout(FrameworkElement target)
    {
        var sp = new StackPanel { Spacing = 8, MinWidth = 340, MaxWidth = 460 };
        sp.Children.Add(new TextBlock { Text = L.S($"表格统计（当前 {_filteredRows.Count:N0} 行 × {ColCount} 列）", $"Table Stats ({_filteredRows.Count:N0} rows × {ColCount} cols)"), FontWeight = FontWeights.SemiBold });

        for (int c = 0; c < Math.Min(ColCount, 12); c++)
        {
            var name = c < _headers.Count && !string.IsNullOrEmpty(_headers[c]) ? _headers[c] : L.S($"列 {c + 1}", $"Col {c + 1}");
            int nonEmpty = 0;
            var nums = new List<double>();
            foreach (var r in _filteredRows)
            {
                var v = GetCell(r, c).Trim();
                if (!string.IsNullOrEmpty(v))
                {
                    nonEmpty++;
                    if (double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) nums.Add(d);
                }
            }
            string summary = nums.Count >= Math.Max(1, nonEmpty / 2) && nums.Count > 0
                ? L.S($"非空 {nonEmpty} · 最小 {nums.Min():G6} · 最大 {nums.Max():G6} · 均值 {nums.Average():G6}", $"Non-empty {nonEmpty} · Min {nums.Min():G6} · Max {nums.Max():G6} · Avg {nums.Average():G6}")
                : L.S($"非空 {nonEmpty} / {_filteredRows.Count}", $"Non-empty {nonEmpty} / {_filteredRows.Count}");

            sp.Children.Add(new StackPanel
            {
                Spacing = 1,
                Children =
                {
                    new TextBlock { Text = name, FontSize = 12, FontWeight = FontWeights.SemiBold },
                    new TextBlock { Text = summary, FontFamily = _monoFont, FontSize = 11.5, Foreground = ThemeBrush("TextFillColorSecondaryBrush") }
                }
            });
        }

        var flyout = new Flyout { Content = new ScrollViewer { MaxHeight = 380, Content = sp } };
        flyout.ShowAt(target);
    }

    private void ExportTable(string kind)
    {
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择表格导出目录", "Select Table Export Folder"));
        if (string.IsNullOrEmpty(outDir)) return;

        var stem = Path.GetFileNameWithoutExtension(_sourcePath);
        if (string.IsNullOrEmpty(stem)) stem = "table";

        try
        {
            string outPath;
            if (kind == "xlsx")
            {
                outPath = Path.Combine(outDir, $"{stem}_export.xlsx");
                DesktopDocumentEngine.WriteXlsx(outPath, _title, _headers, _filteredRows);
            }
            else if (kind == "csv")
            {
                outPath = Path.Combine(outDir, $"{stem}_export.csv");
                var sb = new StringBuilder();
                string EscCsv(string s) => (s.Contains(',') || s.Contains('"') || s.Contains('\n')) ? $"\"{s.Replace("\"", "\"\"")}\"" : s;
                if (_headers.Count > 0) sb.AppendLine(string.Join(",", _headers.Select(EscCsv)));
                foreach (var r in _filteredRows) sb.AppendLine(string.Join(",", r.Select(EscCsv)));
                File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(true));
            }
            else if (kind == "json")
            {
                outPath = Path.Combine(outDir, $"{stem}_export.json");
                var objects = _filteredRows.Select(r =>
                {
                    var dict = new Dictionary<string, string>();
                    for (int c = 0; c < ColCount; c++)
                    {
                        var k = c < _headers.Count && !string.IsNullOrEmpty(_headers[c]) ? _headers[c] : $"col_{c + 1}";
                        dict[k] = GetCell(r, c);
                    }
                    return dict;
                }).ToList();
                File.WriteAllText(outPath, JsonSerializer.Serialize(objects, new JsonSerializerOptions { WriteIndented = true }), new UTF8Encoding(false));
            }
            else if (kind == "md")
            {
                outPath = Path.Combine(outDir, $"{stem}_export.md");
                var sb = new StringBuilder();
                var hdrs = Enumerable.Range(0, ColCount).Select(c => c < _headers.Count && !string.IsNullOrEmpty(_headers[c]) ? _headers[c] : $"Col {c + 1}").ToList();
                sb.AppendLine("| " + string.Join(" | ", hdrs.Select(h => h.Replace("|", "\\|"))) + " |");
                sb.AppendLine("| " + string.Join(" | ", hdrs.Select(_ => "---")) + " |");
                foreach (var r in _filteredRows)
                {
                    sb.AppendLine("| " + string.Join(" | ", Enumerable.Range(0, ColCount).Select(c => GetCell(r, c).Replace("|", "\\|").Replace("\n", " "))) + " |");
                }
                File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false));
            }
            else
            {
                outPath = Path.Combine(outDir, $"{stem}_export.sql");
                var tblName = new string((string.IsNullOrWhiteSpace(_title) ? stem : _title).Where(ch => char.IsLetterOrDigit(ch) || ch == '_').ToArray());
                if (string.IsNullOrEmpty(tblName)) tblName = "exported_table";
                var colNames = Enumerable.Range(0, ColCount)
                    .Select(c => c < _headers.Count && !string.IsNullOrWhiteSpace(_headers[c]) ? _headers[c].Replace("\"", "\"\"") : $"col_{c + 1}")
                    .Select(n => $"\"{n}\"")
                    .ToList();
                var sb = new StringBuilder();
                sb.AppendLine($"CREATE TABLE IF NOT EXISTS \"{tblName}\" ({string.Join(", ", colNames.Select(n => $"{n} TEXT"))});");
                foreach (var r in _filteredRows)
                {
                    var vals = Enumerable.Range(0, ColCount).Select(c =>
                    {
                        var v = GetCell(r, c);
                        if (string.Equals(v, "NULL", StringComparison.OrdinalIgnoreCase)) return "NULL";
                        if (double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out _)) return v;
                        return "'" + v.Replace("'", "''") + "'";
                    });
                    sb.AppendLine($"INSERT INTO \"{tblName}\" ({string.Join(", ", colNames)}) VALUES ({string.Join(", ", vals)});");
                }
                File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false));
            }

            _infoBar.Severity = InfoBarSeverity.Success;
            _infoBar.Message = L.S($"已导出：{outPath}", $"Exported: {outPath}");
            var revealBtn = new Button { Content = L.S("在资源管理器显示", "Show in Explorer") };
            revealBtn.Click += (_, _) =>
            {
                try { Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{outPath}\"") { UseShellExecute = true }); } catch { }
            };
            _infoBar.ActionButton = revealBtn;
            _infoBar.IsOpen = true;
        }
        catch (Exception ex)
        {
            _infoBar.Severity = InfoBarSeverity.Error;
            _infoBar.Message = L.S($"导出失败：{ex.Message}", $"Export failed: {ex.Message}");
            _infoBar.IsOpen = true;
        }
    }

    private static string GetCell(List<string> row, int col) => col < row.Count ? row[col] : string.Empty;

    private sealed class SmartCellComparer : IComparer<string>
    {
        public static readonly SmartCellComparer Instance = new();
        public int Compare(string? x, string? y)
        {
            x ??= string.Empty;
            y ??= string.Empty;
            if (double.TryParse(x, NumberStyles.Float, CultureInfo.InvariantCulture, out var dx) &&
                double.TryParse(y, NumberStyles.Float, CultureInfo.InvariantCulture, out var dy))
            {
                return dx.CompareTo(dy);
            }
            return string.Compare(x, y, StringComparison.CurrentCultureIgnoreCase);
        }
    }
}

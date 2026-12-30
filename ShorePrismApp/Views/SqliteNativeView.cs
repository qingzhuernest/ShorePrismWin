using Microsoft.Data.Sqlite;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Pure WinUI 3 Native SQLite 3 Browser & Interactive SQL Console:
/// - Left sidebar listing tables & views with row counts
/// - Interactive read-only SQL query editor (Ctrl+Enter)
/// - Results rendered in NativeTableView (search, sort, column stats, 1-click export to Excel .xlsx / CSV / JSON / MD)
/// </summary>
public sealed class SqliteNativeView : Grid
{
    private readonly string _filePath;
    private readonly Func<IntPtr> _getHwnd;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private readonly ListView _tableList = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(6) };
    private readonly TextBox _sqlBox = new()
    {
        PlaceholderText = L.S("输入 SQL 查询（只读），例如 SELECT * FROM table LIMIT 200;", "Enter read-only SQL query, e.g. SELECT * FROM table LIMIT 200;"),
        AcceptsReturn = true,
        Height = 66
    };
    private readonly Grid _resultHost = new();
    private readonly InfoBar _infoBar = new() { IsOpen = false };
    private readonly TextBlock _schemaText = new() { FontSize = 11.5, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };

    private sealed record TableMeta(string Name, string Type, string Sql, long RowCount);

    public SqliteNativeView(string filePath, Func<IntPtr> getHwnd)
    {
        _filePath = filePath;
        _getHwnd = getHwnd;
        BuildLayout();
        Loaded += OnLoaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildLayout()
    {
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(240) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        // Left Tables Sidebar
        var leftGrid = new Grid
        {
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 1, 0)
        };
        leftGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        leftGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        leftGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        leftGrid.Children.Add(new TextBlock
        {
            Text = L.S("数据表与视图", "Tables & Views"),
            FontWeight = FontWeights.SemiBold,
            Padding = new Thickness(12, 10, 12, 8)
        });

        _tableList.SelectionChanged += (_, _) =>
        {
            if (_tableList.SelectedItem is ListViewItem { Tag: TableMeta tm })
            {
                _schemaText.Text = string.IsNullOrWhiteSpace(tm.Sql) ? L.S("(无 DDL)", "(No DDL)") : tm.Sql;
                var escaped = tm.Name.Replace("\"", "\"\"");
                _sqlBox.Text = $"SELECT * FROM \"{escaped}\" LIMIT 500;";
                RunQuery(_sqlBox.Text, tm.Name);
            }
        };
        Grid.SetRow(_tableList, 1);
        leftGrid.Children.Add(_tableList);

        _schemaText.FontFamily = _monoFont;
        _schemaText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");
        var schemaBox = new Border
        {
            MaxHeight = 120,
            Padding = new Thickness(10),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 1, 0, 0),
            Child = new ScrollViewer { Content = _schemaText }
        };
        Grid.SetRow(schemaBox, 2);
        leftGrid.Children.Add(schemaBox);

        Grid.SetColumn(leftGrid, 0);
        Children.Add(leftGrid);

        // Right SQL Console + NativeTableView Result Host
        var rightGrid = new Grid();
        rightGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        rightGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        rightGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var sqlBar = new Grid
        {
            Padding = new Thickness(12, 8, 12, 8),
            ColumnSpacing = 8,
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        sqlBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        sqlBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _sqlBox.FontFamily = _monoFont;
        _sqlBox.FontSize = 12.5;
        var runBtn = new Button
        {
            Content = L.S("执行 SQL", "Run SQL"),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            VerticalAlignment = VerticalAlignment.Stretch
        };
        runBtn.Click += (_, _) => RunQuery(_sqlBox.Text, "QueryResult");

        Grid.SetColumn(_sqlBox, 0);
        Grid.SetColumn(runBtn, 1);
        sqlBar.Children.Add(_sqlBox);
        sqlBar.Children.Add(runBtn);

        Grid.SetRow(sqlBar, 0);
        Grid.SetRow(_infoBar, 1);
        Grid.SetRow(_resultHost, 2);
        rightGrid.Children.Add(sqlBar);
        rightGrid.Children.Add(_infoBar);
        rightGrid.Children.Add(_resultHost);

        Grid.SetColumn(rightGrid, 1);
        Children.Add(rightGrid);
    }

    private string ConnStr => new SqliteConnectionStringBuilder
    {
        DataSource = _filePath,
        Mode = SqliteOpenMode.ReadOnly
    }.ToString();

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();

            var metas = new List<TableMeta>();
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "SELECT name, type, COALESCE(sql, '') FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;";
                using var reader = cmd.ExecuteReader();
                while (reader.Read())
                {
                    metas.Add(new TableMeta(reader.GetString(0), reader.GetString(1), reader.GetString(2), 0));
                }
            }

            var secondary = ThemeBrush("TextFillColorSecondaryBrush");
            foreach (var m in metas)
            {
                long count = 0;
                try
                {
                    using var c2 = conn.CreateCommand();
                    c2.CommandText = $"SELECT COUNT(*) FROM \"{m.Name.Replace("\"", "\"\"")}\";";
                    count = Convert.ToInt64(c2.ExecuteScalar() ?? 0L);
                }
                catch { }

                var tm = m with { RowCount = count };
                var row = new Grid();
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                var nameTb = new TextBlock { Text = tm.Name, FontSize = 13, TextTrimming = TextTrimming.CharacterEllipsis };
                var cntTb = new TextBlock { Text = $"{tm.RowCount:N0}", FontFamily = _monoFont, FontSize = 11.5, Foreground = secondary };
                Grid.SetColumn(nameTb, 0);
                Grid.SetColumn(cntTb, 1);
                row.Children.Add(nameTb);
                row.Children.Add(cntTb);
                _tableList.Items.Add(new ListViewItem { Content = row, Tag = tm });
            }

            if (_tableList.Items.Count > 0) _tableList.SelectedIndex = 0;
        }
        catch (Exception ex)
        {
            _infoBar.Severity = InfoBarSeverity.Error;
            _infoBar.Message = L.S($"无法打开 SQLite 数据库：{ex.Message}", $"Could not open SQLite database: {ex.Message}");
            _infoBar.IsOpen = true;
        }
    }

    private void RunQuery(string sql, string title)
    {
        if (string.IsNullOrWhiteSpace(sql)) return;
        _infoBar.IsOpen = false;
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = sql;
            using var reader = cmd.ExecuteReader();

            var headers = new List<string>();
            for (int i = 0; i < reader.FieldCount; i++) headers.Add(reader.GetName(i));

            var rows = new List<List<string>>();
            while (reader.Read() && rows.Count < 2000)
            {
                var r = new List<string>(reader.FieldCount);
                for (int i = 0; i < reader.FieldCount; i++)
                {
                    if (reader.IsDBNull(i)) r.Add("NULL");
                    else if (reader.GetFieldType(i) == typeof(byte[])) r.Add($"<BLOB {((byte[])reader.GetValue(i)).Length} B>");
                    else r.Add(reader.GetValue(i)?.ToString() ?? string.Empty);
                }
                rows.Add(r);
            }

            _resultHost.Children.Clear();
            _resultHost.Children.Add(new NativeTableView(title, _filePath, _getHwnd, headers, rows));
        }
        catch (Exception ex)
        {
            _infoBar.Severity = InfoBarSeverity.Error;
            _infoBar.Message = L.S($"SQL 执行错误：{ex.Message}", $"SQL execution error: {ex.Message}");
            _infoBar.IsOpen = true;
        }
    }
}

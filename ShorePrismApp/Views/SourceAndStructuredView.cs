using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;
using Windows.UI;

namespace ShorePrismApp.Views;

public interface IFindableView
{
    void FocusFind();
}

/// <summary>
/// Fluent 2 WinUI 3 Viewer for Source/Code, CSV/JSONL Tables, Office (DOCX/XLSX/PPTX/ODT/ODS/ODP),
/// EPUB Books, EML Emails, Jupyter Notebooks, and SVG DOM Inspector — zero legacy Pivot, zero hardcoded colors.
/// </summary>
public sealed class SourceAndStructuredView : Grid, IFindableView
{
    private readonly string _filePath;
    private readonly string _route;
    private readonly bool _forceRaw;
    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string>? _onOpenPath;
    private readonly Action<string>? _onFallback;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");
    private AutoSuggestBox? _rawFindBox;
    private IFindableView? _childFindable;

    public void FocusFind()
    {
        if (_childFindable is not null) { _childFindable.FocusFind(); return; }
        _rawFindBox?.Focus(FocusState.Programmatic);
    }

    public SourceAndStructuredView(string filePath, string route, Func<IntPtr> getHwnd, bool forceRaw = false, Action<string>? onFallback = null, Action<string>? onOpenPath = null)
    {
        _filePath = filePath;
        _route = route;
        _getHwnd = getHwnd;
        _forceRaw = forceRaw;
        _onFallback = onFallback;
        _onOpenPath = onOpenPath;
        Loaded += OnLoaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        var ext = Path.GetExtension(_filePath).TrimStart('.').ToLowerInvariant();

        if (!_forceRaw)
        {
            if (_route == "office")
            {
                if (TryBuildOfficeView()) return;
                _onFallback?.Invoke("Office parse fallback");
                return;
            }
            if (_route == "epub")
            {
                if (TryBuildEpubView()) return;
                _onFallback?.Invoke("EPUB parse fallback");
                return;
            }
            if (_route == "email")
            {
                if (TryBuildEmailView()) return;
                _onFallback?.Invoke("EML parse fallback");
                return;
            }
            if (_route == "svg")
            {
                if (TryBuildSvgView()) return;
            }
            if (ext is "md" or "markdown")
            {
                Children.Add(new MarkdownNativeView(_filePath, _getHwnd, _onOpenPath));
                return;
            }
            if (ext == "rtf")
            {
                if (TryBuildRtfView()) return;
            }
            if (ext == "ipynb")
            {
                if (TryBuildNotebookView()) return;
            }
            if (ext is "csv" or "tsv" or "jsonl" or "ndjson")
            {
                if (TryBuildTableView()) return;
            }
            if (ext is "json" or "geojson" or "har")
            {
                if (TryBuildJsonTreeView()) return;
            }
            if (ext is "diff" or "patch")
            {
                if (TryBuildDiffView()) return;
            }
            if (ext is "srt" or "vtt" or "lrc")
            {
                if (TryBuildSubtitleView()) return;
            }
            if (ext is "pem" or "crt" or "cer" or "jwt")
            {
                if (TryBuildCertOrJwtView(ext)) return;
            }
        }

        BuildRawSourceView();
    }

    private void BuildRawSourceView()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 1024 * 1024);
        if (preview is null)
        {
            Children.Add(new TextBlock { Text = L.S("无法以文本形式读取此文件", "Unable to read this file as text"), Margin = new Thickness(20) });
            return;
        }

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var tertiary = ThemeBrush("TextFillColorTertiaryBrush");
        var lang = NativeSyntaxHighlighter.DetectLanguage(_filePath);
        var palette = new SyntaxPalette(ActualTheme == ElementTheme.Dark);
        ActualThemeChanged += (_, _) => palette.ApplyTheme(ActualTheme == ElementTheme.Dark);

        var bar = new Grid
        {
            Height = 40,
            Padding = new Thickness(16, 0, 14, 0),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var metaPanel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 14, VerticalAlignment = VerticalAlignment.Center };
        var langLabel = lang.Id == "plain" ? L.S("纯文本", "Plain Text") : lang.DisplayName;
        metaPanel.Children.Add(new TextBlock { Text = L.S($"语言: {langLabel}", $"Language: {langLabel}"), FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = ThemeBrush("AccentTextFillColorPrimaryBrush"), VerticalAlignment = VerticalAlignment.Center });
        metaPanel.Children.Add(new TextBlock { Text = L.S($"编码: {preview.Encoding}", $"Encoding: {preview.Encoding}"), FontSize = 12, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center });
        metaPanel.Children.Add(new TextBlock { Text = L.S($"行数: {preview.LineCount:N0}", $"Lines: {preview.LineCount:N0}"), FontSize = 12, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center });
        metaPanel.Children.Add(new TextBlock { Text = L.S($"大小: {preview.TotalBytes:N0} B", $"Size: {preview.TotalBytes:N0} B"), FontSize = 12, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center });
        if (preview.IsTruncated)
        {
            metaPanel.Children.Add(new TextBlock { Text = L.S("仅预览前 1 MB", "First 1 MB only"), FontSize = 12, Foreground = ThemeBrush("SystemFillColorCautionBrush"), VerticalAlignment = VerticalAlignment.Center });
        }

        var findBox = new AutoSuggestBox
        {
            PlaceholderText = L.S("查找文本… (Ctrl+F)", "Find text… (Ctrl+F)"),
            QueryIcon = new SymbolIcon(Symbol.Find),
            Width = 220,
            VerticalAlignment = VerticalAlignment.Center
        };
        _rawFindBox = findBox;
        var matchInfo = new TextBlock { FontSize = 12, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center };
        var prevBtn = new Button { Content = L.S("上一个", "Prev"), Height = 32, Padding = new Thickness(10, 0, 10, 0), Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };
        var nextBtn = new Button { Content = L.S("下一个", "Next"), Height = 32, Padding = new Thickness(10, 0, 10, 0), Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };
        var copyAllBtn = new Button { Content = L.S("复制全文", "Copy All"), Height = 32, Padding = new Thickness(10, 0, 10, 0), VerticalAlignment = VerticalAlignment.Center };
        copyAllBtn.Click += (_, _) =>
        {
            var dp = new DataPackage();
            dp.SetText(preview.Text);
            Clipboard.SetContent(dp);
        };

        var findPanel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        findPanel.Children.Add(findBox);
        findPanel.Children.Add(matchInfo);
        findPanel.Children.Add(prevBtn);
        findPanel.Children.Add(nextBtn);
        findPanel.Children.Add(copyAllBtn);

        Grid.SetColumn(metaPanel, 0);
        Grid.SetColumn(findPanel, 1);
        bar.Children.Add(metaPanel);
        bar.Children.Add(findPanel);

        Grid.SetRow(bar, 0);
        Children.Add(bar);

        var lines = preview.Text.Replace("\r\n", "\n").Split('\n');
        var list = new ListView
        {
            SelectionMode = ListViewSelectionMode.Single,
            Padding = new Thickness(4, 6, 8, 6)
        };

        int cap = Math.Min(lines.Length, 4000);
        var tokenized = NativeSyntaxHighlighter.TokenizeLines(lines, cap, lang);
        for (int i = 0; i < cap; i++)
        {
            var row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var num = new TextBlock
            {
                Text = (i + 1).ToString(),
                FontFamily = _monoFont,
                FontSize = 12,
                Foreground = tertiary,
                HorizontalTextAlignment = TextAlignment.Right,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 12, 0)
            };
            var code = new TextBlock
            {
                FontFamily = _monoFont,
                FontSize = 12.5,
                VerticalAlignment = VerticalAlignment.Center,
                IsTextSelectionEnabled = true,
                TextWrapping = TextWrapping.NoWrap
            };
            NativeSyntaxHighlighter.PopulateInlines(code.Inlines, tokenized[i], palette);
            Grid.SetColumn(num, 0); Grid.SetColumn(code, 1);
            row.Children.Add(num); row.Children.Add(code);
            list.Items.Add(new ListViewItem { Content = row, MinHeight = 20, Padding = new Thickness(0) });
        }

        List<int> matchLines = [];
        int matchCursor = -1;

        void JumpToMatch(int cursor)
        {
            if (matchLines.Count == 0) return;
            matchCursor = (cursor % matchLines.Count + matchLines.Count) % matchLines.Count;
            int lineIdx = matchLines[matchCursor];
            list.SelectedIndex = lineIdx;
            list.ScrollIntoView(list.Items[lineIdx], ScrollIntoViewAlignment.Leading);
            matchInfo.Text = $"{matchCursor + 1} / {matchLines.Count}";
        }

        void UpdateFind()
        {
            var q = findBox.Text?.Trim() ?? string.Empty;
            matchLines.Clear();
            matchCursor = -1;
            if (string.IsNullOrEmpty(q))
            {
                matchInfo.Text = string.Empty;
                prevBtn.Visibility = Visibility.Collapsed;
                nextBtn.Visibility = Visibility.Collapsed;
                return;
            }
            for (int i = 0; i < cap; i++)
            {
                if (lines[i].Contains(q, StringComparison.OrdinalIgnoreCase))
                    matchLines.Add(i);
            }
            var navVis = matchLines.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
            prevBtn.Visibility = navVis;
            nextBtn.Visibility = navVis;
            if (matchLines.Count > 0) JumpToMatch(0);
            else matchInfo.Text = L.S("无匹配", "No matches");
        }

        findBox.TextChanged += (_, _) => UpdateFind();
        findBox.QuerySubmitted += (_, _) => { if (matchLines.Count > 0) JumpToMatch(matchCursor + 1); else UpdateFind(); };
        prevBtn.Click += (_, _) => JumpToMatch(matchCursor - 1);
        nextBtn.Click += (_, _) => JumpToMatch(matchCursor + 1);

        Grid.SetRow(list, 1);
        Children.Add(list);
    }

    private bool TryBuildTableView()
    {
        var table = SwiftCoreBridge.ParseCsv(_filePath, 2000);
        if (table is null || table.Headers.Count == 0) return false;
        var tv = new NativeTableView(Path.GetFileNameWithoutExtension(_filePath), _filePath, _getHwnd, table.Headers, table.Rows);
        _childFindable = tv;
        Children.Add(tv);
        return true;
    }

    private bool TryBuildOfficeView()
    {
        var bundle = SwiftCoreBridge.ParseOffice(_filePath);
        if (bundle is null) return false;

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");

        if (bundle.Kind == "doc" && bundle.Document is not null)
        {
            var sp = new StackPanel { Spacing = 10, Padding = new Thickness(28, 20, 28, 32), MaxWidth = 860, HorizontalAlignment = HorizontalAlignment.Left };
            sp.Children.Add(new TextBlock { Text = L.S($"约 {bundle.Document.WordCount:N0} 词", $"~{bundle.Document.WordCount:N0} words"), FontSize = 12, Foreground = secondary });

            foreach (var b in bundle.Document.Blocks)
            {
                if (b.Kind == "heading")
                {
                    sp.Children.Add(new TextBlock
                    {
                        Text = b.Text,
                        FontSize = b.Level switch { 1 => 24, 2 => 20, 3 => 17, _ => 15 },
                        FontWeight = FontWeights.SemiBold,
                        TextWrapping = TextWrapping.Wrap,
                        IsTextSelectionEnabled = true,
                        Margin = new Thickness(0, 8, 0, 2)
                    });
                }
                else if (b.Kind == "table" && b.Rows is { Count: > 0 })
                {
                    sp.Children.Add(BuildGridPanel(L.S("内嵌表格", "Embedded Table"), b.Rows[0], b.Rows.Skip(1).ToList(), maxHeight: 340));
                }
                else
                {
                    sp.Children.Add(new TextBlock
                    {
                        Text = b.IsListItem ? $"•  {b.Text}" : b.Text,
                        FontSize = 14,
                        TextWrapping = TextWrapping.Wrap,
                        IsTextSelectionEnabled = true,
                        LineHeight = 22
                    });
                }
            }
            Children.Add(new ScrollViewer { Content = sp });
            return true;
        }

        if (bundle.Kind == "sheet" && bundle.Workbook is { Sheets.Count: > 0 })
        {
            var root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            var selector = new SelectorBar { Margin = new Thickness(8, 2, 8, 0) };
            var host = new Grid();
            var sheets = bundle.Workbook.Sheets;

            foreach (var sheet in sheets)
            {
                selector.Items.Add(new SelectorBarItem { Text = sheet.Name });
            }
            selector.SelectionChanged += (_, _) =>
            {
                int idx = selector.Items.IndexOf(selector.SelectedItem);
                if (idx >= 0 && idx < sheets.Count)
                {
                    var sh = sheets[idx];
                    host.Children.Clear();
                    var tv = new NativeTableView(sh.Name, _filePath, _getHwnd, sh.Rows.FirstOrDefault() ?? [], sh.Rows.Skip(1).ToList());
                    _childFindable = tv;
                    host.Children.Add(tv);
                }
            };
            selector.SelectedItem = selector.Items[0];

            var barHost = new Border
            {
                BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
                BorderThickness = new Thickness(0, 0, 0, 1),
                Child = selector
            };
            Grid.SetRow(barHost, 0);
            Grid.SetRow(host, 1);
            root.Children.Add(barHost);
            root.Children.Add(host);
            Children.Add(root);
            return true;
        }

        if (bundle.Kind == "slides" && bundle.Presentation is { Slides.Count: > 0 })
        {
            var sp = new StackPanel { Spacing = 14, Padding = new Thickness(24), MaxWidth = 860, HorizontalAlignment = HorizontalAlignment.Left };
            foreach (var slide in bundle.Presentation.Slides)
            {
                var cardBody = new StackPanel { Spacing = 6 };
                cardBody.Children.Add(new TextBlock { Text = $"SLIDE {slide.Index}", FontSize = 11, Foreground = secondary, FontWeight = FontWeights.SemiBold });
                cardBody.Children.Add(new TextBlock { Text = slide.Title, FontSize = 18, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true });
                foreach (var bullet in slide.Bullets)
                {
                    cardBody.Children.Add(new TextBlock { Text = $"• {bullet}", FontSize = 13.5, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true });
                }
                if (!string.IsNullOrWhiteSpace(slide.Notes))
                {
                    cardBody.Children.Add(new TextBlock { Text = L.S($"备注: {slide.Notes}", $"Notes: {slide.Notes}"), FontSize = 12, Foreground = secondary, Margin = new Thickness(0, 6, 0, 0), TextWrapping = TextWrapping.Wrap });
                }
                sp.Children.Add(new Border
                {
                    CornerRadius = new CornerRadius(8),
                    Padding = new Thickness(18),
                    Background = cardBg,
                    BorderBrush = cardStroke,
                    BorderThickness = new Thickness(1),
                    Child = cardBody
                });
            }
            Children.Add(new ScrollViewer { Content = sp });
            return true;
        }

        return false;
    }

    private bool TryBuildEpubView()
    {
        var book = SwiftCoreBridge.ParseEpub(_filePath);
        if (book is null || book.Chapters.Count == 0) return false;

        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(250) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var tocList = new ListView { Padding = new Thickness(8) };
        var readerText = new TextBlock { FontSize = 15, LineHeight = 25, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };
        var chapterTitle = new TextBlock { FontSize = 22, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 14), TextWrapping = TextWrapping.Wrap };

        foreach (var ch in book.Chapters)
        {
            tocList.Items.Add(new ListViewItem { Content = $"{ch.Index}. {ch.Title}", Tag = ch });
        }
        tocList.SelectionChanged += (_, _) =>
        {
            if (tocList.SelectedItem is ListViewItem { Tag: EpubChapter ch })
            {
                chapterTitle.Text = ch.Title;
                readerText.Text = ch.PlainText;
            }
        };
        tocList.SelectedIndex = 0;

        var leftPanel = new Grid
        {
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 1, 0),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush")
        };
        leftPanel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        leftPanel.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        leftPanel.Children.Add(new StackPanel
        {
            Padding = new Thickness(12),
            Children =
            {
                new TextBlock { Text = book.Title, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap },
                new TextBlock { Text = string.IsNullOrEmpty(book.Author) ? L.S($"{book.Chapters.Count} 章", $"{book.Chapters.Count} chapters") : L.S($"{book.Author} · {book.Chapters.Count} 章", $"{book.Author} · {book.Chapters.Count} chapters"), FontSize = 12, Foreground = ThemeBrush("TextFillColorSecondaryBrush") }
            }
        });
        Grid.SetRow(tocList, 1);
        leftPanel.Children.Add(tocList);
        Grid.SetColumn(leftPanel, 0);
        Children.Add(leftPanel);

        var rightScroll = new ScrollViewer
        {
            Content = new StackPanel { Padding = new Thickness(32, 24, 32, 40), MaxWidth = 780, HorizontalAlignment = HorizontalAlignment.Left, Children = { chapterTitle, readerText } }
        };
        Grid.SetColumn(rightScroll, 1);
        Children.Add(rightScroll);
        return true;
    }

    private bool TryBuildEmailView()
    {
        var email = SwiftCoreBridge.ParseEmail(_filePath);
        if (email is null) return false;

        var sp = new StackPanel { Spacing = 10, Padding = new Thickness(24), MaxWidth = 860, HorizontalAlignment = HorizontalAlignment.Left };
        sp.Children.Add(new TextBlock { Text = email.Subject, FontSize = 20, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true });

        sp.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(14),
            Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(1),
            Child = new StackPanel
            {
                Spacing = 4,
                Children =
                {
                    new TextBlock { Text = L.S($"发件人: {email.From}", $"From: {email.From}"), IsTextSelectionEnabled = true },
                    new TextBlock { Text = L.S($"收件人: {email.To}", $"To: {email.To}"), IsTextSelectionEnabled = true },
                    new TextBlock { Text = L.S($"日期: {email.Date}", $"Date: {email.Date}"), Foreground = ThemeBrush("TextFillColorSecondaryBrush") }
                }
            }
        });

        if (email.Attachments.Count > 0)
        {
            var attText = string.Join("  |  ", email.Attachments.Select(a => $"{a.Filename} ({a.SizeBytes:N0} B)"));
            sp.Children.Add(new TextBlock { Text = L.S($"附件: {attText}", $"Attachments: {attText}"), FontSize = 12, Foreground = ThemeBrush("AccentTextFillColorPrimaryBrush"), TextWrapping = TextWrapping.Wrap });
        }

        sp.Children.Add(new TextBlock { Text = email.PlainBody, FontSize = 14, LineHeight = 22, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true, Margin = new Thickness(0, 8, 0, 0) });

        Children.Add(new ScrollViewer { Content = sp });
        return true;
    }

    private bool TryBuildNotebookView()
    {
        var nb = SwiftCoreBridge.ParseNotebook(_filePath);
        if (nb is null) return false;

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");
        var outputBg = ThemeBrush("SubtleFillColorSecondaryBrush");

        var sp = new StackPanel { Spacing = 12, Padding = new Thickness(24), MaxWidth = 920, HorizontalAlignment = HorizontalAlignment.Left };
        sp.Children.Add(new TextBlock { Text = $"Jupyter Notebook · {nb.KernelName} ({nb.Language}) · {nb.Cells.Count} Cells", FontSize = 13, Foreground = secondary });

        foreach (var cell in nb.Cells)
        {
            var cellBody = new StackPanel { Spacing = 6 };
            var badge = cell.CellType == "code" ? $"In [{cell.ExecutionCount?.ToString() ?? " "}]:" : cell.CellType.ToUpperInvariant();
            cellBody.Children.Add(new TextBlock { Text = badge, FontFamily = _monoFont, FontSize = 11.5, Foreground = secondary });
            cellBody.Children.Add(new TextBlock
            {
                Text = cell.Source,
                FontFamily = cell.CellType == "code" ? _monoFont : FontFamily.XamlAutoFontFamily,
                FontSize = 13,
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true
            });

            foreach (var output in cell.Outputs)
            {
                if (!string.IsNullOrEmpty(output.Text))
                {
                    cellBody.Children.Add(new Border
                    {
                        Padding = new Thickness(10, 6, 10, 6),
                        CornerRadius = new CornerRadius(4),
                        Background = outputBg,
                        Child = new TextBlock { Text = output.Text, FontFamily = _monoFont, FontSize = 12, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true }
                    });
                }
            }

            sp.Children.Add(new Border
            {
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(14),
                Background = cardBg,
                BorderBrush = cardStroke,
                BorderThickness = new Thickness(1),
                Child = cellBody
            });
        }

        Children.Add(new ScrollViewer { Content = sp });
        return true;
    }

    private bool TryBuildSvgView()
    {
        var info = SwiftCoreBridge.ParseSvg(_filePath);
        if (info is null) return false;

        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(300) });

        var svgImg = new Image { Stretch = Stretch.Uniform, Margin = new Thickness(24) };
        try { svgImg.Source = new Microsoft.UI.Xaml.Media.Imaging.SvgImageSource(new Uri(_filePath)); } catch { }

        var leftHost = new Border { Background = ThemeBrush("LayerFillColorDefaultBrush"), Child = svgImg };
        Grid.SetColumn(leftHost, 0);
        Children.Add(leftHost);

        var right = new StackPanel { Spacing = 8, Padding = new Thickness(14) };
        right.Children.Add(new TextBlock { Text = L.S("SVG 信息", "SVG Info"), FontWeight = FontWeights.SemiBold });
        right.Children.Add(new TextBlock { Text = L.S($"尺寸: {info.Width ?? "auto"} × {info.Height ?? "auto"}", $"Size: {info.Width ?? "auto"} × {info.Height ?? "auto"}"), FontSize = 12.5 });
        right.Children.Add(new TextBlock { Text = $"ViewBox: {info.ViewBox ?? "—"}", FontFamily = _monoFont, FontSize = 12 });
        right.Children.Add(new TextBlock { Text = L.S($"元素: {info.ElementCount} · 路径: {info.PathCount} · 分组: {info.GroupCount}", $"Elements: {info.ElementCount} · Paths: {info.PathCount} · Groups: {info.GroupCount}"), FontSize = 12.5 });
        if (info.HasScripts || info.HasExternalRefs)
        {
            right.Children.Add(new TextBlock
            {
                Text = L.S($"安全提示: 脚本={(info.HasScripts ? "有" : "无")} / 外链={(info.HasExternalRefs ? "有" : "无")}", $"Security: Scripts={(info.HasScripts ? "Yes" : "No")} / External Refs={(info.HasExternalRefs ? "Yes" : "No")}"),
                Foreground = ThemeBrush("SystemFillColorCautionBrush"),
                FontSize = 12
            });
        }
        right.Children.Add(new TextBlock { Text = L.S("DOM 结构", "DOM Outline"), FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 8, 0, 2) });
        foreach (var node in info.OutlineNodes.Take(120))
        {
            right.Children.Add(new TextBlock
            {
                Text = $"{new string(' ', node.Depth * 2)}<{node.TagName}> {node.Summary}",
                FontFamily = _monoFont,
                FontSize = 11.5,
                Foreground = ThemeBrush("TextFillColorSecondaryBrush"),
                TextTrimming = TextTrimming.CharacterEllipsis
            });
        }

        var rightBorder = new Border
        {
            BorderThickness = new Thickness(1, 0, 0, 0),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            Child = new ScrollViewer { Content = right }
        };
        Grid.SetColumn(rightBorder, 1);
        Children.Add(rightBorder);
        return true;
    }

    private UIElement BuildGridPanel(string title, List<string> headers, List<List<string>> rows, double? maxHeight = null)
    {
        var outer = new Grid();
        outer.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        outer.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var headerBg = ThemeBrush("SubtleFillColorSecondaryBrush");
        var divider = ThemeBrush("DividerStrokeColorDefaultBrush");

        outer.Children.Add(new TextBlock
        {
            Text = title,
            FontSize = 12.5,
            FontWeight = FontWeights.SemiBold,
            Margin = new Thickness(12, 8, 12, 8),
            Foreground = ThemeBrush("TextFillColorSecondaryBrush")
        });

        var tableStack = new StackPanel { Padding = new Thickness(12, 0, 12, 12) };
        int colCount = Math.Min(Math.Max(headers.Count, rows.FirstOrDefault()?.Count ?? 0), 25);

        Grid MakeRow(IReadOnlyList<string> cells, bool isHeader)
        {
            var g = new Grid
            {
                Background = isHeader ? headerBg : null,
                BorderBrush = divider,
                BorderThickness = new Thickness(0, 0, 0, 1)
            };
            for (int c = 0; c < colCount; c++)
            {
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(150) });
                var tb = new TextBlock
                {
                    Text = c < cells.Count ? cells[c] : "",
                    FontSize = 12,
                    FontWeight = isHeader ? FontWeights.SemiBold : FontWeights.Normal,
                    Padding = new Thickness(8, 5, 8, 5),
                    TextTrimming = TextTrimming.CharacterEllipsis,
                    IsTextSelectionEnabled = true
                };
                Grid.SetColumn(tb, c);
                g.Children.Add(tb);
            }
            return g;
        }

        if (headers.Count > 0) tableStack.Children.Add(MakeRow(headers, true));
        foreach (var r in rows.Take(400)) tableStack.Children.Add(MakeRow(r, false));

        var scroller = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Content = tableStack
        };
        if (maxHeight.HasValue) scroller.MaxHeight = maxHeight.Value;
        Grid.SetRow(scroller, 1);
        outer.Children.Add(scroller);
        return outer;
    }

    // MARK: Native Rich Viewers (JSON Tree, Diff, Subtitles, Certificates/JWT, RTF — Zero WebView2)

    private bool TryBuildJsonTreeView()
    {
        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 2 * 1024 * 1024);
        if (preview is null || preview.IsTruncated) return false;

        try
        {
            using var doc = JsonDocument.Parse(preview.Text);
            var pretty = JsonSerializer.Serialize(doc.RootElement, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });

            RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            var bar = new Grid
            {
                Padding = new Thickness(12, 4, 12, 4),
                Background = ThemeBrush("LayerFillColorDefaultBrush"),
                BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
                BorderThickness = new Thickness(0, 0, 0, 1)
            };
            bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var selector = new SelectorBar();
            selector.Items.Add(new SelectorBarItem { Text = L.S("JSON 树形结构", "JSON Tree") });
            selector.Items.Add(new SelectorBarItem { Text = L.S("格式化文本", "Formatted Text") });

            var copyBtn = new Button { Content = L.S("复制格式化 JSON", "Copy Pretty JSON") };
            copyBtn.Click += (_, _) => { var dp = new DataPackage(); dp.SetText(pretty); Clipboard.SetContent(dp); };

            Grid.SetColumn(selector, 0);
            Grid.SetColumn(copyBtn, 1);
            bar.Children.Add(selector);
            bar.Children.Add(copyBtn);
            Grid.SetRow(bar, 0);
            Children.Add(bar);

            var tree = new TreeView { SelectionMode = TreeViewSelectionMode.Single, Padding = new Thickness(8) };
            int nodeBudget = 1200;
            TreeViewNode BuildNode(string name, JsonElement el, int depth)
            {
                string label = el.ValueKind switch
                {
                    JsonValueKind.Object => $"{name}  {{ {L.S($"{el.EnumerateObject().Count()} 项", $"{el.EnumerateObject().Count()} keys")} }}",
                    JsonValueKind.Array => $"{name}  [ {L.S($"{el.GetArrayLength()} 项", $"{el.GetArrayLength()} items")} ]",
                    JsonValueKind.String => $"{name}: \"{el.GetString()}\"",
                    _ => $"{name}: {el}"
                };
                var node = new TreeViewNode { Content = label, IsExpanded = depth < 2 };
                if (nodeBudget <= 0) return node;
                if (el.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in el.EnumerateObject())
                    {
                        if (--nodeBudget <= 0) { node.Children.Add(new TreeViewNode { Content = L.S("… (更多节点请在格式化文本中查看)", "… (switch to Formatted Text for remaining nodes)") }); break; }
                        node.Children.Add(BuildNode(prop.Name, prop.Value, depth + 1));
                    }
                }
                else if (el.ValueKind == JsonValueKind.Array)
                {
                    int idx = 0;
                    foreach (var item in el.EnumerateArray())
                    {
                        if (--nodeBudget <= 0) { node.Children.Add(new TreeViewNode { Content = L.S("… (更多项请在格式化文本中查看)", "… (switch to Formatted Text for remaining items)") }); break; }
                        node.Children.Add(BuildNode($"[{idx++}]", item, depth + 1));
                    }
                }
                return node;
            }
            tree.RootNodes.Add(BuildNode(Path.GetFileName(_filePath), doc.RootElement, 0));

            var prettyScroll = new ScrollViewer
            {
                Padding = new Thickness(16),
                HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
                Content = new TextBlock { Text = pretty, FontFamily = _monoFont, FontSize = 12.5, IsTextSelectionEnabled = true }
            };

            var host = new Grid();
            selector.SelectionChanged += (_, _) =>
            {
                host.Children.Clear();
                host.Children.Add(selector.Items.IndexOf(selector.SelectedItem) == 1 ? (UIElement)prettyScroll : tree);
            };
            selector.SelectedItem = selector.Items[0];
            Grid.SetRow(host, 1);
            Children.Add(host);
            return true;
        }
        catch { return false; }
    }

    private bool TryBuildDiffView()
    {
        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 1024 * 1024);
        if (preview is null) return false;

        var lines = preview.Text.Replace("\r\n", "\n").Split('\n');
        int added = 0, removed = 0;
        foreach (var l in lines)
        {
            if (l.StartsWith('+') && !l.StartsWith("+++")) added++;
            else if (l.StartsWith('-') && !l.StartsWith("---")) removed++;
        }

        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var bar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 14,
            Padding = new Thickness(14, 8, 14, 8),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        bar.Children.Add(new TextBlock { Text = L.S($"差异补丁 · 共 {lines.Length:N0} 行", $"Unified Diff · {lines.Length:N0} lines"), FontSize = 12, Foreground = ThemeBrush("TextFillColorSecondaryBrush") });
        bar.Children.Add(new TextBlock { Text = L.S($"+{added} 新增", $"+{added} added"), FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = ThemeBrush("SystemFillColorSuccessBrush") });
        bar.Children.Add(new TextBlock { Text = L.S($"-{removed} 删除", $"-{removed} removed"), FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = ThemeBrush("SystemFillColorCriticalBrush") });
        Grid.SetRow(bar, 0);
        Children.Add(bar);

        var addBg = ThemeBrush("SystemFillColorSuccessBackgroundBrush");
        var delBg = ThemeBrush("SystemFillColorCriticalBackgroundBrush");
        var hunkBg = ThemeBrush("SystemFillColorAttentionBackgroundBrush");
        var tertiary = ThemeBrush("TextFillColorTertiaryBrush");

        var list = new ListView { SelectionMode = ListViewSelectionMode.None, Padding = new Thickness(4) };
        foreach (var (line, idx) in lines.Take(4000).Select((l, i) => (l, i)))
        {
            Brush? bg = null;
            if (line.StartsWith("@@")) bg = hunkBg;
            else if (line.StartsWith('+') && !line.StartsWith("+++")) bg = addBg;
            else if (line.StartsWith('-') && !line.StartsWith("---")) bg = delBg;

            var row = new Grid { Background = bg, Padding = new Thickness(6, 1, 6, 1) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(50) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.Children.Add(new TextBlock { Text = (idx + 1).ToString(), FontFamily = _monoFont, FontSize = 11.5, Foreground = tertiary, HorizontalTextAlignment = TextAlignment.Right, Margin = new Thickness(0, 0, 10, 0) });
            var code = new TextBlock { Text = line, FontFamily = _monoFont, FontSize = 12.5, IsTextSelectionEnabled = true };
            Grid.SetColumn(code, 1);
            row.Children.Add(code);
            list.Items.Add(new ListViewItem { Content = row, MinHeight = 20, Padding = new Thickness(0) });
        }

        Grid.SetRow(list, 1);
        Children.Add(list);
        return true;
    }

    private bool TryBuildSubtitleView()
    {
        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 1024 * 1024);
        if (preview is null) return false;

        var ext = Path.GetExtension(_filePath).TrimStart('.').ToLowerInvariant();
        var rows = new List<List<string>>();

        if (ext == "lrc")
        {
            foreach (var raw in preview.Text.Replace("\r\n", "\n").Split('\n'))
            {
                var m = Regex.Match(raw.Trim(), @"^\[(\d{1,2}:\d{2}(?:\.\d+)?)\]\s*(.*)$");
                if (m.Success) rows.Add([(rows.Count + 1).ToString(), m.Groups[1].Value, m.Groups[2].Value]);
            }
        }
        else
        {
            var blocks = Regex.Split(preview.Text.Replace("\r\n", "\n").Trim(), @"\n{2,}");
            foreach (var blk in blocks)
            {
                var bLines = blk.Split('\n').Select(x => x.Trim()).Where(x => !string.IsNullOrEmpty(x)).ToList();
                var timeIdx = bLines.FindIndex(l => l.Contains("-->"));
                if (timeIdx < 0) continue;
                var time = bLines[timeIdx];
                var text = string.Join(" ", bLines.Skip(timeIdx + 1));
                rows.Add([(rows.Count + 1).ToString(), time, text]);
            }
        }

        if (rows.Count == 0) return false;
        var tv = new NativeTableView(Path.GetFileNameWithoutExtension(_filePath), _filePath, _getHwnd, [L.S("序号", "#"), L.S("时间轴", "Timestamp"), L.S("字幕内容", "Subtitle")], rows);
        _childFindable = tv;
        Children.Add(tv);
        return true;
    }

    private bool TryBuildCertOrJwtView(string ext)
    {
        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 256 * 1024);
        if (preview is null) return false;
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");

        var sp = new StackPanel { Spacing = 14, Padding = new Thickness(28, 22, 28, 32), MaxWidth = 820, HorizontalAlignment = HorizontalAlignment.Left };

        void AddField(StackPanel host, string k, string v)
        {
            host.Children.Add(new TextBlock { Text = k, FontSize = 11.5, Foreground = secondary });
            host.Children.Add(new TextBlock { Text = v, FontFamily = _monoFont, FontSize = 12.5, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true, Margin = new Thickness(0, 0, 0, 6) });
        }

        if (ext == "jwt")
        {
            var parts = preview.Text.Trim().Split('.');
            if (parts.Length < 2) return false;

            static string DecodeB64Url(string s)
            {
                var p = s.Replace('-', '+').Replace('_', '/');
                switch (p.Length % 4) { case 2: p += "=="; break; case 3: p += "="; break; }
                var raw = Encoding.UTF8.GetString(Convert.FromBase64String(p));
                try
                {
                    using var doc = JsonDocument.Parse(raw);
                    return JsonSerializer.Serialize(doc, new JsonSerializerOptions { WriteIndented = true });
                }
                catch { return raw; }
            }

            try
            {
                sp.Children.Add(new TextBlock { Text = L.S("JWT 令牌解析", "JWT Token Inspector"), FontSize = 20, FontWeight = FontWeights.SemiBold });
                var hCard = new StackPanel { Spacing = 4 };
                AddField(hCard, "Header", DecodeB64Url(parts[0]));
                AddField(hCard, "Payload", DecodeB64Url(parts[1]));
                if (parts.Length >= 3) AddField(hCard, "Signature", parts[2]);
                sp.Children.Add(new Border { CornerRadius = new CornerRadius(8), Padding = new Thickness(16), Background = cardBg, BorderBrush = cardStroke, BorderThickness = new Thickness(1), Child = hCard });
                Children.Add(new ScrollViewer { Content = sp });
                return true;
            }
            catch { return false; }
        }

        try
        {
            using var cert = X509CertificateLoader.LoadCertificateFromFile(_filePath);
            sp.Children.Add(new TextBlock { Text = L.S("X.509 数字证书", "X.509 Certificate"), FontSize = 20, FontWeight = FontWeights.SemiBold });
            var cCard = new StackPanel { Spacing = 4 };
            AddField(cCard, L.S("主体 (Subject)", "Subject"), cert.Subject);
            AddField(cCard, L.S("签发者 (Issuer)", "Issuer"), cert.Issuer);
            AddField(cCard, L.S("有效期", "Validity"), L.S($"{cert.NotBefore:yyyy-MM-dd HH:mm:ss}  至  {cert.NotAfter:yyyy-MM-dd HH:mm:ss}", $"{cert.NotBefore:yyyy-MM-dd HH:mm:ss}  to  {cert.NotAfter:yyyy-MM-dd HH:mm:ss}"));
            AddField(cCard, L.S("序列号 (Serial)", "Serial Number"), cert.SerialNumber);
            AddField(cCard, L.S("签名算法", "Signature Algorithm"), cert.SignatureAlgorithm.FriendlyName ?? cert.SignatureAlgorithm.Value ?? "");
            AddField(cCard, L.S("SHA-256 指纹", "SHA-256 Fingerprint"), Convert.ToHexString(cert.GetCertHash(HashAlgorithmName.SHA256)));
            sp.Children.Add(new Border { CornerRadius = new CornerRadius(8), Padding = new Thickness(16), Background = cardBg, BorderBrush = cardStroke, BorderThickness = new Thickness(1), Child = cCard });
            Children.Add(new ScrollViewer { Content = sp });
            return true;
        }
        catch { return false; }
    }

    private bool TryBuildRtfView()
    {
        try
        {
            var rtfBox = new RichEditBox
            {
                BorderThickness = new Thickness(0),
                Padding = new Thickness(24, 18, 24, 24)
            };
            var rtfText = File.ReadAllText(_filePath);
            rtfBox.Document.SetText(TextSetOptions.FormatRtf, rtfText);
            rtfBox.IsReadOnly = true;
            Children.Add(rtfBox);
            return true;
        }
        catch { return false; }
    }
}

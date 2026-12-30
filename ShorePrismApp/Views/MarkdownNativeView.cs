using System.Text;
using System.Text.RegularExpressions;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;
using Windows.ApplicationModel.DataTransfer;

namespace ShorePrismApp.Views;

/// <summary>
/// Pure WinUI 3 Native Markdown Reader (Zero WebView2):
/// - Headings H1-H6, bold/italic/inline code, lists, task lists, blockquotes, horizontal rules
/// - Fenced code blocks with language badge and 1-click Copy button
/// - GFM tables rendered directly in NativeTableView (search, sort, 1-click Excel .xlsx export)
/// - 1-click export Markdown to native Word (.docx)
/// </summary>
public sealed class MarkdownNativeView : Grid
{
    private readonly string _filePath;
    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string>? _onOpenPath;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");
    private readonly InfoBar _infoBar = new() { IsOpen = false };
    private string _rawText = string.Empty;

    public MarkdownNativeView(string filePath, Func<IntPtr> getHwnd, Action<string>? onOpenPath = null)
    {
        _filePath = filePath;
        _getHwnd = getHwnd;
        _onOpenPath = onOpenPath;
        BuildView();
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildView()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var preview = SwiftCoreBridge.ReadTextPreview(_filePath, 2 * 1024 * 1024);
        _rawText = preview?.Text ?? string.Empty;

        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var lines = _rawText.Replace("\r\n", "\n").Split('\n');
        int wordCount = _rawText.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length;

        // Top toolbar
        var bar = new Grid
        {
            Padding = new Thickness(14, 6, 14, 6),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var meta = new TextBlock
        {
            Text = L.S($"Markdown · {lines.Length:N0} 行 · 约 {wordCount:N0} 词", $"Markdown · {lines.Length:N0} lines · ~{wordCount:N0} words"),
            FontSize = 12,
            Foreground = secondary,
            VerticalAlignment = VerticalAlignment.Center
        };
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var exportDocxBtn = new Button { Content = L.S("导出为 Word (.docx)", "Export to Word (.docx)") };
        exportDocxBtn.Click += (_, _) => ExportToDocx();
        var copyBtn = new Button { Content = L.S("复制正文", "Copy Text") };
        copyBtn.Click += (_, _) =>
        {
            var dp = new DataPackage();
            dp.SetText(_rawText);
            Clipboard.SetContent(dp);
            ShowNotice(InfoBarSeverity.Success, L.S("已复制 Markdown 正文到剪贴板。", "Markdown text copied to clipboard."));
        };
        actions.Children.Add(exportDocxBtn);
        actions.Children.Add(copyBtn);

        Grid.SetColumn(meta, 0);
        Grid.SetColumn(actions, 1);
        bar.Children.Add(meta);
        bar.Children.Add(actions);

        Grid.SetRow(bar, 0);
        Grid.SetRow(_infoBar, 1);
        Children.Add(bar);
        Children.Add(_infoBar);

        // Render Markdown blocks natively
        var contentPanel = new StackPanel
        {
            Spacing = 10,
            Padding = new Thickness(32, 22, 32, 40),
            MaxWidth = 880,
            HorizontalAlignment = HorizontalAlignment.Left
        };

        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");
        var subtleBg = ThemeBrush("SubtleFillColorSecondaryBrush");
        var accentBrush = ThemeBrush("AccentTextFillColorPrimaryBrush");

        int i = 0;
        while (i < lines.Length)
        {
            var line = lines[i];
            var trimmed = line.Trim();

            if (string.IsNullOrEmpty(trimmed)) { i++; continue; }

            // Fenced code block ```
            if (trimmed.StartsWith("```"))
            {
                var lang = trimmed.Length > 3 ? trimmed[3..].Trim() : "code";
                var codeSb = new StringBuilder();
                i++;
                while (i < lines.Length && !lines[i].TrimStart().StartsWith("```"))
                {
                    if (codeSb.Length > 0) codeSb.Append('\n');
                    codeSb.Append(lines[i]);
                    i++;
                }
                if (i < lines.Length) i++;
                var codeText = codeSb.ToString();

                var codeCard = new StackPanel { Spacing = 6 };
                var hdr = new Grid();
                hdr.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                hdr.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                hdr.Children.Add(new TextBlock { Text = string.IsNullOrEmpty(lang) ? "CODE" : lang.ToUpperInvariant(), FontSize = 11, FontFamily = _monoFont, Foreground = secondary, VerticalAlignment = VerticalAlignment.Center });
                var cpBtn = new Button { Content = L.S("复制", "Copy"), Padding = new Thickness(8, 2, 8, 2), FontSize = 11.5 };
                cpBtn.Click += (_, _) => { var dp = new DataPackage(); dp.SetText(codeText); Clipboard.SetContent(dp); };
                Grid.SetColumn(cpBtn, 1);
                hdr.Children.Add(cpBtn);
                codeCard.Children.Add(hdr);
                codeCard.Children.Add(new ScrollViewer
                {
                    HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
                    VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
                    Content = new TextBlock
                    {
                        Text = codeText,
                        FontFamily = _monoFont,
                        FontSize = 12.5,
                        IsTextSelectionEnabled = true
                    }
                });
                contentPanel.Children.Add(new Border
                {
                    CornerRadius = new CornerRadius(6),
                    Padding = new Thickness(14, 10, 14, 12),
                    Background = subtleBg,
                    BorderBrush = cardStroke,
                    BorderThickness = new Thickness(1),
                    Child = codeCard
                });
                continue;
            }

            // Horizontal rule
            if (trimmed is "---" or "***" or "___")
            {
                contentPanel.Children.Add(new Border
                {
                    Height = 1,
                    Background = ThemeBrush("DividerStrokeColorDefaultBrush"),
                    Margin = new Thickness(0, 6, 0, 6)
                });
                i++;
                continue;
            }

            // Headings # .. ######
            var hMatch = Regex.Match(trimmed, @"^(#{1,6})\s+(.+)$");
            if (hMatch.Success)
            {
                int level = hMatch.Groups[1].Value.Length;
                var hText = StripInlineMarkers(hMatch.Groups[2].Value);
                contentPanel.Children.Add(new TextBlock
                {
                    Text = hText,
                    FontSize = level switch { 1 => 26, 2 => 21, 3 => 17.5, 4 => 15.5, _ => 14 },
                    FontWeight = FontWeights.SemiBold,
                    TextWrapping = TextWrapping.Wrap,
                    IsTextSelectionEnabled = true,
                    Margin = new Thickness(0, level <= 2 ? 10 : 6, 0, 2)
                });
                i++;
                continue;
            }

            // GFM Table: header | separator (|---|) | data rows
            if (trimmed.Contains('|') && i + 1 < lines.Length && IsTableSeparator(lines[i + 1]))
            {
                var headers = SplitTableRow(lines[i]);
                i += 2;
                var rows = new List<List<string>>();
                while (i < lines.Length && lines[i].Contains('|') && !string.IsNullOrWhiteSpace(lines[i]))
                {
                    rows.Add(SplitTableRow(lines[i]));
                    i++;
                }
                var tv = new NativeTableView(Path.GetFileNameWithoutExtension(_filePath), _filePath, _getHwnd, headers, rows)
                {
                    MaxHeight = 380
                };
                contentPanel.Children.Add(new Border
                {
                    CornerRadius = new CornerRadius(6),
                    BorderBrush = cardStroke,
                    BorderThickness = new Thickness(1),
                    Child = tv
                });
                continue;
            }

            // Blockquote >
            if (trimmed.StartsWith('>'))
            {
                var qSb = new StringBuilder();
                while (i < lines.Length && lines[i].TrimStart().StartsWith('>'))
                {
                    if (qSb.Length > 0) qSb.Append('\n');
                    qSb.Append(lines[i].TrimStart().TrimStart('>').TrimStart());
                    i++;
                }
                contentPanel.Children.Add(new Border
                {
                    BorderBrush = accentBrush,
                    BorderThickness = new Thickness(3, 0, 0, 0),
                    Background = cardBg,
                    Padding = new Thickness(14, 8, 14, 8),
                    CornerRadius = new CornerRadius(0, 6, 6, 0),
                    Child = BuildRichTextBlock(qSb.ToString(), 13.5, secondary)
                });
                continue;
            }

            // Bullet / Task / Numbered list
            var listMatch = Regex.Match(line, @"^(\s*)([-*+]|\d+\.)\s+(.*)$");
            if (listMatch.Success)
            {
                int indent = Math.Min(listMatch.Groups[1].Value.Length / 2, 4);
                var marker = listMatch.Groups[2].Value;
                var body = listMatch.Groups[3].Value;
                string prefix = marker is "-" or "*" or "+" ? "• " : $"{marker} ";
                if (body.StartsWith("[ ] ")) { prefix = "☐ "; body = body[4..]; }
                else if (body.StartsWith("[x] ", StringComparison.OrdinalIgnoreCase)) { prefix = "☑ "; body = body[4..]; }

                var tb = BuildRichTextBlock(prefix + body, 14, null);
                tb.Margin = new Thickness(indent * 18, 0, 0, 0);
                contentPanel.Children.Add(tb);
                i++;
                continue;
            }

            // Normal paragraph (merge consecutive plain lines)
            var pSb = new StringBuilder(trimmed);
            i++;
            while (i < lines.Length)
            {
                var next = lines[i].Trim();
                if (string.IsNullOrEmpty(next) || next.StartsWith('#') || next.StartsWith("```") || next.StartsWith('>') ||
                    next is "---" or "***" or "___" || Regex.IsMatch(lines[i], @"^\s*([-*+]|\d+\.)\s+"))
                    break;
                if (next.Contains('|') && i + 1 < lines.Length && IsTableSeparator(lines[i + 1])) break;
                pSb.Append(' ').Append(next);
                i++;
            }
            contentPanel.Children.Add(BuildRichTextBlock(pSb.ToString(), 14, null));
        }

        var scroller = new ScrollViewer { Content = contentPanel };
        Grid.SetRow(scroller, 2);
        Children.Add(scroller);
    }

    private TextBlock BuildRichTextBlock(string text, double fontSize, Brush? foreground)
    {
        var tb = new TextBlock
        {
            FontSize = fontSize,
            LineHeight = fontSize * 1.6,
            TextWrapping = TextWrapping.Wrap,
            IsTextSelectionEnabled = true
        };
        if (foreground is not null) tb.Foreground = foreground;

        // Parse inline **bold**, `code`, and [label](url) cleanly
        var pattern = new Regex(@"(\*\*[^*]+\*\*|`[^`]+`|\[([^\]]+)\]\(([^)]+)\))");
        int pos = 0;
        foreach (Match m in pattern.Matches(text))
        {
            if (m.Index > pos) tb.Inlines.Add(new Run { Text = text[pos..m.Index] });
            var val = m.Value;
            if (val.StartsWith("**") && val.EndsWith("**") && val.Length > 4)
            {
                tb.Inlines.Add(new Run { Text = val[2..^2], FontWeight = FontWeights.SemiBold });
            }
            else if (val.StartsWith('`') && val.EndsWith('`') && val.Length > 2)
            {
                tb.Inlines.Add(new Run { Text = val[1..^1], FontFamily = _monoFont, Foreground = ThemeBrush("AccentTextFillColorPrimaryBrush") });
            }
            else if (m.Groups[2].Success)
            {
                tb.Inlines.Add(new Run { Text = m.Groups[2].Value, Foreground = ThemeBrush("AccentTextFillColorPrimaryBrush") });
            }
            else
            {
                tb.Inlines.Add(new Run { Text = val });
            }
            pos = m.Index + m.Length;
        }
        if (pos < text.Length) tb.Inlines.Add(new Run { Text = text[pos..] });
        return tb;
    }

    private static bool IsTableSeparator(string line) =>
        Regex.IsMatch(line.Trim(), @"^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$");

    private static List<string> SplitTableRow(string line)
    {
        var t = line.Trim();
        if (t.StartsWith('|')) t = t[1..];
        if (t.EndsWith('|')) t = t[..^1];
        return t.Split('|').Select(c => StripInlineMarkers(c.Trim())).ToList();
    }

    private static string StripInlineMarkers(string s) =>
        Regex.Replace(s, @"\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\([^)]+\)", m =>
            m.Groups[1].Success ? m.Groups[1].Value : (m.Groups[2].Success ? m.Groups[2].Value : m.Groups[3].Value));

    private void ExportToDocx()
    {
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择 Word (.docx) 保存目录", "Select Output Folder for Word (.docx)"));
        if (string.IsNullOrEmpty(outDir)) return;
        try
        {
            var title = Path.GetFileNameWithoutExtension(_filePath);
            var outPath = Path.Combine(outDir, $"{title}.docx");
            var cleanLines = _rawText.Replace("\r\n", "\n").Split('\n')
                .Select(l => StripInlineMarkers(l.Trim()))
                .Where(l => !string.IsNullOrEmpty(l) && !l.StartsWith("```"))
                .ToList();
            DesktopDocumentEngine.WriteDocx(outPath, title, [(1u, cleanLines)]);
            ShowNotice(InfoBarSeverity.Success, L.S($"已导出 Word 文档：{outPath}", $"Exported Word document: {outPath}"), outPath);
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"导出失败：{ex.Message}", $"Export failed: {ex.Message}"));
        }
    }

    private void ShowNotice(InfoBarSeverity sev, string msg, string? openPath = null)
    {
        _infoBar.Severity = sev;
        _infoBar.Message = msg;
        if (!string.IsNullOrEmpty(openPath) && _onOpenPath is not null)
        {
            var btn = new Button { Content = L.S("打开结果", "Open Result") };
            btn.Click += (_, _) => _onOpenPath(openPath);
            _infoBar.ActionButton = btn;
        }
        else _infoBar.ActionButton = null;
        _infoBar.IsOpen = true;
    }
}

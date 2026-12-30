using System.Buffers.Binary;
using System.Text;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Pure WinUI 3 Native TrueType / OpenType Font Specimen Viewer (Zero WebView2):
/// - Parses OpenType/TrueType `name` and `maxp` binary tables natively
/// - Renders live editable specimen & size waterfall (14pt - 56pt) via WinUI 3 FontFamily
/// </summary>
public sealed class FontNativeView : Grid
{
    private readonly string _filePath;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private sealed record FontMeta(string Family, string Subfamily, string FullName, string Version, int GlyphCount);

    public FontNativeView(string filePath)
    {
        _filePath = filePath;
        Children.Add(new ScrollViewer
        {
            Padding = new Thickness(28, 22, 28, 36),
            Content = BuildContent()
        });
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private UIElement BuildContent()
    {
        var meta = ParseFontMetadata(_filePath);
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var cardBg = ThemeBrush("CardBackgroundFillColorDefaultBrush");
        var cardStroke = ThemeBrush("CardStrokeColorDefaultBrush");

        FontFamily? loadedFont = null;
        try
        {
            var family = string.IsNullOrWhiteSpace(meta.Family) ? Path.GetFileNameWithoutExtension(_filePath) : meta.Family;
            var uriPath = new Uri(_filePath).AbsoluteUri;
            loadedFont = new FontFamily($"{uriPath}#{family}");
        }
        catch { }

        var root = new StackPanel { Spacing = 18, MaxWidth = 880, HorizontalAlignment = HorizontalAlignment.Left };

        // Header & Metadata Card
        var metaStack = new StackPanel { Spacing = 6 };
        metaStack.Children.Add(new TextBlock
        {
            Text = string.IsNullOrWhiteSpace(meta.FullName) ? Path.GetFileName(_filePath) : meta.FullName,
            FontSize = 24,
            FontWeight = FontWeights.SemiBold
        });
        metaStack.Children.Add(new TextBlock
        {
            Text = L.S($"家族: {meta.Family}  ·  字重样式: {meta.Subfamily}  ·  字形数: {(meta.GlyphCount > 0 ? meta.GlyphCount.ToString("N0") : "—")}",
                       $"Family: {meta.Family}  ·  Style: {meta.Subfamily}  ·  Glyphs: {(meta.GlyphCount > 0 ? meta.GlyphCount.ToString("N0") : "—")}"),
            FontSize = 12.5,
            Foreground = secondary
        });
        if (!string.IsNullOrWhiteSpace(meta.Version))
        {
            metaStack.Children.Add(new TextBlock { Text = L.S($"版本: {meta.Version}", $"Version: {meta.Version}"), FontFamily = _monoFont, FontSize = 12, Foreground = secondary });
        }
        root.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(16),
            Background = cardBg,
            BorderBrush = cardStroke,
            BorderThickness = new Thickness(1),
            Child = metaStack
        });

        // Interactive Sample Input
        var sampleBox = new TextBox
        {
            Header = L.S("自定义预览文字", "Custom Preview Text"),
            Text = L.S("The quick brown fox jumps over 0123456789 · 永和九年岁在癸丑", "The quick brown fox jumps over the lazy dog 0123456789"),
            MaxWidth = 680
        };
        root.Children.Add(sampleBox);

        // Size Waterfall
        var waterfallPanel = new StackPanel { Spacing = 12 };
        var previewBlocks = new List<TextBlock>();
        foreach (var size in new[] { 14, 18, 24, 34, 48 })
        {
            var row = new StackPanel { Spacing = 2 };
            row.Children.Add(new TextBlock { Text = $"{size} pt", FontFamily = _monoFont, FontSize = 11, Foreground = secondary });
            var sampleTb = new TextBlock
            {
                Text = sampleBox.Text,
                FontSize = size,
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true
            };
            if (loadedFont is not null) sampleTb.FontFamily = loadedFont;
            previewBlocks.Add(sampleTb);
            row.Children.Add(sampleTb);
            waterfallPanel.Children.Add(row);
        }

        sampleBox.TextChanged += (_, _) =>
        {
            var txt = string.IsNullOrEmpty(sampleBox.Text) ? "Aa Bb Cc 123" : sampleBox.Text;
            foreach (var tb in previewBlocks) tb.Text = txt;
        };

        root.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(18),
            Background = cardBg,
            BorderBrush = cardStroke,
            BorderThickness = new Thickness(1),
            Child = waterfallPanel
        });

        // Character Set Specimen
        var charsetTb = new TextBlock
        {
            Text = "ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789  !@#$%^&*()_+-=[]{}|;:',.<>?/",
            FontSize = 20,
            LineHeight = 32,
            TextWrapping = TextWrapping.Wrap,
            IsTextSelectionEnabled = true
        };
        if (loadedFont is not null) charsetTb.FontFamily = loadedFont;
        root.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(18),
            Background = cardBg,
            BorderBrush = cardStroke,
            BorderThickness = new Thickness(1),
            Child = charsetTb
        });

        return root;
    }

    private static FontMeta ParseFontMetadata(string path)
    {
        try
        {
            var data = File.ReadAllBytes(path);
            if (data.Length < 12) return new FontMeta(Path.GetFileNameWithoutExtension(path), "Regular", "", "", 0);

            int offset = 0;
            // TrueType Collection (ttcf): jump to first font offset
            if (data.Length >= 16 && Encoding.ASCII.GetString(data, 0, 4) == "ttcf")
            {
                offset = (int)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(12, 4));
            }
            if (offset < 0 || offset + 12 > data.Length)
                return new FontMeta(Path.GetFileNameWithoutExtension(path), "Regular", "", "", 0);

            int numTables = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(offset + 4, 2));
            int nameOff = -1, nameLen = 0, maxpOff = -1;
            int tableDir = offset + 12;

            for (int i = 0; i < numTables && tableDir + (i + 1) * 16 <= data.Length; i++)
            {
                int rec = tableDir + i * 16;
                var tag = Encoding.ASCII.GetString(data, rec, 4);
                int tOff = (int)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(rec + 8, 4));
                int tLen = (int)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(rec + 12, 4));
                if (tag == "name") { nameOff = tOff; nameLen = tLen; }
                else if (tag == "maxp") { maxpOff = tOff; }
            }

            int glyphCount = 0;
            if (maxpOff >= 0 && maxpOff + 6 <= data.Length)
                glyphCount = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(maxpOff + 4, 2));

            string family = "", sub = "", full = "", ver = "";
            if (nameOff >= 0 && nameOff + 6 <= data.Length)
            {
                int count = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(nameOff + 2, 2));
                int strOff = nameOff + BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(nameOff + 4, 2));
                for (int i = 0; i < count; i++)
                {
                    int rec = nameOff + 6 + i * 12;
                    if (rec + 12 > data.Length) break;
                    ushort platformId = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(rec, 2));
                    ushort nameId = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(rec + 6, 2));
                    ushort len = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(rec + 8, 2));
                    ushort off = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(rec + 10, 2));
                    int abs = strOff + off;
                    if (abs < 0 || abs + len > data.Length) continue;

                    string? val = platformId switch
                    {
                        3 or 0 => Encoding.BigEndianUnicode.GetString(data, abs, len),
                        1 => Encoding.ASCII.GetString(data, abs, len),
                        _ => null
                    };
                    if (string.IsNullOrWhiteSpace(val)) continue;
                    val = val.Trim('\0', ' ');

                    if (nameId == 1 && (string.IsNullOrEmpty(family) || platformId == 3)) family = val;
                    else if (nameId == 2 && (string.IsNullOrEmpty(sub) || platformId == 3)) sub = val;
                    else if (nameId == 4 && (string.IsNullOrEmpty(full) || platformId == 3)) full = val;
                    else if (nameId == 5 && (string.IsNullOrEmpty(ver) || platformId == 3)) ver = val;
                }
            }

            if (string.IsNullOrEmpty(family)) family = Path.GetFileNameWithoutExtension(path);
            if (string.IsNullOrEmpty(sub)) sub = "Regular";
            return new FontMeta(family, sub, full, ver, glyphCount);
        }
        catch
        {
            return new FontMeta(Path.GetFileNameWithoutExtension(path), "Regular", "", "", 0);
        }
    }
}

using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// WinUI 3 Fluent Post-Conversion Audit Dialog for PDF -> Table (Excel / CSV):
/// Shows 4-dimension verification results, column-shift/encoding warnings,
/// live on-demand Windows OCR Sample Cross-Check, and 1-click Force-OCR reconversion.
/// </summary>
public static class PdfAuditDialog
{
    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    public static async Task ShowAsync(
        XamlRoot xamlRoot,
        string sourcePdfPath,
        DesktopDocumentEngine.PdfTableConversionResult result,
        string? password,
        Action<string> onOpenOutput,
        Func<Task>? onForceOcrReconvert = null)
    {
        var audit = result.Audit;
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        var okBrush = ThemeBrush("SystemFillColorSuccessBrush");
        var warnBrush = ThemeBrush("SystemFillColorCautionBrush");

        var content = new StackPanel { Spacing = 12, MinWidth = 460, MaxWidth = 540 };

        // Overall Banner
        content.Children.Add(new InfoBar
        {
            IsOpen = true,
            IsClosable = false,
            Severity = audit.AllPassed ? InfoBarSeverity.Success : InfoBarSeverity.Warning,
            Title = audit.AllPassed ? L.S("转换质量自检全部通过", "Quality Audit Passed") : L.S($"转换完成，检出 {audit.Warnings.Count} 项需关注提示", $"Converted with {audit.Warnings.Count} warning(s)"),
            Message = L.S($"已保存至：{result.OutputPath}", $"Saved to: {result.OutputPath}")
        });

        // 4 Checks List
        var checksStack = new StackPanel { Spacing = 6 };
        foreach (var chk in audit.Checks)
        {
            var row = new Grid { ColumnSpacing = 8 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var icon = new FontIcon
            {
                Glyph = chk.Ok ? "\uE73E" : "\uE7BA",
                FontSize = 14,
                Foreground = chk.Ok ? okBrush : warnBrush,
                VerticalAlignment = VerticalAlignment.Top,
                Margin = new Thickness(0, 2, 0, 0)
            };
            var textStack = new StackPanel { Spacing = 1 };
            textStack.Children.Add(new TextBlock { Text = chk.Name, FontWeight = FontWeights.SemiBold, FontSize = 12.5 });
            textStack.Children.Add(new TextBlock { Text = chk.Detail, FontSize = 12, Foreground = secondary, TextWrapping = TextWrapping.Wrap });

            Grid.SetColumn(icon, 0);
            Grid.SetColumn(textStack, 1);
            row.Children.Add(icon);
            row.Children.Add(textStack);
            checksStack.Children.Add(row);
        }
        content.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(12),
            Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(1),
            Child = checksStack
        });

        // Specific Warnings (only shown if any exist)
        if (audit.Warnings.Count > 0)
        {
            var warnPanel = new StackPanel { Spacing = 4 };
            foreach (var w in audit.Warnings)
            {
                warnPanel.Children.Add(new TextBlock { Text = $"• {w}", FontSize = 12, Foreground = warnBrush, TextWrapping = TextWrapping.Wrap });
            }
            content.Children.Add(warnPanel);
        }

        // On-demand OCR Sample Cross-Check section (only shown when text layer was used)
        var ocrResultText = new TextBlock { FontSize = 12, TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed };
        if (audit.TextLayerPages > 0)
        {
            var sampleBtn = new Button { Content = L.S($"OCR 抽样核验第 {audit.SamplePageNumber} 页", $"OCR Cross-Check Page {audit.SamplePageNumber}") };
            sampleBtn.Click += async (_, _) =>
            {
                sampleBtn.IsEnabled = false;
                ocrResultText.Foreground = secondary;
                ocrResultText.Text = L.S($"正在使用 Windows 离线 OCR 抽样核验第 {audit.SamplePageNumber} 页...", $"Cross-checking page {audit.SamplePageNumber} with Windows offline OCR...");
                ocrResultText.Visibility = Visibility.Visible;
                try
                {
                    var cross = await DesktopDocumentEngine.RunOcrSampleCrossCheckAsync(sourcePdfPath, audit.SamplePageNumber, audit.SamplePageRows, password);
                    ocrResultText.Foreground = cross.CharSimilarity >= 0.85 ? okBrush : warnBrush;
                    ocrResultText.Text = cross.Summary;
                }
                catch (Exception ex)
                {
                    ocrResultText.Foreground = warnBrush;
                    ocrResultText.Text = L.S($"OCR 抽样核验失败：{ex.Message}", $"OCR cross-check failed: {ex.Message}");
                }
                finally
                {
                    sampleBtn.IsEnabled = true;
                }
            };
            content.Children.Add(sampleBtn);
            content.Children.Add(ocrResultText);
        }

        var dlg = new ContentDialog
        {
            Title = L.S("PDF 转表格 · 质量检测报告", "PDF to Table · Quality Audit"),
            Content = new ScrollViewer { MaxHeight = 460, Content = content },
            PrimaryButtonText = L.S("打开表格核对", "Open Table"),
            SecondaryButtonText = (audit.TextLayerPages > 0 && onForceOcrReconvert is not null) ? L.S("改用纯 OCR 重转", "Re-convert via OCR") : string.Empty,
            CloseButtonText = L.S("关闭", "Close"),
            DefaultButton = ContentDialogButton.Primary,
            XamlRoot = xamlRoot
        };

        var choice = await dlg.ShowAsync();
        if (choice == ContentDialogResult.Primary)
        {
            onOpenOutput(result.OutputPath);
        }
        else if (choice == ContentDialogResult.Secondary && onForceOcrReconvert is not null)
        {
            await onForceOcrReconvert();
        }
    }
}

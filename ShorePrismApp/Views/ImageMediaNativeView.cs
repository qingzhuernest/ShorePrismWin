using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using ShorePrismApp.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics.Imaging;
using Windows.Media.Core;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;
using Windows.UI;

namespace ShorePrismApp.Views;

/// <summary>
/// Pure WinUI 3 Native Image Workbench (Zoom, 90° Rotate, Backdrop Switcher, Offline OCR, Copy Image, Save As PNG/JPEG/BMP/TIFF/PDF)
/// & MediaPlayerElement Audio/Video Viewer.
/// </summary>
public sealed class ImageMediaNativeView : Grid
{
    private readonly string _filePath;
    private readonly bool _isMedia;
    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string>? _onFallback;

    private ScrollViewer? _imgScroll;
    private Image? _imgControl;
    private MediaPlayerElement? _mediaPlayer;
    private readonly InfoBar _infoBar = new() { IsOpen = false };
    private int _rotationDeg;

    public ImageMediaNativeView(string filePath, bool isMedia, Func<IntPtr> getHwnd, Action<string>? onFallback = null)
    {
        _filePath = filePath;
        _isMedia = isMedia;
        _getHwnd = getHwnd;
        _onFallback = onFallback;
        BuildView();
        Unloaded += OnUnloaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildView()
    {
        if (_isMedia)
        {
            _mediaPlayer = new MediaPlayerElement
            {
                AreTransportControlsEnabled = true,
                AutoPlay = false,
                Stretch = Stretch.Uniform
            };
            try
            {
                _mediaPlayer.Source = MediaSource.CreateFromUri(new Uri(_filePath));
            }
            catch (Exception ex)
            {
                _onFallback?.Invoke(ex.Message);
            }
            Children.Add(_mediaPlayer);
            return;
        }

        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var infoTb = new TextBlock
        {
            VerticalAlignment = VerticalAlignment.Center,
            FontSize = 12,
            Foreground = ThemeBrush("TextFillColorSecondaryBrush"),
            Margin = new Thickness(8, 0, 0, 0)
        };

        var bar = new Grid
        {
            Padding = new Thickness(12, 6, 12, 6),
            Background = ThemeBrush("LayerFillColorDefaultBrush"),
            BorderBrush = ThemeBrush("DividerStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var leftControls = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var zoomOut = new Button { Content = "−" };
        var zoomReset = new Button { Content = "100%" };
        var zoomIn = new Button { Content = "+" };
        var rotateBtn = new Button { Content = L.S("旋转 90°", "Rotate 90°") };

        var backdropCombo = new ComboBox { Width = 128 };
        backdropCombo.Items.Add(L.S("默认背景", "Default"));
        backdropCombo.Items.Add(L.S("浅白底", "Light Canvas"));
        backdropCombo.Items.Add(L.S("深色底", "Dark Canvas"));
        backdropCombo.SelectedIndex = 0;

        zoomOut.Click += (_, _) => AdjustZoom(-0.25f);
        zoomReset.Click += (_, _) => { _rotationDeg = 0; if (_imgControl is not null) _imgControl.RenderTransform = null; _imgScroll?.ChangeView(null, null, 1.0f); };
        zoomIn.Click += (_, _) => AdjustZoom(0.25f);
        rotateBtn.Click += (_, _) => RotateImage();

        leftControls.Children.Add(zoomOut);
        leftControls.Children.Add(zoomReset);
        leftControls.Children.Add(zoomIn);
        leftControls.Children.Add(rotateBtn);
        leftControls.Children.Add(backdropCombo);
        leftControls.Children.Add(infoTb);

        var rightControls = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var ocrBtn = new Button { Content = L.S("OCR 识字", "OCR Text") };
        ToolTipService.SetToolTip(ocrBtn, L.S("离线识别图片中的文字", "Recognize text in image offline"));
        ocrBtn.Click += (_, _) => _ = RunImageOcrAsync();

        var copyBtn = new Button { Content = L.S("复制图片", "Copy Image") };
        copyBtn.Click += (_, _) => _ = CopyImageAsync();

        var saveMenu = new MenuFlyout();
        void AddExport(string label, Guid encId, string ext)
        {
            var mi = new MenuFlyoutItem { Text = label };
            mi.Click += (_, _) => _ = ExportImageAsync(encId, ext);
            saveMenu.Items.Add(mi);
        }
        AddExport(L.S("另存为 PNG (.png)", "Save as PNG (.png)"), BitmapEncoder.PngEncoderId, ".png");
        AddExport(L.S("另存为 JPEG (.jpg)", "Save as JPEG (.jpg)"), BitmapEncoder.JpegEncoderId, ".jpg");
        AddExport(L.S("另存为 BMP (.bmp)", "Save as BMP (.bmp)"), BitmapEncoder.BmpEncoderId, ".bmp");
        AddExport(L.S("另存为 TIFF (.tif)", "Save as TIFF (.tif)"), BitmapEncoder.TiffEncoderId, ".tif");
        saveMenu.Items.Add(new MenuFlyoutSeparator());
        var miPdf = new MenuFlyoutItem { Text = L.S("另存为单页 PDF (.pdf)", "Save as Single-Page PDF (.pdf)") };
        miPdf.Click += (_, _) => _ = ExportAsPdfAsync();
        saveMenu.Items.Add(miPdf);

        var saveDrop = new DropDownButton { Content = L.S("转换导出", "Convert & Save"), Flyout = saveMenu };

        rightControls.Children.Add(ocrBtn);
        rightControls.Children.Add(copyBtn);
        rightControls.Children.Add(saveDrop);

        Grid.SetColumn(leftControls, 0);
        Grid.SetColumn(rightControls, 1);
        bar.Children.Add(leftControls);
        bar.Children.Add(rightControls);

        Grid.SetRow(bar, 0);
        Grid.SetRow(_infoBar, 1);
        Children.Add(bar);
        Children.Add(_infoBar);

        var bmp = new BitmapImage();
        bmp.ImageOpened += (_, _) => infoTb.Text = $"{bmp.PixelWidth} × {bmp.PixelHeight} px";
        bmp.ImageFailed += (_, args) => _onFallback?.Invoke(args.ErrorMessage);
        bmp.UriSource = new Uri(_filePath);

        _imgControl = new Image
        {
            Source = bmp,
            Stretch = Stretch.Uniform,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(16),
            RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5)
        };

        _imgScroll = new ScrollViewer
        {
            ZoomMode = ZoomMode.Enabled,
            MinZoomFactor = 0.1f,
            MaxZoomFactor = 8.0f,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Content = _imgControl
        };

        backdropCombo.SelectionChanged += (_, _) =>
        {
            _imgScroll.Background = backdropCombo.SelectedIndex switch
            {
                1 => new SolidColorBrush(Color.FromArgb(255, 247, 247, 247)),
                2 => new SolidColorBrush(Color.FromArgb(255, 24, 24, 26)),
                _ => null
            };
        };

        Grid.SetRow(_imgScroll, 2);
        Children.Add(_imgScroll);
    }

    private void RotateImage()
    {
        if (_imgControl is null) return;
        _rotationDeg = (_rotationDeg + 90) % 360;
        _imgControl.RenderTransform = new RotateTransform { Angle = _rotationDeg };
    }

    private async Task RunImageOcrAsync()
    {
        try
        {
            var ocrEngine = OcrEngine.TryCreateFromUserProfileLanguages()
                ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("zh-Hans-CN"))
                ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"));
            if (ocrEngine is null)
            {
                ShowNotice(InfoBarSeverity.Warning, L.S("当前系统未安装可用的 Windows 离线 OCR 语言包。", "No Windows offline OCR language pack is installed."));
                return;
            }

            var srcFile = await StorageFile.GetFileFromPathAsync(_filePath);
            using var inStream = await srcFile.OpenAsync(FileAccessMode.Read);
            var decoder = await BitmapDecoder.CreateAsync(inStream);
            using var softBmp = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
            var result = await ocrEngine.RecognizeAsync(softBmp);
            var text = string.Join("\n", result.Lines.Select(l => l.Text.Trim()).Where(s => !string.IsNullOrEmpty(s)));

            if (string.IsNullOrWhiteSpace(text))
            {
                ShowNotice(InfoBarSeverity.Informational, L.S("未在图片中识别到文字。", "No text recognized in image."));
                return;
            }

            var box = new TextBox
            {
                Text = text,
                AcceptsReturn = true,
                TextWrapping = TextWrapping.Wrap,
                IsReadOnly = true,
                MinHeight = 220,
                MaxHeight = 400,
                MinWidth = 440
            };
            if (XamlRoot is not null)
            {
                var dlg = new ContentDialog
                {
                    Title = L.S("图片离线 OCR 识别结果", "Image Offline OCR Result"),
                    Content = box,
                    PrimaryButtonText = L.S("复制全部文字", "Copy All Text"),
                    CloseButtonText = L.S("关闭", "Close"),
                    DefaultButton = ContentDialogButton.Primary,
                    XamlRoot = XamlRoot
                };
                if (await dlg.ShowAsync() == ContentDialogResult.Primary)
                {
                    var dp = new DataPackage();
                    dp.SetText(text);
                    Clipboard.SetContent(dp);
                    ShowNotice(InfoBarSeverity.Success, L.S("已复制识别文字到剪贴板。", "Recognized text copied to clipboard."));
                }
            }
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"OCR 识别失败：{ex.Message}", $"OCR failed: {ex.Message}"));
        }
    }

    private async Task CopyImageAsync()
    {
        try
        {
            var file = await StorageFile.GetFileFromPathAsync(_filePath);
            var dp = new DataPackage();
            dp.SetBitmap(RandomAccessStreamReference.CreateFromFile(file));
            Clipboard.SetContent(dp);
            ShowNotice(InfoBarSeverity.Success, L.S("已复制图片到剪贴板。", "Image copied to clipboard."));
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"复制失败：{ex.Message}", $"Copy failed: {ex.Message}"));
        }
    }

    private async Task ExportAsPdfAsync()
    {
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择保存 PDF 的目录", "Select Output Folder for PDF"));
        if (string.IsNullOrEmpty(outDir)) return;
        try
        {
            var outPath = Path.Combine(outDir, $"{Path.GetFileNameWithoutExtension(_filePath)}.pdf");
            await DesktopDocumentEngine.MergeImagesToPdfAsync([_filePath], outPath);
            ShowNotice(InfoBarSeverity.Success, L.S($"已导出单页 PDF：{outPath}", $"Exported single-page PDF: {outPath}"));
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"导出 PDF 失败：{ex.Message}", $"PDF export failed: {ex.Message}"));
        }
    }

    private async Task ExportImageAsync(Guid encoderId, string ext)
    {
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S($"选择保存 {ext.ToUpperInvariant()} 的目录", $"Select Output Folder for {ext.ToUpperInvariant()}"));
        if (string.IsNullOrEmpty(outDir)) return;
        try
        {
            var outName = $"{Path.GetFileNameWithoutExtension(_filePath)}_converted{ext}";
            var srcFile = await StorageFile.GetFileFromPathAsync(_filePath);
            using var inStream = await srcFile.OpenAsync(FileAccessMode.Read);
            var decoder = await BitmapDecoder.CreateAsync(inStream);
            using var softBmp = await decoder.GetSoftwareBitmapAsync();

            var folder = await StorageFolder.GetFolderFromPathAsync(outDir);
            var dstFile = await folder.CreateFileAsync(outName, CreationCollisionOption.ReplaceExisting);
            using var outStream = await dstFile.OpenAsync(FileAccessMode.ReadWrite);
            var encoder = await BitmapEncoder.CreateAsync(encoderId, outStream);
            encoder.SetSoftwareBitmap(softBmp);
            if (_rotationDeg == 90) encoder.BitmapTransform.Rotation = BitmapRotation.Clockwise90Degrees;
            else if (_rotationDeg == 180) encoder.BitmapTransform.Rotation = BitmapRotation.Clockwise180Degrees;
            else if (_rotationDeg == 270) encoder.BitmapTransform.Rotation = BitmapRotation.Clockwise270Degrees;
            await encoder.FlushAsync();

            ShowNotice(InfoBarSeverity.Success, L.S($"已导出：{Path.Combine(outDir, outName)}", $"Exported: {Path.Combine(outDir, outName)}"));
        }
        catch (Exception ex)
        {
            ShowNotice(InfoBarSeverity.Error, L.S($"导出失败：{ex.Message}", $"Export failed: {ex.Message}"));
        }
    }

    private void ShowNotice(InfoBarSeverity sev, string msg)
    {
        _infoBar.Severity = sev;
        _infoBar.Message = msg;
        _infoBar.IsOpen = true;
    }

    private void AdjustZoom(float delta)
    {
        if (_imgScroll is null) return;
        var next = Math.Clamp(_imgScroll.ZoomFactor + delta, 0.1f, 8.0f);
        _imgScroll.ChangeView(null, null, next);
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        if (_mediaPlayer?.MediaPlayer is not null)
        {
            _mediaPlayer.MediaPlayer.Pause();
            _mediaPlayer.Source = null;
        }
    }
}

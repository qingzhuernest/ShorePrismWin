using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Native WinUI 3 Viewer for encrypted containers (.spvault / .mvenc):
/// displays header summary and unlocks .spvault directly inline.
/// </summary>
public sealed class VaultNativeView : Grid
{
    private readonly string _filePath;
    private readonly Func<IntPtr> _getHwnd;
    private readonly Action<string> _onOpenDecrypted;
    private readonly Action _onOpenWebSandbox;
    private readonly List<string> _keyfiles = [];
    private readonly PasswordBox _pwBox = new() { PlaceholderText = L.S("输入解密口令（支持中英文）...", "Enter decryption passphrase..."), Width = 320 };
    private readonly TextBlock _kfText = new() { Text = L.S("未添加密钥文件（可选）", "No keyfiles added (optional)"), FontSize = 12 };
    private readonly InfoBar _infoBar = new() { IsOpen = false };

    public VaultNativeView(string filePath, Func<IntPtr> getHwnd, Action<string> onOpenDecrypted, Action onOpenWebSandbox)
    {
        _filePath = filePath;
        _getHwnd = getHwnd;
        _onOpenDecrypted = onOpenDecrypted;
        _onOpenWebSandbox = onOpenWebSandbox;
        Children.Add(new ScrollViewer
        {
            Padding = new Thickness(28, 24, 28, 32),
            Content = BuildContent()
        });
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private UIElement BuildContent()
    {
        var secondary = ThemeBrush("TextFillColorSecondaryBrush");
        _kfText.Foreground = secondary;

        var root = new StackPanel { Spacing = 16, MaxWidth = 640, HorizontalAlignment = HorizontalAlignment.Left };
        var header = DesktopCryptoVault.InspectHeader(_filePath);

        root.Children.Add(new TextBlock { Text = L.S("加密容器", "Encrypted Vault"), FontSize = 20, FontWeight = FontWeights.SemiBold });
        root.Children.Add(_infoBar);

        var metaStack = new StackPanel { Spacing = 6 };
        if (header is not null)
        {
            metaStack.Children.Add(new TextBlock { Text = header.Format, FontWeight = FontWeights.SemiBold });
            metaStack.Children.Add(new TextBlock { Text = L.S($"容器大小: {header.FileSize:N0} B · 密钥派生轮次: {header.Pbkdf2Rounds:N0}", $"Vault Size: {header.FileSize:N0} B · KDF Rounds: {header.Pbkdf2Rounds:N0}"), FontSize = 12.5, Foreground = secondary });
            metaStack.Children.Add(new TextBlock
            {
                Text = L.S(
                    $"需要口令: {(header.HasPassphrase ? "是" : "否")} · 需要密钥文件: {(header.HasKeyfiles ? $"是 ({header.KeyfileCount} 个)" : "否")}",
                    $"Passphrase: {(header.HasPassphrase ? "Required" : "None")} · Keyfiles: {(header.HasKeyfiles ? $"Required ({header.KeyfileCount})" : "None")}"),
                FontSize = 12.5,
                Foreground = secondary
            });
        }
        else
        {
            metaStack.Children.Add(new TextBlock { Text = L.S("未能识别此加密容器头", "Unrecognized vault header"), Foreground = secondary });
        }

        root.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(16),
            BorderThickness = new Thickness(1),
            BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
            Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
            Child = metaStack
        });

        bool isSpVault = _filePath.EndsWith(".spvault", StringComparison.OrdinalIgnoreCase) || (header?.Format.Contains(".spvault") == true);

        if (isSpVault)
        {
            var unlockStack = new StackPanel { Spacing = 10 };
            unlockStack.Children.Add(new TextBlock { Text = L.S("解密还原", "Decrypt & Restore"), FontWeight = FontWeights.SemiBold });
            unlockStack.Children.Add(_pwBox);
            unlockStack.Children.Add(_kfText);

            var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            var addKfBtn = new Button { Content = L.S("添加密钥文件…", "Add Keyfile…") };
            addKfBtn.Click += (_, _) =>
            {
                var files = NativeFileDialog.PickFiles(_getHwnd(), L.S("选择密钥文件", "Select Keyfiles"));
                if (files.Count > 0)
                {
                    _keyfiles.AddRange(files);
                    _kfText.Text = L.S($"已选 {_keyfiles.Count} 个密钥文件", $"{_keyfiles.Count} keyfile(s) selected");
                }
            };
            var decBtn = new Button
            {
                Content = L.S("选择保存目录并解密…", "Choose Folder & Decrypt…"),
                Style = (Style)Application.Current.Resources["AccentButtonStyle"]
            };
            decBtn.Click += (_, _) => _ = RunDecryptAsync();

            btnRow.Children.Add(addKfBtn);
            btnRow.Children.Add(decBtn);
            unlockStack.Children.Add(btnRow);

            root.Children.Add(new Border
            {
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(16),
                BorderThickness = new Thickness(1),
                BorderBrush = ThemeBrush("CardStrokeColorDefaultBrush"),
                Background = ThemeBrush("CardBackgroundFillColorDefaultBrush"),
                Child = unlockStack
            });
        }
        else
        {
            var webBtn = new Button
            {
                Content = L.S("在兼容解密工作台中打开 (.mvenc)", "Open in Compatibility Workbench (.mvenc)"),
                Style = (Style)Application.Current.Resources["AccentButtonStyle"]
            };
            webBtn.Click += (_, _) => _onOpenWebSandbox();
            root.Children.Add(webBtn);
        }

        return root;
    }

    private async Task RunDecryptAsync()
    {
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择解密输出目录", "Select Output Folder for Decryption"));
        if (string.IsNullOrEmpty(outDir)) return;

        _infoBar.Severity = InfoBarSeverity.Informational;
        _infoBar.Message = L.S("正在解密...", "Decrypting...");
        _infoBar.IsOpen = true;

        try
        {
            var prog = new Progress<string>(msg => _infoBar.Message = msg);
            var resultPath = await DesktopCryptoVault.DecryptAsync(_filePath, outDir, _pwBox.Password, _keyfiles, prog);
            _infoBar.Severity = InfoBarSeverity.Success;
            _infoBar.Message = L.S($"解密完成：{resultPath}", $"Decrypted: {resultPath}");
            var openBtn = new Button { Content = L.S("打开结果", "Open Result") };
            openBtn.Click += (_, _) => _onOpenDecrypted(resultPath);
            _infoBar.ActionButton = openBtn;
        }
        catch (Exception ex)
        {
            _infoBar.Severity = InfoBarSeverity.Error;
            _infoBar.Message = ex.Message;
            _infoBar.ActionButton = null;
        }
    }
}

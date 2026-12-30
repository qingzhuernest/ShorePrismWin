using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ShorePrismApp.Services;

namespace ShorePrismApp.Views;

/// <summary>
/// Fluent 2 Windows 11 Hierarchical TreeView Browser for Archives (ZIP64/TAR/GZIP/7z/RAR) & Folders.
/// </summary>
public sealed class ArchiveAndFolderView : Grid, IFindableView
{
    public void FocusFind() => _filterBox.Focus(FocusState.Programmatic);
    private readonly string _path;
    private readonly bool _isFolder;
    private readonly Action<string> _onOpenFile;
    private readonly Func<IntPtr>? _getHwnd;
    private readonly FontFamily _monoFont = new("Cascadia Mono, Consolas, Courier New");

    private readonly AutoSuggestBox _filterBox = new()
    {
        PlaceholderText = L.S("筛选目录或文件名...", "Filter files or folders..."),
        QueryIcon = new SymbolIcon(Symbol.Find),
        Width = 280
    };
    private readonly TextBlock _summaryText = new()
    {
        VerticalAlignment = VerticalAlignment.Center,
        FontSize = 12
    };
    private readonly Button _previewSelectedBtn = new()
    {
        Content = L.S("打开选中项", "Open Selected"),
        Visibility = Visibility.Collapsed
    };
    private readonly Button _extractSelectedBtn = new()
    {
        Content = L.S("提取保存…", "Extract…"),
        Visibility = Visibility.Collapsed
    };
    private readonly TreeView _treeView = new()
    {
        SelectionMode = TreeViewSelectionMode.Single,
        Padding = new Thickness(8)
    };

    private ArchiveListing? _archiveListing;
    private FolderListing? _folderListing;

    private sealed class TreePayload
    {
        public required string Name { get; init; }
        public required string FullKey { get; init; }
        public required bool IsDirectory { get; init; }
        public required string SizeText { get; init; }
        public ArchiveEntry? ArchiveItem { get; init; }
        public FolderEntry? FolderItem { get; init; }
    }

    public ArchiveAndFolderView(string path, bool isFolder, Action<string> onOpenFile, Func<IntPtr>? getHwnd = null)
    {
        _path = path;
        _isFolder = isFolder;
        _onOpenFile = onOpenFile;
        _getHwnd = getHwnd;
        BuildLayout();
        Loaded += OnLoaded;
    }

    private static Brush ThemeBrush(string key) => (Brush)Application.Current.Resources[key];

    private void BuildLayout()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        _summaryText.Foreground = ThemeBrush("TextFillColorSecondaryBrush");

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

        _filterBox.TextChanged += (_, _) => RebuildTree();
        _previewSelectedBtn.Click += (_, _) => OpenSelectedNode();
        _extractSelectedBtn.Click += (_, _) => _ = SaveSelectedArchiveEntryAsync();

        var rightBtns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        rightBtns.Children.Add(_previewSelectedBtn);
        rightBtns.Children.Add(_extractSelectedBtn);

        Grid.SetColumn(_filterBox, 0);
        Grid.SetColumn(_summaryText, 1);
        Grid.SetColumn(rightBtns, 2);
        _summaryText.Margin = new Thickness(14, 0, 14, 0);

        bar.Children.Add(_filterBox);
        bar.Children.Add(_summaryText);
        bar.Children.Add(rightBtns);

        Grid.SetRow(bar, 0);
        Children.Add(bar);

        _treeView.ItemInvoked += (_, args) =>
        {
            if (args.InvokedItem is TreeViewNode node)
            {
                if (node.Content is FrameworkElement { Tag: TreePayload payload })
                {
                    if (payload.IsDirectory)
                    {
                        node.IsExpanded = !node.IsExpanded;
                        _previewSelectedBtn.Visibility = Visibility.Collapsed;
                        _extractSelectedBtn.Visibility = Visibility.Collapsed;
                    }
                    else
                    {
                        _previewSelectedBtn.Visibility = Visibility.Visible;
                        _extractSelectedBtn.Visibility = (!_isFolder && _getHwnd is not null) ? Visibility.Visible : Visibility.Collapsed;
                        OpenPayload(payload);
                    }
                }
            }
        };

        _treeView.SelectionChanged += (_, _) =>
        {
            var payload = GetSelectedPayload();
            bool isFile = payload is { IsDirectory: false };
            _previewSelectedBtn.Visibility = isFile ? Visibility.Visible : Visibility.Collapsed;
            _extractSelectedBtn.Visibility = (isFile && !_isFolder && _getHwnd is not null) ? Visibility.Visible : Visibility.Collapsed;
        };

        Grid.SetRow(_treeView, 1);
        Children.Add(_treeView);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        _summaryText.Text = L.S("正在读取目录...", "Reading entries...");

        await Task.Run(() =>
        {
            if (_isFolder)
                _folderListing = SwiftCoreBridge.ListFolder(_path, 5000);
            else
                _archiveListing = SwiftCoreBridge.ListArchive(_path);
        });

        RebuildTree();
    }

    private void RebuildTree()
    {
        _treeView.RootNodes.Clear();
        _previewSelectedBtn.Visibility = Visibility.Collapsed;
        _extractSelectedBtn.Visibility = Visibility.Collapsed;
        var q = _filterBox.Text.Trim();

        var flatItems = new List<TreePayload>();

        if (_isFolder && _folderListing is not null)
        {
            _summaryText.Text = L.S($"文件夹 · {_folderListing.FileCount:N0} 文件 · {_folderListing.DirectoryCount:N0} 子目录", $"Folder · {_folderListing.FileCount:N0} files · {_folderListing.DirectoryCount:N0} folders");
            var src = string.IsNullOrEmpty(q)
                ? _folderListing.Entries
                : _folderListing.Entries.Where(x => x.RelativePath.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();

            foreach (var fe in src.Take(1500))
            {
                flatItems.Add(new TreePayload
                {
                    Name = fe.Name,
                    FullKey = fe.RelativePath.Trim('/'),
                    IsDirectory = fe.IsDirectory,
                    SizeText = fe.FormattedSize,
                    FolderItem = fe
                });
            }
        }
        else if (_archiveListing is not null)
        {
            _summaryText.Text = L.S($"{_archiveListing.Format} 归档 · {_archiveListing.Entries.Count:N0} 条目（点击文件直接预览）", $"{_archiveListing.Format} Archive · {_archiveListing.Entries.Count:N0} entries (click a file to preview)");
            var src = string.IsNullOrEmpty(q)
                ? _archiveListing.Entries
                : _archiveListing.Entries.Where(x => x.Path.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();

            foreach (var ae in src.Take(1500))
            {
                var norm = ae.Path.Replace('\\', '/').Trim('/');
                if (string.IsNullOrEmpty(norm)) continue;
                var leaf = norm.Contains('/') ? norm[(norm.LastIndexOf('/') + 1)..] : norm;
                flatItems.Add(new TreePayload
                {
                    Name = leaf,
                    FullKey = norm,
                    IsDirectory = ae.IsDirectory,
                    SizeText = ae.SizeDisplay,
                    ArchiveItem = ae
                });
            }
        }
        else
        {
            _summaryText.Text = L.S("未能解析目录或归档内容", "Could not read folder or archive");
            return;
        }

        // Build hierarchical TreeViewNode forest
        var folderNodes = new Dictionary<string, TreeViewNode>(StringComparer.OrdinalIgnoreCase);

        TreeViewNode EnsureDirNode(string dirPath)
        {
            if (folderNodes.TryGetValue(dirPath, out var existing)) return existing;
            var slash = dirPath.LastIndexOf('/');
            var leaf = slash >= 0 ? dirPath[(slash + 1)..] : dirPath;
            var payload = new TreePayload { Name = leaf, FullKey = dirPath, IsDirectory = true, SizeText = "" };
            var node = new TreeViewNode { Content = BuildNodeVisual(payload), IsExpanded = !string.IsNullOrEmpty(q) };
            folderNodes[dirPath] = node;

            if (slash > 0)
            {
                var parent = EnsureDirNode(dirPath[..slash]);
                parent.Children.Add(node);
            }
            else
            {
                _treeView.RootNodes.Add(node);
            }
            return node;
        }

        foreach (var item in flatItems.OrderByDescending(i => i.IsDirectory).ThenBy(i => i.FullKey, StringComparer.OrdinalIgnoreCase))
        {
            if (item.IsDirectory)
            {
                EnsureDirNode(item.FullKey);
            }
            else
            {
                var slash = item.FullKey.LastIndexOf('/');
                var node = new TreeViewNode { Content = BuildNodeVisual(item) };
                if (slash > 0)
                {
                    var parent = EnsureDirNode(item.FullKey[..slash]);
                    parent.Children.Add(node);
                }
                else
                {
                    _treeView.RootNodes.Add(node);
                }
            }
        }

        // Auto-expand top level when compact
        if (_treeView.RootNodes.Count <= 3)
        {
            foreach (var rn in _treeView.RootNodes) rn.IsExpanded = true;
        }
    }

    private UIElement BuildNodeVisual(TreePayload payload)
    {
        var g = new Grid { Tag = payload, Padding = new Thickness(2, 2, 8, 2) };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var icon = new FontIcon
        {
            Glyph = payload.IsDirectory ? "\uE8B7" : "\uE8A5",
            FontSize = 14,
            Foreground = payload.IsDirectory
                ? ThemeBrush("AccentTextFillColorPrimaryBrush")
                : ThemeBrush("TextFillColorSecondaryBrush")
        };
        var nameTb = new TextBlock
        {
            Text = payload.Name,
            FontSize = 13,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        var sizeTb = new TextBlock
        {
            Text = payload.SizeText,
            FontFamily = _monoFont,
            FontSize = 11.5,
            Foreground = ThemeBrush("TextFillColorTertiaryBrush"),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(12, 0, 0, 0)
        };

        Grid.SetColumn(icon, 0);
        Grid.SetColumn(nameTb, 1);
        Grid.SetColumn(sizeTb, 2);
        g.Children.Add(icon);
        g.Children.Add(nameTb);
        g.Children.Add(sizeTb);
        return g;
    }

    private TreePayload? GetSelectedPayload()
    {
        if (_treeView.SelectedNode?.Content is FrameworkElement { Tag: TreePayload p })
            return p;
        return null;
    }

    private void OpenSelectedNode()
    {
        var p = GetSelectedPayload();
        if (p is { IsDirectory: false }) OpenPayload(p);
    }

    private async Task SaveSelectedArchiveEntryAsync()
    {
        if (_getHwnd is null || GetSelectedPayload()?.ArchiveItem is not { IsDirectory: false } ae) return;
        var outDir = NativeFileDialog.PickFolder(_getHwnd(), L.S("选择提取保存目录", "Select Output Folder for Extracted File"));
        if (string.IsNullOrEmpty(outDir)) return;

        _summaryText.Text = L.S($"正在提取 {ae.Path} ...", $"Extracting {ae.Path} ...");
        var extracted = await Task.Run(() => SwiftCoreBridge.ExtractArchiveEntryToTemp(_path, ae.Path));
        if (extracted is not null && File.Exists(extracted.TempPath))
        {
            var fileName = Path.GetFileName(ae.Path.Replace('\\', '/'));
            if (string.IsNullOrEmpty(fileName)) fileName = "extracted.bin";
            var dest = Path.Combine(outDir, fileName);
            File.Copy(extracted.TempPath, dest, overwrite: true);
            _summaryText.Text = L.S($"已提取保存：{dest}", $"Extracted: {dest}");
        }
        else
        {
            _summaryText.Text = L.S($"提取失败：{ae.Path}", $"Extraction failed: {ae.Path}");
        }
    }

    private async void OpenPayload(TreePayload payload)
    {
        if (payload.FolderItem is { IsDirectory: false } fe)
        {
            _onOpenFile(fe.FullPath);
            return;
        }
        if (payload.ArchiveItem is { IsDirectory: false } ae)
        {
            _summaryText.Text = L.S($"正在打开 {ae.Path} ...", $"Opening {ae.Path} ...");
            var extracted = await Task.Run(() => SwiftCoreBridge.ExtractArchiveEntryToTemp(_path, ae.Path));
            if (extracted is not null && File.Exists(extracted.TempPath))
            {
                _summaryText.Text = L.S($"已打开 {ae.Path}", $"Opened {ae.Path}");
                _onOpenFile(extracted.TempPath);
            }
            else
            {
                _summaryText.Text = L.S($"解压条目失败：{ae.Path}", $"Could not extract entry: {ae.Path}");
            }
        }
    }
}

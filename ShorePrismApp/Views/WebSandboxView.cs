using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;
using ShorePrismApp.Services;
using Windows.Storage.Streams;
using Windows.UI;

namespace ShorePrismApp.Views;

/// <summary>
/// On-demand, zero-resident-RAM WebView2 Sandbox hosting the offline `viewer-pages` bundle:
/// - Maps `https://shoreprism.app/*` to local `WebSandbox\` directory
/// - Streams local file bytes via `WebResourceRequested` on `https://shoreprism.file/current` (zero Base64 bloat)
/// - Injects embed CSS & dispatches a DataTransfer file into `#fileIn` just like macOS ShorePrism's LazyViewerPagesBridge!
/// </summary>
public sealed class WebSandboxView : Grid
{
    private readonly string _filePath;
    private readonly Action<string>? _onAutoFallback;
    private readonly WebView2 _webView = new();
    private readonly ProgressRing _spinner = new() { IsActive = true, Width = 28, Height = 28 };
    private readonly StackPanel _loadingOverlay = new()
    {
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        Spacing = 10
    };

    private bool _disposed;

    public WebSandboxView(string filePath, Action<string>? onAutoFallback = null)
    {
        _filePath = filePath;
        _onAutoFallback = onAutoFallback;
        BuildLayout();
        Loaded += OnLoaded;
        Unloaded += OnUnloaded;
    }

    private void BuildLayout()
    {
        Children.Add(_webView);

        _loadingOverlay.Children.Add(_spinner);
        _loadingOverlay.Children.Add(new TextBlock
        {
            Text = L.S($"正在加载 {Path.GetFileName(_filePath)} ...", $"Loading {Path.GetFileName(_filePath)} ..."),
            FontSize = 12,
            Opacity = 0.75
        });
        Children.Add(_loadingOverlay);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;
        var sandboxDir = Path.Combine(AppContext.BaseDirectory, "WebSandbox");
        if (!Directory.Exists(sandboxDir))
        {
            _onAutoFallback?.Invoke("WebSandbox folder missing");
            return;
        }

        try
        {
            var udf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ShorePrism", "WebView2");
            Directory.CreateDirectory(udf);
            var env = await CoreWebView2Environment.CreateWithOptionsAsync(null, udf, null);
            await _webView.EnsureCoreWebView2Async(env);
            if (_disposed) return;

            var core = _webView.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(
                "shoreprism.app",
                sandboxDir,
                CoreWebView2HostResourceAccessKind.Allow
            );

            core.AddWebResourceRequestedFilter("https://shoreprism.file/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;
            core.NavigationCompleted += OnNavigationCompleted;
            core.WebMessageReceived += OnWebMessageReceived;

            core.Navigate("https://shoreprism.app/index.html");
        }
        catch (Exception ex)
        {
            _onAutoFallback?.Invoke($"WebView2 init failed: {ex.Message}");
        }
    }

    private void OnWebResourceRequested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        try
        {
            var bytes = File.ReadAllBytes(_filePath);
            var memStream = new InMemoryRandomAccessStream();
            using (var writer = new DataWriter(memStream.GetOutputStreamAt(0)))
            {
                writer.WriteBytes(bytes);
                writer.StoreAsync().AsTask().GetAwaiter().GetResult();
                writer.DetachStream();
            }
            memStream.Seek(0);
            args.Response = sender.Environment.CreateWebResourceResponse(
                memStream,
                200,
                "OK",
                "Content-Type: application/octet-stream\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store"
            );
        }
        catch (Exception ex)
        {
            args.Response = sender.Environment.CreateWebResourceResponse(null, 500, ex.Message, "");
        }
    }

    private async void OnNavigationCompleted(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (!args.IsSuccess || _disposed) return;

        // Hide redundant browser chrome inside viewer-pages
        const string embedCss = """
        (function(){
          if (document.getElementById('mv-embed-css')) return;
          const style = document.createElement('style');
          style.id = 'mv-embed-css';
          style.textContent = `
            header.bar, #tabBar, #empty, #statusBar, .bento, .empty-hero { display: none !important; }
            html, body { margin: 0 !important; padding: 0 !important; height: 100% !important; overflow: hidden !important; }
            #stage, .stage, #view { height: 100vh !important; max-height: 100vh !important; }
          `;
          document.head.appendChild(style);
        })();
        """;
        await sender.ExecuteScriptAsync(embedCss);

        var safeName = JsonSerializer.Serialize(Path.GetFileName(_filePath));
        var webLang = L.IsChinese ? "zh" : "en";
        var ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var injectJs = $$"""
        (async function(){
          try {
            localStorage.setItem('vp_lang', '{{webLang}}');
            if (window.VP && typeof window.VP.applyLang === 'function') window.VP.applyLang('{{webLang}}');
          } catch(_) {}
          const post = (s, m) => {
            try { window.chrome.webview.postMessage(JSON.stringify({ status: s, message: m || '' })); } catch(_) {}
          };
          try {
            const input = document.getElementById('fileIn');
            if (!input) { post('error', 'Sandbox #fileIn not found'); return; }
            const resp = await fetch('https://shoreprism.file/current?t={{ts}}');
            if (!resp.ok) { post('error', 'HTTP ' + resp.status); return; }
            const buf = await resp.arrayBuffer();
            const file = new File([buf], {{safeName}}, { type: 'application/octet-stream', lastModified: Date.now() });
            const dt = new DataTransfer();
            dt.items.add(file);
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));

            const viewEl = document.getElementById('view');
            const stageEl = document.getElementById('stage');
            let settled = false;
            const check = () => {
              if (settled) return;
              if ((viewEl && viewEl.children.length > 0) || (stageEl && !stageEl.classList.contains('hidden'))) {
                settled = true;
                post('rendered', '');
              }
            };
            check();
            if (!settled && viewEl) {
              const obs = new MutationObserver(() => { check(); if (settled) obs.disconnect(); });
              obs.observe(viewEl, { childList: true, subtree: true });
              setTimeout(() => { obs.disconnect(); if (!settled) post('rendered', ''); }, 3500);
            } else if (!settled) {
              setTimeout(() => post('rendered', ''), 500);
            }
          } catch (e) {
            post('error', String(e && e.message ? e.message : e));
          }
        })();
        """;
        await sender.ExecuteScriptAsync(injectJs);
    }

    private void OnWebMessageReceived(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        try
        {
            var raw = args.TryGetWebMessageAsString();
            using var doc = JsonDocument.Parse(raw);
            var status = doc.RootElement.GetProperty("status").GetString();
            DispatcherQueue.TryEnqueue(() =>
            {
                _spinner.IsActive = false;
                _loadingOverlay.Visibility = Visibility.Collapsed;
                if (status == "error")
                {
                    var msg = doc.RootElement.TryGetProperty("message", out var m) ? m.GetString() : "Render error";
                    _onAutoFallback?.Invoke(msg ?? "Sandbox error");
                }
            });
        }
        catch { }
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        _disposed = true;
        try
        {
            _webView.Close();
        }
        catch { }
    }
}

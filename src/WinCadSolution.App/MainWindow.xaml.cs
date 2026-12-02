using System.Drawing;
using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace WinCadSolution.App;

public partial class MainWindow : Window
{
    private const string VirtualHost = "draft.local";
    private string? _pendingOpenPath;
    private bool _webReady;
    private bool _isCustomMaximized;
    private bool _didAutoMaximize;
    private Rect _boundsBeforeMaximize;
    private LocalAuthCallbackServer? _authCallbackServer;

    public MainWindow()
    {
        InitializeComponent();
        NativeWindowChrome.Attach(this);
        WebView.DefaultBackgroundColor = Color.FromArgb(255, 245, 247, 250);
        SizeChanged += OnHostSizeChanged;
        ContentRendered += (_, _) =>
        {
            SyncWebViewLayout();
            TryAutoMaximizeForDesktop();
        };
        StateChanged += OnWindowStateChanged;
        Loaded += OnLoadedAsync;
        Closed += (_, _) => _authCallbackServer?.Dispose();
    }

    private void OnHostSizeChanged(object? sender, SizeChangedEventArgs e)
    {
        SyncWebViewLayout();
        if (_webReady)
            PostToPage(new { type = "hostResize" });
    }

    private void OnWindowStateChanged(object? sender, EventArgs e)
    {
        // Borderless + WindowChrome: system Maximized often clips the top — snap to work area instead.
        if (WindowState == WindowState.Maximized)
        {
            _isCustomMaximized = true;
            NativeWindowChrome.ApplyWorkAreaBounds(this);
        }

        if (_webReady)
            NotifyWindowStateToWeb();
    }

    private void ToggleMaximizeWindow()
    {
        NativeWindowChrome.ToggleMaximize(this, ref _isCustomMaximized, ref _boundsBeforeMaximize);
        NotifyWindowStateToWeb();
    }

    private void TryAutoMaximizeForDesktop()
    {
        if (_didAutoMaximize || _isCustomMaximized) return;
        if (!IsLoaded) return;
        _didAutoMaximize = true;
        _boundsBeforeMaximize = NativeWindowChrome.GetHalfWorkAreaCentered(this);
        NativeWindowChrome.MaximizeToWorkArea(this, ref _isCustomMaximized);
        NotifyWindowStateToWeb();
    }

    private void ShrinkToHalfWorkArea()
    {
        if (WindowState == WindowState.Minimized)
            WindowState = WindowState.Normal;
        _boundsBeforeMaximize = NativeWindowChrome.GetHalfWorkAreaCentered(this);
        NativeWindowChrome.ApplyHalfWorkArea(this);
        _isCustomMaximized = false;
        NotifyWindowStateToWeb();
    }

    private void NotifyWindowStateToWeb()
    {
        var maximized = _isCustomMaximized;
        PostToPage(new { type = "windowStateChanged", maximized });
    }

    private void SyncWebViewLayout()
    {
        WebView.Width = double.NaN;
        WebView.Height = double.NaN;
        WebView.UpdateLayout();
    }

    private async void OnLoadedAsync(object sender, RoutedEventArgs e)
    {
        _pendingOpenPath = App.StartupWcsPath;
        try
        {
            var userData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "WinCadSolution",
                "WebView2");
            Directory.CreateDirectory(userData);

            await WebView.EnsureCoreWebView2Async(
                await CoreWebView2Environment.CreateAsync(null, userData));

#if DEBUG
            var wwwroot = AppInstall.DebugSourceWwwRootDirectory()
                ?? EmbeddedWwwRoot.ResolveRuntimeDirectory(AppInstall.WwwRootDirectory());
#else
            var wwwroot = EmbeddedWwwRoot.ResolveRuntimeDirectory(AppInstall.WwwRootDirectory());
#endif
            if (!File.Exists(Path.Combine(wwwroot, "index.html")))
            {
                MessageBox.Show($"Application UI is missing:\n{wwwroot}", "Win CAD Solution",
                    MessageBoxButton.OK, MessageBoxImage.Error);
                Close();
                return;
            }

            WebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                VirtualHost, wwwroot, CoreWebView2HostResourceAccessKind.Allow);

#if DEBUG
            WebView.CoreWebView2.Settings.AreDevToolsEnabled = true;
#else
            WebView.CoreWebView2.Settings.AreDevToolsEnabled = false;
            WebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
#endif
            WebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            WebView.CoreWebView2.Settings.IsZoomControlEnabled = false;

            WebView.CoreWebView2.NavigationStarting += OnNavigationStarting;
            WebView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            WebView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            WebView.CoreWebView2.ProcessFailed += (_, args) =>
            {
                Dispatcher.Invoke(() =>
                {
                    if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    {
                        var reload = MessageBox.Show(
                            "The drawing view stopped responding (often caused by a heavy redraw or zoom).\n\nReload the workspace? Unsaved in-memory edits may be lost.",
                            "Win CAD Solution",
                            MessageBoxButton.YesNo,
                            MessageBoxImage.Warning);
                        if (reload == MessageBoxResult.Yes && WebView.CoreWebView2 != null)
                            WebView.CoreWebView2.Reload();
                        return;
                    }
                    MessageBox.Show(
                        "The embedded browser stopped working.\n\n" + args.Reason + "\n" + args.ProcessFailedKind,
                        "Win CAD Solution", MessageBoxButton.OK, MessageBoxImage.Error);
                    Close();
                });
            };

            _authCallbackServer = new LocalAuthCallbackServer(ReadEmailConfirmedHtml);
            _authCallbackServer.Start();

            WebView.Source = new Uri($"https://{VirtualHost}/index.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Could not start WebView2. Install WebView2 Runtime.\n\n" + ex.Message,
                "Win CAD Solution", MessageBoxButton.OK, MessageBoxImage.Error);
            Close();
        }
    }

    private async void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess) return;
        _webReady = true;
        await TryOpenPendingFileAsync();
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
#if !DEBUG
        var uri = e.Uri ?? "";
        if (uri.StartsWith($"https://{VirtualHost}/", StringComparison.OrdinalIgnoreCase)) return;
        if (uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase)) return;
        e.Cancel = true;
#endif
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var typeEl)) return;
            var messageType = typeEl.GetString();
            if (string.IsNullOrEmpty(messageType)) return;
            switch (messageType)
            {
                case "appReady":
                    _webReady = true;
                    await TryOpenPendingFileAsync();
                    Dispatcher.BeginInvoke(() =>
                    {
                        TryAutoMaximizeForDesktop();
                        NotifyWindowStateToWeb();
                    }, System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                    break;
                case "saveWcs":
                    await SaveWcsAsync(root);
                    break;
                case "openWcs":
                    await OpenWcsAsync();
                    break;
                case "closeApp":
                    Close();
                    break;
                case "windowMinimize":
                    Dispatcher.Invoke(() =>
                    {
                        if (_isCustomMaximized)
                            ShrinkToHalfWorkArea();
                        else
                            WindowState = WindowState.Minimized;
                    });
                    break;
                case "windowMaximize":
                    Dispatcher.Invoke(ToggleMaximizeWindow);
                    break;
                case "windowDrag":
                    Dispatcher.Invoke(() => NativeWindowChrome.DragMoveWindow(this));
                    break;
            }
        }
        catch { /* ignore */ }
    }

    private async Task TryOpenPendingFileAsync()
    {
        if (!_webReady || string.IsNullOrEmpty(_pendingOpenPath) || WebView.CoreWebView2 is null) return;
        var path = _pendingOpenPath;
        _pendingOpenPath = null;
        try
        {
            var content = await File.ReadAllTextAsync(path);
            PostToPage(new { type = "openWcsContent", content });
            Title = $"Win CAD Solution — {Path.GetFileName(path)}";
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Could not open:\n{path}\n\n{ex.Message}", "Win CAD Solution",
                MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private async Task SaveWcsAsync(JsonElement root)
    {
        if (!root.TryGetProperty("content", out var contentEl)) return;
        var content = contentEl.GetString() ?? "";
        const int maxWcsBytes = 64 * 1024 * 1024;
        if (content.Length > maxWcsBytes)
        {
            MessageBox.Show("Project file is too large to save.", "Win CAD Solution",
                MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        var suggested = root.TryGetProperty("suggestedName", out var nameEl)
            ? nameEl.GetString() ?? "pattern.wcs" : "pattern.wcs";
        var dlg = new Microsoft.Win32.SaveFileDialog
        {
            Title = "Save pattern project",
            Filter = "Win CAD project (*.wcs)|*.wcs|All files (*.*)|*.*",
            DefaultExt = ".wcs",
            FileName = suggested,
            AddExtension = true
        };
        if (dlg.ShowDialog(this) != true) return;
        await File.WriteAllTextAsync(dlg.FileName, content);
        Title = $"Win CAD Solution — {Path.GetFileName(dlg.FileName)}";
    }

    private async Task OpenWcsAsync()
    {
        var dlg = new Microsoft.Win32.OpenFileDialog
        {
            Title = "Open pattern project",
            Filter = "Win CAD project (*.wcs)|*.wcs|JSON (*.json)|*.json|All files (*.*)|*.*",
            DefaultExt = ".wcs"
        };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            var content = await File.ReadAllTextAsync(dlg.FileName);
            PostToPage(new { type = "openWcsContent", content });
            Title = $"Win CAD Solution — {Path.GetFileName(dlg.FileName)}";
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Could not open:\n{ex.Message}", "Win CAD Solution",
                MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void PostToPage(object payload)
    {
        if (!_webReady || WebView.CoreWebView2 is null) return;
        try
        {
            WebView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
        }
        catch
        {
            // WebView can be torn down during shutdown or a failed load.
        }
    }

    private static string? ReadEmailConfirmedHtml()
    {
        var embedded = EmbeddedWwwRoot.ReadAllText("email-confirmed.html");
        if (!string.IsNullOrEmpty(embedded)) return embedded;
        var disk = Path.Combine(AppInstall.WwwRootDirectory(), "email-confirmed.html");
        return File.Exists(disk) ? File.ReadAllText(disk) : null;
    }
}

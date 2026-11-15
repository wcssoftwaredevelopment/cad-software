using System.Net;
using System.Text;

namespace WinCadSolution.App;

public sealed class LocalAuthCallbackServer : IDisposable
{
    public const string CallbackUrl = "http://127.0.0.1:8765/email-confirmed.html";
    private readonly HttpListener _listener = new();
    private readonly Func<string?> _readEmailConfirmedHtml;
    private CancellationTokenSource? _cts;

    public LocalAuthCallbackServer(Func<string?> readEmailConfirmedHtml)
    {
        _readEmailConfirmedHtml = readEmailConfirmedHtml;
        _listener.Prefixes.Add("http://127.0.0.1:8765/");
    }

    public void Start()
    {
        if (_cts is not null || string.IsNullOrEmpty(_readEmailConfirmedHtml())) return;
        _cts = new CancellationTokenSource();
        try { _listener.Start(); }
        catch (HttpListenerException) { return; }
        _ = Task.Run(() => ListenLoop(_cts.Token));
    }

    private async Task ListenLoop(CancellationToken token)
    {
        while (!token.IsCancellationRequested && _listener.IsListening)
        {
            try
            {
                var ctx = await _listener.GetContextAsync().WaitAsync(token);
                _ = Task.Run(() => HandleRequest(ctx), token);
            }
            catch (OperationCanceledException) { break; }
            catch { break; }
        }
    }

    private void HandleRequest(HttpListenerContext ctx)
    {
        try
        {
            var method = ctx.Request.HttpMethod;
            var path = ctx.Request.Url?.AbsolutePath ?? "/";
            if (!string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase)
                || !path.Equals("/email-confirmed.html", StringComparison.OrdinalIgnoreCase))
            {
                ctx.Response.StatusCode = 404;
                ctx.Response.Close();
                return;
            }

            var html = _readEmailConfirmedHtml() ?? "";
            var bytes = Encoding.UTF8.GetBytes(html);
            ctx.Response.StatusCode = 200;
            ctx.Response.ContentType = "text/html; charset=utf-8";
            ctx.Response.ContentLength64 = bytes.Length;
            ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
        }
        catch { ctx.Response.StatusCode = 500; }
        finally { ctx.Response.OutputStream.Close(); }
    }

    public void Dispose()
    {
        _cts?.Cancel();
        if (_listener.IsListening) _listener.Stop();
        _listener.Close();
        _cts?.Dispose();
    }
}

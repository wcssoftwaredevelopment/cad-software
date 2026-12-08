using System.IO;

using System.Reflection;



namespace WinCadSolution.App;



/// <summary>UI assets embedded in the assembly (not shipped as loose wwwroot files).</summary>

internal static class EmbeddedWwwRoot

{

    private const string LogicalPrefix = "wwwroot/";
    /// <summary>Bump when embedded UI changes so stale %LocalAppData%\WinCadSolution\ui-cache is replaced.</summary>
    private const string UiCacheVersion = "20251206-marquee-btn-cutline";



    private static readonly Dictionary<string, string> PathToResource = BuildIndex();

    private static readonly Dictionary<string, string> MimeByExtension = new(StringComparer.OrdinalIgnoreCase)

    {

        [".html"] = "text/html; charset=utf-8",

        [".htm"] = "text/html; charset=utf-8",

        [".css"] = "text/css; charset=utf-8",

        [".js"] = "text/javascript; charset=utf-8",

        [".json"] = "application/json; charset=utf-8",

        [".svg"] = "image/svg+xml",

        [".png"] = "image/png",

        [".jpg"] = "image/jpeg",

        [".jpeg"] = "image/jpeg",

        [".gif"] = "image/gif",

        [".webp"] = "image/webp",

        [".ico"] = "image/x-icon",

        [".woff"] = "font/woff",

        [".woff2"] = "font/woff2",

        [".ttf"] = "font/ttf",

        [".map"] = "application/json; charset=utf-8",

    };



    public static bool HasEmbeddedAssets => PathToResource.Count > 0;

    /// <summary>Loose wwwroot beside the .exe (Debug), or embedded extract under LocalAppData (Release / installer).</summary>
    public static string ResolveRuntimeDirectory(string looseWwwRootBesideExe)
    {
        if (IsCompleteLooseWwwRoot(looseWwwRootBesideExe)) return looseWwwRootBesideExe;
        if (!HasEmbeddedAssets) return looseWwwRootBesideExe;
        return EnsureExtractedCache();
    }

    /// <summary>Ignore partial/stale wwwroot folders (they cause WebView2 ERR_FILE_NOT_FOUND for missing JS).</summary>
    private static bool IsCompleteLooseWwwRoot(string dir)
    {
        if (!File.Exists(Path.Combine(dir, "index.html"))) return false;
        var wcsApp = Path.Combine(dir, "js", "wcs-app.js");
        var draftApp = Path.Combine(dir, "js", "draft-app.js");
        return File.Exists(wcsApp) || File.Exists(draftApp);
    }

    private static bool IsUiCacheComplete(string cacheRoot)
    {
        if (!File.Exists(Path.Combine(cacheRoot, "index.html"))) return false;
        if (!File.Exists(Path.Combine(cacheRoot, "js", "wcs-app.js"))) return false;
        var index = File.ReadAllText(Path.Combine(cacheRoot, "index.html"));
        if (index.Contains("js/clipper.js", StringComparison.OrdinalIgnoreCase)
            && !File.Exists(Path.Combine(cacheRoot, "js", "clipper.js")))
            return false;
        return true;
    }

    private static string EnsureExtractedCache()
    {
        var asm = Assembly.GetExecutingAssembly();
        var exePath = Environment.ProcessPath;
        var asmPath = asm.Location;
        var exeTicks = !string.IsNullOrEmpty(exePath) && File.Exists(exePath)
            ? File.GetLastWriteTimeUtc(exePath).Ticks
            : 0L;
        var asmTicks = !string.IsNullOrEmpty(asmPath) && File.Exists(asmPath)
            ? File.GetLastWriteTimeUtc(asmPath).Ticks
            : 0L;
        var buildStamp = $"{UiCacheVersion}:{exeTicks}:{asmTicks}:{PathToResource.Count}";
        var cacheRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "WinCadSolution",
            "ui-cache");
        var stampFile = Path.Combine(cacheRoot, ".ui-build-stamp");
        if (File.Exists(stampFile) && IsUiCacheComplete(cacheRoot))
        {
            var stamp = File.ReadAllText(stampFile).Trim();
            if (stamp == buildStamp) return cacheRoot;
        }

        Directory.CreateDirectory(cacheRoot);
        foreach (var relPath in PathToResource.Keys)
        {
            var bytes = ReadAllBytes(relPath);
            if (bytes is null) continue;
            var outPath = Path.Combine(cacheRoot, relPath);
            var dir = Path.GetDirectoryName(outPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllBytes(outPath, bytes);
        }
        File.WriteAllText(stampFile, buildStamp);
        return cacheRoot;
    }



    public static string? GuessMimeType(string relativePath)

    {

        var ext = Path.GetExtension(relativePath);

        return MimeByExtension.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";

    }



    public static Stream? OpenRead(string relativePath)

    {

        var key = NormalizeVirtualPath(relativePath);

        if (!PathToResource.TryGetValue(key, out var resourceName)) return null;

        return Assembly.GetExecutingAssembly().GetManifestResourceStream(resourceName);

    }



    public static byte[]? ReadAllBytes(string relativePath)

    {

        using var stream = OpenRead(relativePath);

        if (stream is null) return null;

        using var ms = new MemoryStream();

        stream.CopyTo(ms);

        return ms.ToArray();

    }



    public static string? ReadAllText(string relativePath)

    {

        var bytes = ReadAllBytes(relativePath);

        return bytes is null ? null : System.Text.Encoding.UTF8.GetString(bytes);

    }



    public static string VirtualPathFromRequestPath(string requestPath)

    {

        var path = requestPath.TrimStart('/');

        if (string.IsNullOrEmpty(path)) path = "index.html";

        return NormalizeVirtualPath(path);

    }



    private static string NormalizeVirtualPath(string relativePath)

    {

        return relativePath.Replace('\\', '/').TrimStart('/')

            .Replace('/', Path.DirectorySeparatorChar);

    }



    private static Dictionary<string, string> BuildIndex()

    {

        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        foreach (var name in Assembly.GetExecutingAssembly().GetManifestResourceNames())

        {

            if (!name.StartsWith(LogicalPrefix, StringComparison.Ordinal)) continue;

            var urlPath = name[LogicalPrefix.Length..];

            var virtualPath = urlPath.Replace('/', Path.DirectorySeparatorChar);

            map[virtualPath] = name;

        }

        return map;

    }

}


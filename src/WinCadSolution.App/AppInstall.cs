using System.IO;

namespace WinCadSolution.App;

internal static class AppInstall
{
    /// <summary>Folder containing WinCadSolution.exe (not the single-file temp extract dir).</summary>
    public static string ExeDirectory()
    {
        var processPath = Environment.ProcessPath;
        if (!string.IsNullOrWhiteSpace(processPath))
        {
            var dir = Path.GetDirectoryName(processPath);
            if (!string.IsNullOrEmpty(dir)) return dir;
        }
        return AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }

    public static string WwwRootDirectory() => Path.Combine(ExeDirectory(), "wwwroot");

#if DEBUG
    /** Project wwwroot (sibling of bin) — UI edits apply without rebuilding while the app is closed. */
    public static string? DebugSourceWwwRootDirectory()
    {
        var candidate = Path.GetFullPath(Path.Combine(ExeDirectory(), "..", "..", "..", "wwwroot"));
        return File.Exists(Path.Combine(candidate, "index.html")) ? candidate : null;
    }
#endif
}
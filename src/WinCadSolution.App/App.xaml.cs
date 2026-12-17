using System.IO;
using System.Windows;

namespace WinCadSolution.App;

public partial class App : Application
{
    private const string SingleInstanceMutexName = "WinCadSolution_DRAFT_SingleInstance";
    private static Mutex? _singleInstanceMutex;

    public static string? StartupWcsPath { get; private set; }

    protected override void OnStartup(StartupEventArgs e)
    {
        _singleInstanceMutex = new Mutex(true, SingleInstanceMutexName, out var createdNew);
        if (!createdNew)
        {
            MessageBox.Show(
                "Win CAD Solution is already running.",
                "Win CAD Solution",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
            Shutdown();
            return;
        }

        StartupWcsPath = ResolveStartupWcsPath(e.Args);
        base.OnStartup(e);
    }

    private static string? ResolveStartupWcsPath(string[] args)
    {
        foreach (var arg in args)
        {
            if (string.IsNullOrWhiteSpace(arg) || arg.StartsWith('-'))
                continue;
            var path = arg.Trim('"');
            if (!path.EndsWith(".wcsp", StringComparison.OrdinalIgnoreCase) &&
                !path.EndsWith(".wcs", StringComparison.OrdinalIgnoreCase))
                continue;
            if (!File.Exists(path))
                continue;
            return Path.GetFullPath(path);
        }

        return null;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _singleInstanceMutex?.ReleaseMutex();
        _singleInstanceMutex?.Dispose();
        base.OnExit(e);
    }
}

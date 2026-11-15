using System.Runtime.InteropServices;

using System.Windows;

using System.Windows.Interop;

using System.Windows.Media;

using System.Windows.Shell;



namespace WinCadSolution.App;



internal static class NativeWindowChrome

{

    private const int DwmwaUseImmersiveDarkMode = 20;

    private const int DwmwaCaptionColor = 35;

    private const int DwmwaTextColor = 36;

    private const int DwmwaBorderColor = 34;

    private const int WmNcLButtonDown = 0xA1;

    private const int WmGetMinMaxInfo = 0x0024;

    private const int HtCaption = 2;

    private const int MonitorDefaultToNearest = 0x00000002;



    [DllImport("dwmapi.dll", PreserveSig = true)]

    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);



    [DllImport("user32.dll")]

    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, int flags);



    [DllImport("user32.dll", CharSet = CharSet.Auto)]

    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MonitorInfo lpmi);



    [DllImport("user32.dll")]

    private static extern bool ReleaseCapture();



    [DllImport("user32.dll", CharSet = CharSet.Auto)]

    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);



    [DllImport("user32.dll", SetLastError = true)]

    private static extern bool SetWindowPos(

        IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);



    private const uint SwpNoZOrder = 0x0004;

    private const uint SwpNoActivate = 0x0010;

    private const uint SwpFrameChanged = 0x0020;



    public static void Attach(Window window)

    {

        window.SourceInitialized += (_, _) =>

        {

            var hwnd = new WindowInteropHelper(window).Handle;

            if (hwnd == IntPtr.Zero) return;

            ApplyDwmChrome(hwnd);

            if (PresentationSource.FromVisual(window) is HwndSource source)

                source.AddHook(WndProc);

        };

    }



    private static IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)

    {

        if (msg == WmGetMinMaxInfo)

            ApplyMaximizeWorkArea(hwnd, lParam);

        return IntPtr.Zero;

    }



    private static void ApplyMaximizeWorkArea(IntPtr hwnd, IntPtr lParam)

    {

        var mmi = Marshal.PtrToStructure<MinMaxInfo>(lParam);

        var monitor = MonitorFromWindow(hwnd, MonitorDefaultToNearest);

        var monitorInfo = new MonitorInfo { cbSize = Marshal.SizeOf<MonitorInfo>() };

        if (!GetMonitorInfo(monitor, ref monitorInfo)) return;

        var rcWork = monitorInfo.rcWork;

        var rcMonitor = monitorInfo.rcMonitor;

        mmi.ptMaxPosition.X = rcWork.Left - rcMonitor.Left;

        mmi.ptMaxPosition.Y = rcWork.Top - rcMonitor.Top;

        mmi.ptMaxSize.X = rcWork.Right - rcWork.Left;

        mmi.ptMaxSize.Y = rcWork.Bottom - rcWork.Top;

        Marshal.StructureToPtr(mmi, lParam, true);

    }



    [StructLayout(LayoutKind.Sequential)]

    private struct PointInterop

    {

        public int X;

        public int Y;

    }



    [StructLayout(LayoutKind.Sequential)]

    private struct MinMaxInfo

    {

        public PointInterop ptReserved;

        public PointInterop ptMaxSize;

        public PointInterop ptMaxPosition;

        public PointInterop ptMinTrackSize;

        public PointInterop ptMaxTrackSize;

    }



    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]

    private struct MonitorInfo

    {

        public int cbSize;

        public RectInterop rcMonitor;

        public RectInterop rcWork;

        public int dwFlags;

    }



    [StructLayout(LayoutKind.Sequential)]

    private struct RectInterop

    {

        public int Left;

        public int Top;

        public int Right;

        public int Bottom;

    }



    private static void ApplyDwmChrome(IntPtr hwnd)

    {

        int on = 1;

        DwmSetWindowAttribute(hwnd, DwmwaUseImmersiveDarkMode, ref on, sizeof(int));



        // #1C2B4D in COLORREF (BGR)

        int navy = 0x004D2B1C;

        DwmSetWindowAttribute(hwnd, DwmwaCaptionColor, ref navy, sizeof(int));

        DwmSetWindowAttribute(hwnd, DwmwaBorderColor, ref navy, sizeof(int));



        int text = 0x00FFFFFF;

        DwmSetWindowAttribute(hwnd, DwmwaTextColor, ref text, sizeof(int));

    }



    public static void TryApplyDarkTitleBar(Window window)

    {

        var hwnd = new WindowInteropHelper(window).Handle;

        if (hwnd == IntPtr.Zero) return;

        ApplyDwmChrome(hwnd);

    }



    public static void DragMoveWindow(Window window)

    {

        var hwnd = new WindowInteropHelper(window).Handle;

        if (hwnd == IntPtr.Zero) return;

        ReleaseCapture();

        SendMessage(hwnd, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);

    }



    /// <summary>

    /// Work area in WPF DIPs (borderless <see cref="WindowState.Maximized"/> is unreliable with WindowChrome).

    /// </summary>

    public static Rect GetMonitorWorkArea(Window window)

    {

        var hwnd = new WindowInteropHelper(window).Handle;

        if (hwnd == IntPtr.Zero)

            return SystemParameters.WorkArea;



        var monitor = MonitorFromWindow(hwnd, MonitorDefaultToNearest);

        var monitorInfo = new MonitorInfo { cbSize = Marshal.SizeOf<MonitorInfo>() };

        if (!GetMonitorInfo(monitor, ref monitorInfo))

            return SystemParameters.WorkArea;



        if (PresentationSource.FromVisual(window) is HwndSource { CompositionTarget: { } target })

        {

            var fromDevice = target.TransformFromDevice;

            var topLeft = fromDevice.Transform(new Point(monitorInfo.rcWork.Left, monitorInfo.rcWork.Top));

            var bottomRight = fromDevice.Transform(new Point(monitorInfo.rcWork.Right, monitorInfo.rcWork.Bottom));

            return new Rect(topLeft, bottomRight);

        }



        return new Rect(

            monitorInfo.rcWork.Left,

            monitorInfo.rcWork.Top,

            monitorInfo.rcWork.Right - monitorInfo.rcWork.Left,

            monitorInfo.rcWork.Bottom - monitorInfo.rcWork.Top);

    }



    /// <summary>Centered rectangle at 50% of the monitor work area (WPF DIPs).</summary>
    public static Rect GetHalfWorkAreaCentered(Window window)
    {
        var work = GetMonitorWorkArea(window);
        var w = work.Width * 0.5;
        var h = work.Height * 0.5;
        return new Rect(
            work.Left + (work.Width - w) * 0.5,
            work.Top + (work.Height - h) * 0.5,
            w,
            h);
    }

    public static void ApplyHalfWorkArea(Window window)
    {
        if (window.WindowState == WindowState.Minimized)
            window.WindowState = WindowState.Normal;
        SetResizeBorder(window, restored: true);
        ApplyWindowBounds(window, GetHalfWorkAreaCentered(window));
    }

    public static void MaximizeToWorkArea(Window window, ref bool isMaximized)
    {
        if (window.WindowState == WindowState.Minimized)
            window.WindowState = WindowState.Normal;
        SetResizeBorder(window, restored: false);
        ApplyWorkAreaBounds(window);
        isMaximized = true;
    }

    /// <summary>
    /// Toggle between full work area and 50% centered (custom chrome safe).
    /// </summary>
    public static bool ToggleMaximize(Window window, ref bool isMaximized, ref Rect restoreBounds)
    {
        if (window.WindowState == WindowState.Minimized)
            window.WindowState = WindowState.Normal;

        if (isMaximized)
        {
            restoreBounds = GetHalfWorkAreaCentered(window);
            ApplyHalfWorkArea(window);
            isMaximized = false;
            return false;
        }

        restoreBounds = GetHalfWorkAreaCentered(window);
        SetResizeBorder(window, restored: false);
        ApplyWorkAreaBounds(window);
        isMaximized = true;
        return true;
    }



    public static void ApplyWorkAreaBounds(Window window)

    {

        ApplyWindowBounds(window, GetMonitorWorkArea(window));

    }



    private static void ApplyWindowBounds(Window window, Rect boundsDips)

    {

        if (window.WindowState != WindowState.Normal)

            window.WindowState = WindowState.Normal;



        window.Left = boundsDips.Left;

        window.Top = boundsDips.Top;

        window.Width = Math.Max(window.MinWidth, boundsDips.Width);

        window.Height = Math.Max(window.MinHeight, boundsDips.Height);

    }



    private static void SetResizeBorder(Window window, bool restored)

    {

        if (WindowChrome.GetWindowChrome(window) is not { } chrome) return;

        chrome.ResizeBorderThickness = restored ? new Thickness(6) : new Thickness(0);

    }

}


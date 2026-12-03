using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class WindowApi
{
    private const int GWL_EXSTYLE = -20;
    private const int GWL_STYLE = -16;
    private const long WS_CHILD = 0x40000000;
    private const long WS_POPUP = 0x80000000;
    private const long WS_THICKFRAME = 0x00040000;
    private const long DesktopStyleMask = WS_CHILD | WS_POPUP | WS_THICKFRAME;
    private const string OriginalStyleProperty = "DeskCue.DesktopOriginalStyle";
    private const long WS_EX_TOOLWINDOW = 0x00000080;
    private const long WS_EX_APPWINDOW = 0x00040000;

    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOZORDER = 0x0004;
    private const uint SWP_NOACTIVATE = 0x0010;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const uint SWP_FRAMECHANGED = 0x0020;

    private static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
    private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern IntPtr FindWindowEx(IntPtr hWndParent, IntPtr hWndChildAfter, string lpszClass, string lpszWindow);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetProp(IntPtr hWnd, string name, IntPtr value);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetProp(IntPtr hWnd, string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr RemoveProp(IntPtr hWnd, string name);

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool ClientToScreen(IntPtr hwnd, ref Point point);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    [DllImport("kernel32.dll")]
    private static extern void SetLastError(uint error);

    private static void ChangeParent(IntPtr hwnd, IntPtr parent)
    {
        SetLastError(0);
        IntPtr previous = SetParent(hwnd, parent);
        int error = Marshal.GetLastWin32Error();
        if (previous == IntPtr.Zero && error != 0) throw new Win32Exception(error);
        if (parent != IntPtr.Zero && GetAncestor(hwnd, 1) != parent)
            throw new InvalidOperationException("Explorer desktop did not become the window parent.");
    }

    private static void MoveWindowInOrder(IntPtr hwnd, IntPtr order, uint options)
    {
        if (!SetWindowPos(hwnd, order, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | options))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    private static long GetStyle(IntPtr hwnd, int index)
    {
        SetLastError(0);
        IntPtr current = GetWindowLongPtr(hwnd, index);
        int readError = Marshal.GetLastWin32Error();
        if (current == IntPtr.Zero && readError != 0) throw new Win32Exception(readError);
        return current.ToInt64();
    }

    private static void SetStyle(IntPtr hwnd, int index, long clear, long set)
    {
        long newValue = (GetStyle(hwnd, index) & ~clear) | set;
        SetLastError(0);
        IntPtr previous = SetWindowLongPtr(hwnd, index, new IntPtr(newValue));
        int error = Marshal.GetLastWin32Error();
        if (previous == IntPtr.Zero && error != 0) throw new Win32Exception(error);
    }

    private static void RefreshWindow(IntPtr hwnd)
    {
        MoveWindowInOrder(hwnd, IntPtr.Zero, SWP_FRAMECHANGED | SWP_NOZORDER);
    }

    private static IntPtr FindDesktopWorkerW()
    {
        IntPtr workerW = IntPtr.Zero;
        EnumWindows((hwnd, lParam) =>
        {
            IntPtr shellView = FindWindowEx(hwnd, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (shellView != IntPtr.Zero)
            {
                workerW = hwnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return workerW;
    }

    public static void SetDesktop(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) throw new ArgumentException("Missing window handle.");
        IntPtr workerW = FindDesktopWorkerW();
        if (workerW == IntPtr.Zero) throw new InvalidOperationException("Explorer desktop window was not found.");
        if (GetProp(hwnd, OriginalStyleProperty) == IntPtr.Zero)
        {
            long original = GetStyle(hwnd, GWL_STYLE) & DesktopStyleMask;
            if (!SetProp(hwnd, OriginalStyleProperty, new IntPtr(original + 1)))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        SetStyle(hwnd, GWL_STYLE, DesktopStyleMask, WS_CHILD);
        ChangeParent(hwnd, workerW);
        SetStyle(hwnd, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW);
        MoveWindowInOrder(hwnd, HWND_BOTTOM, SWP_SHOWWINDOW);
        RefreshWindow(hwnd);
        IntPtr originalDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try
        {
            Rect bounds;
            Point client = new Point();
            if (!GetWindowRect(hwnd, out bounds) || !ClientToScreen(hwnd, ref client))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            Console.WriteLine("{0},{1},{2}", client.X - bounds.Left, client.Y - bounds.Top, GetDpiForWindow(hwnd));
        }
        finally
        {
            if (originalDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(originalDpi);
        }
    }

    private static void SetFloating(IntPtr hwnd, IntPtr order)
    {
        if (hwnd == IntPtr.Zero) return;
        long savedStyle = GetProp(hwnd, OriginalStyleProperty).ToInt64();
        if (savedStyle != 0)
        {
            ChangeParent(hwnd, IntPtr.Zero);
            SetStyle(hwnd, GWL_STYLE, DesktopStyleMask, savedStyle - 1);
            RemoveProp(hwnd, OriginalStyleProperty);
        }
        SetStyle(hwnd, GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_APPWINDOW);
        MoveWindowInOrder(hwnd, order, SWP_SHOWWINDOW);
        RefreshWindow(hwnd);
    }

    public static void SetNormal(IntPtr hwnd) { SetFloating(hwnd, HWND_NOTOPMOST); }
    public static void SetTop(IntPtr hwnd) { SetFloating(hwnd, HWND_TOPMOST); }
}

param([int]$ProcessId)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$probed = @($ProcessId)
foreach ($parent in @($ProcessId)) {
  $probed += @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$parent" -ErrorAction SilentlyContinue | ForEach-Object ProcessId)
}
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FrameProbe {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  delegate bool Visitor(IntPtr hwnd, IntPtr context);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visitor visitor, IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetDesktopWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  public static object Inspect(uint[] pids) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    IntPtr window = IntPtr.Zero;
    EnumChildWindows(GetDesktopWindow(), (hwnd, unused) => {
      uint current;
      GetWindowThreadProcessId(hwnd, out current);
      if (Array.IndexOf(pids, current) < 0) return true;
      var title = new StringBuilder(16);
      GetWindowText(hwnd, title, title.Capacity);
      if (title.ToString() != "DeskCue") return true;
      window = hwnd;
      return false;
    }, IntPtr.Zero);
    Rect outer, client;
    Point point = new Point();
    if (window == IntPtr.Zero || !GetWindowRect(window, out outer) || !GetClientRect(window, out client) || !ClientToScreen(window, ref point))
      throw new InvalidOperationException("Isolated window not found.");
    int style = GetWindowLong(window, -16);
    Rect region;
    int kind = GetWindowRgnBox(window, out region);
    return new { Left = point.X - outer.L, Right = outer.R - point.X - client.R,
      Top = point.Y - outer.T, Bottom = outer.B - point.Y - client.B,
      Region = kind, RegionLeft = region.L, RegionTop = region.T, RegionRight = region.R, RegionBottom = region.B,
      ClientRight = point.X - outer.L + client.R, ClientBottom = point.Y - outer.T + client.B,
      Thick = (style & 0x40000) != 0, Child = (style & 0x40000000) != 0 };
  }
}
'@
[FrameProbe]::Inspect([uint32[]]$probed) | ConvertTo-Json -Compress

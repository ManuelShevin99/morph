# Drags from a point on the screen into a folder's window with the real mouse. Only for GitHub's test computers.
param([int]$X, [int]$Y, [string]$Folder)
if (-not $env:GITHUB_ACTIONS) { throw 'This only runs on GitHub''s test computers.' }
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Hand {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);
}
'@
[void][Hand]::SetProcessDPIAware()
$shell = New-Object -ComObject Shell.Application
$shell.Open($Folder)
$window = $null
for ($i = 0; $i -lt 40 -and -not $window; $i++) { Start-Sleep -Milliseconds 400; $window = $shell.Windows() | Where-Object { $_.Document.Folder.Self.Path -eq $Folder } | Select-Object -First 1 }
if (-not $window) { 'no folder window'; exit 0 }
[void][Hand]::SetWindowPos([IntPtr]$window.HWND, [IntPtr](-1), 0, 0, 560, 560, 0x40)
Start-Sleep 2
[void][Hand]::SetCursorPos($X, $Y); Start-Sleep -Milliseconds 400
[Hand]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
$toX = 430; $toY = 420
for ($i = 1; $i -le 40; $i++) { [void][Hand]::SetCursorPos([int]($X + ($toX - $X) * $i / 40), [int]($Y + ($toY - $Y) * $i / 40)); [Hand]::mouse_event(1, 1, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
Start-Sleep -Milliseconds 700
[Hand]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep 3
$window.Quit()
"dropped at $toX,$toY"

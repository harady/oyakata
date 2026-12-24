# Waits for a message box of the uninstaller's copy (Un_A.exe), prints what it says, presses a button of it and
# waits until it is gone: the next call must not find the same box. Ends with 1 when none came, 2 when it stayed.
# Run only on a GitHub-hosted test machine, by installed-upgrade.mjs. -Button: 1 is OK, 2 Cancel, 4 Retry.
param([int]$Button, [int]$Seconds = 60)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Boxes {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static IntPtr Of(uint wanted) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((window, data) => {
      uint process; GetWindowThreadProcessId(window, out process);
      var name = new StringBuilder(64); GetClassName(window, name, 64);
      if (process == wanted && name.ToString() == "#32770" && IsWindowVisible(window)) { found = window; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static bool Open(IntPtr window) { return IsWindowVisible(window); }
  public static bool Has(IntPtr window, int id) { return GetDlgItem(window, id) != IntPtr.Zero; }
  public static string Says(IntPtr window) { var text = new StringBuilder(1024); GetWindowText(GetDlgItem(window, 0xFFFF), text, 1024); return text.ToString(); }
  public static void Press(IntPtr window, int id) { PostMessage(window, 0x0111, (IntPtr)id, GetDlgItem(window, id)); }
}
'@
for ($end = (Get-Date).AddSeconds($Seconds); (Get-Date) -lt $end; Start-Sleep -Milliseconds 200) {
  foreach ($copy in Get-Process -Name 'Un_*' -ErrorAction SilentlyContinue) {
    $box = [Boxes]::Of($copy.Id)
    if ($box -eq [IntPtr]::Zero -or -not [Boxes]::Has($box, $Button)) { continue }
    ([Boxes]::Says($box)) -replace '\s+', ' '
    [Boxes]::Press($box, $Button)
    for ($closed = (Get-Date).AddSeconds(15); (Get-Date) -lt $closed; Start-Sleep -Milliseconds 50) { if (-not [Boxes]::Open($box)) { exit 0 } }
    exit 2
  }
}
exit 1

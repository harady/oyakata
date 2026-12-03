// Watches, on Windows, for console windows that show while the checks run: a program started from
// a process with no console of its own (the app, the session host) that gets a console window,
// a Windows Terminal window or a classic console, if only for a moment (see
// src/shared/hiddenChild.ts). The windows already open when it starts are not counted. Every
// 50 ms, all top-level windows are looked at, so one that shows for a moment is seen too.
//
//   const watch = await watchConsoleWindows()   // null elsewhere, or with OYAKATA_E2E_WINDOWS=0
//   ...
//   watch.take()                                // the windows that showed since the last take
//   watch.stop()

import { spawn } from 'node:child_process'

const WATCHER = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class ConsoleWindows {
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  static List<IntPtr> Now() {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(256);
      GetClassName(h, c, 256);
      var name = c.ToString();
      if (name == "CASCADIA_HOSTING_WINDOW_CLASS" || name == "ConsoleWindowClass") found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Run() {
    var known = new HashSet<IntPtr>(Now());
    Console.Out.WriteLine("ready");
    Console.Out.Flush();
    while (true) {
      foreach (var h in Now()) {
        if (!known.Add(h)) continue;
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        var t = new StringBuilder(256); GetWindowText(h, t, 256);
        uint pid; GetWindowThreadProcessId(h, out pid);
        string exe = "";
        try { exe = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch {}
        Console.Out.WriteLine(DateTime.Now.ToString("HH:mm:ss.fff") + "\t" + c + "\t" + exe + "#" + pid + "\t" + t);
        Console.Out.Flush();
      }
      Thread.Sleep(50);
    }
  }
}
'@
[ConsoleWindows]::Run()
`

export async function watchConsoleWindows() {
  if (process.platform !== 'win32' || process.env.OYAKATA_E2E_WINDOWS === '0') return null
  const encoded = Buffer.from(WATCHER, 'utf16le').toString('base64')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  let seen = []
  let buffer = ''
  let startupTimer
  const ready = new Promise((resolve) => {
    child.stdout.on('data', (d) => {
      buffer += d.toString()
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line === 'ready') resolve(true)
        else if (line.trim()) seen.push(line)
      }
    })
    child.on('exit', () => resolve(false))
    startupTimer = setTimeout(() => resolve(false), 30_000)
  })
  const started = await ready
  // Do not keep the runner and its turn alive after a quick check has finished.
  clearTimeout(startupTimer)
  if (!started) {
    child.kill()
    console.log('(console windows not watched: the watcher did not start)')
    return null
  }
  return {
    /** The windows that showed since the last call. */
    take() {
      const now = seen
      seen = []
      return now
    },
    stop() {
      child.kill()
    },
  }
}

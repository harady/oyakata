// Whether a plain terminal has something running in it: a program its shell started. A shell at its
// prompt has none. Asked only before Oyakata updates by itself (see updateAlone.ts), so the processes
// are listed once, by a program of its own at low priority.

import { execFileHidden } from '../shared/hiddenChild.ts'
import { startBelowNormal } from '../shared/sessionPriority.ts'

export interface ShellProcess {
  pid: number
  parent: number
  /** When it began (Windows, ms): tells a number used again from the process that had it. */
  began?: number
  /** Its program (Windows). */
  file?: string
}

const LIST_LIMIT_MS = 30_000

/** Of these shells, whether any has a program running; null where one of them is not listed. */
export function anyShellAtWork(shells: readonly number[], listed: readonly ShellProcess[]): boolean | null {
  const byPid = new Map(listed.map((p) => [p.pid, p]))
  // One that began before its parent was started by an earlier process with that number.
  const started = (by: ShellProcess) => listed.filter((p) => p.parent === by.pid && p.pid !== by.pid && (p.began ?? 0) >= (by.began ?? 0) && !/[\\/]conhost\.exe$/i.test(p.file ?? ''))
  for (const pid of shells) {
    const shell = byPid.get(pid)
    if (!shell) return null
    let under = started(shell)
    // Git for Windows' bin\bash.exe starts the shell itself, usr\bin\bash.exe, and waits for it.
    if (under.length === 1 && /[\\/]bin\\bash\.exe$/i.test(shell.file ?? '') && /[\\/]usr\\bin\\bash\.exe$/i.test(under[0]!.file ?? '')) under = started(under[0]!)
    if (under.length) return true
  }
  return false
}

const WINDOWS_SCRIPT = [
  `$ErrorActionPreference = 'Stop'`,
  `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
  `Get-CimInstance -Query 'SELECT ProcessId, ParentProcessId, CreationDate, ExecutablePath FROM Win32_Process' | ForEach-Object { $began = if ($_.CreationDate) { [long]($_.CreationDate.ToUniversalTime().Ticks / 10000) } else { 0 }; '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, $began, $_.ExecutablePath }`,
].join('\n')

/** Lines of `pid parent`, on Windows with when it began and its program after. */
export function parseShellProcesses(text: string): ShellProcess[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [, pid, parent, began, file] = /^\s*(\d+)\s+(\d+)(?:\s+(\d+)(?:\s+(.*\S))?)?\s*$/.exec(line) ?? []
    return pid ? [{ pid: Number(pid), parent: Number(parent), ...(began ? { began: Number(began) } : {}), ...(file ? { file } : {}) }] : []
  })
}

/** Whether any of these shells has a program running; null when it could not be told. */
export async function readShellsAtWork(shells: readonly number[], platform: NodeJS.Platform = process.platform): Promise<boolean | null> {
  if (!shells.length) return false
  const [file, args] = platform === 'win32'
    ? ['powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT]] as const
    : ['ps', ['-A', '-o', 'pid=,ppid=']] as const
  return new Promise((resolve) => {
    startBelowNormal(() => execFileHidden(file, [...args], { timeout: LIST_LIMIT_MS, maxBuffer: 16 * 2 ** 20 }, (error, stdout) => resolve(error ? null : anyShellAtWork(shells, parseShellProcesses(stdout)))))
  })
}

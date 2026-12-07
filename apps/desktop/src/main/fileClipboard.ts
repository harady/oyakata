// Puts a file itself on the clipboard (not its path), so it can be pasted in the file manager, a
// mail or a chat. Electron writes only its own formats, which the file managers do not take, so:
// - Windows: PowerShell's Set-Clipboard -LiteralPath, which puts the file list (CF_HDROP) the file
//   manager pastes. The path goes in an environment variable, never into the command's text, so
//   nothing in it can be read as a command. Started hidden (see hiddenChild.ts).
// - macOS: AppleScript sets the clipboard to the file (its path also read from the variable).
// - Linux: the file managers' own formats, through wl-copy (Wayland) or xclip (X11).
// A test run puts nothing on the computer's clipboard: on Windows the same hidden PowerShell is
// started, reading the file instead of copying it, so a check still sees whether a window shows.

import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { killTree, withDeadline } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'

/** How long the helper has to put it there. */
const TIMEOUT_MS = 10_000
/** The path's variable for PowerShell (its text is never part of the command). */
const PATH_VAR = 'OYAKATA_CLIPBOARD_FILE'

export type FileCopyResult = { ok: true } | { ok: false; reason: 'not-a-file' | 'failed' | 'unsupported' }

/** Runs a program to its end, giving it `input` on its standard input; true when it ends well in time. */
function run(file: string, args: readonly string[], env: NodeJS.ProcessEnv, input?: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawnHidden>
    try {
      child = spawnHidden(file, args, { env, stdio: [input === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'] })
    } catch {
      return resolve(false)
    }
    const deadline = withDeadline(TIMEOUT_MS, () => {
      killTree(child, { signal: 'SIGTERM' })
      resolve(false)
    })
    child.once('error', () => {
      deadline.cancel()
      resolve(false)
    })
    child.once('exit', (code) => {
      deadline.cancel()
      resolve(code === 0)
    })
    if (input !== undefined) child.stdin?.end(input)
  })
}

/** Puts the file (one, not a folder) on the clipboard. `test`: a test run, which leaves the clipboard as it is. */
export async function copyFileToClipboard(path: unknown, test = false): Promise<FileCopyResult> {
  if (typeof path !== 'string' || !isAbsolute(path)) return { ok: false, reason: 'not-a-file' }
  try {
    if (!statSync(path).isFile()) return { ok: false, reason: 'not-a-file' }
  } catch {
    return { ok: false, reason: 'not-a-file' }
  }
  if (process.platform === 'win32') {
    const command = test ? `Get-Item -LiteralPath $env:${PATH_VAR} | Out-Null` : `Set-Clipboard -LiteralPath $env:${PATH_VAR}`
    const env = { ...process.env, [PATH_VAR]: path }
    const done = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], env)
    if (done && test) (globalThis as { oyakataTestClipboardFile?: string }).oyakataTestClipboardFile = path
    return done ? { ok: true } : { ok: false, reason: 'failed' }
  }
  if (test) {
    ;(globalThis as { oyakataTestClipboardFile?: string }).oyakataTestClipboardFile = path
    return { ok: true }
  }
  if (process.platform === 'darwin') {
    const env = { ...process.env, [PATH_VAR]: path }
    const done = await run('osascript', ['-e', `set the clipboard to (POSIX file (system attribute "${PATH_VAR}"))`], env)
    return done ? { ok: true } : { ok: false, reason: 'failed' }
  }
  const url = pathToFileURL(path).href
  // Linux: KDE's file manager takes a URI list; GNOME's and most others their own list.
  const kde = /kde/i.test(process.env.XDG_CURRENT_DESKTOP ?? '')
  const [mime, payload] = kde ? ['text/uri-list', `${url}\r\n`] : ['x-special/gnome-copied-files', `copy\n${url}`]
  for (const [file, args] of [
    ['wl-copy', ['--type', mime]],
    ['xclip', ['-selection', 'clipboard', '-t', mime]],
  ] as const) {
    if (await run(file, args, process.env, payload)) return { ok: true }
  }
  return { ok: false, reason: 'unsupported' }
}

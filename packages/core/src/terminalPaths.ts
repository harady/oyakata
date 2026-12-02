// A file put in a terminal as its path (dragged from the file tree): written as it would be typed.

import { quoteShellArg } from './claudeHooks.ts'

/** The kind of data a file dragged from the file tree carries (its full path). */
export const FILE_PATH_DRAG = 'application/x-oyakata-file-path'

/** The path of a Windows file as WSL reaches it, or null for one it cannot (another computer's share). */
export function windowsPathInWsl(path: string): string | null {
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(path)
  if (drive) return `/mnt/${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/')}`
  const distribution = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(\\.*)?$/i.exec(path)
  if (distribution) return (distribution[1] ?? '\\').replace(/\\/g, '/')
  return path.startsWith('\\\\') ? null : path
}

/**
 * A path as typed into a terminal: as it is when nothing in it means something to a shell, and
 * otherwise in single quotes (which neither PowerShell nor a POSIX shell expands, unlike double
 * quotes, where `$name` would become a variable's value). A space follows, so what is typed or
 * dropped next stands apart.
 *
 * `shell` is the program a Shell session was started with, when one was chosen: for Command
 * Prompt, where single quotes protect nothing, the quotes are double; WSL gets the path as WSL
 * reaches it. `null` means it is not known: then only a path that needs no quoting and has no
 * backslash is written, since a wrong quote is worse than none.
 *
 * A path with a line break or another control character in it gives null: pasted, it would press
 * Enter, and the drop must not run anything.
 */
export function pathForTerminal(path: string, platform: string, shell?: string | null): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return null
  const program = shell?.replace(/\\/g, '/').split('/').pop()?.toLowerCase().replace(/\.exe$/, '')
  if (program === 'wsl') {
    const converted = platform === 'win32' ? windowsPathInWsl(path) : path
    if (converted === null) return null
    path = converted
  }
  const posix = platform !== 'win32' || program === 'wsl' || program === 'bash'
  // Command Prompt reads only double quotes (a file name on Windows cannot hold one).
  const special = program === 'cmd' ? /[\s&()[\]{}^=;!,`~$#|<>%@']/ : !posix ? /[\s"'&()[\]{}^=;!,`~$#|<>*?%@]/ : /[\s"'&()[\]{}^=;!,`~$#|<>*?%@\\]/
  // Not known: a backslash may be a folder separator (PowerShell) or take a character away (Bash, WSL).
  if (shell === null && (special.test(path) || path.includes('\\'))) return null
  if (!special.test(path)) return `${path} `
  if (program === 'cmd') return `"${path}" `
  return `${quoteShellArg(path, posix ? 'linux' : platform)} `
}

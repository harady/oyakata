// A file put in a terminal as its path (dragged from the file tree): written as it would be typed.

import { quoteShellArg } from './claudeHooks.ts'

/** The kind of data a file dragged from the file tree carries (its full path). */
export const FILE_PATH_DRAG = 'application/x-oyakata-file-path'

/**
 * A path as typed into a terminal: as it is when nothing in it means something to a shell, and
 * otherwise in single quotes (which neither PowerShell nor a POSIX shell expands, unlike double
 * quotes, where `$name` would become a variable's value). A space follows, so what is typed or
 * dropped next stands apart. A path with a line break or another control character in it gives
 * null: pasted, it would press Enter, and the drop must not run anything.
 */
export function pathForTerminal(path: string, platform: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return null
  // A backslash separates folders on Windows, but in a POSIX shell it takes the next character away.
  const special = platform === 'win32' ? /[\s"'&()[\]{}^=;!,`~$#|<>*?%@]/ : /[\s"'&()[\]{}^=;!,`~$#|<>*?%@\\]/
  return special.test(path) ? `${quoteShellArg(path, platform)} ` : `${path} `
}

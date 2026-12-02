// A file put in a terminal as its path (dragged from the file tree): written as it would be typed.

import { quoteShellArg } from './claudeHooks.ts'

/** The kind of data a file dragged from the file tree carries (its full path). */
export const FILE_PATH_DRAG = 'application/x-oyakata-file-path'

/**
 * A path as typed into a terminal: as it is, or in double quotes when it has spaces (which every
 * shell reads as one word); one with a double quote in it is quoted for the shell of the platform.
 * A space follows, so what is typed or dropped next stands apart.
 */
export function pathForTerminal(path: string, platform: string): string {
  if (path.includes('"')) return `${quoteShellArg(path, platform)} `
  return /[\s'&()[\]{}^=;!,`~$#|<>*?]/.test(path) ? `"${path}" ` : `${path} `
}

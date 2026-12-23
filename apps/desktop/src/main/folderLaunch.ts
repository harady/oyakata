// A folder given to the app from outside: as an argument of its program (`Oyakata ~/work`, a folder
// dropped on its shortcut), and by `oyakata open` in a session. It only opens the New session page.
import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { isNetworkPath } from '@oyakata/core'

/**
 * A path as typed in a shell, whole. On Windows a quoted folder that ends with a backslash
 * (`"C:\my work\"`) reaches a program as `C:\my work"`: no path there has a quotation mark, so it is
 * read as the backslash it was.
 */
export function typedPath(text: string, from: string | undefined, platform: NodeJS.Platform = process.platform): string | null {
  const typed = platform === 'win32' && text.endsWith('"') ? `${text.slice(0, -1)}\\` : text
  if (!typed || typed.includes('\0')) return null
  if (isAbsolute(typed)) return resolve(typed)
  return from === undefined ? null : resolve(from, typed)
}

/**
 * What a path given from outside names. One on the network is told by its text alone and never
 * looked for: a share that does not answer would hold the app. `look` is replaced in the test of that.
 */
export async function whatIsAt(path: string, look: (path: string) => Promise<{ isDirectory(): boolean; isFile(): boolean }> = stat): Promise<'network' | 'folder' | 'file' | 'other' | 'missing'> {
  if (isNetworkPath(path)) return 'network'
  const found = await look(path).catch(() => null)
  if (!found) return 'missing'
  return found.isDirectory() ? 'folder' : found.isFile() ? 'file' : 'other'
}

/**
 * The folder the app's program was started with: its first word that is no option. `ownFolder`: run
 * from source, where the first is the app's own. With `--resume-claude` it is a conversation's.
 */
export function folderLaunchArg(argv: readonly string[], from: string, ownFolder: boolean): string | undefined {
  if (argv.includes('--resume-claude')) return undefined
  const words = argv.slice(1).filter((word) => word && !word.startsWith('-'))
  const given = words[ownFolder ? 1 : 0]
  return given === undefined ? undefined : typedPath(given, from) ?? undefined
}

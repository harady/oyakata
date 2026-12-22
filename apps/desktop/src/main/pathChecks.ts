import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isHere, isNetworkPath } from '@oyakata/core'
import { repoOf } from './changes'

/** A full path, as a page or another process must give one (a relative one would be taken from wherever the app runs). */
export function isFullPath(value: unknown): value is string {
  return typeof value === 'string' && isAbsolute(value)
}

/** A full path on this computer: another computer's files are never looked at (see sessionPath). */
export function isLocalPath(value: unknown): value is string {
  return isFullPath(value) && !isNetworkPath(value)
}

/**
 * A path a session names, made whole: `~/` from the home folder, a relative one from the
 * session's folder. Null for anything that is not a usable path.
 */
export function sessionPath(path: unknown, cwd: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\0\r\n]/.test(path)) return null
  // A session on another machine names that machine's files, never this computer's (see place.ts).
  if (typeof cwd === 'string' && !isHere(cwd)) return null
  // Another computer's files are never looked at: Windows would connect to it, possibly
  // handing it the user's sign-in, and could hang for long when it does not answer.
  if (isNetworkPath(path)) return null
  const home = path.startsWith('~/') || path.startsWith('~\\') ? join(homedir(), path.slice(2)) : path
  const full = isAbsolute(home) || typeof cwd !== 'string' ? home : join(cwd, home)
  return isNetworkPath(full) ? null : full
}

export async function previewProjectRoot(folder: string): Promise<string> {
  if (!isAbsolute(folder) || isNetworkPath(folder)) throw new Error('The preview folder must be a local folder.')
  const local = await realpath(folder)
  if (isNetworkPath(local)) throw new Error('The preview folder must be a local folder.')
  return (await repoOf(local))?.top ?? local
}

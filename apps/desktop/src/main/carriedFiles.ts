// The files of conversations that came back from another machine (see moveHere.ts), in the app's data:
// one folder each, by the ID the conversation goes on under. Claude Code goes on from the file until
// something is said here, and the chat shows from it what was said before a compaction (see
// Session.carried in core), so it stays as long as a session names it.

import { mkdir, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isHere } from '@oyakata/core'

let root = ''
/** Made in this run: a move under way has no session that names its folder yet. */
const madeNow = new Set<string>()

export function startCarriedFiles(folder: string): void {
  root = folder
}

export async function makeCarriedFolder(id: string): Promise<string> {
  madeNow.add(id)
  const folder = join(root, id)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  return folder
}

export const dropCarriedFolder = (id: string): Promise<void> => rm(join(root, id), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})

/** Removes those no session names, once as the app starts: a session removed can still be put back until it quits. */
export async function sweepCarriedFiles(sessions: readonly { cwd: string; carried?: string }[]): Promise<void> {
  const named = new Set(sessions.flatMap((s) => (s.carried && isHere(s.cwd) ? [basename(dirname(s.carried))] : [])))
  for (const id of await readdir(root).catch(() => [])) if (!named.has(id) && !madeNow.has(id) && /^[a-f0-9-]{36}$/.test(id)) await dropCarriedFolder(id)
}

// The files of conversations that came back from another machine (see moveHere.ts), in the app's data:
// one folder each, by the ID the conversation goes on under. Claude Code goes on from the file until
// something is said here, and the chat shows from it what was said before a compaction (see
// Session.carried in core), so it stays as long as a session names it, and a while after.

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { mkdir, readdir, rm, stat, utimes } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isHere, type Session } from '@oyakata/core'

/** How long a file no session names is kept. */
const KEPT_UNNAMED_MS = 30 * 24 * 60 * 60_000
/** How much of each end of a file is read for whose conversation it is. */
const END_BYTES = 256 * 1024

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

/** Whether the file is there and has lines of one of these conversations. */
function isOfConversation(file: string, ids: readonly unknown[]): boolean {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return false
  }
  try {
    const { size } = fstatSync(fd)
    const end = (from: number): string => {
      const bytes = Buffer.alloc(Math.min(END_BYTES, size - from))
      return bytes.toString('utf8', 0, readSync(fd, bytes, 0, bytes.length, from))
    }
    const text = `${end(0)}\n${size > END_BYTES ? end(Math.max(END_BYTES, size - END_BYTES)) : ''}`
    // In what was said, the quotes are escaped.
    return [...text.matchAll(/"sessionId":"([a-f0-9-]{36})"/g)].some(([, id]) => ids.includes(id))
  } catch {
    return false
  } finally {
    closeSync(fd)
  }
}

/**
 * The saved state with each chat here told of the file its conversation came back in, for one saved
 * without it, or with where it was before the app's data was brought to another place (a new computer
 * where the person has another name, for one). The folder has the name the conversation goes on under,
 * and the file has lines of that one or of an earlier one of the session: both must fit. Looked at
 * once, as the state is read.
 */
export function nameCarriedFiles(state: unknown, folder: string): unknown {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (!Array.isArray(sessions)) return state
  let kept: Set<string>
  try {
    kept = new Set(readdirSync(folder))
  } catch {
    return state
  }
  let found = false
  const told = sessions.map((s: Partial<Session> | null) => {
    if (!s || typeof s !== 'object' || s.vendor !== 'claude' || s.chatOnly !== true || typeof s.cwd !== 'string' || !isHere(s.cwd)) return s
    const before = typeof s.carried === 'string' ? s.carried : ''
    if (before && existsSync(before)) return s
    // Split at both signs: the path may be of another system.
    const id = before ? before.split(/[\\/]/).at(-2) : s.vendorSessionId
    if (typeof id !== 'string' || !kept.has(id)) return s
    const carried = join(folder, id, 'conversation.jsonl')
    if (!isOfConversation(carried, [id, s.forkOf, ...(Array.isArray(s.earlierVendorSessionIds) ? s.earlierVendorSessionIds : [])])) return s
    found = true
    return { ...s, carried }
  })
  return found ? { ...(state as object), sessions: told } : state
}

/**
 * Removes those no session has named for 30 days, once as the app starts. The time of a folder is
 * when a session was last seen to name it.
 */
export async function sweepCarriedFiles(sessions: readonly { cwd: string; carried?: string }[], now = Date.now()): Promise<void> {
  const named = new Set(sessions.flatMap((s) => (s.carried && isHere(s.cwd) ? [basename(dirname(s.carried))] : [])))
  for (const id of await readdir(root).catch(() => [])) {
    if (madeNow.has(id) || !/^[a-f0-9-]{36}$/.test(id)) continue
    const folder = join(root, id)
    if (named.has(id)) await utimes(folder, now / 1000, now / 1000).catch(() => {})
    else if (now - (await stat(folder).then((s) => s.mtimeMs, () => now)) > KEPT_UNNAMED_MS) await dropCarriedFolder(id)
  }
}

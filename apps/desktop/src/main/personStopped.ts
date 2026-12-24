// Sessions whose work the person stopped, until they next write to the agent: Auto-fix does not wake
// one about a conflict meanwhile, so that it does not take up again what the person just stopped.
// Kept in a file too: the app closed and opened again, it was still the person who stopped them.

import { mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { isUnread, readJsonKeepingUnreadable, writeWholeSync } from './fileInPlace.ts'

const stopped = new Set<string>()
let file: string | null = null
/** Esc and Enter can come many times a minute (an editor in a terminal): written once they rest. */
const SAVE_AFTER_MS = 300
let saving: ReturnType<typeof setTimeout> | undefined

/** Reads those stopped before the app closed. `listed`: the sessions there are, when that is known; what was kept of another goes. */
export function startPersonStopped(at: string, listed: ReadonlySet<string> | null): void {
  file = at
  const kept = readJsonKeepingUnreadable(at)
  const ids = (Array.isArray(kept) ? kept : []).filter((id): id is string => typeof id === 'string')
  const here = ids.filter((id) => !listed || listed.has(id))
  for (const id of here) stopped.add(id)
  if (here.length < ids.length) save()
}

function save(): void {
  if (!file || isUnread(file)) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeWholeSync(`${file}.tmp`, JSON.stringify([...stopped]))
    renameSync(`${file}.tmp`, file)
  } catch (err) {
    console.warn('Oyakata could not save which sessions the person stopped:', err)
  }
}

function note(sessionId: string, now: boolean): void {
  if (stopped.has(sessionId) === now) return
  if (now) stopped.add(sessionId)
  else stopped.delete(sessionId)
  clearTimeout(saving)
  saving = setTimeout(save, SAVE_AFTER_MS)
}

/** Whether the person stopped the session's work and has not written to its agent since. */
export function personStopped(sessionId: string): boolean {
  return stopped.has(sessionId)
}

/** The person stopped a chat's turn (its Stop button). */
export function notePersonStopped(sessionId: string): void {
  note(sessionId, true)
}

/** The person sent a chat a message. */
export function notePersonWrote(sessionId: string): void {
  note(sessionId, false)
}

/**
 * Keys typed in a terminal: Esc alone or Ctrl+C stops its agent's work, Enter sends it something. What the
 * app types there for others comes this way too, and its Enter also ends a stop.
 */
export function notePersonKeys(sessionId: string, data: string): void {
  if (data === '\x1b' || data.includes('\x03')) note(sessionId, true)
  else if (data.includes('\r')) note(sessionId, false)
}

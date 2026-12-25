import type { Session } from './index.ts'
import type { SessionStatus } from './status.ts'
import { readFlags } from './flags.ts'

export interface SessionArchiveRequest {
  kind: 'session-archive'
  name: string
}

/** A checked ID, passed only from the app to the window that puts the session away. */
export interface ArchiveStartedRequest {
  kind: 'archive-started'
  target: string
}

export function parseSessionArchive(rest: readonly string[]): SessionArchiveRequest | { ok: false; message: string } {
  const usage = 'oyakata: give one session to archive by name or ID, as in oyakata session archive "Docs"'
  const read = readFlags(rest, { valued: ['to', 'name'], key: { to: 'name' } }, {
    unknown: (flag) => `oyakata: unknown option "--${flag}" for session archive`,
    noValue: () => usage,
    twice: () => usage,
  })
  if ('ok' in read) return read
  const names = [...read.words, ...(read.values.name ?? [])]
  const name = names[0]?.trim()
  if (!name || names.length !== 1 || name.startsWith('-')) return { ok: false, message: usage }
  return { kind: 'session-archive', name }
}

/** Check again in the window before stopping the process. Quiet alone cannot rule out a question. */
export function sessionArchiveRefusal(callerId: string, target: Session, status: SessionStatus | undefined, pending = false): string | null {
  if (callerId === target.id) return 'oyakata: a session cannot archive itself'
  if (!callerId || target.startedById !== callerId) return `oyakata: this session did not start "${target.title}"`
  if (target.draft || target.archived) return `oyakata: "${target.title}" is not an active session`
  if (status === 'needs-approval') return `oyakata: "${target.title}" is waiting for an answer`
  if (status === 'working' || status === 'background') return `oyakata: "${target.title}" is still working`
  // Archiving clears the automatic continuation and the person's unread marker.
  if (pending || target.personPending || target.limitWait || (target.unread && target.personReply)) {
    return `oyakata: "${target.title}" has work pending`
  }
  if (status !== 'waiting' && status !== 'exited') return `oyakata: cannot confirm that "${target.title}" has finished`
  return null
}

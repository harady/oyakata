// The messages `oyakata session send` holds for a session at work, kept in a file in the app's data
// folder as they change, so that a restart (an update, say) does not lose them: read back when the
// app starts again, and typed in, in order, once their sessions are at rest. One kept while the
// app was gone so long it may no longer be wanted is dropped instead, and its sender told. Several waiting for one session
// go in together, as one message; a sender told its message was held is told once it goes in.
// This file decides what the file holds, what is read back from it and what is typed in; the app
// does the rest (see sessionMail.ts in the app).

import type { Session } from './index.ts'
import { SESSION_SEND_MESSAGE_MAX } from './sessionSend.ts'

/** A message held for a session, as kept in its file. */
export interface KeptMail {
  /** The session it is for. */
  to: string
  /** The session it came from; unset for the app's own word (one telling a sender of a message not delivered, say). */
  from?: { id: string; title: string }
  /** The scheduled task whose prompt this is, for the session it goes on in. */
  task?: { id: string; name: string }
  /** What is typed in: the message with the line saying where it came from. */
  text: string
  /** When it was sent (milliseconds since 1970). */
  at: number
  /**
   * Its own name, kept with it: one read twice (from the file and a file beside it, see
   * sessionMail.ts in the app) is taken once. Two sent alike at once stay two.
   */
  id?: string
  /**
   * Given into a turn under way, and not said to be taken yet (see sessionMail.ts in the app): it
   * may have gone in. Never given again; read back, its sender is told it may not have.
   */
  unsure?: true
  /** Over the minute's number of messages when it was sent (see SESSION_SEND_LIMITS): it waits for its turn after a restart too. */
  overLimit?: true
  /** Sent with --clear, and the conversation not cleared for it yet. */
  clear?: true
  /** The conversation was cleared for it: lost now, its sender is told so. */
  cleared?: true
  /** A Codex chat was asked to begin anew for it: what it left, when, and what it could do there, to compare. */
  before?: CodexBegun
}

export interface CodexBegun {
  previous: string
  at: number
  permission?: string
  network?: boolean
}

const codexBegunOf = (b: unknown): CodexBegun | null => {
  if (!b || typeof b !== 'object') return null
  const { previous, at, permission, network } = b as Record<string, unknown>
  if (typeof previous !== 'string' || !previous || typeof at !== 'number' || !Number.isFinite(at)) return null
  return { previous, at, ...(typeof permission === 'string' ? { permission } : {}), ...(typeof network === 'boolean' ? { network } : {}) }
}

/**
 * How long the app may have been gone (from its quit to its start again) for what it held to be
 * typed in still: gone longer, it is dropped. And how long after it was sent one read back may wait
 * for its session to run again. (A file written before the app said when it went: how long after
 * it was sent one read back may be typed in.)
 */
export const KEPT_MAIL_MAX_AGE_MS = 60 * 60_000

/** The longest text kept: a message at its longest, with the line before it. */
const KEPT_TEXT_MAX = SESSION_SEND_MESSAGE_MAX + 1000
/** The most messages kept, oldest dropped first (far more than are ever held: one session has a few waiting at most). */
export const KEPT_MAIL_MAX = 200

/** Accepted during a turn. Never in the queue again, even for a reader that predates these checks. */
export interface MailCheck {
  id: string
  from: { id: string; title: string }
  to: string
  at: number
  text: string
  conversation: string
  offset: number
}

export function readMailChecks(files: readonly unknown[]): MailCheck[] {
  const checks = new Map<string, MailCheck>()
  for (const file of files) {
    const list = (file as { checking?: unknown } | null)?.checking
    if (!Array.isArray(list)) continue
    for (const raw of list) {
      const m = keptMailOf(raw)
      if (!m?.id || !m.from || m.task || m.unsure || m.to === m.from.id) continue
      const { conversation, offset } = raw
      if (typeof conversation !== 'string' || !conversation || !Number.isSafeInteger(offset) || offset < 0) continue
      checks.set(m.id, { id: m.id, from: m.from, to: m.to, at: m.at, text: m.text, conversation, offset })
    }
  }
  return [...checks.values()].slice(-KEPT_MAIL_MAX)
}

/**
 * What the file holds: of the messages held (each session's in its own order, one session's after
 * another's), the newest KEPT_MAIL_MAX by when they were sent, in that order. Each session's stay
 * in their own order: a clock put back never turns one ahead of another it came after. `savedAt`:
 * when it is written; written as the app goes, when the app went.
 */
export function keptMailFile(messages: readonly KeptMail[], savedAt?: number, checking: readonly MailCheck[] = []): string {
  const latest = new Map<string, number>()
  const timed = messages.map((m, i) => {
    const at = Math.max(m.at, latest.get(m.to) ?? -Infinity)
    latest.set(m.to, at)
    return { m, at, i }
  })
  timed.sort((a, b) => a.at - b.at || a.i - b.i)
  return JSON.stringify({
    messages: timed.slice(-KEPT_MAIL_MAX).map((t) => t.m),
    ...(savedAt === undefined ? {} : { savedAt }),
    ...(checking.length ? { checking: checking.slice(-KEPT_MAIL_MAX) } : {}),
  })
}

/** The messages read back from their file, in the order they were held (see readKeptFiles). */
export function readKeptMail(data: unknown, now: number): { kept: KeptMail[]; tooOld: KeptMail[] } {
  return readKeptFiles([data], now)
}

/**
 * The messages read back from their files (as each was read, the first first), in the order they
 * were held: those that may still be typed in, and those too old (each sender is told). Too old:
 * in a file the app wrote over an hour before it started again (`startedAt`: it was gone that
 * long), however long they waited while it ran (they would have waited as long had it not gone),
 * and however long the file took to be read since it started (held open by another program, say);
 * in a file that does not say when it was written, sent over an hour before. Anything not in the
 * form written is passed over.
 */
export function readKeptFiles(files: readonly unknown[], now: number, startedAt = now): { kept: KeptMail[]; tooOld: KeptMail[] } {
  const kept: KeptMail[] = []
  const tooOld: KeptMail[] = []
  // Each one once, by its name (read twice, from the file and a file beside it); one with no name stays.
  // A side file can confirm a handoff that the earlier file still listed as waiting.
  const names = new Set(readMailChecks(files).map((m) => m.id))
  const read: { one: KeptMail; gone: number | null }[] = []
  for (const data of files) {
    const fields = data && typeof data === 'object' ? (data as { messages?: unknown; savedAt?: unknown }) : {}
    // How long the app was gone: from when the file was written to when it started again (a clock
    // put back since: none).
    const gone = typeof fields.savedAt === 'number' && Number.isFinite(fields.savedAt) ? Math.max(0, startedAt - fields.savedAt) : null
    for (const m of Array.isArray(fields.messages) ? fields.messages : []) {
      const one = keptMailOf(m)
      if (!one || (one.id && names.has(one.id))) continue
      if (one.id) names.add(one.id)
      read.push({ one, gone })
    }
  }
  for (const { one, gone } of read.slice(-KEPT_MAIL_MAX)) {
    // A clock put back since: counted from now.
    if (one.at > now) one.at = now
    ;((gone ?? now - one.at) > KEPT_MAIL_MAX_AGE_MS ? tooOld : kept).push(one)
  }
  return { kept, tooOld }
}

function keptMailOf(m: unknown): KeptMail | null {
  if (!m || typeof m !== 'object') return null
  const { to, from, text, at, id, unsure, task, overLimit, clear, cleared, before } = m as Record<string, unknown>
  const begun = codexBegunOf(before)
  if (typeof to !== 'string' || !to || typeof text !== 'string' || !text || text.length > KEPT_TEXT_MAX) return null
  if (typeof at !== 'number' || !Number.isFinite(at)) return null
  const sender = from && typeof from === 'object' ? (from as Record<string, unknown>) : null
  if (from !== undefined && (typeof sender?.id !== 'string' || typeof sender.title !== 'string')) return null
  const name = typeof id === 'string' && id && id.length <= 64 ? id : undefined
  const of = task && typeof task === 'object' ? (task as Record<string, unknown>) : null
  const ofTask = typeof of?.id === 'string' && typeof of.name === 'string' ? { task: { id: of.id, name: of.name } } : {}
  return { to, ...ofTask, ...(sender ? { from: { id: sender.id as string, title: sender.title as string } } : {}), text, at, ...(name ? { id: name } : {}), ...(unsure === true ? { unsure: true as const } : {}), ...(overLimit === true && sender ? { overLimit: true as const } : {}), ...(clear === true && sender ? { clear: true as const } : {}), ...(cleared === true && sender ? { cleared: true as const } : {}), ...(begun && sender ? { before: begun } : {}) }
}

/** The most typed in at once (two messages at their longest): what waits beyond it goes next. */
export const MAIL_BUNDLE_MAX = SESSION_SEND_MESSAGE_MAX * 2

/**
 * How many of the messages waiting for a session, the first first, go in together as one: all
 * that fit in MAIL_BUNDLE_MAX, and always the first.
 */
export function sessionMailBatch(texts: readonly string[]): number {
  let size = 0
  let n = 0
  for (const text of texts) {
    if (n && size + text.length > MAIL_BUNDLE_MAX) break
    size += text.length
    n++
  }
  return n
}

/**
 * Messages that waited for a session, typed in together as one, in the order they were sent: a
 * line saying so, then each as it is (with the line saying where it came from). One is as it is.
 */
export function sessionMailBundleText(texts: readonly string[]): string {
  if (texts.length === 1) return texts[0]!
  return (
    `[Oyakata: ${texts.length} messages for you, typed in together, in the order they were sent. Each starts with a line saying where it came from.]\n\n` +
    texts.join('\n\n---\n\n')
  )
}

/**
 * What is typed into a session whose message (or messages), held while the session it went to
 * was busy, has been typed in there now. `sentAt`: when the first was sent, as the clock says it.
 */
export function sessionMailDeliveredText(to: Pick<Session, 'title'>, count: number, sentAt: string): string {
  const name = JSON.stringify(to.title)
  return count === 1
    ? `[Oyakata: your message to the session ${name} (sent at ${sentAt}, held while it was busy) has been typed in there now. No need to send it again.]`
    : `[Oyakata: your ${count} messages to the session ${name} (the first sent at ${sentAt}, held while it was busy) have been typed in there now, together. No need to send them again.]`
}

/**
 * What is typed into a session whose message was given into a turn under way and never said to be
 * taken: the session it went to stopped, or Oyakata restarted, first; or, typed into Claude Code's
 * input box as it worked, it was never seen sent from there ('left'). It may or may not have gone in.
 */
export function sessionMailUnsureText(to: Pick<Session, 'title'>, sentAt: string, why: 'stopped' | 'restarted' | 'left'): string {
  const what =
    why === 'left'
      ? 'it may have been typed into its input box, but was not seen sent from there'
      : `${why === 'stopped' ? 'the session stopped' : 'Oyakata restarted'} before it said it took it`
  return (
    `[Oyakata: your message to the session ${JSON.stringify(to.title)} (sent at ${sentAt}) may not have gone in: ` +
    `${what}. Check with oyakata session read, and send it again if it is not there.]`
  )
}

/**
 * Why an agent at rest could not take a message just now, as the window that draws it sees: what
 * it waits for (see typeMail in the app). Nothing is typed over a person's words or into a screen
 * of the agent's own; it goes in once that changes.
 */
export const MAIL_NOT_NOW = {
  typing: 'someone typed in it just now',
  composing: 'words are being put together in its input with an input method',
  'first-message': 'its first message has not gone in yet',
  drawing: 'its screen is still being drawn',
  menu: 'its screen shows a menu or a question of its own, to be answered in its terminal',
  draft: 'its input box has words in it that were not sent',
  'no-input-box': 'its input box is not on its screen',
  changing: 'its screen is still changing',
  'not-at-rest': 'its window does not see it at rest yet',
  opening: 'its agent is still opening the conversation',
  'codex-not-ready': 'its Codex app-server has not accepted the message yet',
} as const
export type MailNotNow = keyof typeof MAIL_NOT_NOW

export function isMailNotNow(value: unknown): value is MailNotNow {
  return typeof value === 'string' && Object.hasOwn(MAIL_NOT_NOW, value)
}

/**
 * What is typed into a session whose message has waited a while for one at rest that could not
 * take it (see MAIL_NOT_NOW): said once, so a message kept back by something that does not pass
 * by itself (a question of the agent's own nobody sees, say) does not wait unnoticed.
 */
export function sessionMailStillHeldText(to: Pick<Session, 'title'>, count: number, sentAt: string, why: MailNotNow): string {
  const yours = count === 1 ? `your message to the session ${JSON.stringify(to.title)} (sent at ${sentAt}) is` : `your ${count} messages to the session ${JSON.stringify(to.title)} (the first sent at ${sentAt}) are`
  return (
    `[Oyakata: ${yours} still held, though it is at rest: ${MAIL_NOT_NOW[why]}. ` +
    `${count === 1 ? 'It is' : 'They are'} typed in once that changes; no need to send ${count === 1 ? 'it' : 'them'} again.]`
  )
}

/** What is typed into a session whose message, held across a restart, was dropped as too old. */
export function sessionMailTooOldText(to: Pick<Session, 'title'>): string {
  return (
    `[Oyakata: your message to the session ${JSON.stringify(to.title)} was not delivered: Oyakata restarted while it waited, ` +
    `and an hour passed before the session could take it. Send it again if it is still wanted.]`
  )
}

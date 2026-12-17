// What calls for the person, decided here in the main process from each session's status (kept
// where the session runs, see statusTracker.ts), so it goes on with no window open:
//   - a session that finished its turn or needs the person, while they looked elsewhere, is
//     unread, and the computer says so (as the settings say, each session at most once in a few
//     seconds). The end of a turn done for another agent is only unread (see core's
//     DelegatedTurns): its news is for the agents. So is the end of one no one's words started, if
//     an agent was the last to speak to the session;
//   - a session the person can see (shown in the window, with the window in front) is read;
//   - each session's last activity (a prompt, a reply, a request), for the lists' order.
// The window shows the marks and says what it shows. They stay in the app's state (state.json),
// as before: whatever writes it (the window, or this when no window does), they are written as
// they are kept here (`withAttention`).

import { attentionFrom, type CodexGoalChange, DelegatedTurns, notificationDelivery, vendorById, withAttentionMarks, type AppSettings, type AppState, type Attention, type AttentionMarks, type SessionStatus, type VendorId } from '@oyakata/core'
import { basename } from 'node:path'
import type { CodexReviewResult } from '../shared/api'

/** What is known of a session, from the app's state. */
interface SessionFacts {
  title: string
  vendor: VendorId
  cwd: string
  archived: boolean
  draft: boolean
}

export interface AttentionNote {
  sessionId: string
  title: string
  body: string
}

/** Statuses that count as activity, for "Last updated". */
const ACTIVE: readonly SessionStatus[] = ['working', 'needs-approval', 'waiting', 'background']
/** Each session is notified at most once in this long. */
const NOTIFY_AGAIN_AFTER_MS = 5000

const sessions = new Map<string, SessionFacts>()
let settings: AppSettings | undefined
const unread = new Set<string>()
/** Of the unread, the sessions whose last finished turn was for another agent (the person's "Your turn" leaves them out). */
const forAgent = new Set<string>()
/** Of the unread, when the person's latest turn ended (see Session.yourTurnAt). */
const yourTurnAt = new Map<string, number>()
/** The agents whose conversations say when each line was written, so an earlier answer can be read. */
const TIMED: readonly VendorId[] = ['claude', 'codex', 'antigravity']
const lastActive = new Map<string, number>()
const lastNotified = new Map<string, number>()
/** Sessions at work for another agent (see sessionMail.ts, which says so). */
export const delegated = new DelegatedTurns()
/** Whether the state has been read once: until then, the marks it holds are taken as they are. */
let known = false

let hooks: {
  /** Whether the person can see the session now (shown, with the window in front). */
  looking: (sessionId: string) => boolean
  notify: (note: AttentionNote) => void
  /** The phones that asked are told too (see mobilePush in mobile.ts). */
  push?: (note: AttentionNote) => void
  sound: () => void
  /** The marks changed: the window is told, and the state written. */
  changed: () => void
  language: () => 'en' | 'ja'
} | null = null

export function startAttention(h: NonNullable<typeof hooks>): void {
  hooks = h
}

/**
 * The app's state as read or saved: the sessions and settings it holds. The first time, the marks
 * it holds are taken as they are; from then on, only changes to a session's archive state or
 * removal change them.
 */
export function noteState(state: unknown): void {
  const s = state as { sessions?: unknown; settings?: unknown } | null
  if (!s || !Array.isArray(s.sessions)) return
  settings = s.settings && typeof s.settings === 'object' ? (s.settings as AppSettings) : undefined
  const seen = new Set<string>()
  let changed = false
  for (const x of s.sessions as Record<string, unknown>[]) {
    if (!x || typeof x.id !== 'string') continue
    const id = x.id
    seen.add(id)
    const wasArchived = sessions.get(id)?.archived === true
    sessions.set(id, {
      title: typeof x.title === 'string' ? x.title : '',
      vendor: (typeof x.vendor === 'string' ? x.vendor : 'shell') as VendorId,
      cwd: typeof x.cwd === 'string' ? x.cwd : '',
      archived: x.archived === true,
      draft: x.draft === true,
    })
    if (!known) {
      if (x.askedByAgent === true) delegated.restored(id)
      if (x.unread === true) {
        unread.add(id)
        if (x.unreadForAgent === true) forAgent.add(id)
        else if (typeof x.yourTurnAt === 'number' && Number.isFinite(x.yourTurnAt)) yourTurnAt.set(id, x.yourTurnAt)
      }
      if (typeof x.lastActiveAt === 'number' && Number.isFinite(x.lastActiveAt)) lastActive.set(id, x.lastActiveAt)
    }
    // Archive clears the mark. Undo can put back the mark the session had before archiving.
    if (x.archived === true && unread.delete(id)) {
      forAgent.delete(id)
      yourTurnAt.delete(id)
      changed = true
    }
    if (wasArchived && x.archived !== true && x.unread === true && !unread.has(id)) {
      unread.add(id)
      if (x.unreadForAgent === true) forAgent.add(id)
      changed = true
    }
  }
  for (const id of [...sessions.keys()]) {
    if (seen.has(id)) continue
    sessions.delete(id)
    lastNotified.delete(id)
    lastActive.delete(id)
    delegated.forget(id)
    forAgent.delete(id)
    yourTurnAt.delete(id)
    if (unread.delete(id)) changed = true
  }
  known = true
  if (changed) hooks?.changed()
}

/** The state with the marks as they are kept here (core's withAttentionMarks). */
export function withAttention<T>(state: T): T {
  const s = state as AppState | null
  if (!known || !s || !Array.isArray(s.sessions)) return state
  return withAttentionMarks(s, attentionMarks()) as T
}

export function attentionMarks(): AttentionMarks {
  return { unread: [...unread], forAgent: [...forAgent], askedByAgent: delegated.kept(), lastActive: Object.fromEntries(lastActive), yourTurnAt: Object.fromEntries(yourTurnAt) }
}

/** When the person's latest turn they have not looked at ended, if kept. */
export function turnEndedAt(sessionId: string): number | undefined {
  return yourTurnAt.get(sessionId)
}

/** A person changes a Codex chat's goal. One set, reworded or resumed puts it to work for them, with no prompt. */
export function goalChanged(sessionId: string, change: CodexGoalChange): void {
  if (change.kind !== 'pause' && change.kind !== 'clear') delegated.personPrompted(sessionId)
}

/** A person asked a Codex chat for a review: it is theirs, with no prompt. One that "failed" may have had a slow answer only, and start yet. */
export function reviewAsked(sessionId: string, result: CodexReviewResult): void {
  if (result === 'started' || result === 'failed') delegated.personPrompted(sessionId)
}

/** A session's status changed where it runs. `told`: a person's prompts to it are told to the app (see DelegatedTurns). */
export function noteStatus(sessionId: string, before: SessionStatus, after: SessionStatus, told: boolean): void {
  if (!hooks) return
  let changed = false
  if (ACTIVE.includes(after) && after !== before) {
    lastActive.set(sessionId, Date.now())
    changed = true
  }
  const reason = attentionFrom(before, after)
  const forAgentTurn = delegated.statusChanged(sessionId, before, after, told)
  const session = sessions.get(sessionId)
  if (reason && session && !session.draft && !session.archived && !hooks.looking(sessionId)) {
    // Whose turn it is, not whether it ended: what the person has not looked at yet stays as it was,
    // unless the turn is theirs. A turn another agent asked for must not take a turn of the person's
    // off their list, and what it asks of them on the way (a question) is listed whatever the mark says.
    if (!unread.has(sessionId)) {
      unread.add(sessionId)
      if (forAgentTurn) forAgent.add(sessionId)
      changed = true
    } else if (!forAgentTurn && forAgent.delete(sessionId)) changed = true
    if (reason === 'finished' && !forAgentTurn && TIMED.includes(session.vendor)) {
      yourTurnAt.set(sessionId, Date.now())
      changed = true
    }
    // Its end is news for the agents; what it asks of the person is not.
    if (!(forAgentTurn && reason === 'finished')) notifyOf(sessionId, session, reason)
  }
  if (changed) hooks.changed()
}

function notifyOf(sessionId: string, session: SessionFacts, reason: Attention): void {
  const delivery = notificationDelivery(settings, reason)
  if (!hooks || delivery === 'unread') return
  const now = Date.now()
  if (now - (lastNotified.get(sessionId) ?? 0) < NOTIFY_AGAIN_AFTER_MS) return
  lastNotified.set(sessionId, now)
  const ja = hooks.language() === 'ja'
  const agent = vendorById(session.vendor).label
  const what = reason === 'finished' ? (ja ? `${agent} が終わりました` : `${agent} finished`) : ja ? `${agent} が返事を待っています` : `${agent} needs you`
  const folder = basename(session.cwd) || session.cwd
  const note = { sessionId, title: `${session.title} - ${what}`, body: ja ? `${folder} で` : `In ${folder}` }
  // The phones that asked are told too, whichever way the computer says it.
  hooks.push?.(note)
  if (delivery === 'sound') hooks.sound()
  else hooks.notify(note)
}

/** The person marked a session read or unread. A session put away is never unread. */
export function setUnread(sessionId: string, on: boolean): void {
  if (on && (sessions.get(sessionId)?.archived ?? false)) return
  // Marked by the person: theirs, whatever the turn was.
  if (on ? unread.has(sessionId) && !forAgent.has(sessionId) : !unread.has(sessionId)) return
  forAgent.delete(sessionId)
  yourTurnAt.delete(sessionId)
  if (on) unread.add(sessionId)
  else unread.delete(sessionId)
  hooks?.changed()
}

/** Mark all sessions read together, without changing their statuses. */
export function clearUnread(): void {
  if (!unread.size) return
  unread.clear()
  forAgent.clear()
  yourTurnAt.clear()
  hooks?.changed()
}

/** The person can see these sessions now: they are read. */
export function seen(sessionIds: readonly string[]): void {
  let changed = false
  for (const id of sessionIds) {
    forAgent.delete(id)
    yourTurnAt.delete(id)
    if (unread.delete(id)) changed = true
  }
  if (changed) hooks?.changed()
}

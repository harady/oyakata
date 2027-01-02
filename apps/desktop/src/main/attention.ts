// What calls for the person, decided here in the main process from each session's status (kept
// where the session runs, see statusTracker.ts), so it goes on with no window open:
//   - a session that finished its turn or needs the person, while they looked elsewhere, is
//     unread, and the computer says so (as the settings say, each session at most once in a few
//     seconds). A finished turn only calls for the person when they submitted input to it.
//   - a session the person can see (shown in the window, with the window in front, and them not away
//     from the computer) is read;
//   - one whose agent ended by itself in the middle of a turn of theirs, or of a scheduled task's run,
//     is unread too, and said: all that end together in one note, and of one task only the first until
//     that is read. One a person or the app stopped is not (see endedMidway).
//   - each session's last activity (a prompt, a reply, a request), for the lists' order.
// The window shows the marks and says what it shows. They stay in the app's state (state.json),
// as before: whatever writes it (the window, or this when no window does), they are written as
// they are kept here (`withAttention`).

import { attentionFrom, type CodexGoalChange, DelegatedTurns, folderToTrust, notificationDelivery, parsePlace, parseRepositoryPreferences, projectMuted, savedWorktree, vendorById, withAttentionMarks, type AppSettings, type AppState, type Attention, type AttentionMarks, type Session, type SessionStatus, type TurnEnd, type TurnSource, type VendorId } from '@oyakata/core'
import { basename } from 'node:path'
import type { SessionAnnouncement } from '../shared/api'
import { messagesFrom } from './messagesFrom.ts'
import { knownPlace } from './realPlaces.ts'

/** What is known of a session, from the app's state. */
interface SessionFacts {
  title: string
  vendor: VendorId
  createdAt: number
  cwd: string
  /** The worktree it is in, which belongs to its repository's project. */
  worktree: Session['worktree']
  archived: boolean
  draft: boolean
  /** The scheduled task whose run it is. */
  task?: string
}

export interface AttentionNote {
  sessionId: string
  title: string
  body: string
  /** An agent asks the person something and waits: worth a word in the window when the computer refuses to show it. */
  request?: true
  /** A turn is over: opened from it, a phone shows the chat's end. */
  done?: true
}

/** Statuses that count as activity, for "Last updated". */
const ACTIVE: readonly SessionStatus[] = ['working', 'needs-approval', 'waiting', 'background']
/** Each session is notified at most once in this long. */
const NOTIFY_AGAIN_AFTER_MS = 5000

const sessions = new Map<string, SessionFacts>()
let settings: AppSettings | undefined
const unread = new Set<string>()
/** How many replies of each session were marked unread: which one is there now. */
const repliesMarked = new Map<string, number>()
/** Of the unread, those with nothing to read but what their agent asked: answered, they are read. */
const askedOnly = new Set<string>()
/** Restored marks with no recipient must not become permission to archive a session. */
const unknownRecipient = new Set<string>()
/** The replies the person has not read yet. A later automatic turn cannot claim one. */
const replies = new Set<string>()
/** Of the unread, when the person's latest turn ended (see Session.yourTurnAt). */
const yourTurnAt = new Map<string, number>()
/** The agents whose conversations say when each line was written, so an earlier answer can be read. */
const TIMED: readonly VendorId[] = ['claude', 'codex', 'antigravity']
const UNDER_WAY: readonly SessionStatus[] = ['working', 'needs-approval', 'background']
const lastActive = new Map<string, number>()
const lastNotified = new Map<string, number>()
/**
 * How long an agent that ended in the middle of a turn is waited for before it is said: all that end
 * together (their host went) are said once, and a computer that shuts down has ended the app by then.
 */
const ENDED_TOGETHER_MS = 3000
/** Sessions whose agent ended by itself in the middle of a person's turn or a scheduled task's run, not said yet. */
const endedNow = new Set<string>()
/** Of those and of `endedMidway`, the runs nobody wrote in: they wait for the person only while they are over. */
const endedRuns = new Set<string>()
/** Of `replies`, those of a turn its agent ended in the middle of, said by now. */
const endedMidway = new Set<string>()
/** Sessions whose last turn their usage limit stopped, till they are at work again: kept for the next start. */
const limitEnded = new Set<string>()
/** Sessions whose last turn the person stopped. */
const turnStopped = new Set<string>()
let endedTimer: ReturnType<typeof setTimeout> | undefined
const pendingAnnouncements = new Map<string, SessionAnnouncement['reason']>()
let announcementTimer: ReturnType<typeof setTimeout> | undefined
/** Sessions at work for another agent (see sessionMail.ts, which says so). */
export const delegated = new DelegatedTurns()
/**
 * For each session, when a person last typed or answered in its conversation (0: not since it was
 * cleared), and which conversation that is of (see Session.personAt). `left` is the one just cleared,
 * until the new one is heard of.
 */
const person = new Map<string, { at: number; in?: string; left?: string; seen?: true; typed?: number }>()
/** Those whose conversation is one just cleared, to be taken back perhaps (see undoClear): by its ID. */
const cleared = new Map<string, unknown>()
const PERSONS = new Set<unknown>(['composer', 'terminal', 'phone', 'answer'])
/** Whether the state has been read once: until then, the marks it holds are taken as they are. */
let known = false

let hooks: {
  /** Whether the person can see the session now (shown, with the window in front, and at the computer). */
  looking: (sessionId: string) => boolean
  /** A restart prompt was submitted after the window took its turn. */
  continued?: (sessionId: string) => void
  notify: (note: AttentionNote) => void
  /** Whether the person has Your turn open in a window in front: an item's question is in sight there. */
  turnShown?: () => boolean
  announce?: (changes: SessionAnnouncement[]) => void
  /** The phones that asked are told too (see mobilePush in mobile.ts). */
  push?: (note: AttentionNote) => void
  sound: () => void
  /** The marks changed: the window is told, and the state written. */
  changed: () => void
  language: () => 'en' | 'ja'
  /** Whether the app ends the sessions itself, quitting or to start their host again: a turn cut off by that is still under way for the next start. */
  leaving?: (sessionId?: string) => boolean
  /** Whether the person looks at the app, in any window with the workbenches. */
  inApp?: () => boolean
} | null = null

export function startAttention(h: NonNullable<typeof hooks>): void {
  hooks = h
}

/**
 * The app's state as read or saved: the sessions and settings it holds. The first time, the marks
 * it holds are taken as they are; from then on, only changes to a session's archive state or
 * removal change them. One that comes back (a removal undone) brings the marks it left with.
 */
export function noteState(state: unknown): void {
  const s = state as { sessions?: unknown; settings?: unknown } | null
  if (!s || !Array.isArray(s.sessions)) return
  // This is read before the state is checked: the preferences looked into here are checked as parseState does.
  settings = s.settings && typeof s.settings === 'object' ? (s.settings as AppSettings) : undefined
  if (settings) settings = { ...settings, repositoryPreferences: parseRepositoryPreferences(settings.repositoryPreferences) }
  const seen = new Set<string>()
  let changed = false
  for (const x of s.sessions as Record<string, unknown>[]) {
    if (!x || typeof x.id !== 'string') continue
    const id = x.id
    seen.add(id)
    const wasArchived = sessions.get(id)?.archived === true
    const arrived = !sessions.has(id)
    const vendor = (typeof x.vendor === 'string' ? x.vendor : 'shell') as VendorId
    if (typeof x.clearedAt === 'number') cleared.set(id, x.vendorSessionId)
    else if (cleared.has(id)) {
      // Undone, the same conversation is the session's again; a new one has another ID.
      if (cleared.get(id) === x.vendorSessionId) {
        person.set(id, { at: Date.now(), in: x.vendorSessionId as string })
        changed = true
      }
      cleared.delete(id)
    }
    sessions.set(id, {
      title: typeof x.title === 'string' ? x.title : '',
      vendor,
      createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now(),
      cwd: typeof x.cwd === 'string' ? x.cwd : '',
      worktree: savedWorktree(x),
      archived: x.archived === true,
      draft: x.draft === true,
      ...(typeof x.scheduledTask === 'string' ? { task: x.scheduledTask } : {}),
    })
    if (!known || (arrived && (x.personPending === true || x.askedByAgent === true || typeof x.lastActiveAt === 'number'))) {
      delegated.restore(id, x.personPending === true && !x.archived, x.askedByAgent === true)
      if (typeof x.lastActiveAt === 'number' && Number.isFinite(x.lastActiveAt)) lastActive.set(id, x.lastActiveAt)
    }
    // Every session, open or not: a conversation seen for the first time (also one from before this
    // was kept) counts as one a person typed in just then.
    const conversation = typeof x.vendorSessionId === 'string' ? x.vendorSessionId : undefined
    let spoke = person.get(id)
    if (!spoke) {
      const saved = typeof x.personAt === 'number' && Number.isFinite(x.personAt) && x.personAt >= 0 ? x.personAt : undefined
      spoke = saved === undefined ? { at: Date.now(), in: conversation, seen: true } : { at: saved, ...(typeof x.personIn === 'string' ? { in: x.personIn } : {}) }
      person.set(id, spoke)
      if (saved === undefined) changed = true
    }
    if (conversation && conversation !== spoke.in && conversation !== spoke.left) {
      // The first a session gets, and the one a clear begins, go on with what is kept; another does not.
      person.set(id, { at: spoke.in === undefined ? spoke.at : Date.now(), in: conversation, ...(spoke.typed ? { typed: spoke.typed } : {}) })
      changed = true
    }
    if (!known && x.limitEnded === true) limitEnded.add(id)
    if (!known && x.turnStopped === true) turnStopped.add(id)
    if (x.archived === true) {
      limitEnded.delete(id)
      turnStopped.delete(id)
    }
    // Archive clears the mark. Undo can put back the mark the session had before archiving.
    if (x.archived === true) delegated.forget(id)
    if (x.archived === true) askedOnly.delete(id)
    if (x.archived === true && unread.delete(id)) {
      unknownRecipient.delete(id)
      replies.delete(id)
      yourTurnAt.delete(id)
      changed = true
    }
    if ((!known || wasArchived || arrived) && x.archived !== true && x.unread === true && !unread.has(id)) {
      unread.add(id)
      // Older builds inferred ownership from missing information, even for timestamped answers.
      if (x.personReply === true) {
        replies.add(id)
        if (x.endedMidway === true) {
          endedMidway.add(id)
          if (x.endedRun === true) endedRuns.add(id)
        }
        if (typeof x.yourTurnAt === 'number' && Number.isFinite(x.yourTurnAt) && x.yourTurnAt > 0) yourTurnAt.set(id, x.yourTurnAt)
      } else if (x.unreadForAgent !== true) unknownRecipient.add(id)
      if (known) changed = true
    }
  }
  for (const id of [...sessions.keys()]) {
    if (seen.has(id)) continue
    sessions.delete(id)
    repliesMarked.delete(id)
    askedOnly.delete(id)
    unknownRecipient.delete(id)
    lastNotified.delete(id)
    lastActive.delete(id)
    limitEnded.delete(id)
    turnStopped.delete(id)
    delegated.forget(id)
    person.delete(id)
    cleared.delete(id)
    replies.delete(id)
    endedMidway.delete(id)
    endedRuns.delete(id)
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
  return {
    unread: [...unread], forAgent: [...unread].filter((id) => !replies.has(id) && !unknownRecipient.has(id)),
    personPending: delegated.pendingIds(), personReplies: [...replies], endedMidway: [...endedMidway].filter((id) => replies.has(id)), endedRuns: [...endedRuns], limitEnded: [...limitEnded], turnStopped: [...turnStopped], askedByAgent: delegated.kept(), personAt: Object.fromEntries([...person].map(([id, p]) => [id, p.at])), personIn: Object.fromEntries([...person].flatMap(([id, p]) => (p.in ? [[id, p.in]] : []))),
    lastActive: Object.fromEntries(lastActive), yourTurnAt: Object.fromEntries(yourTurnAt),
  }
}

/**
 * How a session's turn ended, kept for the next start: taken up again then, its host says that the
 * turn failed, not that the usage limit stopped it. At work again, it is over.
 *
 * A turn `cut` short (failed or interrupted) with nothing said of why was stopped by the person,
 * and stays so until the session does something else.
 */
export function endAsKept(sessionId: string, status: SessionStatus, end: TurnEnd | undefined, cut = false): TurnEnd | undefined {
  const stoppedBefore = turnStopped.has(sessionId)
  if (end || status !== 'waiting') turnStopped.delete(sessionId)
  else if (cut) turnStopped.add(sessionId)
  if (stoppedBefore !== turnStopped.has(sessionId)) hooks?.changed()
  if (end === 'failed' && limitEnded.has(sessionId)) return 'limit'
  const before = limitEnded.has(sessionId)
  if (end === 'limit') limitEnded.add(sessionId)
  else if (status === 'working' || status === 'exited') limitEnded.delete(sessionId)
  if (before !== limitEnded.has(sessionId)) hooks?.changed()
  return end ?? (turnStopped.has(sessionId) ? 'stopped' : undefined)
}

/** When the person's latest turn they have not looked at ended, if kept. */
export function turnEndedAt(sessionId: string): number | undefined {
  return yourTurnAt.get(sessionId)
}

/** A person changes a Codex chat's goal. One set, reworded or resumed puts it to work for them, with no prompt. */
export function goalChanged(sessionId: string, change: CodexGoalChange): void {
  if (change.kind !== 'pause' && change.kind !== 'clear') notePrompt(sessionId, 'composer')
}

/** A person typed or answered in its conversation: for what may be cleared alone, not for their turn. */
export function notePersonSpoke(id: string): void {
  const { seen: _, ...kept } = person.get(id) ?? {}
  person.set(id, { ...kept, at: Date.now(), typed: Date.now() })
  hooks?.changed()
}

/** Its conversation was cleared by the /clear typed at `typedAt`: what a person typed since then stands. */
export function noteCleared(id: string, typedAt: number, previous: string): void {
  // Only what a person did since: the new conversation may have been heard of first.
  const typed = person.get(id)?.typed ?? 0
  person.set(id, { at: typed >= typedAt ? typed : 0, left: previous })
  hooks?.changed()
}

/**
 * Another session's agent started it, so what it was first seen with is no person's words; what a
 * person has typed there since stands.
 */
export function noteStartedByAgent(id: string): void {
  const kept = person.get(id)
  if (kept && !kept.seen) return
  person.set(id, { at: 0, ...(kept?.in ? { in: kept.in } : {}) })
  hooks?.changed()
}

export const personSpokeAt = (id: string): number | undefined => person.get(id)?.at

/** Called on submission, never inferred from the words a vendor reports back. */
export function notePrompt(id: string, source: unknown): (() => void) | undefined {
  if (source === 'restart') hooks?.continued?.(id)
  messagesFrom.submitted(id, source as TurnSource | undefined)
  // Even if the agent then refuses it: taken as a person's words either way.
  if (PERSONS.has(source)) notePersonSpoke(id)
  const undo = delegated.submitted(id, source)
  if (!undo) return
  hooks?.changed()
  return () => { if (undo()) hooks?.changed() }
}

/** A phone sends one validated line to the live terminal or to one still held by the host. */
export function sendPhoneLine(id: string, text: string, terminal: { write(data: string): void } | undefined,
  writeFound: (id: string, data: string) => boolean): boolean {
  const data = text + '\r'
  if (terminal) terminal.write(data)
  else if (!writeFound(id, data)) return false
  notePrompt(id, 'phone')
  return true
}

// Batch nearby changes into one live-region update. Bound the wait from the first change
// so a steady stream of requests cannot keep postponing the announcement.
function queueAnnouncement(id: string, reason: SessionAnnouncement['reason']): void {
  if (!hooks?.announce) return
  pendingAnnouncements.set(id, reason)
  announcementTimer ??= setTimeout(() => {
    announcementTimer = undefined
    const changes: SessionAnnouncement[] = []
    for (const [sessionId, reason] of pendingAnnouncements) {
      const session = sessions.get(sessionId)
      if (!session || session.archived || session.draft || !unread.has(sessionId) || hooks?.looking(sessionId)) continue
      changes.push({ sessionId, title: session.title, reason })
    }
    pendingAnnouncements.clear()
    if (changes.length) hooks?.announce?.(changes)
  }, 300)
}

/**
 * `asks`: what it needs the person for, where the note says so: to trust its folder, before it starts.
 * `stopped`: a person or the app ended it, so that is no news.
 */
export function noteStatus(sessionId: string, before: SessionStatus, after: SessionStatus, asks?: 'trust', end?: TurnEnd, stopped = false): void {
  if (!hooks || (after === 'exited' && UNDER_WAY.includes(before) && hooks.leaving?.(sessionId))) return
  if (before !== after) pendingAnnouncements.delete(sessionId)
  // A question or a permission it asked was answered: a person was in its conversation.
  if (before === 'needs-approval' && after !== before && after !== 'exited') notePersonSpoke(sessionId)
  let changed = false
  const persons = delegated.pendingIds().includes(sessionId)
  if (after !== 'exited') {
    endedNow.delete(sessionId)
    // At work after all: only its machine had been lost, or it was started again. Opened again and idle, it is still to be read.
    if (UNDER_WAY.includes(after) && endedRuns.delete(sessionId) && letGoEnded(sessionId)) changed = true
    if (after === 'working') endedMidway.delete(sessionId)
  } else if (!stopped && UNDER_WAY.includes(before) && (persons || sessions.get(sessionId)?.task) && !hooks.looking(sessionId)) {
    endedNow.add(sessionId)
    if (!persons) endedRuns.add(sessionId)
    // From the last one, so each is waited for that long.
    clearTimeout(endedTimer)
    endedTimer = setTimeout(tellEndedMidway, ENDED_TOGETHER_MS)
  }
  // Answered, here or on a phone, and at work again. A reply from before it asked is still to be read.
  if (before === 'needs-approval' && ['working', 'background', 'running'].includes(after) && askedOnly.delete(sessionId) && unread.delete(sessionId)) changed = true
  // A host first reports what was already on screen. An idle prompt as the process opens
  // likewise says nothing about when the last reply arrived.
  const alreadyWaiting = after === 'waiting' && (before === 'not-started' || before === 'running')
  // Nor is what it still asks, as the app takes it up again, asked now.
  const alreadyAsking = after === 'needs-approval' && before === 'not-started' && !asks && lastActive.has(sessionId)
  if (ACTIVE.includes(after) && after !== before && !alreadyWaiting && !alreadyAsking) {
    lastActive.set(sessionId, Date.now())
    changed = true
  }
  // An earlier answer the person had replied to waits for them no more, though the reply was cut off.
  if (after === 'exited' && delegated.pendingIds().includes(sessionId) && replies.delete(sessionId)) yourTurnAt.delete(sessionId)
  const personal = delegated.finished(sessionId, before, after)
  // A final stop or failure can arrive while still in the background, without another working event.
  const reason = personal && (before === 'not-started' || before === 'background') ? 'finished' : attentionFrom(before, after)
  if (personal || after === 'exited') changed = true
  const session = sessions.get(sessionId)
  // The person's own stop is no news to them.
  const stoppedByThem = reason === 'finished' && end === 'stopped'
  if (reason && !stoppedByThem && session && !session.draft && !session.archived && !hooks.looking(sessionId)) {
    // Preserve an earlier unread personal reply through later requests, including approvals.
    if (!unread.has(sessionId) || personal) changed = true
    if (reason === 'finished') {
      askedOnly.delete(sessionId)
      markedAnew(sessionId)
    } else if (!unread.has(sessionId)) askedOnly.add(sessionId)
    unread.add(sessionId)
    if (reason === 'finished' && unknownRecipient.delete(sessionId)) changed = true
    if (personal) {
      replies.add(sessionId)
      endedMidway.delete(sessionId)
    }
    if (personal && TIMED.includes(session.vendor)) {
      yourTurnAt.set(sessionId, Date.now())
      changed = true
    }
    // Its end is news for the agents; what it asks of the person is not.
    if (personal || reason === 'needs-you') {
      // A newly attached session can report a request that was already there.
      if (before !== 'not-started' && session.vendor !== 'shell') queueAnnouncement(sessionId, reason)
      notifyOf(sessionId, session, reason, asks, end)
    }
  }
  if (changed) hooks.changed()
}

/** Takes back that a run ended in the middle of its turn; whether that was still to be read. */
function letGoEnded(id: string): boolean {
  if (!endedMidway.delete(id)) return false
  replies.delete(id)
  yourTurnAt.delete(id)
  return unread.delete(id)
}

/** The agents that ended in the middle of a turn: each waits for the person as a finished turn does, and all are said in one note. */
function tellEndedMidway(): void {
  endedTimer = undefined
  const ended = [...endedNow]
  endedNow.clear()
  if (!hooks || hooks.leaving?.()) return
  const told: { id: string; session: SessionFacts }[] = []
  /** Tasks with an earlier run like that still to be read: the later one takes its place, and is not said again. */
  const saidBefore = new Set<string>()
  for (const id of ended) {
    const session = sessions.get(id)
    if (!session || session.archived || session.draft || session.vendor === 'shell' || hooks.looking(id)) continue
    if (endedRuns.has(id)) for (const before of endedRuns) {
      if (before === id || sessions.get(before)?.task !== session.task) continue
      endedRuns.delete(before)
      if (letGoEnded(before)) saidBefore.add(session.task!)
    }
    unread.add(id)
    markedAnew(id)
    askedOnly.delete(id)
    unknownRecipient.delete(id)
    replies.add(id)
    endedMidway.add(id)
    if (TIMED.includes(session.vendor)) yourTurnAt.set(id, Date.now())
    queueAnnouncement(id, 'stopped')
    told.push({ id, session })
  }
  if (!told.length) return
  hooks.changed()
  const delivery = notificationDelivery(settings, 'finished')
  const heard = told.filter(({ id, session }) => !(endedRuns.has(id) && saidBefore.has(session.task!)) && !projectMuted(settings, session, process.platform, knownPlace))
  const first = heard[0]
  if (delivery === 'unread' || !first) return
  for (const { id } of heard) lastNotified.set(id, Date.now())
  const ja = hooks.language() === 'ja'
  const agent = vendorById(first.session.vendor).label
  const folder = basename(first.session.cwd) || first.session.cwd
  const note = heard.length === 1
    ? { sessionId: first.id, title: `${first.session.title} - ${ja ? `${agent} が途中で終了しました` : `${agent} stopped before finishing`}`, body: ja ? `${folder} で` : `In ${folder}` }
    : { sessionId: first.id, title: ja ? `${heard.length} 件のセッションが途中で終了しました` : `${heard.length} sessions stopped before finishing`, body: heard.map(({ session }) => session.title).join(ja ? '、' : ', ') }
  hooks.push?.({ ...note, done: true })
  if (delivery === 'sound') hooks.sound()
  else hooks.notify(note)
}

let hostTimer: ReturnType<typeof setTimeout> | undefined
/**
 * How long after the host went that is told. A computer that shuts down or signs out may end the host
 * first, and the app some seconds later without a word (folded to its icon, it has no window to be
 * told by): it is gone by then. Tests give another time.
 */
const HOST_NOTE_MS = Number(process.env.OYAKATA_TEST_HOST_NOTE_MS) || 30_000
/** How often it is looked at whether the person came back to the app till then. */
const HOST_NOTE_LOOK_MS = 1000
/** How much of the sessions' names the note about a host that stopped holds. */
const HOST_NOTE_NAMES = 200

/**
 * The session host went by itself, and sessions with it: said in one note, and not of each. After a
 * while (see HOST_NOTE_MS), of those that wait still; not to someone who looked at the app meanwhile,
 * where a line says it (see hostStopped.ts). While the system is about to end it waits on: that can
 * be called off. `waiting`: those that have not been started since.
 */
export function notifyHostStopped(waiting: () => readonly string[]): void {
  for (const id of waiting()) {
    endedNow.delete(id)
    endedRuns.delete(id)
  }
  clearTimeout(hostTimer)
  let left = HOST_NOTE_MS
  const look = (): void => {
    if (!hooks || hooks.inApp?.()) return
    if (left <= 0) {
      if (!hooks.leaving?.()) return tellHostStopped(waiting())
      left = HOST_NOTE_MS
    }
    const ms = Math.min(left, HOST_NOTE_LOOK_MS)
    left -= ms
    hostTimer = setTimeout(look, ms)
  }
  look()
}

function tellHostStopped(ids: readonly string[]): void {
  if (!hooks) return
  const delivery = notificationDelivery(settings, 'finished')
  const heard = ids.flatMap((id) => {
    const session = sessions.get(id)
    return session && !session.archived && !session.draft && !projectMuted(settings, session, process.platform, knownPlace) ? [{ id, title: session.title, vendor: session.vendor }] : []
  })
  if (delivery === 'unread' || !heard.length) return
  const ja = hooks.language() === 'ja'
  const names = heard.map(({ title }) => title).join(ja ? '、' : ', ')
  const note = {
    // Opened from it, on a phone too: one that can be written to there.
    sessionId: (heard.find(({ vendor }) => vendor !== 'shell') ?? heard[0]!).id,
    title: ja ? `${heard.length} 件のセッションが止まりました` : heard.length === 1 ? '1 session stopped' : `${heard.length} sessions stopped`,
    body: names.length > HOST_NOTE_NAMES ? `${names.slice(0, HOST_NOTE_NAMES)}…` : names,
  }
  hooks.push?.(note)
  if (delivery === 'sound') hooks.sound()
  else hooks.notify(note)
}

/** They run again, or the person closed the line: nothing is left to say. */
export function dropHostNote(): void {
  clearTimeout(hostTimer)
}

function notifyOf(sessionId: string, session: SessionFacts, reason: Attention, asks?: 'trust', end?: TurnEnd): void {
  const delivery = notificationDelivery(settings, reason)
  if (!hooks || delivery === 'unread' || projectMuted(settings, session, process.platform, knownPlace)) return
  const now = Date.now()
  if (now - (lastNotified.get(sessionId) ?? 0) < NOTIFY_AGAIN_AFTER_MS) return
  lastNotified.set(sessionId, now)
  const ja = hooks.language() === 'ja'
  const agent = vendorById(session.vendor).label
  const what = reason === 'finished' && end === 'limit' ? (ja ? `${agent} が上限で停止しました` : `${agent} reached its limit`)
    : reason === 'finished' && end === 'failed' ? (ja ? `${agent} が失敗しました` : `${agent} failed`)
    : reason === 'finished' ? (ja ? `${agent} が終わりました` : `${agent} finished`) : ja ? `${agent} が返事を待っています` : `${agent} needs you`
  const folder = basename(session.cwd) || session.cwd
  const note = asks === 'trust' && reason === 'needs-you'
    // The whole path, as the question names it: which folder it is decides the answer.
    ? { sessionId, title: `${session.title} - ${ja ? 'フォルダーの信頼を待っています' : 'Waiting for you to trust the folder'}`, body: folderToTrust(session) }
    : { sessionId, title: `${session.title} - ${what}`, body: ja ? `${folder} で` : `In ${folder}` }
  // The phones that asked are told too, whichever way the computer says it.
  hooks.push?.(reason === 'finished' ? { ...note, done: true } : note)
  if (delivery === 'sound') hooks.sound()
  else hooks.notify(reason === 'needs-you' ? { ...note, request: true } : note)
}

/** The id a notification about an item's question carries in place of a session's: clicked, it opens Your turn. */
export const itemNoteId = (n: number): string => `item:${n}`

/**
 * An item asks the person something: the computer says so the way it does for a session that needs
 * them (the same setting, sound and muted projects), unless Your turn is in front, showing it. The
 * phones are told by mobilePushItem. Clicked, it opens Your turn.
 */
export function notifyItemAsk(note: { n: number; title: string; question: string; askedBy?: string }): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  if (!hooks || delivery === 'unread' || hooks.turnShown?.()) return
  const asking = note.askedBy ? sessions.get(note.askedBy) : undefined
  if (asking && projectMuted(settings, asking, process.platform, knownPlace)) return
  const ja = hooks.language() === 'ja'
  if (delivery === 'sound') hooks.sound()
  else hooks.notify({ sessionId: itemNoteId(note.n), title: `${note.title} - ${ja ? '質問があります' : 'asks you'}`, body: note.question, request: true })
}

/** The id the notification about scheduled tasks that did not run carries: clicked, it opens the scheduled tasks. */
export const MISSED_TASKS_NOTE = 'scheduled:missed'

/**
 * Scheduled tasks came due while the app was not running or the computer slept, and were not caught up
 * with: the computer says so once for all of them, the way it does for a session that needs the person.
 */
export function notifyMissedTasks(tasks: readonly { name: string; cwd: string }[]): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  const told = tasks.filter((task) => !projectMuted(settings, task, process.platform, knownPlace))
  if (!hooks || delivery === 'unread' || !told.length) return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  hooks.notify({
    sessionId: MISSED_TASKS_NOTE,
    title: told.length === 1
      ? `${told[0]!.name} - ${ja ? '実行されませんでした' : 'did not run'}`
      : ja ? `${told.length} 件のスケジュールが実行されませんでした` : `${told.length} scheduled tasks did not run`,
    body: ja ? 'Oyakata が止まっていたか、コンピューターがスリープしていました' : 'Oyakata was not running, or the computer slept',
  })
}

/** The id the notification about an update that waits carries: clicked, the window opens, its top bar offering the update. */
export const UPDATE_NOTE = 'update:ready'

/** An update has waited for days with no window open to say so: the computer says it, once (see updateAlone.ts). */
export function notifyUpdateWaits(version: string): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  if (!hooks || delivery === 'unread') return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  hooks.notify({ sessionId: UPDATE_NOTE, title: ja ? '更新の準備ができました' : 'An update is ready', body: `Oyakata ${version}` })
}

/** The id the notification about one scheduled task carries: clicked, it opens that task. */
export const taskNoteId = (taskId: string): string => `scheduled:task:${taskId}`

/** A scheduled task came due, and the machine its folder is on could not be reached: its run waits for it. */
export function notifyTaskApart(task: { id: string; name: string; cwd: string }, dueAt: number): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  const machine = parsePlace(task.cwd)?.machine?.name
  if (!hooks || !machine || delivery === 'unread' || projectMuted(settings, task, process.platform, knownPlace)) return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  const time = new Date(dueAt).toLocaleTimeString(ja ? 'ja-JP' : 'en-US', { hour: 'numeric', minute: '2-digit' })
  hooks.notify({
    sessionId: taskNoteId(task.id),
    title: `${task.name} - ${ja ? `${machine} に接続できません` : `could not connect to ${machine}`}`,
    body: ja ? `${time} の実行は、つながりしだい始めます` : `Its ${time} run starts once ${machine} is connected`,
  })
}

/** Its run waited for the machine until it was too late to start it: what was said of it as it began to wait is not so any more. */
export function notifyTaskExpired(task: { id: string; name: string; cwd: string }): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  const machine = parsePlace(task.cwd)?.machine?.name
  if (!hooks || !machine || delivery === 'unread' || projectMuted(settings, task, process.platform, knownPlace)) return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  hooks.notify({
    sessionId: taskNoteId(task.id),
    title: `${task.name} - ${ja ? '実行されませんでした' : 'did not run'}`,
    body: ja ? `${machine} に接続できませんでした` : `Could not connect to ${machine}`,
  })
}

/** A scheduled task on another machine was not started, as its folder there is not trusted now: the person may have taken that back, or another machine has the name. */
export function notifyTaskUntrusted(task: { id: string; name: string; cwd: string }): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  const machine = parsePlace(task.cwd)?.machine?.name
  if (!hooks || !machine || delivery === 'unread' || projectMuted(settings, task, process.platform, knownPlace)) return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  hooks.notify({
    sessionId: taskNoteId(task.id),
    title: `${task.name} - ${ja ? '実行されませんでした' : 'did not run'}`,
    body: ja ? `${machine} のフォルダーを信頼するか、確認が必要です。スケジュールを保存すると確認できます` : `Its folder on ${machine} is not trusted now. Save the task to be asked whether to trust the folder`,
  })
}

/**
 * A scheduled task's prompt still waits for the session it goes on in: said as a task that did not
 * run is, since nothing else shows it to someone away from the computer. Clicked, it opens that session.
 */
export function notifyTaskWaits(task: { name: string; sessionId: string; draft: boolean }): void {
  const delivery = notificationDelivery(settings, 'needs-you')
  const session = sessions.get(task.sessionId)
  if (!hooks || delivery === 'unread' || !session || session.archived || projectMuted(settings, session, process.platform, knownPlace)) return
  if (delivery === 'sound') return hooks.sound()
  const ja = hooks.language() === 'ja'
  hooks.notify({
    sessionId: task.sessionId,
    title: `${task.name} - ${ja ? '送信を待っています' : 'waiting to be sent'}`,
    body: task.draft
      ? ja ? '入力欄に書きかけの文があります' : 'There is unsent text in the input box'
      : ja ? 'セッションの手が空くと送信されます' : 'It is sent once the session is free',
  })
}

const markedAnew = (id: string): void => void repliesMarked.set(id, replyShown(id) + 1)

/** Which reply of a session "Your turn" shows as the person answers it (see replyRead). */
export function replyShown(sessionId: string): number {
  return repliesMarked.get(sessionId) ?? 0
}

/** The person answered the reply `shown` in "Your turn": it is read. One that came as the answer went is not. */
export function replyRead(sessionId: string, shown: number): void {
  if (replyShown(sessionId) === shown) setUnread(sessionId, false)
}

/** A new session can be unread for its caller. Marked by hand, it belongs to the person. */
export function setUnread(sessionId: string, on: boolean, agentStart = false): void {
  const session = sessions.get(sessionId)
  if (on && session?.archived) return
  if (on ? unread.has(sessionId) && !unknownRecipient.has(sessionId) && (agentStart || replies.has(sessionId)) : !unread.has(sessionId)) return
  askedOnly.delete(sessionId)
  unknownRecipient.delete(sessionId)
  replies.delete(sessionId)
  endedMidway.delete(sessionId)
  yourTurnAt.delete(sessionId)
  if (on) {
    unread.add(sessionId)
    markedAnew(sessionId)
    if (!agentStart) replies.add(sessionId)
    // Pin the same answer and position turnSince would show now. Marking it is not activity.
    if (!agentStart && session && TIMED.includes(session.vendor)) yourTurnAt.set(sessionId, lastActive.get(sessionId) ?? session.createdAt)
  } else unread.delete(sessionId)
  hooks?.changed()
}

/**
 * A session is back from "Show more" at its time: bold, and in "Your turn", as one the person
 * marked unread themselves, unless it is in front of them now.
 */
export function markReturned(sessionId: string): void {
  if (!hooks?.looking(sessionId)) setUnread(sessionId, true)
}

/** Mark all sessions read together, without changing their statuses. */
export function clearUnread(): void {
  if (!unread.size) return
  unread.clear()
  askedOnly.clear()
  unknownRecipient.clear()
  replies.clear()
  endedMidway.clear()
  yourTurnAt.clear()
  hooks?.changed()
}

/** The person can see these sessions now: they are read. */
export function seen(sessionIds: readonly string[]): void {
  let changed = false
  for (const id of sessionIds) {
    askedOnly.delete(id)
    unknownRecipient.delete(id)
    replies.delete(id)
    endedNow.delete(id)
    endedMidway.delete(id)
    yourTurnAt.delete(id)
    if (unread.delete(id)) changed = true
  }
  if (changed) hooks?.changed()
}

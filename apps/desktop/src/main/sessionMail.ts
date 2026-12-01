// `oyakata session list`, `send` and `read`, answered here (see sessionSend.ts in @oyakata/core;
// reading is sessionRead.ts). A message is typed into the other session's agent, through the window that
// draws its terminal (one made again, unseen, if the window was folded), only while that agent is
// at rest. Until then it is held here, in order, one session's after another's: a message held is
// typed once the agent's turn ends, and the next once the turn that one started has ended too.
// Held messages live while the app runs; one whose receiver stops first is not delivered, and its
// sender is told so the same way.

import {
  atRest,
  findSession,
  promptsAreTold,
  sessionListText,
  sessionMailLostText,
  sessionMailText,
  sessionReadRefusal,
  sessionReportOf,
  sessionReportText,
  sessionSendPermission,
  sessionSendRateRefusal,
  sessionSendRefusal,
  sessionWatchRefusal,
  sessionWatchStoppedText,
  type AppState,
  type CliReply,
  type Session,
  type SessionListRequest,
  type SessionReadRequest,
  type SessionWatchRequest,
  type SessionSendRequest,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import { lastAnswer, readSession } from './sessionRead'

export interface MailParts {
  /** The app's state, as the main process keeps it. */
  state(): AppState | null
  /** A session's status where it runs; undefined when it is not running. */
  status(sessionId: string): SessionStatus | undefined
  /** Whether the session's agent has ended, its shell left open (see AGENT_ENDED_MARK). */
  agentEnded(sessionId: string): boolean
  /** Types a message into a session's agent and sends it, if it is at rest at its prompt now. */
  type(sessionId: string, text: string): Promise<boolean>
  /** The session is at work for another agent from here (see core's DelegatedTurns). */
  delegated(sessionId: string, plain?: number): void
}

interface Held {
  /** The session it came from; unset for the app's own word (a message that could not be delivered). */
  from?: { id: string; title: string }
  text: string
  /** Another agent's words, or word of what an agent asked for: the turn they start is for it. Not a shell's (a person's). */
  forAgent: boolean
  /** Called once it is typed in. */
  typed?: () => void
}

/** How long to wait before trying again, when the agent was at rest but could not take it yet (someone typing there, its screen still drawing). */
const AGAIN_MS = 2000
/** How long the command waits for its message to be typed into an agent at rest, before it answers that it is held. */
const ANSWER_WITHIN_MS = 7000
/** How long after a message is typed the agent has to start on it (its status leaves rest) before the next may follow. */
const TURN_START_MS = 20_000

let parts: MailParts | null = null
const held = new Map<string, Held[]>()
/** Sessions being typed into now. */
const typing = new Set<string>()
/** Sessions just typed into, until the turn that started ends (`left`: their status has left rest since). */
const started = new Map<string, { at: number; left: boolean }>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** The messages sent lately, for the limit on how many. */
const recent: { at: number; by: string }[] = []
/** Sessions started with `oyakata session new --report`, and the session each reports to (while the app runs). */
const reports = new Map<string, string>()
/** Each session's status before its latest change, for what it reports. */
const lastStatus = new Map<string, SessionStatus>()

/** Sessions watched (`oyakata session watch`), and those watching each: told once, then let go. */
const watches = new Map<string, Set<string>>()

/**
 * A session `oyakata session new` started: one started with --report reports to the one that started
 * it, and one an agent gave a first message is at work for it.
 */
export function sessionStarted(startedId: string, callerId: string, request: { agent: VendorId; report?: true; message?: string; callerEnded?: true }): void {
  if (request.report) reports.set(startedId, callerId)
  const caller = parts?.state()?.sessions.find((s) => s.id === callerId)
  if (!request.message || request.callerEnded || !caller || caller.vendor === 'shell') return
  // Its first message is typed as it is given, so it reads as a person's: one prompt of the agent's.
  if (promptsAreTold({ vendor: request.agent })) parts?.delegated(startedId, 1)
}

/** How many sessions each session watches now. */
function watching(): Map<string, number> {
  const counts = new Map<string, number>()
  for (const watchers of watches.values()) for (const w of watchers) counts.set(w, (counts.get(w) ?? 0) + 1)
  return counts
}

export function startSessionMail(p: MailParts): void {
  parts = p
}

/** `oyakata session list`, run in `callerId`. */
function listSessions(callerId: string): CliReply {
  const state = parts?.state()
  if (!state) return { ok: false, message: 'oyakata: the app is still loading' }
  return { ok: true, message: sessionListText(state, callerId, (id) => parts?.status(id)) }
}

/** Answers `oyakata session list`, `send` (with its message read already) and `read`. */
export async function sessionsCommand(callerId: string, request: SessionListRequest | SessionReadRequest | SessionWatchRequest | (SessionSendRequest & { message: string })): Promise<CliReply> {
  if (request.kind === 'session-list') return listSessions(callerId)
  const p = parts
  const state = p?.state()
  if (!p || !state) return { ok: false, message: 'oyakata: the app is still loading' }
  if (request.kind === 'session-read') {
    const found = findSession(state, request.name)
    if ('error' in found) return { ok: false, message: found.error }
    const refusal = sessionReadRefusal(found.session)
    return refusal ? { ok: false, message: refusal } : readSession(found.session, p.status(found.session.id), request.last)
  }
  if (request.kind === 'session-watch') {
    const watcher = state.sessions.find((s) => s.id === callerId)
    if (!watcher) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    const found = findSession(state, request.name)
    if ('error' in found) return { ok: false, message: found.error }
    const target = found.session
    const refusal = sessionWatchRefusal(watcher, target, p.status(target.id), p.agentEnded(target.id), watching())
    if (refusal) return { ok: false, message: refusal }
    watches.set(target.id, (watches.get(target.id) ?? new Set()).add(callerId))
    return { ok: true, message: `Watching "${target.title}": this session is told the next time it finishes its turn or waits for a person` }
  }
  const caller = state.sessions.find((s) => s.id === callerId)
  if (!caller) return { ok: false, message: 'oyakata: this session is no longer in the app' }
  const found = findSession(state, request.to)
  if ('error' in found) return { ok: false, message: found.error }
  const target = found.session
  const refusal =
    sessionSendRefusal(caller, target, p.status(target.id), p.agentEnded(target.id)) ??
    sessionSendPermission(caller, target, p.agentEnded(callerId) || p.status(callerId) === 'exited') ??
    sessionSendRateRefusal(recent, callerId, Date.now())
  if (refusal) return { ok: false, message: refusal }
  const at = Date.now()
  recent.splice(0, recent.length, ...recent.filter((r) => at - r.at < 60_000), { at, by: callerId })
  const queue = held.get(target.id) ?? []
  const ahead = queue.length
  let typed = false
  let answer: () => void = () => {}
  const typedSoon = new Promise<void>((resolve) => (answer = resolve))
  const forAgent = caller.vendor !== 'shell' && !p.agentEnded(callerId)
  queue.push({ from: { id: caller.id, title: caller.title }, text: sessionMailText(caller, request.message), forAgent, typed: () => ((typed = true), answer()) })
  held.set(target.id, queue)
  // To an agent at rest it is typed at once, or after a moment (its screen still drawing, say):
  // waited for a while, so the answer says what happened.
  void deliver(target.id)
  if (ahead === 0 && atRest(p.status(target.id)) && !started.has(target.id)) {
    await Promise.race([typedSoon, new Promise((resolve) => setTimeout(resolve, ANSWER_WITHIN_MS))])
  }
  if (typed) return { ok: true, message: `Sent to "${target.title}"` }
  const why = ahead ? `after ${ahead} message${ahead === 1 ? '' : 's'} before it` : waitingFor(p.status(target.id), started.has(target.id))
  return { ok: true, message: `Held for "${target.title}": typed in ${why} (held messages are lost if the app quits)` }
}

function waitingFor(status: SessionStatus | undefined, justTyped: boolean): string {
  if (status === 'working') return 'once its turn is over'
  if (status === 'needs-approval') return 'once its question is answered and its turn is over'
  if (justTyped) return 'once it has taken the message typed in before'
  return 'once it is ready'
}

/**
 * Types the first message held for a session, if it may be now; whether it was typed. Looked at
 * again when its status changes, and a moment later when it was at rest but could not take it.
 */
async function deliver(sessionId: string): Promise<boolean> {
  const p = parts
  const queue = held.get(sessionId)
  if (!p || !queue?.length || typing.has(sessionId)) return false
  const status = p.status(sessionId)
  if (status === undefined || status === 'not-started' || status === 'exited' || p.agentEnded(sessionId)) {
    lost(sessionId)
    return false
  }
  if (!atRest(status)) return false
  const last = started.get(sessionId)
  if (last && !last.left) {
    const wait = TURN_START_MS - (Date.now() - last.at)
    if (wait > 0) {
      later(sessionId, wait)
      return false
    }
  }
  started.delete(sessionId)
  typing.add(sessionId)
  const next = queue[0]!
  const typed = await p.type(sessionId, next.text).catch(() => false)
  typing.delete(sessionId)
  if (typed) {
    queue.shift()
    if (!queue.length) held.delete(sessionId)
    started.set(sessionId, { at: Date.now(), left: false })
    const receiver = p.state()?.sessions.find((s) => s.id === sessionId)
    if (next.forAgent && receiver && promptsAreTold(receiver)) p.delegated(sessionId)
    next.typed?.()
  }
  if (held.has(sessionId)) later(sessionId, typed ? TURN_START_MS : AGAIN_MS)
  return typed
}

function later(sessionId: string, ms: number): void {
  clearTimeout(timers.get(sessionId))
  timers.set(
    sessionId,
    setTimeout(() => {
      timers.delete(sessionId)
      void deliver(sessionId)
    }, ms),
  )
}

/** A session's status changed where it runs: a message held for it may go now, and it may have something to report. */
export function mailStatusChanged(sessionId: string, status: SessionStatus): void {
  const before = lastStatus.get(sessionId)
  lastStatus.set(sessionId, status)
  const last = started.get(sessionId)
  if (last && !atRest(status)) last.left = true
  if (status === 'exited') started.delete(sessionId)
  if (held.has(sessionId)) void deliver(sessionId)
  const to = reports.get(sessionId)
  const watchers = watches.get(sessionId)
  const what = to || watchers ? sessionReportOf(before, status) : null
  if (!what) return
  if (to) void report(sessionId, to, what, 'started')
  // Each watcher once, then let go; one told already as its starter is not told twice.
  watches.delete(sessionId)
  for (const w of watchers ?? []) if (w !== to) void report(sessionId, w, what, 'watched')
}

/** Tells a session that started another (with --report), or watches it, that it finished a turn, with its answer, or waits for a person. */
async function report(sessionId: string, to: string, what: 'finished' | 'needs-you', how: 'started' | 'watched'): Promise<void> {
  const state = parts?.state()
  const session = state?.sessions.find((s) => s.id === sessionId)
  if (!session) return
  const answer = what === 'finished' ? await lastAnswer(session) : undefined
  tell(to, sessionReportText(session, what, answer, how))
}

/** Types the app's own word into a session, held as a message is: only to an agent still running (in a shell, it would run as a command). */
function tell(to: string, text: string): void {
  const receiver = parts?.state()?.sessions.find((s) => s.id === to)
  const status = parts?.status(to)
  if (!receiver || receiver.vendor === 'shell') return
  if (status === undefined || status === 'exited' || parts?.agentEnded(to)) return
  held.set(to, [...(held.get(to) ?? []), { text, forAgent: true }])
  void deliver(to)
}

/** A session stopped (its process ended, or it was removed): what was held for it is not delivered. */
export function mailSessionStopped(sessionId: string): void {
  started.delete(sessionId)
  lastStatus.delete(sessionId)
  // It will not finish a turn now: its watchers are told so and let go, and what it watched is let go.
  const watchers = watches.get(sessionId)
  watches.delete(sessionId)
  for (const [target, those] of watches) if (those.delete(sessionId) && !those.size) watches.delete(target)
  const stopped = parts?.state()?.sessions.find((s) => s.id === sessionId)
  if (stopped) for (const w of watchers ?? []) tell(w, sessionWatchStoppedText(stopped))
  if (held.has(sessionId) && !typing.has(sessionId)) lost(sessionId)
}

/** Drops what was held for a session that stopped, and tells each sender, the same way. */
function lost(sessionId: string): void {
  const queue = held.get(sessionId) ?? []
  held.delete(sessionId)
  clearTimeout(timers.get(sessionId))
  timers.delete(sessionId)
  const state = parts?.state()
  const target: Pick<Session, 'title'> = state?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  const told = new Set<string>()
  for (const message of queue) {
    const from = message.from
    if (!from || told.has(from.id) || from.id === sessionId) continue
    told.add(from.id)
    tell(from.id, sessionMailLostText(target))
  }
}

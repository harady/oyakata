// `oyakata session list`, `send` and `read`, answered here (see sessionSend.ts in @oyakata/core;
// reading is sessionRead.ts). A message is typed into the other session's agent, through the window that
// draws its terminal (one made again, unseen, if the window was folded), only while that agent is
// at rest. Until then it is held here, in order, one session's after another's: a message held is
// typed once the agent's turn ends, and the next once the turn that one started has ended too.
// One whose receiver stops first is not delivered, and its sender is told so the same way.
//
// What is held is kept in a file in the app's data folder as it changes (see heldMail.ts in
// @oyakata/core), and left as it is when the app goes: a restart (an update, say) does not lose it.
// Read back once the app knows which sessions the session host runs still, it is typed in as
// before. One for a session not running again yet (the app quit, stopping it) waits for it to
// start; one sent over an hour before is dropped, and its sender told.

import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  atRest,
  findSession,
  isPersonsPrompt,
  KEPT_MAIL_MAX_AGE_MS,
  keptMailFile,
  promptsAreTold,
  readKeptMail,
  sessionListText,
  sessionMailLostText,
  sessionMailText,
  sessionMailTooOldText,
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
  type KeptMail,
  type Session,
  type SessionListRequest,
  type SessionReadRequest,
  type SessionWatchRequest,
  type SessionSendRequest,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import { renameInTime, renameSyncInTime } from './fileInPlace'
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
  /** When it was sent (milliseconds since 1970). */
  at: number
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

/** The file what is held is kept in; null until the app says (see startSessionMail). */
let keptIn: string | null = null
/** Reading back what was held when the app last went has begun, and is done (see restoreHeldMail): till then nothing is written or typed in. */
let restored = false
let ready = false
/**
 * The file has been read back (or there was none): only then is it written over. One that could
 * not be read is tried again (see readLater), and meanwhile left as it is.
 */
let fileRead = false
let readAgain: ReturnType<typeof setTimeout> | undefined
/** The files beside the file that were taken in (see readAllKept), to go once it is written; and whether this run wrote its own. */
let takenSides: string[] = []
let sideWritten = false
/** The app is going: what is held stays as it is in its file, for the next start. */
let going = false
/** A write of the file is on its way, and whether what is held has changed since it began. */
let writing = false
let changed = false
/**
 * Sessions not running when what was held for them (or a word for them) was read back: it waits for
 * them to start, rather than counting as lost, until it is too old (see expireLater).
 */
const waitsForStart = new Set<string>()
let expiry: ReturnType<typeof setTimeout> | undefined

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

/** `file`: the file in the app's data folder what is held is kept in. */
export function startSessionMail(p: MailParts, file: string): void {
  parts = p
  keptIn = file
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
  queue.push({ from: { id: caller.id, title: caller.title }, text: sessionMailText(caller, request.message), at, typed: () => ((typed = true), answer()) })
  held.set(target.id, queue)
  keep()
  // To an agent at rest it is typed at once, or after a moment (its screen still drawing, say):
  // waited for a while, so the answer says what happened.
  void deliver(target.id)
  if (ahead === 0 && atRest(p.status(target.id)) && !started.has(target.id)) {
    await Promise.race([typedSoon, new Promise((resolve) => setTimeout(resolve, ANSWER_WITHIN_MS))])
  }
  if (typed) return { ok: true, message: `Sent to "${target.title}"` }
  const why = ahead ? `after ${ahead} message${ahead === 1 ? '' : 's'} before it` : waitingFor(p.status(target.id), started.has(target.id))
  return { ok: true, message: `Held for "${target.title}": typed in ${why}` }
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
  // Not before what was held when the app last went has been read back: that goes first.
  if (!p || !queue?.length || typing.has(sessionId) || going || !ready) return false
  const status = p.status(sessionId)
  // Held across a restart for one not running again yet: it waits for it to start.
  if (waitsForStart.has(sessionId) && (status === undefined || status === 'not-started')) return false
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
    // Taken from what is held as it is now (a word told meanwhile makes it anew), not as it was.
    const rest = (held.get(sessionId) ?? []).filter((m) => m !== next)
    if (rest.length) held.set(sessionId, rest)
    else held.delete(sessionId)
    keep()
    started.set(sessionId, { at: Date.now(), left: false })
    const receiver = p.state()?.sessions.find((s) => s.id === sessionId)
    // Another agent's words, or word of what an agent asked for: the turn they start is for it.
    // (A shell's message reads as a person's.)
    if (receiver && promptsAreTold(receiver) && !isPersonsPrompt(next.text)) p.delegated(sessionId)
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
  // Running again (or ended at once): what waited for it goes as usual.
  if (status !== 'not-started' && waitsForStart.delete(sessionId)) expireLater()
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
  if (!receiver || receiver.vendor === 'shell' || going) return
  if (!waitsForStart.has(to) && (status === undefined || status === 'exited' || parts?.agentEnded(to))) return
  held.set(to, [...(held.get(to) ?? []), { text, at: Date.now() }])
  keep()
  void deliver(to)
}

/** A session stopped (its process ended, or it was removed): what was held for it is not delivered. */
export function mailSessionStopped(sessionId: string): void {
  // The app going stops them all (the session host left running, or ended): nothing is lost by it.
  if (going) return
  started.delete(sessionId)
  lastStatus.delete(sessionId)
  waitsForStart.delete(sessionId)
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
  if (going) return
  const queue = held.get(sessionId) ?? []
  held.delete(sessionId)
  keep()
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

/** What is held, as kept in its file. */
function keptNow(): KeptMail[] {
  return [...held].flatMap(([to, queue]) => queue.map((m) => ({ to, ...(m.from ? { from: m.from } : {}), text: m.text, at: m.at })))
}

/** When this run of the app started, which names its own file beside the file (see sideFileOf). */
const startedAt = Date.now()

/**
 * Where what is held goes while the file cannot be read (it is never written over then): a file
 * of this run's own beside it, taken in with the file at the next start (see readAllKept).
 */
function sideFileOf(file: string): string {
  return `${file}.more-${startedAt}.json`
}

/**
 * What is held changed: written to its file (once more after a write on its way, if it changed
 * meanwhile). Not before what the file held has been read back (see restoreHeldMail): written
 * then; while the file cannot be read, to this run's own file beside it.
 */
function keep(): void {
  if (!keptIn || going) return
  changed = true
  if (ready && !writing) void writeKept(keptIn)
}

async function writeKept(file: string): Promise<void> {
  writing = true
  try {
    while (changed && !going) {
      changed = false
      const main = fileRead
      const to = main ? file : sideFileOf(file)
      const part = `${to}.part`
      try {
        await writeFile(part, keptMailFile(keptNow()), 'utf8')
        // The one written as the app goes is the last (see keepMailForNextStart).
        if (going) return void (await unlink(part).catch(() => {}))
        await renameInTime(part, to, () => !going)
        if (main) await removeSides(file)
        else sideWritten = true
      } catch (err) {
        // Not written: written with the next change, or as the app goes.
        changed = true
        console.warn('Oyakata could not keep the held messages:', err)
        break
      }
    }
  } finally {
    writing = false
  }
}

/** What is held is in its file: the files beside it that were taken in, and this run's own, go. */
async function removeSides(file: string): Promise<void> {
  const sides = [...takenSides, ...(sideWritten ? [sideFileOf(file)] : [])]
  takenSides = []
  sideWritten = false
  // One left (held open a moment) is read again at the next start; the same message is taken once.
  for (const side of sides) await unlink(side).catch(() => {})
}

/** As removeSides, at once (as the app goes). */
function removeSidesNow(file: string): void {
  for (const side of [...takenSides, ...(sideWritten ? [sideFileOf(file)] : [])]) {
    try {
      unlinkSync(side)
    } catch {
      // Read again at the next start; the same message is taken once.
    }
  }
  takenSides = []
  sideWritten = false
}

/** Writes messages to a file at once (as the app goes): under another name, then put in its place. */
function writeNow(file: string, messages: readonly KeptMail[]): void {
  const part = `${file}.last`
  writeFileSync(part, keptMailFile(messages), 'utf8')
  renameSyncInTime(part, file)
}

/** How long to wait before each try again to read a file that could not be read (held open a moment by a virus scanner, say). */
const READ_TRIES_MS = [500, 1000, 2000, 4000, 8000]
/** How often it is tried again after that, while the app runs. */
const READ_AGAIN_MS = 15_000

/**
 * The file read: what it holds (null: there is none, or it made no sense and was put aside, as
 * the file's name with `.unreadable` added), or why it could not be read. One not read is never written over.
 */
async function readKept(file: string): Promise<{ data: unknown } | { failed: unknown }> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? { data: null } : { failed: err }
  }
  try {
    return { data: JSON.parse(text) }
  } catch {
    return rename(file, `${file}.unreadable`).then(
      () => ({ data: null }),
      (err: unknown) => ({ failed: err }),
    )
  }
}

/** The messages a file holds, as written (see keptMailFile); none when it holds none. */
function messagesOf(data: unknown): unknown[] {
  const messages = data && typeof data === 'object' ? (data as { messages?: unknown }).messages : undefined
  return Array.isArray(messages) ? [...messages] : []
}

/** The files beside the file that earlier runs wrote (see sideFileOf), the oldest first. */
async function sidesOf(file: string): Promise<string[]> {
  const dir = dirname(file)
  const name = `${basename(file)}.more-`
  try {
    const names = (await readdir(dir)).filter((n) => n.startsWith(name) && n.endsWith('.json')).sort()
    return names.map((n) => join(dir, n)).filter((path) => path !== sideFileOf(file))
  } catch {
    return []
  }
}

/**
 * What was held when the app last went: the messages in the file, then those in the files beside it
 * (see sideFileOf), with the files they were in; or why one of them could not be read.
 */
async function readAllKept(file: string): Promise<{ messages: unknown[]; sides: string[] } | { failed: unknown }> {
  const main = await readKept(file)
  if ('failed' in main) return main
  const messages = messagesOf(main.data)
  const sides: string[] = []
  for (const side of await sidesOf(file)) {
    const read = await readKept(side)
    if ('failed' in read) return read
    messages.push(...messagesOf(read.data))
    sides.push(side)
  }
  return { messages, sides }
}

/** What the file holds, read at once (as the app goes before it was read back); null when it cannot be read. */
function keptInFileNow(file: string): KeptMail[] | null {
  for (let tries = 0; ; tries++) {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return []
      if (tries >= 3) return null
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * 2 ** tries)
      continue
    }
    try {
      const { kept, tooOld } = readKeptMail(JSON.parse(text), Date.now())
      return [...tooOld, ...kept]
    } catch {
      try {
        renameSync(file, `${file}.unreadable`)
        return []
      } catch {
        return null
      }
    }
  }
}

/**
 * The app is going (quitting, or restarting to update): what is held is left as it is in its
 * file, written now if a write is still on its way, for the next start to deliver. Nothing more is
 * typed in, dropped or told: the sessions stopping as the app goes do not lose what waits for them.
 */
export function keepMailForNextStart(): void {
  if (going) return
  going = true
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  clearTimeout(expiry)
  clearTimeout(readAgain)
  if (!keptIn || !(changed || writing)) return
  try {
    if (fileRead) {
      writeNow(keptIn, keptNow())
      removeSidesNow(keptIn)
      return
    }
    // Going before the file was read back (as the app starts, or while it could not be read): what
    // it holds stays, ahead of what came since. One that cannot be read now is left as it is, and
    // what came since goes to this run's own file beside it, taken in at the next start.
    const before = keptInFileNow(keptIn)
    if (!before) return writeNow(sideFileOf(keptIn), keptNow())
    writeNow(keptIn, [...before, ...keptNow()])
    if (sideWritten) unlinkSync(sideFileOf(keptIn))
  } catch (err) {
    console.warn('Oyakata could not keep the held messages:', err)
  }
}

/**
 * Reads back what was held when the app last went, once the app knows which sessions the session
 * host runs still (and their statuses): typed in as before, ahead of any sent since the app
 * started. One sent over an hour before is dropped, and its sender told; one for a session that
 * does not run now (stopped as the app quit) waits for it to start, for what is left of that hour.
 */
export async function restoreHeldMail(): Promise<void> {
  const file = keptIn
  if (!file || restored || going) return
  restored = true
  let read = await readAllKept(file)
  for (const wait of READ_TRIES_MS) {
    if (!('failed' in read) || going) break
    await new Promise((r) => setTimeout(r, wait))
    read = await readAllKept(file)
  }
  if (going) return
  // Read back, or not readable for now: what is held is typed in from now on, all of it. The file
  // is written once it has been read (tried again every little while till then); meanwhile what
  // is held goes to this run's own file beside it.
  ready = true
  if ('failed' in read) {
    console.warn('Oyakata could not read the held messages; trying again later:', read.failed)
    readLater(file)
    if (changed) keep()
  } else takeBack(read.messages, read.sides)
  for (const to of [...held.keys()]) void deliver(to)
  expireLater()
}

/** Tries again a while later to read a file that could not be read, taking back what it holds once it can. */
function readLater(file: string): void {
  clearTimeout(readAgain)
  readAgain = setTimeout(() => {
    void readAllKept(file).then((read) => {
      if (going || fileRead) return
      if ('failed' in read) return readLater(file)
      takeBack(read.messages, read.sides)
      for (const to of [...held.keys()]) void deliver(to)
      expireLater()
    })
  }, READ_AGAIN_MS)
}

/**
 * What the file held (and the files beside it), taken back, ahead of what was sent since, each
 * message once; the file is written from now on, and the files beside it go once it is.
 */
function takeBack(messages: unknown[], sides: string[]): void {
  const sessions = parts?.state()?.sessions ?? []
  const seen = new Set<string>()
  const once = messages.filter((m) => {
    const r = m && typeof m === 'object' ? (m as Record<string, unknown>) : {}
    const key = JSON.stringify([r.to, (r.from as { id?: unknown } | undefined)?.id, r.text, r.at])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const { kept, tooOld } = readKeptMail({ messages: once }, Date.now())
  const restoredFor = new Map<string, Held[]>()
  for (const m of kept) restoredFor.set(m.to, [...(restoredFor.get(m.to) ?? []), { ...(m.from ? { from: m.from } : {}), text: m.text, at: m.at }])
  for (const [to, queue] of restoredFor) {
    awaitStart(to)
    // Ahead of any sent since the app started (held, not typed, until now).
    held.set(to, [...queue, ...(held.get(to) ?? [])])
  }
  const told = new Set<string>()
  for (const m of tooOld) {
    if (!m.from || m.from.id === m.to || told.has(`${m.from.id}\n${m.to}`)) continue
    told.add(`${m.from.id}\n${m.to}`)
    awaitStart(m.from.id)
    tell(m.from.id, sessionMailTooOldText(sessions.find((s) => s.id === m.to) ?? { title: m.to }))
  }
  // Read: the file is written from now on, with all that is held; the files beside it go then.
  takenSides.push(...sides)
  fileRead = true
  if (changed || messages.length || sides.length || sideWritten) keep()
}

/** A session read back as one to deliver to, not running now: what is held for it waits for it to start (an agent in the app, not put away). */
function awaitStart(sessionId: string): void {
  const session = parts?.state()?.sessions.find((s) => s.id === sessionId)
  const status = parts?.status(sessionId)
  if (session && session.vendor !== 'shell' && !session.archived && (status === undefined || status === 'not-started')) waitsForStart.add(sessionId)
}

/** Looks again when the first of what waits for its session to start grows too old. */
function expireLater(): void {
  clearTimeout(expiry)
  expiry = undefined
  if (going) return
  let first = Infinity
  for (const id of waitsForStart) for (const m of held.get(id) ?? []) first = Math.min(first, m.at)
  if (first === Infinity) return
  expiry = setTimeout(expire, Math.max(0, first + KEPT_MAIL_MAX_AGE_MS - Date.now()) + 1000)
}

/** Drops what waited over an hour for its session to start, telling each sender. */
function expire(): void {
  expiry = undefined
  const now = Date.now()
  const sessions = parts?.state()?.sessions ?? []
  for (const id of [...waitsForStart]) {
    const queue = held.get(id) ?? []
    const old = queue.filter((m) => now - m.at > KEPT_MAIL_MAX_AGE_MS)
    const young = queue.filter((m) => now - m.at <= KEPT_MAIL_MAX_AGE_MS)
    if (young.length) held.set(id, young)
    else {
      held.delete(id)
      waitsForStart.delete(id)
    }
    if (!old.length) continue
    keep()
    const target = sessions.find((s) => s.id === id) ?? { title: id }
    const told = new Set<string>()
    for (const m of old) {
      if (!m.from || told.has(m.from.id) || m.from.id === id) continue
      told.add(m.from.id)
      tell(m.from.id, sessionMailTooOldText(target))
    }
  }
  expireLater()
}

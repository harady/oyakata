import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { accountFolders, cleanAccount, draftIds, parseSettings, parseState, savedWorktree, stateVerdict, setCustomAgents, validCustomAgents, cleanProjectFolders, viewableFolders, machineKey, type AppSettings, type AppState, type Session, type SessionStatus } from '@oyakata/core'
import { attentionMarks, noteState, withAttention } from './attention'
import { queuedSessionsListed } from './queuedMessages'
import { withBotFoldersNow } from './botFolders'
import { nameCarriedFiles } from './carriedFiles'
import { setSessionFolders } from './changes'
import { setFarFolders } from './farFolder'
import { noteTrustSettings } from './folderTrust'
import { isDiskFull, isUnread, keepBackup, readInTime, readJsonKeepingUnreadable, renameInTime, renameSyncInTime, writeDone, writeWaits, writeWhole, writeWholeSync } from './fileInPlace'
import { noteFirstRun } from './firstRun'
import { setWorkingForKeepAwake } from './keepAwake'
import { LatestFile } from './latestFile'
import { noteAgentsWorking } from './telemetry'
import { send, statuses } from './mainContext'
import { mobileChanged } from './mobile'
import { noteCpuShare } from './sessionCpu'
import { machinesOf, noteFarConversations } from './farConversations'
import { keepPortsTo } from './farPorts'
import { noteUsageMachines } from './usageElsewhere'
import { accountHomes, makeAccountFolder, onAccountHomes, setAccountHomes } from './vendorHome'

// The app's state as the main process keeps it, read from its file and written back.

export function statePath(): string {
  return join(app.getPath('userData'), 'state.json')
}

/** The update settings as saved, read before the window loads so the first check uses them. */
export function savedSettings(): AppSettings {
  try {
    return parseSettings((appState() as { settings?: unknown } | null)?.settings)
  } catch {
    return {}
  }
}

/** The sessions' folders and their projects' others, the only ones whose changes are read (see changes.ts). */
export function noteSessionFolders(state: unknown): void {
  const { sessions, settings } = (state ?? {}) as { sessions?: unknown; settings?: unknown }
  const known = parseSettings(settings)
  noteTrustSettings(known)
  if (!Array.isArray(sessions)) return
  noteUsageMachines(sessions)
  const folders = [...new Set(sessions.flatMap((s) => (s && typeof s.cwd === 'string' ? viewableFolders(known, { cwd: s.cwd, worktree: savedWorktree(s), addedFolders: cleanProjectFolders(s.addedFolders) }) : [])))]
  setSessionFolders(folders)
  setFarFolders(folders, known.trustedFolders ?? [])
}

/**
 * The app's state as the main process keeps it (as saved: see core's savedState), with the marks
 * it keeps (see attention.ts); undefined until it is first read from its file.
 */
let stateNow: unknown = undefined
/** How long a change waits before it is written, so a burst of changes is written once. */
const STATE_WRITE_MS = 300
let stateTimer: ReturnType<typeof setTimeout> | null = null
let pagesFromBefore: string[] = []

/** The New session pages an earlier run left: a window shows again those with a task typed (see useStateSync.ts). */
export function newPagesFromBefore(): string[] {
  appState()
  return pagesFromBefore
}

/** The state, read from its file the first time. */
export function appState(): unknown {
  if (stateNow === undefined) {
    // Before anything is written: whether this is the first run (see firstRun.ts).
    noteFirstRun(app.getPath('userData'), statePath())
    let read: unknown = null
    try {
      // A file that is not JSON is put aside (not written over by the next save).
      // One a newer version wrote is left as it is (see stateVerdict), for going back to that version.
      read = nameCarriedFiles(readJsonKeepingUnreadable(statePath(), stateVerdict), join(app.getPath('userData'), 'carried'))
      read = withBotFoldersNow(read, app.getPath('userData'))
      pagesFromBefore = draftIds(read)
    } catch {
      // Not readable: none (the page starts afresh, and does not end the host's sessions).
    }
    noteSessionFolders(read)
    noteState(read)
    noteWorkingState(read)
    noteCustomAgents(read)
    noteAccounts(read)
    noteFar(read)
    noteCpuShare(read)
    noteQueuedSessions(read)
    stateNow = withAttention(read)
  }
  return stateNow
}

/**
 * The state, for what goes with the sessions no longer in it (their files here and on other
 * machines). Null while its file is not read in this run (held, or a newer version's: see
 * readJsonKeepingUnreadable): the window's state then names none of the sessions saved, which are
 * not gone, and a version gone back to would take away what the newer one keeps for them.
 */
export function stateNamingSessions(): AppState | null {
  const raw = appState()
  return isUnread(statePath()) ? null : parseState(raw)
}

/** A session as the state keeps it; undefined when there is none with this ID. */
export function sessionById(id: string): Session | undefined {
  return parseState(appState())?.sessions.find((s) => s.id === id)
}

/**
 * Whether a session runs on another machine. It is shown from what that machine sends, and from
 * nothing kept here; what its agent says of its plan's usage is that machine's sign-in, not this PC's.
 */
export function runsElsewhere(id: string): boolean {
  const session = sessionById(id)
  return !!session && machineKey(session.cwd) !== 'local'
}

/** The agents added in the settings, known to the lookups of this process too. */
function noteCustomAgents(state: unknown): void {
  const settings = (state as { settings?: { customAgents?: unknown } } | null)?.settings
  setCustomAgents(validCustomAgents(settings?.customAgents))
}

onAccountHomes(() => [...accountHomes().claude, ...accountHomes().codex].forEach(makeAccountFolder))

/** The conversations of sessions on other machines, which are read there. */
function noteFar(state: unknown): void {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  noteFarConversations(Array.isArray(sessions) ? sessions : [])
  keepPortsTo(machinesOf(Array.isArray(sessions) ? sessions : []))
}

/** The folders of the agents' accounts, where this process looks for their conversations too. */
function noteAccounts(state: unknown): void {
  const { settings, sessions } = (state ?? {}) as { settings?: unknown; sessions?: unknown }
  const list = Array.isArray(sessions) ? (sessions as Partial<Session>[]) : []
  const own = list.flatMap((s) => {
    const account = s && typeof s === 'object' && s.vendor ? cleanAccount(s.account) : undefined
    return account ? [{ vendor: s.vendor!, account, conversation: s.vendorSessionId }] : []
  })
  setAccountHomes({
    ...accountFolders({ settings: parseSettings({ accounts: (settings as { accounts?: unknown } | null | undefined)?.accounts }), sessions: own }),
    conversations: Object.fromEntries(own.flatMap((s) => (typeof s.conversation === 'string' ? [[s.conversation, s.account.folder]] : []))),
  })
}

/** The folder of the account a session runs with, whose usage it says; undefined for the usual one. */
export function sessionAccountFolder(sessionId: string): string | undefined {
  const sessions = (appState() as { sessions?: unknown } | null)?.sessions
  return Array.isArray(sessions) ? cleanAccount(sessions.find((s) => s?.id === sessionId)?.account)?.folder : undefined
}

/** What is queued for a session goes with it once the state lists it no more (see queuedMessages.ts). */
function noteQueuedSessions(state: unknown): void {
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (Array.isArray(sessions)) queuedSessionsListed(sessions.flatMap((s: { id?: unknown } | null) => (typeof s?.id === 'string' ? [s.id] : [])))
}

/** A change to the state: kept with the marks, written a moment later. */
export function keepState(state: unknown): void {
  noteSessionFolders(state)
  noteState(state)
  noteWorkingState(state)
  noteCustomAgents(state)
  noteAccounts(state)
  noteFar(state)
  noteCpuShare(state)
  noteQueuedSessions(state)
  stateNow = withAttention(state)
  writeStateSoon()
  mobileChanged()
}

export function writeStateSoon(): void {
  if (stateTimer) return
  stateTimer = setTimeout(() => void startWrite(), STATE_WRITE_MS)
}

function startWrite(): Promise<StateWritten> {
  const written = writeStateInTime()
  const writing = written.then(() => {
    if (stateWriting === writing) stateWriting = null
  })
  stateWriting = writing
  return written
}

/** How many times saveState writes again when another write overtook its own. */
const SAVE_TRIES = 5

/** Writes the state now: true once its file holds it, for a change that is only then gone on with. */
export async function saveState(): Promise<boolean> {
  for (let tries = 0; tries < SAVE_TRIES; tries++) {
    if (stateTimer) clearTimeout(stateTimer)
    const written = await startWrite()
    if (written !== 'overtaken') return written === 'written'
  }
  return false
}

/** A write of the state on its way (see writeStateInTime); quitting lets it finish first. */
let stateWriting: Promise<void> | null = null

/** Each write's number: a write that a later one has overtaken does not put its file in place. */
let stateWrites = 0

type StateWritten = 'written' | 'overtaken' | 'failed'

/** Writes the state as it is now, without holding up the main process. */
async function writeStateInTime(): Promise<StateWritten> {
  stateTimer = null
  if (stateNow === undefined || stateNow === null) return 'failed'
  const n = ++stateWrites
  const file = statePath()
  if (isUnread(file)) return 'failed'
  const tmp = `${file}.${n}.tmp`
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeWhole(tmp, JSON.stringify(stateNow, null, 2))
    if (n === stateWrites) {
      keepBackup(file)
      await renameInTime(tmp, file, () => n === stateWrites)
      writeDone(file)
    } else await unlink(tmp)
    return n === stateWrites ? 'written' : 'overtaken'
  } catch (err) {
    console.warn('Oyakata could not write its state:', err)
    await unlink(tmp).catch(() => {})
    // Written again once there is room, as the state is then.
    if (isDiskFull(err)) writeWaits(file, writeStateSoon)
    return 'failed'
  }
}

/** Writes the state at once, as the app quits with a change not written yet. False when it could not be. */
export function writeStateNow(): boolean {
  if (stateTimer) clearTimeout(stateTimer)
  stateTimer = null
  if (stateNow === undefined || stateNow === null) return true
  stateWrites++
  try {
    const file = statePath()
    if (isUnread(file)) return false
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeWholeSync(tmp, JSON.stringify(stateNow, null, 2))
    keepBackup(file)
    // No later write comes after this one: a busy file is waited for.
    renameSyncInTime(tmp, file)
    return true
  } catch (err) {
    console.warn('Oyakata could not write its state:', err)
    return false
  }
}

/** The marks changed: kept in the state, written a moment later, and told to the pages. */
export function attentionChanged(): void {
  if (stateNow !== undefined) {
    stateNow = withAttention(stateNow)
    writeStateSoon()
  }
  send('attention:changed', attentionMarks())
}

export function isWorkingStatus(status: SessionStatus | undefined): boolean {
  return status === 'working' || status === 'needs-approval'
}

// Sessions whose agent is in the middle of a turn (working, or waiting for an answer), written as
// soon as that changes (off the main thread, see latestFile.ts), so the list outlives a quit or a
// crash: each is asked to continue when it is resumed. One whose agent exits as the app closes stays on it; one put away or removed goes.
export const workingNow = new Set<string>()
/**
 * Likewise those whose turn is over and that wait for work they left in the background: it stops
 * with them, and nothing would wake them any more, so they are told when they are resumed. Not one
 * that only watches for something, which may go on for ever (its status is done).
 */
export const backgroundNow = new Set<string>()
/**
 * Those cut off when the app last went away and not asked to go on yet. `background`: only what it
 * left in the background was. `waits`: it runs again, and waits for its turn to be asked (see
 * goOnTurns.ts). They stay in the file until they are asked, or work without it, so that the app
 * going away again meanwhile (an update, say) does not lose them.
 */
interface CutOff { background: boolean; waits: boolean }
let cutOff: Map<string, CutOff> | undefined
let cutOffUnknown = false
const workingFile = () => join(app.getPath('userData'), 'working-sessions.json')
const workingList = new LatestFile(workingFile)
function cutOffSessions(): Map<string, CutOff> {
  if (cutOff) return cutOff
  cutOff = new Map()
  try {
    // Any but one cut off mid-turn is an object: an earlier version reads the names alone.
    const list: unknown = JSON.parse(readInTime(workingFile()))
    cutOffUnknown = !Array.isArray(list)
    for (const one of Array.isArray(list) ? list : []) {
      if (typeof one === 'string') cutOff.set(one, { background: false, waits: false })
      else if (one && typeof one.waits === 'string') cutOff.set(one.waits, { background: false, waits: true })
      else if (one && typeof one.background === 'string') cutOff.set(one.background, { background: true, waits: one.waits === true })
    }
  } catch (error) {
    cutOffUnknown = (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
  return cutOff
}
/** Include a turn that ended with its process, before it has been asked to continue. */
export function hasUnfinishedWork(id: string): boolean {
  return workingNow.has(id) || backgroundNow.has(id) || cutOffSessions().has(id) || cutOffUnknown
}
/** The sessions to ask to go on as they are resumed, and those of them to tell only of their work in the background. */
export function cutOffNow(): { sessionId: string; background: boolean }[] {
  return [...cutOffSessions()].map(([sessionId, { background }]) => ({ sessionId, background }))
}
/** What a session that runs already waits to be asked to go on for; null when it does not wait. */
export function waitsToGoOn(sessionId: string): 'turn' | 'background' | null {
  const cut = cutOffSessions().get(sessionId)
  return cut?.waits ? (cut.background ? 'background' : 'turn') : null
}
/**
 * A session asked for its turn to be asked to go on: it waits on, or was given it. Only one cut off
 * is kept: a chat waiting for its usage limit asks for the same turns (its choice is saved with the
 * session), and one that got to work without it may still ask.
 */
export function noteGoOnTurn(sessionId: string, given: boolean): void {
  const cut = cutOffSessions().get(sessionId)
  if (!cut || (cut.waits && !given)) return
  if (given) cutOffSessions().delete(sessionId)
  else cut.waits = true
  saveWorking()
}
/** A session found running in the session host as the app came back: it was not cut off. */
export function noteRanOn(sessionId: string): void {
  if (cutOffSessions().get(sessionId)?.waits === false) noteGoOnTurn(sessionId, true)
}
const workStartedListeners = new Set<(sessionId: string) => void>()
/** Tells `listener` each time a session's agent starts a turn (it was not at work before). */
export function onWorkStarted(listener: (sessionId: string) => void): void {
  workStartedListeners.add(listener)
}
export function noteWorking(sessionId: string, status: SessionStatus): void {
  const started = isWorkingStatus(status) && !workingNow.has(sessionId)
  if (status === 'exited') return agentsWorkingChanged()
  if (isWorkingStatus(status)) {
    workingNow.add(sessionId)
    cutOffSessions().delete(sessionId)
  }
  else workingNow.delete(sessionId)
  if (status === 'background') backgroundNow.add(sessionId)
  else backgroundNow.delete(sessionId)
  saveWorking()
  agentsWorkingChanged()
  if (started) for (const listener of workStartedListeners) listener(sessionId)
}
/** An explicit stop leaves the tab in the layout, but cancels even a pending request to continue. */
export function forgetStoppedWork(sessionId: string): void {
  let changed = false
  for (const kept of [workingNow, backgroundNow, cutOffSessions()]) {
    if (kept.delete(sessionId)) changed = true
  }
  if (changed) saveWorking()
}
export function noteWorkingState(state: unknown): void {
  // The saved state was not read in this run: the sessions it names are not gone (see stateNamingSessions).
  if (isUnread(statePath())) return
  const sessions = (state as { sessions?: unknown } | null)?.sessions
  if (!Array.isArray(sessions)) return
  const listed = new Set(sessions.flatMap((s) => (s && typeof s.id === 'string' && s.archived !== true ? [s.id as string] : [])))
  let changed = false
  for (const kept of [workingNow, backgroundNow, cutOffSessions()]) {
    for (const id of [...kept.keys()]) {
      if (listed.has(id)) continue
      kept.delete(id)
      changed = true
    }
  }
  if (changed) saveWorking()
}
export function saveWorking(): void {
  const waiting = [...cutOffSessions()].flatMap(([id, { background, waits }]) =>
    workingNow.has(id) || backgroundNow.has(id) ? [] : [background ? { background: id, waits } : waits ? { waits: id } : id])
  workingList.save(JSON.stringify([...workingNow, ...[...backgroundNow].map((id) => ({ background: id })), ...waiting]))
}
/** A write of that list on its way, for quitting to wait for. */
export function workingWriteOnItsWay(): Promise<void> | null {
  return workingList.onItsWay()
}
/** Writes that list at once, as the app ends with a change not written yet. */
export function writeWorkingNow(): void {
  try {
    workingList.writeNow()
  } catch {
    // Without the file, a turn cut off by a restart is simply not continued.
  }
}
/** Sessions whose agent is working now, in the background too, keep the computer awake (one waiting for an answer does not). */
export function agentsWorkingChanged(): void {
  const working = [...statuses].flatMap(([id, s]) => (s.status === 'working' || s.status === 'background' ? [id] : []))
  setWorkingForKeepAwake(working)
  noteAgentsWorking(working.length > 0)
}

/**
 * A write of the state on its way, for quitting to wait for; the write waiting to start is let go
 * (quitting writes what is left at once).
 */
export function stateWriteOnItsWay(): Promise<void> | null {
  if (!stateWriting) return null
  if (stateTimer) clearTimeout(stateTimer)
  stateTimer = null
  return stateWriting
}

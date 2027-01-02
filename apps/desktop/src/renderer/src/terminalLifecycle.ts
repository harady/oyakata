// Starting, showing, parking, releasing and stopping a session's terminal, and wiring the main
// process's events to them. These call each other (a start may release, a release may start), so
// they live together; the pool is the front the rest of the app imports.

import { Terminal } from '@xterm/xterm'
import {
  shellLaunch,
  windowsShellPreset,
  folderToTrust,
  folderTrustedHere,
  trustedWithoutLook,
  isNewSessionFolder,
  FOLDER_NOT_TRUSTED,
  otherProjectFolders,
  parsePlace,
  AGENT_REMOVED, SKIPPING_NOT_ALLOWED,
  windowsShellCommand,
  POWERSHELL_ENV_PROXY,
  powershellEncoded,
  conversationIdFromHook,
  claudeStreamPlan,
  claudeResumeAgainMs,
  planLaunch,
  isSessionConversationId,
  isHere,
  isOnMachine,
  placePlatform,
  isValidVendorSessionId,
  runsChatOnly,
  usesAcp,
  usesCodexAppServer,
  sameLaunchOptions,
  startLaunchOptions,
  type LaunchOptions,
  compactionNews,
  signInCommand,
  signInNews,
  unreachedNews,
  vendorStart,
  type Session,
  type SessionStatus,
  type SessionWorktree,
  childrenAfter,
  describeChild,
  accountEnv,
  chatPastes,
  type ChatAttachment,
  vendorById,
} from '@oyakata/core'
import { MACHINE_CONNECTION_LOST, TERMINAL_WINDOW_PREFIX, type KeptSetup, type NotReconnected, type QueuedMessage, type SetupShell, type SideExchange } from '../../shared/api'
import { dateLocale, t } from './i18n'
import { whyNotStarted } from './ownWords'
import { hostReplaceAsk } from './hostReplaceAsk'
import { connectionLostWords, notReconnectedWhy, reconnectingIds, reconnectingTo, reconnectingWords, sayingReconnecting, setAwaited, setReconnecting } from './reconnecting'
import { noteSignIn, signInStateOf } from './signIn'
import { noteUnreached } from './unreachedBar'
import { forgetUsageLimit, noteUsageLimit } from './usageLimit'
import { giveWaitingBack, noteConnecting, noteConnectingAgain } from './heldUntilConnected'
import { giveFirstBack, keepFirstMessage, noteQueueState, pauseStopped, queuePause, queueRanOn, releaseHeld, setEditTaker, setFirstTaker, setQueueKeeper, takeLeftQueues } from './heldMessages'
import { addBeforeChatDraft, addToChatDraft } from './chatDraft'
import { attachDraftFiles } from './draftAttachments'
import { setStartAgain } from './codexStartAgain'
import { beganAnew, restoredSentCards } from './sentCards'
import { noteCompacting } from './compacting'
import { noteSetup, setSetupKeeper, setupRunOf, setupSessionOf } from './worktreeSetupBar'

import { entries, currentPool, poolElement, settingsSource, sessionsSource, knownVendorSessions, inputFreeAt, entered, composing, firstMessages, startedIn, rememberStartedShell, held, looksAfter, setOwnedTerminals, outputAt, untrusted, hostRestarting } from './terminalState'
import type { Drawing, Entry, GoOnCause } from './terminalTypes'
import { notStarted, noteQuiet, noteTurnEnd, setStatus, setStatusElsewhere, forgetDrawnElsewhere, drawnElsewhereHas, tellStatus, statusOf, onStatus } from './terminalStatus'
import { wasInterrupted, asksToGoOn, beginGoOn, goOnNow, GO_ON_LOOK_MS, forgetGoOn, forgetInterrupted, interruptedStill, noteInterrupted } from './terminalGoOn'
import { firstMessageNotSent, waitingFirstMessage } from './firstMessages'
import { FIRST_MESSAGE_TIMEOUT_MS, hostRestartOver, sendWhenReady } from './terminalFirstMessage'
import { hostSlow, hostSlowWords, setHostSlow, wantsHost } from './hostSlow'
import { dropGoOnWaiting, machineOf, sendMessage, SUBMIT_CHECK_MS, unsentInBox, goOnWords } from './terminalSend'
import { NO_CHILDREN, setChildren, childrenOf, infoOf, mergeInfo, clearInfo, forgetInfo, noteStoppedSkipping } from './terminalStores'
import { clearHoveredFor } from './terminalLinks'
import { noteSettingsProblems } from './claudeSettingsNote'
import { noteCodexHooks } from './codexHooksNote'
import { forgetUnanswered, noteCodexWarning, noteFolderSettings, noteRefused, noteUnanswered } from './ownNotices'
import { replaying } from './terminalScreen'
import { screenChanged, drawEarlier, drawOutput, drawExit, followSize, safeFit, makeDrawing, openTerminal } from './terminalDrawing'
type VendorSessionListener = (sessionId: string, vendorSessionId: string) => void
const vendorSessionListeners = new Set<VendorSessionListener>()
const clearedListeners = new Set<(sessionId: string) => void>()

let wired = false

function queueTurnEnded(id: string, failed: boolean): void {
  // The turn it was stopped in: one begun since has taken the pause away.
  if (queuePause(id) === 'stopped') return
  const changed = noteQueueState(id, failed ? 'failed' : undefined)
  // Esc can report idle before the result or cancellation hook. A hidden chat will
  // have no render or further status change to release its queue.
  if (changed && !failed) releaseHeld(id, statusOf(id))
}

function wireIpc(): void {
  if (wired) return
  wired = true
  window.oyakata.onData((id, data, again, size, earlier) => {
    const e = entries.get(id)
    if (e?.drawing) {
      unsayReconnecting(e.drawing)
      // What the host does not have goes above what it gives again: as the main process says now, which may
      // be none of what this window drew before (the session was started again from another).
      if (again) e.earlier = earlier
      drawOutput(id, e, e.drawing, data, again, size)
    }
  })
  window.oyakata.onTerminalSize((id, size) => {
    const d = entries.get(id)?.drawing
    if (d) followSize(d, size)
  })
  window.oyakata.onWorktreeSlept((ids) => ids.forEach(forgetTerminal))
  setSetupKeeper((id, setup) => window.oyakata.keepSetup(id, setup))
  window.oyakata.onExit((id, code, said, tail) => {
    noteCompacting(id, false)
    if (takenUp.has(id)) takenUp.set(id, { code })
    setupEnded(id, code)
    const e = entries.get(id)
    if (!e) {
      if (drawnElsewhereHas(id)) setStatusElsewhere(id, 'exited')
      return
    }
    if (e.drawing) unsayReconnecting(e.drawing)
    const to = said === MACHINE_CONNECTION_LOST ? reconnectingTo(id) : undefined
    const error = said === MACHINE_CONNECTION_LOST ? (to ? reconnectingWords(to) : connectionLost(id)) : said
    // Nothing feeds what it said of itself any more (its context count, its mode): the next process starts it over.
    forgetInfo(id)
    if (e.stream) {
      e.exitError = error
      resumeAgainLater(id, e, error)
    }
    if (tail !== undefined || e.released || e.drawing?.awaitingReplay) e.exit = { code, tail: tail ?? '' }
    if (e.drawing?.awaitingReplay) drawOutput(id, e, e.drawing, tail ?? '', true)
    if (e.drawing) {
      if (said === MACHINE_CONNECTION_LOST && !e.stream) e.drawing.term.write(`\r\n\x1b[33m${error}\x1b[0m`)
      if (!to) drawExit(e.drawing, code)
    }
    setChildren(id, NO_CHILDREN)
  })
  window.oyakata.onHostRestarting((ids) => {
    hostRestarting.clear()
    for (const id of ids) hostRestarting.add(id)
  })
  window.oyakata.onHostStopped((ids, working, background) => {
    noteInterrupted(working, background)
    // Those whose turn to start again had not come wait to be asked for again, as the others do.
    for (const id of ids) pendingStarts.delete(id)
  })
  let heardSlow = false
  window.oyakata.onHostSlow((slow) => {
    heardSlow = true
    noteHostSlow(slow)
  })
  void window.oyakata.hostSlow().then((slow) => {
    if (!heardSlow) noteHostSlow(slow)
  })
  let heardReconnecting = false
  window.addEventListener('online', () => window.oyakata.networkBack())
  window.oyakata.onReconnecting((sessions) => {
    heardReconnecting = true
    for (const id of reconnectingIds()) if (!sessions[id] || sessions[id].left) notReconnected(id, sessions[id]?.left)
    setReconnecting(sessions)
  })
  void window.oyakata.reconnecting().then((sessions) => {
    if (!heardReconnecting) setReconnecting(sessions)
  })
  window.oyakata.onTakenUp((ids) => ids.forEach(drawTakenUp))
  // Each session's status, as where its process runs keeps it: from its agent's hooks, its
  // output and the keys sent to it (see shared/statusTracker.ts). Nothing here decides it.
  window.oyakata.onAgentStatus((id, status, source, awaitResult, end, resetsAt) => {
    noteTurnEnd(id, end, resetsAt)
    if (status !== 'working' && status !== 'needs-approval') forgetUnanswered(id)
    if (awaitResult) noteQueueState(id, 'pending')
    const e = entries.get(id)
    if (!e) return setStatusElsewhere(id, status)
    if (status !== 'exited') e.exit = undefined
    e.statusSource = source
    if (status !== e.status) setStatus(id, status)
  })
  let heardQuiet = false
  window.oyakata.onQuietSessions((quiet) => {
    heardQuiet = true
    noteQuiet(quiet)
  })
  void window.oyakata.quietSessions().then((quiet) => {
    if (!heardQuiet) noteQuiet(quiet)
  })
  // A chat with no terminal says it as it prints.
  window.oyakata.onStreamEvent((id, event) => {
    if (event.kind === 'turn-end') queueTurnEnded(id, event.isError && !event.interrupted)
    noteUsageLimit(id, event)
    // Codex says it as the turn ends; a turn of its own that ends otherwise leaves an earlier failure behind.
    if (event.kind === 'turn-end' && sessionsSource().find((s) => s.id === id)?.vendor === 'codex') noteUnreached(id, !!event.unreached)
    if (event.kind === 'option-refused') noteRefused(id, event)
    if (event.kind === 'model-switched') for (const l of modelFlaggedListeners) l(id, event.from, event.to)
    if (event.kind === 'model-unanswered') for (const l of modelFlaggedListeners) l(id, event.from)
    if (event.kind === 'ask-unanswered') noteUnanswered(id, vendorById(sessionsSource().find((s) => s.id === id)?.vendor ?? 'claude').label, event)
    if (event.kind === 'codex-warning') noteCodexWarning(id, event)
    if (event.kind === 'codex-folder-settings') noteFolderSettings(id, event)
    if (event.kind === 'settings-problems') noteSettingsProblems(id, event.problems)
    if (event.kind === 'codex-hooks') noteCodexHooks(id, event)
    if (event.kind === 'compacting' || event.kind === 'turn-end') noteCompacting(id, event.kind === 'compacting' && event.on)
    const news = event.kind === 'sign-in-failed' ? 'failed' : event.kind === 'turn-end' && !event.isError && !event.interrupted ? 'worked' : null
    const session = news ? sessionsSource().find((s) => s.id === id) : undefined
    if (news && session) noteSignIn(session, news)
  })
  window.oyakata.onAgentEvent((event) => {
    // The session the hook's token proved (see main/hookServer.ts). Only a hook that names no
    // session, Grok Build's shared one, is matched by the conversation ID in its body: a body
    // must not move a session's hooks onto another one.
    const id = event.sessionId
      ? event.sessionId
      : event.vendorSessionId
        ? knownVendorSessions().find((k) => k.vendorSessionId === event.vendorSessionId)?.sessionId
        : undefined
    const e = id ? entries.get(id) : undefined
    if (!id || !e) return
    if (e.vendor === 'claude' && event.name === 'UserPromptSubmit' && e.claudeEnterPending) {
      e.claudeDraftEdited = undefined
      e.claudeEnterPending = undefined
    }
    // A session run over ACP says how it is through ACP itself: a hook the agent also runs for it
    // (Grok Build's, which every Grok session runs) would say it twice.
    const session = sessionsSource().find((s) => s.id === id)
    if (!event.sessionId && session && usesAcp(session)) return
    if (!event.agentId && !e.stream) {
      if (event.name === 'StopFailure') queueTurnEnded(id, true)
      if (event.name === 'Stop' || event.name === 'StopCancelled' || event.name === 'Interrupt') queueTurnEnded(id, false)
    }
    // One that names no session reached no status yet: whose it is, is known here (and told by
    // the one window that looks after the terminal).
    if (!event.sessionId && looksAfter(id)) window.oyakata.statusHook(id, event)
    setChildren(id, childrenAfter(childrenOf(id), event))
    const compaction = compactionNews(event)
    if (compaction !== null) noteCompacting(id, compaction, event.trigger === 'auto')
    const reply = unreachedNews(event)
    if (reply !== null) noteUnreached(id, reply)
    const news = signInNews(event)
    if (news && session && signInCommand(session.vendor, '')) noteSignIn(session, news)
    // What the hooks say of the permission mode is not taken: anything able to post to them can
    // say anything in the agent's name. The mode is read off the agent's screen (readScreenSoon).
    // The conversation ID, once a prompt has created it (and again after /clear).
    const conversationId = conversationIdFromHook(event)
    if (conversationId) emitVendorSession(id, conversationId)
    // `/clear`: the chat shows nothing at once; the new conversation is known with the next message.
    if (session && event.name === 'SessionEnd' && event.reason === 'clear' && session.vendor === 'claude') for (const l of clearedListeners) l(id)
    // `/resume` back to the conversation just cleared: a hook that names it (above) says so. One that ends the
    // empty conversation (`SessionEnd`, reason `resume`) does not say where it went, so it is not taken for it.
  })
  window.oyakata.onAgentChildDescribed((id, agentId, description) => setChildren(id, describeChild(childrenOf(id), agentId, description)))
  window.oyakata.onVendorSession((id, vendorSessionId) => emitVendorSession(id, vendorSessionId))
  window.oyakata.onAgentInfo((id, info) => entries.has(id) && !entries.get(id)?.agentEnded && mergeInfo(id, info))
  setQueueKeeper({ keep: (id, messages, pause) => window.oyakata.keepQueued(id, messages, pause), take: (ids, anew) => window.oyakata.takeQueued(ids, anew) })
  setFirstTaker(takeFirstMessage)
  setEditTaker((id, text, message) => {
    addBeforeChatDraft(id, [text])
    if (message.attachments?.length) attachDraftFiles(id, message.attachments)
  })
  setStartAgain(async (id, permission) => {
    const session = sessionsSource().find((s) => s.id === id)
    if (!session || session.archived) return
    // With none chosen for it, the one it runs in.
    await startedAgain(startLaunchOptions(session)?.permission ? session : { ...session, chosenPermission: permission, launch: { ...session.launch, permission } })
  })
  // Said at once that this page is new: loaded again, it has nothing of what it kept before.
  void takeLeftQueues([])
  window.oyakata.onOwnedTerminals((ids) => {
    setOwnedTerminals(ids)
    void takeLeftQueues(ids)
  })
  void window.oyakata.agentStatuses().then((list) => {
    for (const [id, status, end, resetsAt] of list) {
      noteTurnEnd(id, end, resetsAt)
      setStatusElsewhere(id, status)
    }
  })
  // Several windows may draw a terminal, each at its own size: the window coming to the front
  // sets the size of those it shows (one at its size already is left as it is).
  window.addEventListener('focus', () => {
    for (const [id, { drawing: d }] of entries) {
      if (d?.opened && !replaying(d) && d.host.isConnected && d.host.offsetParent) window.oyakata.resize(id, d.term.cols, d.term.rows)
    }
  })
}

/** Chats whose resume is run again: how many times in a row, and the wait now going. */
const resumedAgain = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> }>()

function forgetResumeAgain(id: string): void {
  clearTimeout(resumedAgain.get(id)?.timer)
  resumedAgain.delete(id)
}

/**
 * Chats that give up together, as when the app opens on a busy computer, are not started again
 * together: each is started at least this long after the one before, so they do not meet the
 * same load again and give up in step.
 */
const RESUME_AGAIN_GAP_MS = 20_000
let nextResumeAgainAt = 0

/** A chat whose resume ended asking to be run again (see claudeResumeAgainMs) is started after a while. */
function resumeAgainLater(id: string, e: Entry, error: string | undefined): void {
  const tries = resumedAgain.get(id)?.tries ?? 0
  const asked = claudeResumeAgainMs(error, tries)
  forgetResumeAgain(id)
  if (asked === null) return
  const now = Date.now()
  const at = Math.max(now + asked, nextResumeAgainAt)
  nextResumeAgainAt = at + RESUME_AGAIN_GAP_MS
  const wait = at - now
  const goingOn = e.goingOn
  const timer = setTimeout(() => {
    const session = sessionsSource().find((s) => s.id === id)
    // Gone, running again meanwhile, or another window's to start.
    if (!session || session.archived || entries.get(id) !== e || e.status !== 'exited' || !looksAfter(id)) return
    if (goingOn) interruptedStill(id, goingOn)
    void start(session, e, openHiddenDrawing(session, e))
  }, wait)
  resumedAgain.set(id, { tries: tries + 1, timer })
}

/** The user answered a permission prompt from the chat. */
export function approvalAnswered(id: string): void {
  window.oyakata.approvalAnswered(id)
}


export function ensure(session: Session): Entry {
  wireIpc()
  const e = entries.get(session.id)
  if (e) return e
  const entry: Entry = {
    vendor: session.vendor,
    status: 'not-started',
    statusSource: 'none',
    changes: 0,
    stream: runsChatOnly(session),
  }
  entries.set(session.id, entry)
  forgetDrawnElsewhere(session.id)
  giveFirstBack(session.id)
  return entry
}

/**
 * What a terminal printed before the app, the session host or the computer was restarted, drawn
 * above its new start once in this run (see the main process's terminalHistory.ts). It is drawn at
 * the size it was printed at, and what the terminal would answer in it goes nowhere. Then it is moved
 * up into the scrollback: a new start draws on an empty screen (a shell under Windows draws its
 * whole screen from the top), with it just above.
 */
async function restoreHistory(id: string, e: Entry, d: Drawing): Promise<void> {
  const { cols, rows } = d.term
  // A new process: main says what is from before it when it is drawn again.
  e.earlier = undefined
  const history = await window.oyakata.terminalHistory(id, rows).catch(() => null)
  if (!history) return
  d.replaying = true
  e.earlier = history
  await drawEarlier(d, history, { cols, rows })
  d.replaying = false
  safeFit(d)
}

/** What a session of another machine says when the connection to it went: it may run on there, and Restart connects again. */
function connectionLost(sessionId: string, why = notReconnectedWhy(sessionId)): string {
  const cwd = sessionsSource().find((s) => s.id === sessionId)?.cwd
  const machine = (cwd && parsePlace(cwd)?.machine?.name) || '?'
  return connectionLostWords(machine, why)
}

/** Drops the words of a cut, and draws a session's terminal from what it printed: it runs here again (see the main process's machineBack.ts). */
function drawTakenUp(id: string): void {
  const e = entries.get(id)
  const session = sessionsSource().find((s) => s.id === id)
  if (!e || !session) return
  e.exit = e.exitError = undefined
  e.starting = false
  const d = e.drawing
  if (!d) return
  d.term.reset()
  screenChanged(id)
  setStatus(id, 'not-started')
  void start(session, e, d)
}

/** The connection of a session was not made again, or it had ended there: as any that ended, its Restart is offered. */
function notReconnected(id: string, why?: NotReconnected): void {
  const e = entries.get(id)
  if (e?.status !== 'exited' || e.starting) return
  const words = connectionLost(id, why)
  if (e.stream) e.exitError = words
  else e.drawing?.term.write(`\r\n\x1b[33m${words}\x1b[0m\r\n`)
}

/**
 * Restart, or a message, for a session being reconnected: its machine is tried at once, and the
 * session taken up. Only one that does not run there any more is started again.
 */
async function reconnectFirst(session: Session, e: Entry): Promise<void> {
  if (e.starting) return
  e.starting = true
  const got = await window.oyakata.reconnectNow(session.id).catch(() => 'away' as const)
  if (got === 'back') return
  e.starting = false
  if (got === 'ended' && entries.get(session.id) === e) restart(session)
}

/** Which machine the next start of a session is for (see SpawnRequest.replacedSeen). */
const seenReplaced = new Map<string, number>()
function machineSeen(sessionId: string): { replacedSeen?: number } {
  const replacedSeen = seenReplaced.get(sessionId)
  seenReplaced.delete(sessionId)
  return replacedSeen === undefined ? {} : { replacedSeen }
}

/** The terminals that say they wait for the session host: the line goes once it has started. */
const saysSlow = new Set<Drawing>()

function noteHostSlow(slow: boolean): void {
  setHostSlow(slow)
  if (slow) for (const [id, e] of entries) saySlow(id, e)
  else {
    for (const d of saysSlow) d.term.write('\x1b8\x1b[J')
    saysSlow.clear()
  }
}

/** Says in a terminal that is being started that the session host takes long to start (a chat says it itself, see chatComposer.tsx). */
function saySlow(sessionId: string, e: Entry): void {
  const d = e.drawing
  if (!d || !e.starting || e.stream || saysSlow.has(d) || untrusted.has(sessionId) || machineOf(sessionId)) return
  saysSlow.add(d)
  d.term.write(`\x1b7\x1b[90m[${hostSlowWords()}]\x1b[0m`)
}

/** Sessions whose next start replaces the session host of their machine, the person having agreed. */
const replacingHost = new Set<string>()

/**
 * A start refused because the session host on its machine is of an earlier version: the person is
 * asked, once for each machine, whether to replace it, which ends the sessions it runs there. Those
 * refused meanwhile wait for the answer, and start again on Yes.
 */
const askToReplaceHost = hostReplaceAsk(
  (r) => confirm(t('The session host on {machine} is of an earlier version. Replacing it ends the {count} sessions it runs there. Replace it and start the sessions here?', { machine: r.machine, count: r.sessions })),
  (ids) => {
    for (const id of ids) {
      const session = sessionsSource().find((s) => s.id === id)
      if (!session) continue
      replacingHost.add(id)
      restart(session)
    }
  },
)

const openedAt = Date.now()
const saysReconnecting = new Set<Drawing>()

function unsayReconnecting(d: Drawing): void {
  if (saysReconnecting.delete(d)) d.term.write('\x1b8\x1b[J')
}

/** Starts a session; one on another machine from before the app was closed says meanwhile that it is being reconnected. */
function spawnSaying(session: Session, e: Entry, d: Drawing | null, req: Parameters<typeof window.oyakata.spawn>[0]): ReturnType<typeof window.oyakata.spawn> {
  const started = window.oyakata.spawn(req)
  if (!machineOf(session.id) || session.createdAt >= openedAt) return started
  if (!messageComes(session.id)) noteConnecting(session.id, started)
  return sayingReconnecting(started, () => window.oyakata.machineConnected(session.cwd), () => {
    if (entries.get(session.id) !== e) return () => {}
    setAwaited(session.id, true)
    if (d && e.drawing === d) {
      saysReconnecting.add(d)
      d.term.write(`\x1b7\x1b[90m[${t('Reconnecting…')}]\x1b[0m`)
    }
    return () => {
      setAwaited(session.id, false)
      if (d) unsayReconnecting(d)
    }
  })
}

export async function start(session: Session, e: Entry, d: Drawing): Promise<void> {
  // A New session page is not a session yet: its folder is not where it will run, nor its view chosen.
  if (session.draft) return
  hostRestarting.delete(session.id)
  e.starting = true
  e.stream = runsChatOnly(session)
  e.released = undefined
  e.exit = undefined
  // A new process, its end not seen yet (an adopted one prints it again when it is drawn).
  e.agentEnded = e.agentEndedTail = undefined
  d.awaitingReplay = false
  d.replayCompleted = undefined
  d.claudeDraftCancelAt = undefined
  startedIn.set(session.id, session.cwd)
  setChildren(session.id, NO_CHILDREN)
  // A new process: what it says about itself starts over.
  clearInfo(session.id)
  if (hostSlow()) saySlow(session.id, e)
  // Running still in the session host the app left running when it last went: taken up as it
  // runs, drawn again from what it printed lately, not started again.
  e.exitError = undefined
  if (await window.oyakata.adoptable(session.id)) {
    const res = await window.oyakata.spawn({
      sessionId: session.id,
      vendor: session.vendor,
      cwd: session.cwd,
      command: '',
      folders: otherProjectFolders(settingsSource(), session),
      cols: d.term.cols,
      rows: d.term.rows,
      adopt: true,
      ...(session.vendor === 'grok' && session.vendorSessionId ? { conversationId: session.vendorSessionId } : {}),
      ...(e.stream ? { stream: {} } : {}),
    })
    if (res.ok) {
      // The mark may be long gone from what is drawn again: ask the app, which has kept it.
      if (session.vendor !== 'shell' && await window.oyakata.agentEnded(session.id).catch(() => false)) e.agentEnded = true
      e.statusSource = res.statusSource
      // What it said of itself before this page was there (loaded again, or another window's) is not said again: the app kept it.
      void window.oyakata.readAgentInfo(session.id).then((info) => info && entries.get(session.id) === e && !e.agentEnded && mergeInfo(session.id, info), () => {})
      if (session.vendor === 'shell') takenUp.set(session.id, null)
      // The agent does not wait: only its setup's own terminal is gone on with.
      else if (session.worktree) void mayStart(session)
      // The previous renderer could have put a draft in this box. Its unstyled text is ambiguous.
      if (e.vendor === 'claude') e.claudeDraftEdited = true
      refusedForFolder.delete(session.id)
      // It was waiting to be asked to go on as the app went away again (an update, say): it waits on.
      const since = Date.now()
      const waits = await window.oyakata.waitsToGoOn(session.id).catch(() => null)
      // Its turn is cut short still: what is queued goes after the one that goes on with it, not before.
      if (!waits) queueRanOn(session.id)
      if (waits && !messageComes(session.id) && asksToGoOn(session.id)) {
        const cut = waits === 'background' ? 'app-background' : 'app'
        if (e.stream) goOnInTurn(session, e, cut, since)
        else {
          goOnWhenReady(session, cut, since)
          const first = firstMessages.get(session.id)
          if (first) first.takenUp = true
        }
      }
      return
    }
  }
  // Its worktree's setup, waited for in a page now gone, is waited for in this one.
  if (session.worktree && session.vendor !== 'shell' && !setupRunOf(session.id) && !(await mayStart(session))) {
    e.starting = false
    return
  }
  e.claudeDraftEdited = undefined
  e.claudeEnterPending = undefined
  e.typedLength = 0
  e.goingOn = undefined
  // Started no looser than chosen: what it really starts with becomes its options (and its chip).
  const options = startLaunchOptions(session)
  if (!sameLaunchOptions(options, session.launch)) for (const l of startOptionsListeners) l(session.id, options)
  if (e.stream) {
    await startStream(session, e)
    return
  }
  await restoreHistory(session.id, e, d)
  const how = vendorStart(settingsSource(), session)
  const kept = await withoutUnsaidConversation(session, how.command)
  if (entries.get(session.id) !== e) return
  const plan = planLaunch(kept, crypto.randomUUID(), {
    sessions: sessionsSource(),
    command: how.command,
    // Whose shell reads the line: PowerShell on Windows, here and there.
    platform: placePlatform(session.cwd, window.oyakata.platform),
  })
  if (plan.assignedId) emitVendorSession(session.id, plan.assignedId)
  if (plan.resumed) d.term.write(`\x1b[90m[${t('resuming the previous conversation')}]\x1b[0m\r\n`)
  // Its turn was cut short when the app went away (or the session host was restarted): ask it to go
  // on once it is ready, and its turn has come (see goOnNow). Set up before it starts, so its first
  // output counts towards being ready.
  const cut = plan.resumed && !messageComes(session.id) ? await wasInterrupted(session.id) : null
  if (cut && !messageComes(session.id)) goOnWhenReady(session, cut)
  const task = commandShells.get(session.id)
  commandShells.delete(session.id)
  const preview = task && 'preview' in task ? task : undefined
  // Tried again after it did not start: an end from here on is this start's.
  if (preview && e.status === 'exited') setStatus(session.id, 'not-started')
  const commandShell = task && 'file' in task ? task : undefined
  const setupShell = setupShells.get(session.id)
  const preset = window.oyakata.platform === 'win32' ? windowsShellPreset(session.windowsShell) : undefined
  const gitBash = preset?.id === 'git-bash' ? await window.oyakata.findGitBash() : null
  const shell = session.vendor === 'shell'
    ? (commandShell ?? setupShell ?? withEnvProxy(session, preset?.id, shellLaunch(preset ? { shell: windowsShellCommand(preset, gitBash) } : settingsSource())))
    : undefined
  rememberStartedShell(session.id, shell?.file)
  const asked = { cols: d.term.cols, rows: d.term.rows }
  const res = await spawnSaying(session, e, d, {
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    command: plan.command,
    folders: otherProjectFolders(settingsSource(), session),
    freshStart: !plan.resumed,
    cols: asked.cols,
    rows: asked.rows,
    findVendorSession: session.vendor === 'codex' && !plan.resumed,
    // Grok Build: the conversation it runs, given now or resumed, whose record tells its status.
    ...(session.vendor === 'grok' && (plan.assignedId ?? session.vendorSessionId) ? { conversationId: plan.assignedId ?? session.vendorSessionId } : {}),
    ...(replacingHost.delete(session.id) ? { replaceHost: true } : {}),
    ...machineSeen(session.id),
    takenVendorSessionIds: knownVendorSessions()
      .filter((k) => k.sessionId !== session.id)
      .map((k) => k.vendorSessionId),
    fastMode: session.vendor === 'claude' ? session.launch?.fast : undefined,
    shell,
    projectPreview: preview?.preview,
    ...(preview?.trusted || (session.vendor !== 'shell' && saidTrusted(session.cwd)) ? { folderTrusted: true } : {}),
    worktreeSetup: setupShell?.worktree,
    setupCommand: setupShell?.command,
    // A shell opened to sign in to an account or set its agent up runs with that account's folder, also when started again.
    env: { ...how.env, ...(session.agentAccount ? accountEnv(session.agentAccount.vendor, session.agentAccount.account.folder) : {}) },
  })
  if (!res.ok && session.vendor !== 'shell' && res.error === FOLDER_NOT_TRUSTED) return waitForTrust(session.id)
  untrusted.delete(session.id)
  if (res.ok) {
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
    // Its view may have changed size while it started (the layout settling): that size was told to
    // no terminal yet, and is not told again until it changes once more. Told now.
    if (e.drawing === d && !replaying(d) && (d.term.cols !== asked.cols || d.term.rows !== asked.rows)) window.oyakata.resize(session.id, d.term.cols, d.term.rows)
    if (res.previewUrl && e.status !== 'exited') preview?.onStarted(res.previewUrl)
  } else {
    if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
    // A preview that did not start is what Restart tries again, not a shell in its place.
    if (preview) commandShells.set(session.id, preview)
    // Not started for the mode its command would start it in: its chip says so too.
    if (res.error === SKIPPING_NOT_ALLOWED) noteStoppedSkipping(session.id)
    d.term.write(`\x1b[31m${t('Could not start: {error}', { error: whyNotStarted(res.error ?? '', t) })}\x1b[0m\r\n`)
    // What to do next. A folder that is not there has its own page, without Restart; a start that
    // was stopped or replaced needs nothing, a preview that changed says it is chosen again, and a
    // session host that is wanting says itself what to do.
    if (!refusedForFolder.has(session.id) && !wantsHost(res.error) && res.error !== AGENT_REMOVED && !/^(Stopped before it started|Started again|The preview configuration changed)/.test(res.error ?? '')) {
      d.term.write(`${preview ? t('To try again, press Restart above.') : t('To try again, press Restart above. If it still does not start, check the command in Settings → Agents.')}\r\n`)
    }
    notStarted(session.id)
    setupEnded(session.id, 1)
    if (res.replacing) askToReplaceHost(session.id, res.replacing)
  }
}

export function askCodexSideQuestion(session: Session, id: string, question: string, before: SideExchange[]) {
  const model = infoOf(session.id)?.model ?? session.launch?.model
  if (usesAcp(session)) return window.oyakata.acpSideQuestion({ id, sessionId: session.id, conversationId: session.vendorSessionId ?? '', question, before })
  if (session.vendor === 'claude') return window.oyakata.claudeSideQuestion({ id, sessionId: session.id, conversationId: session.vendorSessionId ?? '', ...(model ? { model } : {}), question, before })
  return window.oyakata.codexSideQuestion({
    id, sessionId: session.id, threadId: session.vendorSessionId ?? '',
    model: infoOf(session.id)?.model ?? session.launch?.model ?? '', question, before,
  })
}

export function cancelCodexSideQuestion(sessionId: string, id: string): void {
  window.oyakata.cancelCodexSideQuestion(sessionId, id)
}

/**
 * The session to plan a start for. Neither Claude Code nor Codex writes a record before the first
 * message, so a conversation no turn ran in, and with no record, is not one to resume: the agent
 * would only end saying it found none. One that was worked in keeps its ID (see ConversationGoneBar).
 */
async function withoutUnsaidConversation(session: Session, command: string): Promise<Session> {
  const { vendorSessionId, ...unsaid } = session
  if (!vendorSessionId || session.lastActiveAt || session.clearedAt || !isHere(session.cwd)) return session
  // Variables set for the agent can keep its records elsewhere too, so they are looked at with the command.
  const startedWith = `${command} ${settingsSource()?.agentEnv?.[session.vendor] ?? ''}`
  const none = await window.oyakata.conversationGone(session.vendor, vendorSessionId, startedWith).catch(() => false)
  if (none) beganAnew(session.id, vendorSessionId)
  return none ? unsaid : session
}

/**
 * A first message a page now gone had not sent yet. Its agent ran on, waiting (for the folder to be
 * trusted, say): it goes as it would have. Started again since (`anew`), it is given back to the
 * person to send: in the chat's message box, or in the agent's own.
 */
function takeFirstMessage(id: string, m: QueuedMessage, anew: 'closed' | 'away' | 'file' | false): void {
  const chat = sessionsSource().find((s) => s.id === id)?.view === 'chat'
  const attachments = m.attachments ?? []
  if (anew && (chat || entries.get(id)?.stream)) {
    keepFirstMessage(id, null)
    // The chat shows it as not delivered, to put back in the box.
    if (restoredSentCards(id).some((c) => c.text === m.text)) return
    addToChatDraft(id, chatPastes(m.vendor, m.text, attachments).join('\n'))
    firstMessageNotSent(id, m.text, anew === 'file' ? undefined : anew)
    return
  }
  sendWhenReady(id, m.text, undefined, { vendor: m.vendor, attachments, source: 'composer' }, undefined, Infinity, anew ? 'box' : 'send')
}

/**
 * Asks a session in a terminal to go on once its agent is ready and its turn to be asked has come.
 * One that gets to work before that (someone wrote to it, in its terminal too, or its agent went on
 * by itself) is not asked, as the main process has it (see noteWorking in main/appState.ts).
 */
function goOnWhenReady(session: Session, cut: GoOnCause, since = Date.now()): void {
  beginGoOn(session.id, since)
  sendWhenReady(session.id, goOnWords(cut), undefined, { vendor: session.vendor, attachments: [], source: 'restart' }, () => goOnNow(session.id, () => dropGoOnWaiting(session.id)))
  // Heard for as long as it waits: started again meanwhile, it may wait on (see messageComes).
  const waiting = firstMessages.get(session.id)
  const stop = onStatus((id, status) => {
    const over = firstMessages.get(session.id) !== waiting
    if (!over && (id !== session.id || status !== 'working')) return
    stop()
    if (!over) dropGoOnWaiting(session.id)
  })
}

/** Ends a chat's wait for its turn to be asked to go on, by session. */
const goOnWaits = new Map<string, () => void>()

/**
 * Asks a chat to go on once its turn to be asked has come, unless it gets to work before that, as
 * above. The wait ends with the process it is for: started again, the chat waits anew (see
 * wasInterrupted), so two waits never ask it twice.
 */
function goOnInTurn(session: Session, e: Entry, cut: GoOnCause, since = Date.now()): void {
  console.log('GOON wait ' + session.id)
  goOnWaits.get(session.id)?.()
  beginGoOn(session.id, since)
  const timer = setInterval(() => {
    if (entries.get(session.id) === e && e.status !== 'exited') {
      const turn = goOnNow(session.id, stop)
      if (!turn) return
      console.log('GOON turn ' + session.id + ' ' + turn + ' status=' + e.status)
      if (turn === true) sendMessage(session.id, goOnWords(cut), session.vendor, [], 'restart')
    }
    stop()
  }, GO_ON_LOOK_MS)
  const unwatch = onStatus((id, status) => {
    if (id === session.id) console.log('GOON status ' + id + ' ' + status)
    if (id === session.id && (status === 'working' || status === 'exited')) stop()
  })
  const stop = (): void => {
    clearInterval(timer)
    unwatch()
    if (goOnWaits.get(session.id) === stop) goOnWaits.delete(session.id)
  }
  goOnWaits.set(session.id, stop)
}

/**
 * Starts a chat-only session: Claude Code in its stream mode, its conversation continued or given
 * an ID now; or Codex through its app-server, its conversation continued or one it names.
 */
async function startStream(session: Session, e: Entry): Promise<void> {
  // Restarted by hand, the end of the process before is not told: its wait ends here.
  goOnWaits.get(session.id)?.()
  const toSend = messageComes(session.id)
  const kept = await withoutUnsaidConversation(session, vendorStart(settingsSource(), session).command)
  if (entries.get(session.id) !== e) return
  // Codex and agents over ACP name their conversation; it is continued once they have.
  const codex = usesCodexAppServer(session)
  const named = codex || usesAcp(session)
  const conversation = isSessionConversationId(kept.vendor, kept.vendorSessionId) ? kept.vendorSessionId : undefined
  const fork = named && !conversation && isValidVendorSessionId(session.forkOf) ? session.forkOf : undefined
  const beforeTurn = fork ? session.forkAt : undefined
  const options = startLaunchOptions(session)
  const plan = named
    ? { start: { resume: conversation, fork, beforeTurn, options, ...(session.workspaceIfTrusted && !conversation && !fork && !options?.permission ? { workspaceIfTrusted: true as const } : {}) }, resumed: !!conversation }
    : claudeStreamPlan(kept, session.vendorSessionId && !kept.vendorSessionId ? session.vendorSessionId : crypto.randomUUID())
  const res = await spawnSaying(session, e, null, {
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    ...vendorStart(settingsSource(), session),
    folders: otherProjectFolders(settingsSource(), session),
    cols: 0,
    rows: 0,
    fastMode: session.launch?.fast,
    stream: plan.start,
    freshStart: !plan.resumed,
    folderTrusted: saidTrusted(session.cwd),
    ...(replacingHost.delete(session.id) ? { replaceHost: true } : {}),
    ...machineSeen(session.id),
  })
  if (res.ok) {
    // Kept only once it started: a start refused (the folder is not trusted yet, say) leaves no
    // conversation behind, and the next start must be a new one, not a resume of an ID nobody made.
    if ('assignedId' in plan && plan.assignedId) emitVendorSession(session.id, plan.assignedId)
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
    // Its turn was cut short when the app went away (or the session host was restarted): asked to go
    // on when its turn has come, as a terminal's is.
    const cut = plan.resumed && !toSend ? await wasInterrupted(session.id) : null
    console.log('GOON start ' + session.id + ' resumed=' + plan.resumed + ' toSend=' + !!toSend + ' cut=' + cut + ' comes=' + messageComes(session.id))
    if (cut && !messageComes(session.id)) {
      e.goingOn = cut
      goOnInTurn(session, e, cut)
    }
    return
  }
  if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
  if (res.error === FOLDER_NOT_TRUSTED) return waitForTrust(session.id)
  untrusted.delete(session.id)
  if (res.error === SKIPPING_NOT_ALLOWED) noteStoppedSkipping(session.id)
  e.exitError = res.error
  notStarted(session.id)
  if (res.replacing) askToReplaceHost(session.id, res.replacing)
}

/**
 * Not started yet, rather than ended: it starts once the person trusts the folder on the card its
 * pane shows, so nothing reads as ended or offers a Restart that would be refused again. Still
 * starting meanwhile, so nothing starts it on its own (see attach, startHidden and startInTurn).
 */
function waitForTrust(sessionId: string): void {
  untrusted.add(sessionId)
  setStatus(sessionId, 'not-started')
}

/** Why a stream-mode session's process failed or did not start, when it said. */
export function exitError(sessionId: string): string | undefined {
  return entries.get(sessionId)?.exitError
}

/** Sessions whose start was refused because their folder was not there. */
export const refusedForFolder = new Set<string>()
/**
 * Whether a session's start was refused because its folder was not there, so it should start
 * once the folder is back. One that ended on its own (the user quit it) is not.
 */
export function refusedForMissingFolder(sessionId: string): boolean {
  return refusedForFolder.has(sessionId)
}

function restoreDrawing(id: string, e: Entry, d: Drawing): void {
  if (!e.released) return
  e.released = undefined
  if (e.exit) {
    drawOutput(id, e, d, e.exit.tail, true)
    const to = reconnectingTo(id)
    if (to) d.term.write(`\r\n\x1b[33m${reconnectingWords(to)}\x1b[0m\r\n`)
    else drawExit(d, e.exit.code)
  } else {
    d.awaitingReplay = true
  }
  window.oyakata.restoreTerminalView(id)
}

/** Shows a session's terminal inside a pane container, starting it on first show. */
export function attach(session: Session, container: HTMLElement): void {
  const e = ensure(session)
  e.mailScreenReplayed = undefined
  const d = makeDrawing(session, e)
  if (d.detached) {
    container.appendChild(d.detached.button)
    return
  }
  container.appendChild(d.host)
  openTerminal(d)
  if (parked.delete(session.id)) scheduleRelease()
  restoreDrawing(session.id, e, d)
  safeFit(d)
  if (e.status === 'not-started' && !e.starting && !held.has(session.id) && !reconnectingTo(session.id)) void start(session, e, d)
}

export function canOpenTerminalWindow(id: string): boolean {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || !d?.opened || e.stream || e.status === 'exited' || e.status === 'not-started') return false
  return !!d.detached || (!!d.host.parentElement && d.host.parentElement !== currentPool())
}

/** Whether a terminal is shown in an auxiliary window (Open terminal in new window), which belongs to this page. */
export const terminalInWindow = (id: string): boolean => !!entries.get(id)?.drawing?.detached

/** A terminal that is drawn and running: the one the Reset terminal entry applies to (a chat has none). */
export function canResetTerminal(id: string): boolean {
  const e = entries.get(id)
  const d = e?.drawing
  return !!e && !!d?.opened && !e.stream && e.status !== 'exited' && e.status !== 'not-started' && !replaying(d)
}

/**
 * What a program that crashed can leave on: mouse reporting (each kind and encoding), focus
 * reports, the other screen, bracketed paste and application cursor keys, turned off one by one;
 * then the cursor shown, and a soft reset (DECSTR) for the rest. The output kept so far stays.
 */
const INPUT_MODES_OFF = [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1015, 1016, 1047, 1049, 47, 2004, 1]
  .map((mode) => `\x1b[?${mode}l`).join('') + '\x1b[?25h\x1b>\x1b[!p'

/**
 * Puts a terminal's input back to normal: the modes above are cleared, and the agent is asked to
 * draw again by a one-column size change and back. The conversation and the agent keep running.
 */
export function resetTerminal(id: string): void {
  const d = entries.get(id)?.drawing
  if (!d || !canResetTerminal(id)) return
  d.term.write(INPUT_MODES_OFF)
  const { cols, rows } = d.term
  if (cols > 2) {
    window.oyakata.resize(id, cols - 1, rows)
    // Two size changes in a row can reach the program as one, which sees no change: let it see the first.
    setTimeout(() => {
      if (entries.get(id)?.drawing === d) window.oyakata.resize(id, d.term.cols, d.term.rows)
    }, RESET_REDRAW_MS)
  }
  d.term.focus()
}
const RESET_REDRAW_MS = 100

function moveTerminalDrawing(d: Drawing, container: HTMLElement): void {
  // Moving a focused element can schedule another frame as it loses focus. Cancel the old
  // window's queued frame after the move, while xterm still uses that window to cancel it.
  container.appendChild(d.host)
  const term = d.term as Terminal & { _core?: { _renderService?: { _renderDebouncer?: { dispose?: () => void } } } }
  term._core?._renderService?._renderDebouncer?.dispose?.()
  d.term.open(d.host)
}

/** Moves the existing drawing. Its process and all keyboard and output handling stay with this page. */
export function openTerminalWindow(session: Session): void {
  const { id, title } = session
  const d = entries.get(id)?.drawing
  if (!d || !canOpenTerminalWindow(id)) return
  if (d.detached) {
    d.detached.window.focus()
    return
  }
  const source = d.host.parentElement
  if (!source) return
  const popup = window.open('about:blank', TERMINAL_WINDOW_PREFIX + id, 'popup')
  if (!popup) return

  const doc = popup.document
  doc.title = title
  doc.documentElement.lang = document.documentElement.lang
  const updateTheme = () => { doc.documentElement.dataset.theme = document.documentElement.dataset.theme }
  updateTheme()
  const theme = new MutationObserver(updateTheme)
  theme.observe(document.documentElement, { attributeFilter: ['data-theme'] })
  for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) doc.head.appendChild(doc.importNode(sheet, true))
  doc.body.classList.add('terminal-window')
  const header = doc.createElement('header')
  const dock = doc.createElement('button')
  dock.type = 'button'
  dock.textContent = t('Return terminal to pane')
  dock.addEventListener('click', () => popup.close())
  header.appendChild(dock)
  const body = doc.createElement('main')
  body.className = 'pane-body'
  doc.body.append(header, body)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'terminal-window-focus'
  button.textContent = t('Show terminal window')
  button.addEventListener('click', () => popup.focus())
  source.appendChild(button)
  d.detached = { window: popup, button }
  moveTerminalDrawing(d, body)
  const size = new ResizeObserver(() => safeFit(d))
  size.observe(body)
  popup.addEventListener('pagehide', () => {
    theme.disconnect()
    size.disconnect()
    const original = button.parentElement
    button.remove()
    d.detached = undefined
    if (entries.get(id)?.drawing !== d) return
    const pane = original?.isConnected ? original : poolElement()
    moveTerminalDrawing(d, pane)
    if (pane === currentPool()) parkDrawing(id, true)
    else showSession(id)
  }, { once: true })
  showSession(id)
  d.term.focus()
}

/**
 * Starts a session that is not shown (a tab behind another), in the hidden pool, so it runs
 * and takes its first message at once. Also prepares a released view for a background action.
 * `replacedSeen`: see SpawnRequest, for this start of it only.
 */
export function startHidden(session: Session, replacedSeen?: number): void {
  const e = ensure(session)
  if (replacedSeen !== undefined && e.status === 'not-started' && !e.starting) seenReplaced.set(session.id, replacedSeen)
  const d = openHiddenDrawing(session, e)
  restoreDrawing(session.id, e, d)
  if (held.has(session.id)) heldStarts.set(session.id, session)
  else if (e.status === 'not-started' && !e.starting && !reconnectingTo(session.id)) void start(session, e, d)
}

export function openHiddenDrawing(session: Session, e: Entry): Drawing {
  const d = makeDrawing(session, e)
  openTerminal(d)
  if (d.host.parentElement === currentPool() && !parked.has(session.id)) parkDrawing(session.id, false)
  return d
}

/** Sessions being started for a message of the person's: that is what comes next, not a word to go on with a turn cut short. */
const startedToSend = new Set<string>()
/** Whether a message is on its way to a session being started or taken up: that is what it goes on with. */
const messageComes = (id: string): boolean => startedToSend.has(id) || firstMessages.has(id) || waitingFirstMessage(id) !== null

/** Sends a phone's message once the agent it was started for is ready; one that does not go in time is not sent later, and the phone is told. */
export function sendForPhone(sessionId: string, text: string, files: { vendor: string; attachments: readonly ChatAttachment[]; source: 'phone' | 'bot' | 'answer' }, onDone?: (sent: boolean) => void, stillWanted?: () => boolean): void {
  const done = (sent: boolean) => {
    onDone?.(sent)
    // One answered on this computer is said there, in the box it was written in.
    if (!sent && files.source !== 'answer') window.oyakata.phoneMessageNotSent(sessionId)
  }
  sendWhenReady(sessionId, text, done, files, stillWanted, FIRST_MESSAGE_TIMEOUT_MS)
}

/** Starts a session that is not running, unseen, and sends it `text` once its agent is ready; `onSent` hears whether it went. */
export function startToSend(session: Session, text: string, attachments: readonly ChatAttachment[], source: 'phone' | 'bot' | 'answer', onSent?: (sent: boolean) => void, stillWanted?: () => boolean): void {
  startedToSend.add(session.id)
  const e = ensure(session)
  if ((e.status === 'exited' || reconnectingTo(session.id)) && !e.starting) restart(session)
  else startHidden(session)
  sendForPhone(session.id, text, { vendor: session.vendor, attachments, source }, (sent) => {
    startedToSend.delete(session.id)
    onSent?.(sent)
  }, stillWanted)
}

/** The pause between two sessions started in turn, so a window opened on many is not slowed. */
const IN_TURN_GAP_MS = 300

/** How often an agent waiting to start in turn asks whether its turn has come. */
const START_TURN_LOOK_MS = 250

/**
 * Waits for the agent's turn to start, decided for every window together (one at a time, a while
 * apart, with room on the computer): agents loading all together, as when every session started
 * again on a replaced session host, held the computer up. False when the session went or was
 * started (shown, say) meanwhile.
 */
async function startTurnFor(id: string, passedOver: () => boolean): Promise<boolean> {
  const since = Date.now()
  for (;;) {
    if (passedOver()) return false
    // With no answer (the main process going away), it starts as before.
    if (await window.oyakata.startTurn(id, since).catch(() => true)) return true
    await new Promise((r) => setTimeout(r, START_TURN_LOOK_MS))
  }
}

/** Sessions waiting to be started in turn, and whether the turn is going. */
type StartRequest = { id: string; vendor: Session['vendor'] }
const inTurn: StartRequest[] = []
let inTurnRunning = false
// Disposing a session cancels even a request still asking the host. Waking it makes a new request.
const pendingStarts = new Map<string, StartRequest>()

/**
 * Starts these sessions one after another, in the hidden pool, each once the one before has
 * started, their conversations continued: the tabs of the panes when the app opens, so a tab behind
 * another runs as the one in front does. One the session host runs still is left running there:
 * its status comes from the main process, and its terminal is made when it is shown (taken up
 * then), but for one still to be asked to go on. One started meanwhile (shown, say) is passed over. The agents wait for their turns
 * (see startTurnFor); the shells, which start quickly, go ahead of them.
 */
export function startInTurn(sessions: readonly Session[]): void {
  // Each window comes here as it opens: with no session shown in it, it still hears how they all are.
  wireIpc()
  const requests = sessions.map(({ id, vendor }) => ({ id, vendor }))
  for (const request of requests) pendingStarts.set(request.id, request)
  void (async () => {
    const runs = await Promise.all(sessions.map((s) => window.oyakata.adoptable(s.id).then(async (left) => left && !(await window.oyakata.waitsToGoOn(s.id))).catch(() => false)))
    const next = requests.filter((request, i) => {
      if (pendingStarts.get(request.id) !== request) return false
      if (!runs[i]) return true
      pendingStarts.delete(request.id)
      hostRestartOver(request.id)
      return false
    })
    inTurn.unshift(...next.filter((s) => s.vendor === 'shell'))
    inTurn.push(...next.filter((s) => s.vendor !== 'shell'))
    if (inTurnRunning) return
    inTurnRunning = true
    while (inTurn.length) {
      const request = inTurn.shift()!
      const { id } = request
      if (pendingStarts.get(id) !== request) continue
      const current = () => sessionsSource().find((s) => s.id === id && !s.archived && !s.draft)
      const session = current()
      if (!session) {
        pendingStarts.delete(id)
        hostRestartOver(id)
        continue
      }
      const e = ensure(session)
      const passedOver = () => pendingStarts.get(id) !== request || !current() || e.status !== 'not-started' || !!e.starting || held.has(id)
      // An agent waits for its turn (see startTurn in the main process); a shell starts quickly.
      const ready = !reconnectingTo(id) && (session.vendor === 'shell' || await startTurnFor(id, passedOver))
      if (pendingStarts.get(id) !== request) continue
      const latest = ready && !passedOver() && current()
      pendingStarts.delete(id)
      if (!latest) {
        hostRestartOver(id)
        continue
      }
      await start(latest, e, openHiddenDrawing(latest, e))
      await new Promise((r) => setTimeout(r, IN_TURN_GAP_MS))
    }
    inTurnRunning = false
  })()
}

/**
 * Starts again the sessions whose terminals ended with the session host as it was restarted (see
 * onHostRestarted), those this window looked after, their conversations continued: one shown at
 * once, as when the app opens, the others in turn (see startInTurn). `working`: those cut off in the
 * middle of a turn, asked to go on; `background`: those told that what they left in the background stopped. One started again meanwhile (its Restart pressed) is left as it is.
 */
export function startAgainAfterHostRestart(ids: readonly string[], working: readonly string[], background: readonly string[]): void {
  noteInterrupted(working, background)
  // Those that ended with the host and are not this window's to start.
  for (const id of [...hostRestarting]) if (!ids.includes(id)) hostRestartOver(id)
  const later: Session[] = []
  for (const id of ids) {
    const session = sessionsSource().find((s) => s.id === id)
    if (!session || session.archived || session.draft) {
      hostRestartOver(id)
      continue
    }
    forgetResumeAgain(id)
    restartsAfterTurn.delete(id)
    // What is queued goes after the turn that goes on with the one cut off, not as the agent starts.
    if (!queuePause(id)) pauseStopped(id)
    const e = entries.get(id)
    if (e) {
      if (e.starting || (e.status !== 'exited' && e.status !== 'not-started')) {
        hostRestartOver(id)
        continue
      }
      e.exit = undefined
      const d = e.drawing
      if (d) {
        d.term.reset()
        screenChanged(id)
      }
      setStatus(id, 'not-started')
      if (d && !held.has(id) && (d.detached || (d.host.parentElement && d.host.parentElement !== currentPool()))) {
        void start(session, e, d)
        continue
      }
    }
    later.push(session)
  }
  startInTurn(later)
}

/**
 * A Windows PowerShell made to set an agent up follows the proxy the environment names (see
 * windowsEnvProxy.ts): the vendor's install command, typed in it unchanged, can then go out where
 * the proxy is named only there.
 */
function withEnvProxy(session: Session, preset: string | undefined, launch: { file: string; args: string[] } | undefined): { file: string; args: string[] } | undefined {
  if (!session.setup || preset !== 'powershell' || !launch) return launch
  return { file: launch.file, args: [...launch.args, '-NoExit', '-EncodedCommand', powershellEncoded(POWERSHELL_ENV_PROXY)] }
}

/** The shells that run a setup command in place of a shell. */
const setupShells = new Map<string, SetupShell>()
type CommandShell = { file: string; args: string[] } | { preview: string; trusted?: true; onStarted: (url: string) => void }
const commandShells = new Map<string, CommandShell>()
const setupDoneListeners = new Set<(shellId: string) => void>()

/** The new tab uses this launch once; a later restart opens an ordinary shell, unless it was a preview that did not start. */
export function prepareCommandShell(id: string, launch: CommandShell): void {
  commandShells.set(id, launch)
}

/** Told when a setup command succeeded, so its shell can go. */
export function onSetupDone(listener: (shellId: string) => void): () => void {
  setupDoneListeners.add(listener)
  return () => setupDoneListeners.delete(listener)
}

/** Sessions asked to start unseen while held. One made just now may not be listed yet when it is let go. */
const heldStarts = new Map<string, Session>()

/**
 * Lets a held session start. The moment its worktree is made it can still be listed as before: as its
 * New session page, or in the folder it is moved from. It starts where it was asked to, or waits
 * until it is listed as started: never in the project's own folder in place of its worktree.
 */
function release(sessionId: string, until = Date.now() + 10_000): void {
  const listed = sessionsSource().find((s) => s.id === sessionId)
  const asked = heldStarts.get(sessionId)
  const session = asked && listed?.cwd !== asked.cwd ? asked : listed?.draft ? undefined : listed
  if (!session && held.has(sessionId) && Date.now() < until) {
    setTimeout(() => release(sessionId, until), 20)
    return
  }
  heldStarts.delete(sessionId)
  if (held.delete(sessionId) && session && !session.archived) startHidden(session)
}

/**
 * Runs a new worktree's setup command in a shell session (listed a moment after this is called),
 * its session's agent starting once it succeeds when `waiting`, else at once.
 */
export function runSetup(sessionId: string, shellId: string, launch: SetupShell, waiting: boolean): void {
  if (waiting) held.add(sessionId)
  setupShells.set(shellId, launch)
  noteSetup(sessionId, { state: 'running', shellId, waiting, launch })
  const until = Date.now() + 10_000
  const timer = setInterval(() => {
    const shell = sessionsSource().find((s) => s.id === shellId)
    if (!shell && Date.now() < until) return
    clearInterval(timer)
    if (shell) startHidden(shell)
    else setupEnded(shellId, 1)
  }, 50)
}

function setupEnded(shellId: string, code: number | null): void {
  const sessionId = setupShells.has(shellId) ? setupSessionOf(shellId) : undefined
  if (!sessionId) return
  if (code !== 0) return noteSetup(sessionId, { ...setupRunOf(sessionId)!, state: 'failed' })
  noteSetup(sessionId, null)
  setupShells.delete(shellId)
  release(sessionId)
  for (const l of setupDoneListeners) l(shellId)
}

/** What runs once the person allows a repository's command, by session. */
const askedSetups = new Map<string, () => void>()

/** Shows a repository's setup command, the session's agent waiting for the answer; `run` starts it if allowed. */
export function askSetup(sessionId: string, command: string, run: () => void): void {
  held.add(sessionId)
  askedSetups.set(sessionId, run)
  noteSetup(sessionId, { ...setupRunOf(sessionId), state: 'asking', shellId: '', waiting: true, command })
}

/** Holds a session's agent while it is looked up whether its repository asks for a setup. */
export function holdForSetup(sessionId: string, tree: SessionWorktree, from?: string): void {
  held.add(sessionId)
  noteSetup(sessionId, { state: 'looking', shellId: '', waiting: true, tree, ...(from ? { from } : {}) })
}

/** Looks for the setup of a session's worktree, and asks, as when the worktree was made (see setUpWorktree). */
let lookForSetup: (sessionId: string, tree: SessionWorktree, from?: string) => void = (id) => startWithoutSetup(id)
export function setSetupLook(look: typeof lookForSetup): void {
  lookForSetup = look
}

/** The shells taken up as they ran on while the app was closed, and how each has ended since. */
const takenUp = new Map<string, { code: number | null } | null>()
/** How often a session waiting for its setup in another window is looked at again. */
const ELSEWHERE_LOOK_MS = 1000

/**
 * Whether a session about to start has no setup of its worktree to wait for. One a page now gone
 * left is gone on with here: asked about again, waited for where its command ran on, or said to be
 * cut off, for the person to run it again.
 */
async function mayStart(session: Session): Promise<boolean> {
  const { id } = session
  const setup = await window.oyakata.takeSetup(id).catch(() => null)
  if (!setup) return true
  if (setup === 'elsewhere') {
    setTimeout(() => {
      const e = entries.get(id)
      if (e?.drawing && e.status === 'not-started' && !e.starting && !held.has(id)) void start(session, e, e.drawing)
    }, ELSEWHERE_LOOK_MS)
    return false
  }
  if (setup.waiting) {
    held.add(id)
    heldStarts.set(id, session)
  }
  // Said at once, so nothing takes it twice.
  noteSetup(id, setup)
  if (!setup.shellId) lookForSetup(id, setup.tree ?? session.worktree!, setup.from)
  else if (setup.state === 'running') void goOnWithSetup(id, setup)
  return !setup.waiting
}

/** Goes on with a setup command that may have run on in its shell. */
async function goOnWithSetup(sessionId: string, setup: KeptSetup): Promise<void> {
  const shell = sessionsSource().find((s) => s.id === setup.shellId)
  if (shell) {
    startHidden(shell)
    for (const until = Date.now() + 15_000; Date.now() < until && entries.get(shell.id)?.starting; ) await new Promise((r) => setTimeout(r, 50))
  }
  if (setupRunOf(sessionId)?.state !== 'running') return
  if (!shell || !takenUp.has(shell.id) || !setup.launch) return noteSetup(sessionId, { ...setupRunOf(sessionId)!, state: 'closed' })
  setupShells.set(shell.id, setup.launch)
  const ended = takenUp.get(shell.id)
  if (ended) setupEnded(shell.id, ended.code)
}

/** The person allowed the command that is shown. */
export function allowSetup(sessionId: string): void {
  const run = askedSetups.get(sessionId)
  askedSetups.delete(sessionId)
  if (run) run()
  else startWithoutSetup(sessionId)
}

/** Runs a session's setup command again, in the same shell. */
export function retrySetup(sessionId: string): void {
  const run = setupRunOf(sessionId)
  const shell = run && sessionsSource().find((s) => s.id === run.shellId)
  // Its shell was closed meanwhile: nothing to run it in, and the agent need not wait longer.
  if (!run || !shell) return startWithoutSetup(sessionId)
  if (run.launch) setupShells.set(shell.id, run.launch)
  noteSetup(sessionId, { ...run, state: 'running' })
  restart(shell)
}

/** Starts a session's agent without waiting for its setup any longer, which goes on if running. */
export function startWithoutSetup(sessionId: string): void {
  waitNoMore(sessionId)
  release(sessionId)
}

function waitNoMore(sessionId: string): void {
  askedSetups.delete(sessionId)
  const run = setupRunOf(sessionId)
  noteSetup(sessionId, run?.state === 'running' ? { ...run, waiting: false } : null)
}

const RELEASE_MS = 30_000
const RECENT_RELEASE_MS = 5 * 60_000
const RECENT_LIMIT = 6
const parked = new Map<string, { since: number; shown: boolean; retryAt?: number }>()
let releaseTimer: ReturnType<typeof setTimeout> | undefined

export function parkDrawing(id: string, shown: boolean): void {
  const e = entries.get(id)
  if (!e || e.stream) return
  parked.delete(id)
  parked.set(id, { since: Date.now(), shown })
  scheduleRelease()
}

/** One timer for the next hidden view due to go. Only previously shown views count as recent. */
export function scheduleRelease(): void {
  clearTimeout(releaseTimer)
  releaseTimer = undefined
  const now = Date.now()
  let recent = 0
  let next = Infinity
  for (const [id, at] of [...parked].reverse()) {
    const e = entries.get(id)
    const d = e?.drawing
    if (!e || !d || e.stream || d.host.parentElement !== currentPool()) {
      parked.delete(id)
      continue
    }
    const delay = at.shown && recent++ < RECENT_LIMIT ? RECENT_RELEASE_MS : RELEASE_MS
    let due = Math.max(at.since + delay, at.retryAt ?? 0)
    if (due <= now) {
      // A held start or a pending input still uses the view (a message left in Claude Code's box
      // too, Enter pressed again for it). A failed start's message may only exist in xterm, so keep
      // that view until an explicit restart or close.
      if (e.status === 'exited' && !e.exit) {
        parked.delete(id)
        continue
      }
      if (e.starting || held.has(id) || replaying(d) || firstMessages.has(id) || composing.has(id) ||
          (inputFreeAt.get(id) ?? 0) + 2 * SUBMIT_CHECK_MS > now || signInStateOf(id) === 'signing-in' ||
          (e.vendor === 'claude' && unsentInBox(id))) {
        due = at.retryAt = now + RELEASE_MS
      } else {
        const { baseY, viewportY } = d.term.buffer.active
        e.released = { cols: d.term.cols, rows: d.term.rows, linesBack: baseY - viewportY }
        window.oyakata.releaseTerminalView(id)
        disposeDrawing(id, e)
        continue
      }
    }
    next = Math.min(next, due)
  }
  if (Number.isFinite(next)) releaseTimer = setTimeout(scheduleRelease, Math.max(0, next - now))
}

/** Parks a session's view once its pane stops showing it. The process keeps running. */
export function detach(sessionId: string, container: HTMLElement): void {
  const d = entries.get(sessionId)?.drawing
  if (d?.detached?.button.parentElement === container) d.detached.button.remove()
  if (!d || d.host.parentElement !== container) return
  poolElement().appendChild(d.host)
  parkDrawing(sessionId, true)
}

/** After the terminal was hidden (by the chat view): fit it to its pane and redraw every row. */
export function showSession(sessionId: string): void {
  const e = entries.get(sessionId)?.drawing
  if (!e || !e.opened) return
  safeFit(e)
  e.term.refresh(0, e.term.rows - 1)
}

/**
 * Stops and starts a session again. It resumes its conversation when one is
 * known; with `fresh`, it starts a new conversation instead (the caller
 * forgets the stored vendor ID).
 */
export function restart(session: Session, options: { fresh?: boolean } = {}): void {
  void startedAgain(session, options)
}

/** The same, resolving once its new process runs or did not start. */
async function startedAgain(session: Session, options: { fresh?: boolean } = {}): Promise<void> {
  // Started by hand: it waits for nothing.
  if (held.has(session.id)) waitNoMore(session.id)
  held.delete(session.id)
  heldStarts.delete(session.id)
  restartsAfterTurn.delete(session.id)
  forgetResumeAgain(session.id)
  const e = ensure(session)
  if (!options.fresh && reconnectingTo(session.id)) return reconnectFirst(session, e)
  const d = openHiddenDrawing(session, e)
  // Said before the start under way ends of it. What was written to the conversation left behind is not for the new one.
  if (options.fresh) giveWaitingBack(session.id)
  const over = noteConnectingAgain(session.id)
  window.oyakata.kill(session.id, !options.fresh)
  d.term.reset()
  screenChanged(session.id)
  const { vendorSessionId: _forgotten, forkOf: _source, ...withoutId } = session
  try {
    await start(options.fresh ? withoutId : session, e, d)
  } finally {
    over(entries.get(session.id) === e && e.status !== 'exited' && e.status !== 'not-started')
  }
}

/** A turn under way, or a question it asked: started again now, it would be cut off. */
const TURN_UNDER_WAY: readonly SessionStatus[] = ['working', 'needs-approval']
/** Sessions to start again once their turn ends, each as it was last asked for (a later change wins). */
const restartsAfterTurn = new Map<string, Session>()
let stopWatchingTurns: (() => void) | null = null

/**
 * Starts a session again with new options once the turn under way has ended, or now when none is:
 * for a chat that takes them only as it starts (Grok Build's flags), so the change comes with the
 * next turn, as a Codex chat's does, rather than stopping this one.
 */
export function restartAfterTurn(session: Session): void {
  if (!TURN_UNDER_WAY.includes(statusOf(session.id))) {
    restartsAfterTurn.delete(session.id)
    restart(session)
    return
  }
  restartsAfterTurn.set(session.id, session)
  stopWatchingTurns ??= onStatus((id, status) => {
    if (!restartsAfterTurn.has(id) || TURN_UNDER_WAY.includes(status)) return
    clearTimeout(turnEndLooks.get(id))
    // Messages kept while it worked go as the turn ends (useHeldRelease) and start the next turn:
    // started again now, they would be lost. Looked at again a moment later, it waits for that turn.
    turnEndLooks.set(id, setTimeout(() => {
      turnEndLooks.delete(id)
      const waiting = restartsAfterTurn.get(id)
      const now = statusOf(id)
      if (!waiting || TURN_UNDER_WAY.includes(now)) return
      restartsAfterTurn.delete(id)
      if (!restartsAfterTurn.size) {
        stopWatchingTurns?.()
        stopWatchingTurns = null
      }
      // Ended or stopped meanwhile: it takes the options when it is next started.
      if (now !== 'exited' && now !== 'not-started') restart(waiting)
    }, TURN_END_LOOK_MS))
  })
}
/** How long after a turn ends the app looks again whether a kept message started the next one. */
const TURN_END_LOOK_MS = 1500
const turnEndLooks = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * Continues a terminal session's conversation as a chat with no terminal (Claude Code's stream
 * mode): its agent is stopped and waited for first, so only one process writes the conversation.
 * One held for its new worktree's setup starts once that is done.
 */
export async function continueInChat(session: Session): Promise<void> {
  const e = ensure(session)
  await window.oyakata.stopProcess(session.id, true)
  const d = openHiddenDrawing(session, e)
  d.term.reset()
  screenChanged(session.id)
  if (held.has(session.id)) {
    e.exit = undefined
    setStatus(session.id, 'not-started')
    heldStarts.set(session.id, session)
    return
  }
  await start(session, e, d)
}

type ModelFlaggedListener = (sessionId: string, from: string, to?: string) => void
const modelFlaggedListeners = new Set<ModelFlaggedListener>()

/** Fires when a model's safety measures flag a session's request. */
export function onModelFlagged(listener: ModelFlaggedListener): () => void {
  modelFlaggedListeners.add(listener)
  return () => void modelFlaggedListeners.delete(listener)
}

type StartOptionsListener = (sessionId: string, options: LaunchOptions | undefined) => void
const startOptionsListeners = new Set<StartOptionsListener>()

/** Fires when a session starts with other options than its own: a permission mode looser than chosen. */
export function onStartOptions(listener: StartOptionsListener): () => void {
  startOptionsListeners.add(listener)
  return () => startOptionsListeners.delete(listener)
}

/** Fires when a session's vendor conversation ID becomes known or changes. */
export function onVendorSession(listener: VendorSessionListener): () => void {
  vendorSessionListeners.add(listener)
  return () => vendorSessionListeners.delete(listener)
}

/** Fires when a session cleared its conversation (`/clear`). */
export function onCleared(listener: (sessionId: string) => void): () => void {
  clearedListeners.add(listener)
  return () => clearedListeners.delete(listener)
}

function emitVendorSession(sessionId: string, vendorSessionId: string): void {
  for (const l of vendorSessionListeners) l(sessionId, vendorSessionId)
}

/** Stops the process and forgets the terminal. */
export function dispose(sessionId: string): void {
  restartsAfterTurn.delete(sessionId)
  window.oyakata.kill(sessionId)
  forgetTerminal(sessionId)
}

/** Lets go of cached terminal state after a process has been told to stop. */
function forgetTerminal(sessionId: string): void {
  pendingStarts.delete(sessionId)
  const e = entries.get(sessionId)
  const drewElsewhere = forgetDrawnElsewhere(sessionId)
  forgetWorking(sessionId)
  // Gone (removed, archived): it does not start by itself when its folder comes back.
  refusedForFolder.delete(sessionId)
  // Nor when the setup it waited for succeeds.
  held.delete(sessionId)
  hostRestarting.delete(sessionId)
  heldStarts.delete(sessionId)
  commandShells.delete(sessionId)
  startedIn.delete(sessionId)
  outputAt.delete(sessionId)
  inputFreeAt.delete(sessionId)
  forgetGoOn(sessionId)
  forgetResumeAgain(sessionId)
  forgetUsageLimit(sessionId, false)
  pauseStopped(sessionId)
  entered.delete(sessionId)
  setChildren(sessionId, NO_CHILDREN)
  if (e) {
    clearInfo(sessionId)
    disposeDrawing(sessionId, e)
    scheduleRelease()
    entries.delete(sessionId)
  }
  // It no longer runs: a session brought back (from the archive) starts from not started.
  if (e || drewElsewhere) tellStatus(sessionId, 'not-started')
}

function disposeDrawing(id: string, e: Entry): void {
  parked.delete(id)
  const d = e.drawing
  if (!d) return
  e.drawing = undefined
  d.detached?.button.remove()
  d.detached?.window.close()
  if (d.screenTimer) clearTimeout(d.screenTimer)
  d.term.dispose()
  d.host.remove()
  screenChanged(id)
  clearHoveredFor(id)
}

/**
 * A session taken away (removed, archived) is not working any more: it must not be asked to
 * continue at the next start, nor keep the computer awake. Its exit, which comes later, is
 * not heard (its terminal is gone), so it is forgotten here.
 */
function forgetWorking(id: string): void {
  forgetInterrupted(id)
}

/** Folders trusted just now, before the saved settings show it. */
const trustedNow = new Map<string, string>()
let saveFolderTrust: (folder: string) => Promise<void> = async () => {}

/** Tells the pool how to keep a folder the user trusted. */
export function setFolderTrustSaver(save: (folder: string) => Promise<void>): void {
  saveFolderTrust = save
}

let keepAddedFolder: (sessionId: string, folder: string, add: boolean) => void = () => {}

/** Tells the pool how to keep a folder added to a session, or one taken away. */
export function setAddedFolderSaver(save: (sessionId: string, folder: string, add: boolean) => void): void {
  keepAddedFolder = save
}

/** Another machine answers to a name: folders trusted on the one before are asked about again. */
export function forgetTrustedOn(machine: string): void {
  for (const folder of trustedNow.keys()) if (isOnMachine(folder, machine)) trustedNow.delete(folder)
}

/** A trusted folder is in the saved settings now, with its place: where it leads is looked at from here on, at each start. */
export function linkTrustSaved(folder: string): void {
  for (const [cwd, answered] of trustedNow) if (answered === folder) trustedNow.delete(cwd)
}

/** Whether a start may say its folder is trusted: of one on this computer the main process looks where it is by now. */
const saidTrusted = (cwd: string): boolean => (!isHere(cwd) && folderTrustedHere(settingsSource(), cwd)) || insideAny(trustedNow.keys(), cwd)

/** Whether a folder may be added with no question: one known to be a link is asked about, as it may lead elsewhere by now. */
export function folderTrusted(folder: string): boolean {
  return trustedWithoutLook(settingsSource(), folder)
}

/** Adds a folder the user picked to a session. Its agent gets it once that is saved (see giveChangedFolders). */
export function addFolder(session: Session, folder: string): boolean {
  // One of the project's that was not trusted yet is not given so far: trusting it here changes that.
  if (folderTrusted(folder) && !isNewSessionFolder(settingsSource(), session, folder)) return false
  // Added once the trust is kept with where it leads: the app gives the agent no other.
  void saveFolderTrust(folder).then(() => keepAddedFolder(session.id, folder, true))
  return true
}

export function removeFolder(session: Session, folder: string): void {
  keepAddedFolder(session.id, folder, false)
}

/**
 * The folders added to a running session changed, and the app has them: its agent is given them,
 * at once where it can be (`added` for a Claude Code chat with no terminal), else by starting it
 * again once its turn has ended.
 */
export function giveChangedFolders(session: Session, added?: string): void {
  const status = statusOf(session.id)
  const stream = entries.get(session.id)?.stream
  // One not running has them when it next starts; so does a terminal whose conversation could not be resumed.
  if (status === 'exited' || status === 'not-started' || (!runsChatOnly(session) && !session.vendorSessionId)) return
  if (added && stream) void window.oyakata.streamAddDirectory(session.id, added).then((ok) => ok || restartAfterTurn(session), () => restartAfterTurn(session))
  else restartAfterTurn(session)
}

/** Whether a chat waits for the user to say its folder may be trusted. */
export function needsFolderTrust(sessionId: string): boolean {
  return untrusted.has(sessionId)
}

const insideAny = (trusted: Iterable<string>, folder: string): boolean => folderTrustedHere({ commands: {}, trustedFolders: [...trusted] }, folder)

/** The user trusts the chat's folder: it is kept, and the chat starts, with the others that wait for the same folder. */
export function trustFolderAndStart(session: Session): void {
  trustFolderHere(folderToTrust(session), session)
}

/** The user trusts a folder: it is kept, and `asked` (whose card said so) and the chats that wait for that folder start. */
export function trustFolderHere(folder: string, asked?: Session): void {
  void saveFolderTrust(folder)
  trustedNow.set(folder, folder)
  const waiting = sessionsSource().filter((s) => s.id !== asked?.id && untrusted.has(s.id) && insideAny([folder], folderToTrust(s)))
  for (const s of [...(asked ? [asked] : []), ...waiting]) {
    trustedNow.set(s.cwd, folder)
    untrusted.delete(s.id)
    // Told now: what it said while it waited reads as an approval once the card is gone.
    setStatus(s.id, 'not-started')
    restart(s)
  }
}

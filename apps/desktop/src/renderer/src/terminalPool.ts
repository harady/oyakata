// Slot-and-pool terminals.
//
// Panes borrow a session's terminal view. Hidden views are parked briefly for
// a quick switch back, then released. The process and its recent output stay
// in the session host, so a later view can replay the output.

import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal, type IBufferLine, type ILink, type ITheme } from '@xterm/xterm'
import { quietSelectionRedraws } from './xtermQuietSelection'
import { muteReplayReplies } from './xtermReplayInput'
import { LINK_MENU_EVENT, type TerminalLink } from './chatTerminal'
import { streamingReplyOf } from './streamingReplies'
import {
  chatPastes,
  claudePermissionOnScreen,
  findPathsInLine,
  mergeAgentInfo,
  shellLaunch,
  windowsShellPreset,
  folderTrustedHere,
  FOLDER_NOT_TRUSTED,
  windowsShellCommand,
  pathForTerminal,
  isTerminalYenKey,
  osc52Text,
  terminalClipboardWrites,
  terminalDropPastes,
  type AgentInfo,
  type VendorId,
  type ChatAttachment,
  type KeyStep,
  conversationIdFromHook,
  claudeStreamPlan,
  planLaunch,
  isValidVendorSessionId,
  isCodexCompactCommand,
  runsChatOnly,
  usesAcp,
  usesCodexAppServer,
  sameLaunchOptions,
  startLaunchOptions,
  type LaunchOptions,
  selectorOpen,
  codexModelSwitchMenu,
  type CodexModelSwitchMenu,
  compactionNews,
  signInCommand,
  signInNews,
  signedInShown,
  claudeInputEmpty,
  claudeInputHolds,
  claudeInputTyped,
  codexInputEmpty,
  vendorCommand,
  vendorEnv,
  type AppSettings,
  type Session,
  type SessionStatus,
  type TerminalPalette,
  type SessionWorktree,
  childrenAfter,
  describeChild,
  type AgentChild,
  type MailNotNow,
  screenShape,
} from '@oyakata/core'
import type { StatusSource, TerminalSize } from '../../shared/api'
import { TERMINAL_WINDOW_PREFIX } from '../../shared/api'
import { FOR_THE_LOG } from '../../shared/pageLog'
import { t } from './i18n'
import { noteSignIn, signInStateOf } from './signIn'
import { noteCompacting } from './compacting'
import { noteSetup, setupRunOf, setupSessionOf } from './worktreeSetupBar'
import { droppedFiles, openFile } from './files'
import { openInBrowser } from './browserOpen'
import { firstMessageDone, firstMessageWaiting } from './firstMessages'

interface Drawing {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  /** Reads the screen once its output settles (Claude Code's permission mode). */
  screenTimer: ReturnType<typeof setTimeout> | null
  /** Finds text in the terminal; loaded the first time it is searched. */
  search: SearchAddon | null
  opened: boolean
  awaitingReplay: boolean
  replaying: boolean
  replayCompleted?: true
  linesBack: number
  detached?: { window: Window; button: HTMLButtonElement }
  /** A key that may have cleared the idle Claude Code composer, awaiting its next live draw. */
  claudeDraftCancelAt?: number
}

interface Entry {
  vendor: VendorId
  drawing?: Drawing
  /** The size at which the program printed the output we will replay. */
  released?: { cols: number; rows: number; linesBack: number }
  exit?: { code: number; tail: string }
  /** As where its process runs keeps it (see shared/statusTracker.ts), told by the main process. */
  status: SessionStatus
  /** Started, its status not told yet: not to be started again meanwhile (shown while started in turn). */
  starting?: boolean
  statusSource: StatusSource
  /** Counts every status change, so a sender can tell whether anything happened since. */
  changes: number
  /**
   * Claude Code in its stream mode (a chat with no terminal): its terminal here stays empty, and
   * messages and interrupts go to the main process as lines (see claudeStreamSessions.ts).
   */
  stream: boolean
  /** Why its process failed, when it said (a stream-mode session's error output). */
  exitError?: string
  /** A hidden screen was already replayed for held mail in this idle period. */
  mailScreenReplayed?: true
  /**
   * Since when held mail has found no input box on its screen in this idle period, and whether the
   * log has been told what the screen showed instead (see mailNotTypedWhy).
   */
  noInputBoxSince?: number
  noInputBoxTold?: true
  /** A plain example may look exactly like someone's draft. Keep evidence of input until it is sent. */
  claudeDraftEdited?: true
  claudeEnterPending?: true
}

type StatusListener = (sessionId: string, status: SessionStatus) => void

const entries = new Map<string, Entry>()
/** The shell each Shell session's terminal was started with (changing the setting does not change a running one). One started before this was kept is not here: its shell is not known. */
const STARTED_SHELL_KEY = 'oyakata:started-shell:'
const startedShells = new Map<string, string | undefined>()
/** Kept past a restart, one key a session (windows must not overwrite each other's): a terminal the session host kept running is taken over with the shell it has. */
function rememberStartedShell(sessionId: string, file: string | undefined): void {
  startedShells.set(sessionId, file)
  try {
    localStorage.setItem(STARTED_SHELL_KEY + sessionId, file ?? '')
  } catch { /* Not kept: the shell is then not known after a restart. */ }
}
/** The shell a Shell session's terminal was started with: undefined for the default one, null when it is not known. */
function startedShellOf(sessionId: string): string | undefined | null {
  // What is kept comes first: the same session may be started again from another window.
  try {
    const kept = localStorage.getItem(STARTED_SHELL_KEY + sessionId)
    if (kept !== null) return kept || undefined
  } catch { /* Not readable: what this window started is used. */ }
  return startedShells.has(sessionId) ? startedShells.get(sessionId) : null
}
const statusListeners = new Set<StatusListener>()
const screenListeners = new Map<string, Set<() => void>>()

/** Tells a view when a session's parsed screen may have changed. */
export function onScreenChange(id: string, listener: () => void): () => void {
  const listeners = screenListeners.get(id) ?? new Set()
  listeners.add(listener)
  screenListeners.set(id, listeners)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) screenListeners.delete(id)
  }
}

function screenChanged(id: string): void {
  screenListeners.get(id)?.forEach((listener) => listener())
}

type VendorSessionListener = (sessionId: string, vendorSessionId: string) => void
const vendorSessionListeners = new Set<VendorSessionListener>()
interface KnownVendorSession {
  sessionId: string
  vendorSessionId: string
}
let knownVendorSessions: () => KnownVendorSession[] = () => []

/** Terminal colors matching the app's light and dark palettes. */
const TERMINAL_THEMES = {
  light: { background: '#ffffff', foreground: '#171717', cursor: '#171717', selectionBackground: '#d9d9d9' },
  dark: { background: '#1b1b1b', foreground: '#ededed', cursor: '#ededed', selectionBackground: '#3d3d3d' },
  midnight: { background: '#121b2e', foreground: '#e5eefc', cursor: '#8dd9ff', selectionBackground: '#344b70' },
} as const

function forcedTerminalTheme(): ITheme {
  const sample = document.createElement('span')
  sample.style.cssText = 'position:fixed;visibility:hidden;forced-color-adjust:none;background:Canvas;color:CanvasText;border-color:Highlight;outline-color:HighlightText'
  document.body.appendChild(sample)
  const colors = getComputedStyle(sample)
  const background = colors.backgroundColor
  const foreground = colors.color
  const selectionBackground = colors.borderTopColor
  const selectionForeground = colors.outlineColor
  sample.remove()
  return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground, selectionForeground }
}

export interface Appearance {
  theme: keyof typeof TERMINAL_THEMES
  palette?: TerminalPalette
  forcedColors: boolean
  fontSize: number
  /** Lines kept to scroll back to. */
  scrollback: number
  /** A CSS font list. */
  fontFamily: string
  /** The space a line takes, as a multiple of its text's height. */
  lineHeight: number
  padding: number
  cursor: 'block' | 'bar' | 'underline'
  cursorBlink: boolean
}

let appearance: Appearance = { theme: 'light', forcedColors: false, fontSize: 13, scrollback: 5000, fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace', lineHeight: 1, padding: 0, cursor: 'block', cursorBlink: true }

let terminalTheme: ITheme = TERMINAL_THEMES.light

/** Applies the theme, text, lines kept and cursor to every terminal, shown or parked. */
export function setAppearance(next: Appearance): void {
  const same = (Object.keys(next) as (keyof Appearance)[]).every((k) => next[k] === appearance[k])
  if (same) return
  // Fit again when the cells or the space for them change.
  const resized = next.fontSize !== appearance.fontSize || next.fontFamily !== appearance.fontFamily || next.lineHeight !== appearance.lineHeight || next.padding !== appearance.padding
  if (next.padding !== appearance.padding) document.documentElement.style.setProperty('--terminal-padding', `${next.padding}px`)
  appearance = next
  const palette = next.palette
  if (next.forcedColors) terminalTheme = forcedTerminalTheme()
  else if (palette) terminalTheme = { ...palette, cursor: palette.cursor ?? palette.foreground, cursorAccent: palette.background }
  else terminalTheme = TERMINAL_THEMES[next.theme]
  document.documentElement.style.setProperty('--terminal-background', terminalTheme.background ?? '')
  for (const e of entries.values()) {
    const d = e.drawing
    if (!d) continue
    d.term.options.theme = terminalTheme
    d.term.options.minimumContrastRatio = next.forcedColors ? 7 : 1
    d.term.options.fontSize = next.fontSize
    d.term.options.fontFamily = next.fontFamily
    d.term.options.lineHeight = next.lineHeight
    d.term.options.cursorStyle = next.cursor
    d.term.options.cursorBlink = next.cursorBlink
    // Fewer lines drops the oldest beyond them; more keeps more from now on.
    if (d.term.options.scrollback !== next.scrollback) d.term.options.scrollback = next.scrollback
    // A parked terminal is fitted when it is shown again.
    if (resized) safeFit(d)
  }
}

let pool: HTMLDivElement | null = null
let wired = false

function poolElement(): HTMLDivElement {
  if (!pool) {
    pool = document.createElement('div')
    pool.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;visibility:hidden'
    document.body.appendChild(pool)
  }
  return pool
}

function wireIpc(): void {
  if (wired) return
  wired = true
  window.oyakata.onData((id, data, again, size) => {
    const e = entries.get(id)
    if (e?.drawing) drawOutput(id, e, e.drawing, data, again, size)
  })
  window.oyakata.onWorktreeSlept((ids) => ids.forEach(forgetTerminal))
  window.oyakata.onExit((id, code, error, tail) => {
    noteCompacting(id, false)
    setupEnded(id, code)
    const e = entries.get(id)
    if (!e) {
      if (drawnElsewhere.has(id)) setStatusElsewhere(id, 'exited')
      return
    }
    if (e.stream) e.exitError = error
    if (tail !== undefined || e.released || e.drawing?.awaitingReplay) e.exit = { code, tail: tail ?? '' }
    if (e.drawing?.awaitingReplay) drawOutput(id, e, e.drawing, tail ?? '', true)
    if (e.drawing) drawExit(e.drawing, code)
    setChildren(id, NO_CHILDREN)
  })
  // Each session's status, as where its process runs keeps it: from its agent's hooks, its
  // output and the keys sent to it (see shared/statusTracker.ts). Nothing here decides it.
  window.oyakata.onAgentStatus((id, status, source) => {
    const e = entries.get(id)
    if (!e) return setStatusElsewhere(id, status)
    if (status !== 'exited') e.exit = undefined
    e.statusSource = source
    if (status !== e.status) setStatus(id, status)
  })
  // A chat with no terminal says it as it prints.
  window.oyakata.onStreamEvent((id, event) => {
    if (event.kind === 'compacting' || event.kind === 'turn-end') noteCompacting(id, event.kind === 'compacting' && event.on)
    const news = event.kind === 'sign-in-failed' ? 'failed' : event.kind === 'turn-end' && !event.isError && !event.interrupted ? 'worked' : null
    const session = news ? sessionsSource().find((s) => s.id === id) : undefined
    if (news && session) noteSignIn(id, session.vendor, news)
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
    // One that names no session reached no status yet: whose it is, is known here (and told by
    // the one window that looks after the terminal).
    if (!event.sessionId && looksAfter(id)) window.oyakata.statusHook(id, event)
    setChildren(id, childrenAfter(childrenOf(id), event))
    const compaction = compactionNews(event)
    if (compaction !== null) noteCompacting(id, compaction, event.trigger === 'auto')
    const news = signInNews(event)
    if (news && session && signInCommand(session.vendor, '')) noteSignIn(id, session.vendor, news)
    // What the hooks say of the permission mode is not taken: anything able to post to them can
    // say anything in the agent's name. The mode is read off the agent's screen (readScreenSoon).
    // The conversation ID, once a prompt has created it (and again after /clear).
    const conversationId = conversationIdFromHook(event)
    if (conversationId) emitVendorSession(id, conversationId)
  })
  window.oyakata.onAgentChildDescribed((id, agentId, description) => setChildren(id, describeChild(childrenOf(id), agentId, description)))
  window.oyakata.onVendorSession((id, vendorSessionId) => emitVendorSession(id, vendorSessionId))
  window.oyakata.onAgentInfo((id, info) => entries.has(id) && mergeInfo(id, info))
  window.oyakata.onOwnedTerminals((ids) => (owned = new Set(ids)))
  void window.oyakata.agentStatuses().then((list) => {
    for (const [id, status] of list) setStatusElsewhere(id, status)
  })
  // Several windows may draw a terminal, each at its own size: the window coming to the front
  // sets the size of those it shows (one at its size already is left as it is).
  window.addEventListener('focus', () => {
    for (const [id, { drawing: d }] of entries) {
      if (d?.opened && !replaying(d) && d.host.isConnected && d.host.offsetParent) window.oyakata.resize(id, d.term.cols, d.term.rows)
    }
  })
}

function replaying(d: Drawing): boolean {
  return d.awaitingReplay || d.replaying
}

function drawOutput(id: string, e: Entry, d: Drawing, data: string, again: boolean, size?: TerminalSize): void {
  if (again) {
    d.awaitingReplay = false
    d.replaying = true
    d.claudeDraftCancelAt = undefined
    // A hidden view may have opened at xterm's default size. Decode positions and wraps at the PTY's size.
    if (size && (d.term.cols !== size.cols || d.term.rows !== size.rows)) d.term.resize(size.cols, size.rows)
  } else if (d.awaitingReplay) {
    // Live data sent just before the page parked is also in the replay.
    return
  }
  const first = firstMessages.get(id)
  if (first) first.lastOutputAt = Date.now()
  d.term.write(data, () => {
    if (e.drawing !== d) return
    if (again) {
      d.replaying = false
      d.replayCompleted = true
      safeFit(d)
      if (d.linesBack) d.term.scrollLines(-d.linesBack)
      d.linesBack = 0
    }
    if (first) first.lastOutputAt = Date.now()
    outputAt.set(id, Date.now())
    if (e.vendor === 'claude') readScreenSoon(id, d)
  })
}

function drawExit(d: Drawing, code: number): void {
  d.term.write(`\r\n\x1b[90m[${t('process exited with code {code}', { code })}]\x1b[0m\r\n`)
}

/** The sessions whose terminal this window looks after (see onOwnedTerminals). */
let owned = new Set<string>()

/**
 * Whether this window does what is done to a session's terminal unasked (typing a name into the
 * agent, starting it again once its folder is back): when several windows draw it, only one does.
 */
export function looksAfter(sessionId: string): boolean {
  return owned.has(sessionId)
}

// --- Subagents ----------------------------------------------------------------------
// The subagents each session's agent runs now (see core's subagents), for the sidebar.

const NO_CHILDREN: readonly AgentChild[] = []
const children = new Map<string, readonly AgentChild[]>()
const childListeners = new Set<() => void>()
let childrenChanges = 0

function setChildren(id: string, list: readonly AgentChild[]): void {
  if (list === (children.get(id) ?? NO_CHILDREN)) return
  if (list.length) children.set(id, list)
  else children.delete(id)
  childrenChanges += 1
  for (const l of childListeners) l()
}

export function childrenOf(sessionId: string): readonly AgentChild[] {
  return children.get(sessionId) ?? NO_CHILDREN
}

/** Counts the changes, for useSyncExternalStore. */
export function childrenVersion(): number {
  return childrenChanges
}

/** Called whenever any session's subagents change. */
export function onChildren(listener: () => void): () => void {
  childListeners.add(listener)
  return () => childListeners.delete(listener)
}

// --- What an agent says about itself -------------------------------------------
// Its model, effort, permission mode, fast mode and context usage, as it reports them
// (see core's agentInfo). Reset at each start, so the first reading is what it began with.

type InfoListener = (sessionId: string, info: AgentInfo | undefined, before: AgentInfo | undefined) => void
const infos = new Map<string, AgentInfo>()
const infoListeners = new Set<InfoListener>()

function setInfo(id: string, info: AgentInfo | undefined): void {
  const before = infos.get(id)
  if (info) infos.set(id, info)
  else infos.delete(id)
  for (const l of infoListeners) l(id, info, before)
}

function mergeInfo(id: string, next: AgentInfo): void {
  const before = infos.get(id)
  const merged = mergeAgentInfo(before, next)
  if (JSON.stringify(merged) !== JSON.stringify(before)) setInfo(id, merged)
}

export function infoOf(sessionId: string): AgentInfo | undefined {
  return infos.get(sessionId)
}

/** Called with what a session says about itself each time it changes, and what it said before. */
export function onInfo(listener: InfoListener): () => void {
  infoListeners.add(listener)
  return () => infoListeners.delete(listener)
}

/** How long Claude Code's screen is left to settle before its bottom lines are read. */
const SCREEN_SETTLE_MS = 300

/** Claude Code names its permission mode under its input box; read it once the output settles. */
function readScreenSoon(id: string, e: Drawing): void {
  if (e.screenTimer) clearTimeout(e.screenTimer)
  e.screenTimer = setTimeout(() => {
    e.screenTimer = null
    // The mode Claude Code draws under its input box is the one it runs in, either way: the
    // chip shows it. The next start is never looser than chosen (see startLaunchOptions). While
    // the line cannot be read (a dialog over it), the last one read stands.
    const mode = claudePermissionOnScreen(bottomLines(e, 12))
    if (mode) mergeInfo(id, { permission: mode })
  }, SCREEN_SETTLE_MS)
}

/**
 * The last lines of a terminal's screen that hold text (it need not be shown). An agent that
 * draws inline leaves the rest of a new screen blank below its own last line.
 */
function bottomLines(e: Drawing, count: number): string[] {
  const buffer = e.term.buffer.active
  let end = buffer.baseY + e.term.rows
  while (end > 0 && !buffer.getLine(end - 1)?.translateToString(true).trim()) end--
  const lines: string[] = []
  for (let y = Math.max(0, end - count); y < end; y++) lines.push(buffer.getLine(y)?.translateToString(true) ?? '')
  return lines
}

/** A Codex turn ended: its conversation file has the turn's model, effort, permissions and tokens. */
function readCodexInfo(id: string): void {
  const vendorSessionId = knownVendorSessions().find((k) => k.sessionId === id)?.vendorSessionId
  if (!vendorSessionId) return
  void window.oyakata.readCodexInfo(vendorSessionId).then((info) => info && entries.has(id) && mergeInfo(id, info))
}

/** The user answered a permission prompt from the chat. */
export function approvalAnswered(id: string): void {
  window.oyakata.approvalAnswered(id)
}

/** A session that could not start: there is no process to keep its status. */
function notStarted(id: string): void {
  const e = entries.get(id)
  if (!e || e.status === 'exited') return
  setStatus(id, 'exited')
}

// Sessions whose agent was in the middle of a turn when the app went away (quit, update,
// crash): each is asked once to continue when it is resumed. The main process keeps the list
// from the statuses, and keeps the computer awake while agents work.
let interruptedAtStart: Promise<Set<string>> | null = null
/** Whether a session's turn was cut short when the app last went away; true once per session. */
async function wasInterrupted(sessionId: string): Promise<boolean> {
  interruptedAtStart ??= window.oyakata.workingAtStart().then((ids) => new Set(ids), () => new Set<string>())
  return (await interruptedAtStart).delete(sessionId)
}

/** What a session cut off mid-turn is asked as it resumes. */
const goOnWords = () => t('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.')
/** Sessions whose turn to be asked to go on is asked about now, and those given it, and when, to be asked when next ready. */
const goOnAsking = new Set<string>()
const goOnGiven = new Map<string, number>()
/**
 * A turn given and not taken this soon (the session no longer ready by then) is asked for again:
 * another may have been given its own since.
 */
const GO_ON_GIVEN_MS = 5000
/** How often a chat-only one waiting looks whether its turn has come. */
const GO_ON_LOOK_MS = 1000
/** The sessions the window shows in the panes of its workbench (see App.tsx). */
let shownSessions = new Set<string>()

/** The sessions the window shows now: one of them waiting to be asked to go on is asked first. */
export function noteShownSessions(ids: readonly string[]): void {
  shownSessions = new Set(ids)
}

/**
 * Whether a session waiting to be asked to go on may be asked now, ready for it: the main process
 * says whose turn it is, for every window together (one at a time, a while apart, with room on the
 * computer, one a window shows first: see goOnTurns.ts). Asked again and again while it waits; true
 * once it has been given its turn, lately (GO_ON_GIVEN_MS).
 */
function goOnNow(sessionId: string): boolean {
  const givenAt = goOnGiven.get(sessionId)
  goOnGiven.delete(sessionId)
  if (givenAt !== undefined && Date.now() - givenAt <= GO_ON_GIVEN_MS) return true
  if (goOnAsking.has(sessionId)) return false
  goOnAsking.add(sessionId)
  // Counted from the asking, given no sooner: an answer long on its way is given long ago.
  const askedAt = Date.now()
  void window.oyakata
    .goOnTurn(sessionId, shownSessions.has(sessionId))
    .then((given) => {
      if (given && entries.has(sessionId)) goOnGiven.set(sessionId, askedAt)
    }, () => {})
    .finally(() => goOnAsking.delete(sessionId))
  return false
}

/**
 * The status of a session we have never taken up in this window, as the main process tells it.
 */
const drawnElsewhere = new Map<string, SessionStatus>()

function setStatusElsewhere(id: string, status: SessionStatus): void {
  if (entries.has(id) || drawnElsewhere.get(id) === status) return
  drawnElsewhere.set(id, status)
  for (const l of statusListeners) l(id, status)
}

function setStatus(id: string, status: SessionStatus): void {
  const e = entries.get(id)
  if (!e) return
  if (status !== e.status) e.mailScreenReplayed = e.noInputBoxSince = e.noInputBoxTold = undefined
  if (e.vendor === 'codex' && e.status === 'working' && (status === 'waiting' || status === 'quiet')) readCodexInfo(id)
  e.status = status
  if (status !== 'not-started') e.starting = false
  e.changes++
  for (const l of statusListeners) l(id, status)
}

function ensure(session: Session): Entry {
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
  drawnElsewhere.delete(session.id)
  return entry
}

function makeDrawing(session: Session, e: Entry): Drawing {
  if (e.drawing) return e.drawing
  const host = document.createElement('div')
  host.className = 'term-host'
  poolElement().appendChild(host)
  const url = (target: string): TerminalLink => ({ kind: 'url', target, sessionId: session.id })
  const term = new Terminal({
    ...(e.released ? { cols: e.released.cols, rows: e.released.rows } : {}),
    fontFamily: appearance.fontFamily,
    fontSize: appearance.fontSize,
    lineHeight: appearance.lineHeight,
    cursorStyle: appearance.cursor,
    cursorBlink: appearance.cursorBlink,
    scrollback: appearance.scrollback,
    theme: terminalTheme,
    minimumContrastRatio: appearance.forcedColors ? 7 : 1,
    // Search marks its matches with decorations.
    allowProposedApi: true,
    // Links a program marks as such (OSC 8), as the web addresses below.
    linkHandler: {
      activate: (e, uri) => openLink(e, url(uri), term),
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
    },
  })
  const fit = new FitAddon()
  const d: Drawing = {
    term,
    fit,
    host,
    screenTimer: null,
    search: null,
    opened: false,
    awaitingReplay: false,
    replaying: false,
    linesBack: e.released?.linesBack ?? 0,
  }
  term.loadAddon(fit)
  // Web addresses and file paths in the output share the link action menu.
  term.loadAddon(
    new WebLinksAddon((e, uri) => openLink(e, url(uri), term), {
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
    }),
  )
  term.registerLinkProvider({ provideLinks: (y, done) => providePathLinks(term, session, host, y, done) })
  // A program in it (an editor, tmux, an agent's copy command) puts text on the clipboard with OSC
  // 52, unless that is turned off in the settings. It is never let read the clipboard back.
  term.parser.registerOscHandler(52, (data) => {
    if (replaying(d) || !terminalClipboardWrites(settingsSource())) return true
    const text = osc52Text(data)
    if (text !== null) window.oyakata.copyText(text)
    return true
  })
  host.addEventListener('contextmenu', (ev) => {
    ev.preventDefault()
    const at = { x: ev.clientX, y: ev.clientY }
    if (hovered?.sessionId === session.id) {
      showLinkMenu(ev, hovered)
    } else {
      window.dispatchEvent(new CustomEvent(TERMINAL_MENU_EVENT, { detail: { sessionId: session.id, ...at } }))
    }
  })
  // Words being put together with an IME are not in the terminal yet; nothing is typed over them.
  host.addEventListener('compositionstart', () => composing.add(session.id))
  host.addEventListener('compositionend', () => composing.delete(session.id))
  if (window.oyakata.platform === 'darwin') {
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !settingsSource()?.terminalYenBackslash || composing.has(session.id) || !isTerminalYenKey(e)) return true
      e.preventDefault()
      term.input('\\', true)
      return false
    })
  }
  const mutedReplies = muteReplayReplies(term, () => replaying(d))
  term.onData((data) => {
    if (!mutedReplies && d.replaying) return
    window.oyakata.write(session.id, data)
    // Forward terminal-generated focus reports without treating them as input.
    if (FOCUS_REPORT.test(data)) return
    const at = Date.now()
    const previousInputAt = lastInputAt.get(session.id) ?? 0
    lastInputAt.set(session.id, at)
    typedAfterMail.set(session.id, ((typedAfterMail.get(session.id) ?? '') + data).slice(-4000))
    if (e.vendor === 'claude') {
      d.claudeDraftCancelAt = undefined
      const deleteChar = data === '\x7f' || data === '\x08' || data === '\x1b[3~'
      if ((data === '\x03' || deleteChar) && e.claudeDraftEdited && (e.status === 'waiting' || e.status === 'quiet') && !composing.has(session.id)) {
        const lines = screenLines(session.id, 40, { currentScreen: true })
        const draft = claudeInputTyped(lines)
        // A deletion can leave a real draft that looks like the example. Only the last visible
        // character can turn one deletion into a fresh hint, and it must have drawn since typing.
        const lastChar = deleteChar && draft && [...draft].length === 1 && (outputAt.get(session.id) ?? 0) >= previousInputAt
        if (draft && (data === '\x03' || lastChar) && !selectorOpen(lines)) d.claudeDraftCancelAt = at
      }
      if (data === '\r') e.claudeEnterPending = true
      else if ((!e.claudeDraftEdited || e.claudeEnterPending) && e.status !== 'needs-approval') {
        const key = data.codePointAt(0) ?? 0
        const mayEdit = (key >= 32 && key !== 127) || data.startsWith('\x1b[200~') || data === '\x1b[A' || data === '\x1b[B'
        if (mayEdit && claudeInputTyped(screenLines(session.id, 40, { currentScreen: true })) !== null) {
          e.claudeDraftEdited = true
          e.claudeEnterPending = undefined
        }
      }
    }
    // A lone Escape or Ctrl+C declines a prompt or interrupts the turn (its status follows where
    // its process runs, which sees the same keys): a prompt open in the chat goes.
    if (data === '\x1b' || data === '\x03') window.oyakata.releaseApprovals(session.id)
  })
  term.onWriteParsed(() => screenChanged(session.id))
  term.onResize(({ cols, rows }) => {
    if (!replaying(d)) window.oyakata.resize(session.id, cols, rows)
    screenChanged(session.id)
  })
  // Files dropped on the terminal, or pasted into it, go in as their paths (an image on the
  // clipboard is saved first), as terminals do; nothing is sent.
  const typeFiles = (files: File[]) => {
    if (!files.length) return
    void droppedFiles(files).then((list) => pasteFiles(session.id, session.vendor, list))
  }
  host.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return
    ev.preventDefault()
    ev.dataTransfer.dropEffect = 'copy'
  })
  host.addEventListener('drop', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return
    ev.preventDefault()
    typeFiles(Array.from(ev.dataTransfer.files))
  })
  host.addEventListener(
    'paste',
    (ev) => {
      const files = Array.from(ev.clipboardData?.files ?? [])
      if (!files.length) return
      ev.preventDefault()
      ev.stopPropagation()
      typeFiles(files)
    },
    true,
  )
  e.drawing = d
  return d
}

async function start(session: Session, e: Entry, d: Drawing): Promise<void> {
  e.starting = true
  e.stream = runsChatOnly(session)
  e.released = undefined
  e.exit = undefined
  d.awaitingReplay = false
  d.replayCompleted = undefined
  d.claudeDraftCancelAt = undefined
  startedIn.set(session.id, session.cwd)
  setChildren(session.id, NO_CHILDREN)
  // A new process: what it says about itself starts over.
  if (infos.has(session.id)) setInfo(session.id, undefined)
  // Running still in the session host the app left running when it last went: taken up as it
  // runs, drawn again from what it printed lately, not started again.
  e.exitError = undefined
  if (await window.oyakata.adoptable(session.id)) {
    const res = await window.oyakata.spawn({
      sessionId: session.id,
      vendor: session.vendor,
      cwd: session.cwd,
      command: '',
      cols: d.term.cols,
      rows: d.term.rows,
      adopt: true,
      ...(session.vendor === 'grok' && session.vendorSessionId ? { conversationId: session.vendorSessionId } : {}),
      ...(e.stream ? { stream: {} } : {}),
    })
    if (res.ok) {
      e.statusSource = res.statusSource
      // The previous renderer could have put a draft in this box. Its unstyled text is ambiguous.
      if (e.vendor === 'claude') e.claudeDraftEdited = true
      refusedForFolder.delete(session.id)
      return
    }
  }
  e.claudeDraftEdited = undefined
  e.claudeEnterPending = undefined
  // Started no looser than chosen: what it really starts with becomes its options (and its chip).
  const options = startLaunchOptions(session)
  if (!sameLaunchOptions(options, session.launch)) for (const l of startOptionsListeners) l(session.id, options)
  if (e.stream) {
    await startStream(session, e)
    return
  }
  const plan = planLaunch(session, crypto.randomUUID(), {
    sessions: sessionsSource(),
    command: vendorCommand(settingsSource(), session.vendor),
    platform: window.oyakata.platform,
  })
  if (plan.assignedId) emitVendorSession(session.id, plan.assignedId)
  if (plan.resumed) d.term.write(`\x1b[90m[${t('resuming the previous conversation')}]\x1b[0m\r\n`)
  // Its turn was cut short when the app went away: ask it to go on once it is ready, and its turn
  // has come (see goOnNow). Set up before it starts, so its first output counts towards being ready.
  if (plan.resumed && (await wasInterrupted(session.id))) {
    sendWhenReady(session.id, goOnWords(), undefined, undefined, () => goOnNow(session.id))
  }
  const task = commandShells.get(session.id)
  commandShells.delete(session.id)
  const preview = task && 'preview' in task ? task : undefined
  const commandShell = task && 'file' in task ? task : undefined
  const setupShell = setupShells.get(session.id)
  const preset = window.oyakata.platform === 'win32' ? windowsShellPreset(session.windowsShell) : undefined
  const gitBash = preset?.id === 'git-bash' ? await window.oyakata.findGitBash() : null
  const shell = session.vendor === 'shell'
    ? (commandShell ?? setupShell ?? shellLaunch(preset ? { shell: windowsShellCommand(preset, gitBash) } : settingsSource()))
    : undefined
  rememberStartedShell(session.id, shell?.file)
  const res = await window.oyakata.spawn({
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    command: plan.command,
    cols: d.term.cols,
    rows: d.term.rows,
    findVendorSession: session.vendor === 'codex' && !plan.resumed,
    // Grok Build: the conversation it runs, given now or resumed, whose record tells its status.
    ...(session.vendor === 'grok' && (plan.assignedId ?? session.vendorSessionId) ? { conversationId: plan.assignedId ?? session.vendorSessionId } : {}),
    takenVendorSessionIds: knownVendorSessions()
      .filter((k) => k.sessionId !== session.id)
      .map((k) => k.vendorSessionId),
    fastMode: session.vendor === 'claude' ? session.launch?.fast : undefined,
    shell,
    projectPreview: preview?.preview,
    worktreeSetup: setupShell?.worktree,
    env: vendorEnv(settingsSource(), session.vendor),
  })
  if (res.ok) {
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
    if (res.previewUrl && e.status !== 'exited') preview?.onStarted(res.previewUrl)
  } else {
    if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
    d.term.write(`\x1b[31m${t('Could not start: {error}', { error: res.error })}\x1b[0m\r\n`)
    notStarted(session.id)
    setupEnded(session.id, 1)
  }
}

export function askCodexSideQuestion(session: Session, id: string, question: string) {
  return window.oyakata.codexSideQuestion({
    id, sessionId: session.id, threadId: session.vendorSessionId ?? '',
    model: infoOf(session.id)?.model ?? session.launch?.model ?? '', question,
  })
}

export function cancelCodexSideQuestion(sessionId: string, id: string): void {
  window.oyakata.cancelCodexSideQuestion(sessionId, id)
}

/**
 * Starts a chat-only session: Claude Code in its stream mode, its conversation continued or given
 * an ID now; or Codex through its app-server, its conversation continued or one it names.
 */
async function startStream(session: Session, e: Entry): Promise<void> {
  // Codex and agents over ACP name their conversation; it is continued once they have.
  const codex = usesCodexAppServer(session)
  const named = codex || usesAcp(session)
  const conversation = isValidVendorSessionId(session.vendorSessionId) ? session.vendorSessionId : undefined
  const fork = codex && !conversation && isValidVendorSessionId(session.forkOf) ? session.forkOf : undefined
  const beforeTurn = fork ? session.forkAt : undefined
  const options = startLaunchOptions(session)
  const plan = named
    ? { start: { resume: conversation, fork, beforeTurn, options }, resumed: !!conversation }
    : claudeStreamPlan(session, crypto.randomUUID())
  if ('assignedId' in plan && plan.assignedId) emitVendorSession(session.id, plan.assignedId)
  const res = await window.oyakata.spawn({
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    command: vendorCommand(settingsSource(), session.vendor),
    cols: 0,
    rows: 0,
    fastMode: session.launch?.fast,
    env: vendorEnv(settingsSource(), session.vendor),
    stream: plan.start,
    folderTrusted: folderTrustedHere(settingsSource(), session.cwd) || trustedNow.has(session.cwd),
  })
  if (res.ok) {
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
    // Its turn was cut short when the app went away: asked to go on when its turn has come, as a
    // terminal's is.
    if (plan.resumed && (await wasInterrupted(session.id))) {
      const timer = setInterval(() => {
        const now = entries.get(session.id)
        if (now === e && now.status !== 'exited') {
          if (!goOnNow(session.id)) return
          sendMessage(session.id, goOnWords(), session.vendor)
        }
        clearInterval(timer)
      }, GO_ON_LOOK_MS)
    }
    return
  }
  if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
  if (res.error === FOLDER_NOT_TRUSTED) untrusted.add(session.id)
  else untrusted.delete(session.id)
  e.exitError = res.error
  notStarted(session.id)
}

/** Why a stream-mode session's process failed or did not start, when it said. */
export function exitError(sessionId: string): string | undefined {
  return entries.get(sessionId)?.exitError
}

/** Whether a session runs in Claude Code's stream mode (a chat with no terminal). */
export function isStreamSession(sessionId: string): boolean {
  return entries.get(sessionId)?.stream === true
}

/** Sessions whose start was refused because their folder was not there. */
const refusedForFolder = new Set<string>()
/** The folder each session was last started in: it may have been moved since its terminal was made. */
const startedIn = new Map<string, string>()

/**
 * Whether a session's start was refused because its folder was not there, so it should start
 * once the folder is back. One that ended on its own (the user quit it) is not.
 */
export function refusedForMissingFolder(sessionId: string): boolean {
  return refusedForFolder.has(sessionId)
}

/** Opens a session's terminal in its element, once. */
function openTerminal(e: Drawing): void {
  if (e.opened) return
  e.term.open(e.host)
  e.opened = true
  // Marked on its element, for a check that the change still fits the xterm the app ships.
  e.host.dataset.quietSelection = quietSelectionRedraws(e.term) ? 'on' : 'off'
}

function restoreDrawing(id: string, e: Entry, d: Drawing): void {
  if (!e.released) return
  e.released = undefined
  if (e.exit) {
    drawOutput(id, e, d, e.exit.tail, true)
    drawExit(d, e.exit.code)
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
  if (e.status === 'not-started' && !e.starting && !held.has(session.id)) void start(session, e, d)
}

export function canOpenTerminalWindow(id: string): boolean {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || !d?.opened || e.stream || e.status === 'exited' || e.status === 'not-started') return false
  return !!d.detached || (!!d.host.parentElement && d.host.parentElement !== pool)
}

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
    if (pane === pool) parkDrawing(id, true)
    else showSession(id)
  }, { once: true })
  showSession(id)
  d.term.focus()
}

/**
 * Starts a session that is not shown (a tab behind another), in the hidden pool, so it runs
 * and takes its first message at once. Also prepares a released view for a background action.
 */
export function startHidden(session: Session): void {
  const e = ensure(session)
  const d = openHiddenDrawing(session, e)
  restoreDrawing(session.id, e, d)
  if (e.status === 'not-started' && !e.starting && !held.has(session.id)) void start(session, e, d)
}

function openHiddenDrawing(session: Session, e: Entry): Drawing {
  const d = makeDrawing(session, e)
  openTerminal(d)
  if (d.host.parentElement === pool && !parked.has(session.id)) parkDrawing(session.id, false)
  return d
}

/** The pause between two sessions started in turn, so a window opened on many is not slowed. */
const IN_TURN_GAP_MS = 300

/** Sessions waiting to be started in turn, and whether the turn is going. */
const inTurn: Session[] = []
let inTurnRunning = false

/**
 * Starts these sessions one after another, in the hidden pool, each once the one before has
 * started, their conversations continued: the tabs of the panes when the app opens, so a tab behind
 * another runs as the one in front does. One the session host runs still is left running there:
 * its status comes from the main process, and its terminal is made when it is shown (taken up
 * then). One started meanwhile (shown, say) is passed over.
 */
export function startInTurn(sessions: readonly Session[]): void {
  void (async () => {
    const runs = await Promise.all(sessions.map((s) => window.oyakata.adoptable(s.id).catch(() => false)))
    inTurn.push(...sessions.filter((_, i) => !runs[i]))
    if (inTurnRunning) return
    inTurnRunning = true
    for (let s = inTurn.shift(); s; s = inTurn.shift()) {
      const e = ensure(s)
      if (e.status !== 'not-started' || e.starting || held.has(s.id)) continue
      await start(s, e, openHiddenDrawing(s, e))
      await new Promise((r) => setTimeout(r, IN_TURN_GAP_MS))
    }
    inTurnRunning = false
  })()
}

/** Sessions that start once their new worktree's setup is done (see runSetup). */
const held = new Set<string>()
/** The shells that run a setup command in place of a shell. */
type SetupShell = { file: string; args: string[]; worktree: SessionWorktree }
const setupShells = new Map<string, SetupShell>()
type CommandShell = { file: string; args: string[] } | { preview: string; onStarted: (url: string) => void }
const commandShells = new Map<string, CommandShell>()
const setupDoneListeners = new Set<(shellId: string) => void>()

export const TERMINAL_MENU_EVENT = 'oyakata:terminal-menu'

/** The new tab uses this launch once; a later restart opens an ordinary shell. */
export function prepareCommandShell(id: string, launch: CommandShell): void {
  commandShells.set(id, launch)
}

/** Told when a setup command succeeded, so its shell can go. */
export function onSetupDone(listener: (shellId: string) => void): () => void {
  setupDoneListeners.add(listener)
  return () => setupDoneListeners.delete(listener)
}

function release(sessionId: string): void {
  if (!held.delete(sessionId)) return
  const session = sessionsSource().find((s) => s.id === sessionId)
  if (session) startHidden(session)
}

/**
 * Runs a new worktree's setup command in a shell session (listed a moment after this is called),
 * its session's agent starting once it succeeds when `waiting`, else at once.
 */
export function runSetup(sessionId: string, shellId: string, launch: SetupShell, waiting: boolean): void {
  if (waiting) held.add(sessionId)
  setupShells.set(shellId, launch)
  noteSetup(sessionId, { state: 'running', shellId, waiting })
  const until = Date.now() + 10_000
  const timer = setInterval(() => {
    const shell = sessionsSource().find((s) => s.id === shellId)
    if (!shell && Date.now() < until) return
    clearInterval(timer)
    if (shell) startHidden(shell)
    else setupEnded(shellId, 1)
  }, 50)
}

function setupEnded(shellId: string, code: number): void {
  const sessionId = setupShells.has(shellId) ? setupSessionOf(shellId) : undefined
  if (!sessionId) return
  if (code !== 0) return noteSetup(sessionId, { ...setupRunOf(sessionId)!, state: 'failed' })
  noteSetup(sessionId, null)
  setupShells.delete(shellId)
  release(sessionId)
  for (const l of setupDoneListeners) l(shellId)
}

/** Runs a session's setup command again, in the same shell. */
export function retrySetup(sessionId: string): void {
  const run = setupRunOf(sessionId)
  const shell = run && sessionsSource().find((s) => s.id === run.shellId)
  // Its shell was closed meanwhile: nothing to run it in, and the agent need not wait longer.
  if (!run || !shell) return startWithoutSetup(sessionId)
  noteSetup(sessionId, { ...run, state: 'running' })
  restart(shell)
}

/** Starts a session's agent without waiting for its setup any longer, which goes on if running. */
export function startWithoutSetup(sessionId: string): void {
  const run = setupRunOf(sessionId)
  noteSetup(sessionId, run?.state === 'running' ? { ...run, waiting: false } : null)
  release(sessionId)
}

const RELEASE_MS = 30_000
const RECENT_RELEASE_MS = 5 * 60_000
const RECENT_LIMIT = 6
const parked = new Map<string, { since: number; shown: boolean; retryAt?: number }>()
let releaseTimer: ReturnType<typeof setTimeout> | undefined

function parkDrawing(id: string, shown: boolean): void {
  const e = entries.get(id)
  if (!e || e.stream) return
  parked.delete(id)
  parked.set(id, { since: Date.now(), shown })
  scheduleRelease()
}

/** One timer for the next hidden view due to go. Only previously shown views count as recent. */
function scheduleRelease(): void {
  clearTimeout(releaseTimer)
  releaseTimer = undefined
  const now = Date.now()
  let recent = 0
  let next = Infinity
  for (const [id, at] of [...parked].reverse()) {
    const e = entries.get(id)
    const d = e?.drawing
    if (!e || !d || e.stream || d.host.parentElement !== pool) {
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

export function fitSession(sessionId: string): void {
  const e = entries.get(sessionId)?.drawing
  if (e) safeFit(e)
}

export function focusSession(sessionId: string): void {
  entries.get(sessionId)?.drawing?.term.focus()
}

export function selectTerminalOutput(sessionId: string): void {
  const term = entries.get(sessionId)?.drawing?.term
  term?.selectAll()
  term?.focus()
}

export function jumpToTerminalLatest(sessionId: string): void {
  const term = entries.get(sessionId)?.drawing?.term
  term?.scrollToBottom()
  term?.focus()
}

/** Copies only a bounded amount of plain text from the terminal the user clicked. */
export function copyRecentOutput(sessionId: string): void {
  const text = screenLines(sessionId, 200).join('\n').slice(-16_000).replace(/^[\uDC00-\uDFFF]/u, '')
  if (text) window.oyakata.copyText(text)
}

/** Delay between the pasted message and Enter, so the agent has taken in the paste first. */
const SUBMIT_AFTER_MS = 120
/** More time before Enter after a paste of several lines. */
const MULTILINE_EXTRA_MS = 800

/** A message that is one of the agent's commands (`/login`, `/code-review high`), not a path. */
const COMMAND = /^\/[\w:-]+(\s|$)/

/** When each session's input is free for the next message: the one before has had its Enter. */
const inputFreeAt = new Map<string, number>()

/**
 * Puts text in a session's terminal as a paste, without pressing Enter: a person reads it over and
 * sends it. False when its terminal is not running here.
 */
/** A file's path as it is typed into this session's terminal (quoted for the shell a Shell session runs), or null if it cannot be written safely. */
export function typedPath(session: Session, path: string): string | null {
  return pathForTerminal(path, window.oyakata.platform, session.vendor !== 'shell' ? undefined : startedShellOf(session.id))
}

export function pasteWithoutSending(sessionId: string, text: string): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.stream || e.status === 'not-started' || e.status === 'exited') return false
  d.term.paste(text)
  d.term.focus()
  return true
}

/**
 * Sends a message from the chat view's message box to the agent, exactly as
 * if it were pasted into the terminal and Enter pressed. Returns false when
 * the session's terminal is not running.
 */
export function sendMessage(sessionId: string, text: string, vendor = '', attachments: readonly ChatAttachment[] = [], after?: (outcome: 'sent' | 'held' | 'gone') => void, hold?: MailHold): boolean | Promise<boolean> {
  const e = entries.get(sessionId)
  if (e?.stream) {
    if (e.status === 'not-started' || e.status === 'exited' || (!text.trim() && !attachments.length)) return false
    if (e.vendor === 'codex' && streamingReplyOf(sessionId).compactingSince !== undefined) {
      return isCodexCompactCommand(text, attachments.length)
    }
    return window.oyakata.streamSend(sessionId, text, attachments).catch(() => false)
  }
  const pastes = chatPastes(vendor, text, attachments)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || !pastes.length || e.status === 'not-started' || e.status === 'exited') return false
  // Each paste is its own bracketed paste, a moment apart, so an image path pasted alone is
  // taken in as an image before the next paste begins. A message sent while the one before
  // still waits for its Enter starts after it, so the two do not run into one.
  // A message from another session still waiting for its Enter in this box would be sent with this
  // one as a single message: it is taken out again, and given after this one.
  if (!hold) pullMailBack(sessionId, d)
  const now = Date.now()
  let at = Math.max(0, (inputFreeAt.get(sessionId) ?? 0) - now)
  // When the app's own last paste went in: keys pressed after it are someone's. A paste is input in
  // the terminal too, so keys pressed between two of its pastes (an image's and the words') are
  // noted as the next goes in.
  let pastedAt = now
  let typedBetween = false
  for (const [i, paste] of pastes.entries()) {
    setTimeout(() => {
      if (i > 0 && typedSince(sessionId, pastedAt)) typedBetween = true
      if (hold?.cancelled) return
      if (e.drawing === d) d.term.paste(paste)
      if (hold) {
        hold.pasted = true
        hold.pastedAt = Date.now()
      }
      pastedAt = Date.now()
      typedAfterMail.set(sessionId, '')
    }, at)
    at += i === pastes.length - 1 ? 0 : IMAGE_PASTE_MS
  }
  const last = pastes[pastes.length - 1] ?? ''
  // A long paste takes the agent longer to take in before Enter counts as sending it. Codex
  // treats an Enter that comes right after many lines as one more line of the paste.
  const wait = at + SUBMIT_AFTER_MS + (last.includes('\n') ? MULTILINE_EXTRA_MS : 0) + Math.min(2000, Math.round(last.length / 40))
  const freeAt = now + wait + SUBMIT_AFTER_MS
  inputFreeAt.set(sessionId, freeAt)
  setTimeout(() => {
    if (e.drawing !== d) return after?.('gone')
    // Someone has typed there since the first paste, or is putting words together with an IME:
    // Enter would send their words with it. The message is left in the box, where they see it.
    if (hold?.cancelled) return after?.('held')
    if (typedBetween || typedSince(sessionId, pastedAt)) return after?.('held')
    if (hold) hold.entered = true
    d.term.input('\r', true)
    after?.('sent')
    entered.set(sessionId, { text: last, since: Date.now(), at: Date.now() })
    // A command is never entered again: it may start no turn, and Enter would then answer the
    // screen it opened (as the choice of how to sign in).
    if (!COMMAND.test(text.trimStart())) confirmSubmitted(sessionId, 2, freeAt)
  }, wait)
  return true
}

/** A message from another session being typed into Claude Code's box at rest, until its Enter has been pressed (see pullMailBack). */
type MailHold = { paste: string; pasted: boolean; pastedAt: number; entered: boolean; cancelled: boolean }
const mailHolds = new Map<string, MailHold>()

/**
 * Takes a message from another session out of Claude Code's box again when a message from the chat
 * is about to go in before its Enter: the box holds only that message (it was typed into an empty
 * box, and nobody has typed since), so Backspace takes it out (more of them than it has characters
 * is harmless, and a long one shown as a label goes with the first). Its Enter is cancelled, and it
 * counts as not typed (why 'typing'): the app gives it again once this message has gone in.
 */
function pullMailBack(sessionId: string, d: Drawing): void {
  const hold = mailHolds.get(sessionId)
  if (!hold || hold.entered || hold.cancelled) return
  // Someone typing in the terminal too is left to takeMailBack: their words are in the box with it.
  if (hold.pasted && typedSince(sessionId, hold.pastedAt)) return
  hold.cancelled = true
  if (hold.pasted) d.term.input(BACKSPACE_KEY.repeat([...hold.paste].length), true)
  inputFreeAt.set(sessionId, Date.now())
  mailNotTyped.set(sessionId, { why: 'typing', at: Date.now() })
}

/**
 * What was last pasted into each terminal for a message sent (see sendMessage), when Enter was
 * first pressed for it, and when last.
 */
const entered = new Map<string, { text: string; since: number; at: number }>()

/** How long Enter is pressed again while Claude Code's box still holds the message sent (see confirmSubmitted). */
const UNSENT_ENTER_MS = 5 * 60_000

/**
 * Whether Claude Code's input box holds, unsent, the message last sent to it here: the box holds
 * just that paste, and nothing has been typed in the terminal since its Enter. Claude Code takes a
 * paste while it is still getting ready (resuming a long conversation, say), but drops an Enter
 * then: the message is left in its box, as if someone had written it there. Only for a while after
 * it was sent: Enter is pressed again meanwhile, and the terminal's view kept for it.
 */
function unsentInBox(sessionId: string): boolean {
  const last = entered.get(sessionId)
  if (!last || Date.now() - last.since > UNSENT_ENTER_MS || (lastInputAt.get(sessionId) ?? 0) > last.at) return false
  const typed = claudeInputTyped(screenLines(sessionId, 40, { currentScreen: true, withoutDim: true }))
  return typed !== null && claudeInputHolds(typed, last.text)
}

/**
 * Whether someone has typed in a session's terminal after `at`, or is putting words together with
 * an IME there (not in the terminal yet, so no key has been seen).
 */
function typedSince(sessionId: string, at: number): boolean {
  return (lastInputAt.get(sessionId) ?? 0) > at || composing.has(sessionId)
}

/** Time for the agent to read an image pasted as its path before the next paste. */
const IMAGE_PASTE_MS = 500

/** Types files' paths into a terminal, a moment apart, so each image path is taken in on its own. */
function pasteFiles(sessionId: string, vendor: string, files: readonly ChatAttachment[]): void {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return
  const pastes = terminalDropPastes(vendor, files)
  inputFreeAt.set(sessionId, Math.max(inputFreeAt.get(sessionId) ?? 0, Date.now() + pastes.length * IMAGE_PASTE_MS))
  pastes.forEach((paste, i) => setTimeout(() => {
    if (e.drawing === d) d.term.paste(paste)
  }, i * IMAGE_PASTE_MS))
  d.term.focus()
}

/** The agent counts as ready for its first message once its screen has been still this long. */
const READY_AFTER_QUIET_MS = 1500
/** Once Claude Code's empty input box is on screen, the screen need be still only this long. */
const PROMPT_SETTLE_MS = 300
/** Give up on a first message if the agent is not ready by then. */
const FIRST_MESSAGE_TIMEOUT_MS = 90_000

interface FirstMessage {
  text: string
  /** The agent, for how attached files are pasted, and the files themselves. */
  vendor: string
  attachments: readonly ChatAttachment[]
  lastOutputAt: number
  since: number
  /** Said in the terminal that it waits for a selector to be answered. */
  toldWaiting?: boolean
  /** When the selector was seen gone, after it was answered. */
  selectorClosedAt?: number
  timer: ReturnType<typeof setInterval>
}
const firstMessages = new Map<string, FirstMessage>()

/** How long after sending a first message the agent should have started on it. */
const SUBMIT_CHECK_MS = 3000

/**
 * A freshly started agent can take the paste but miss the Enter after it
 * (Codex does, while it is still starting up), leaving the message in its
 * input box. With hooks, the prompt being taken changes the status; when
 * nothing at all has changed by then, Enter is pressed again, unless something else has been
 * sent since (`freeAt` marks this message): that Enter would then go to what the later one opened.
 * Claude Code shows it: while its box still holds the message, Enter is pressed again whatever has
 * changed (a resumed session reports its start meanwhile), for a while. Never once someone has
 * typed in the terminal since the paste, nor while they put words together with an IME.
 */
function confirmSubmitted(sessionId: string, tries: number, freeAt: number): void {
  const e = entries.get(sessionId)
  // Only where hooks report the prompt: a missed Enter is then the one case where nothing
  // changes at all. Anything else (working, an approval prompt, a quick answer) ends the check,
  // so Enter never lands on a question the agent is asking.
  if (!e || e.statusSource !== 'hooks') return
  const before = e.changes
  setTimeout(() => {
    const now = entries.get(sessionId)
    if (now !== e || !now.drawing || now.status === 'exited' || now.status === 'needs-approval') return
    if (inputFreeAt.get(sessionId) !== freeAt) return
    // A screen of the agent's own has opened since: Enter would answer it.
    if (selectorOpen(screenLines(sessionId))) return
    // Someone has typed there since, or is putting words together with an IME: Enter would send
    // their words with it.
    const last = entered.get(sessionId)
    if (typedSince(sessionId, last?.at ?? Date.now())) return
    if (!(now.vendor === 'claude' && unsentInBox(sessionId)) && (tries <= 0 || now.changes !== before)) return
    now.drawing.term.input('\r', true)
    if (last) last.at = Date.now()
    confirmSubmitted(sessionId, tries - 1, freeAt)
  }, SUBMIT_CHECK_MS)
}

/**
 * Sends a session's first message (a handoff brief, or what was written on the New session
 * page, with its attached files) once its agent has started and drawn its prompt: the
 * terminal has printed something and then stayed still for a moment. With `turnCome`, only once
 * that also says so (asked each time it is ready), however long that takes.
 */
export function sendWhenReady(
  sessionId: string,
  text: string,
  onDone?: (sent: boolean) => void,
  files: { vendor: string; attachments: readonly ChatAttachment[] } = { vendor: '', attachments: [] },
  turnCome?: () => boolean,
): void {
  const old = firstMessages.get(sessionId)
  if (old) clearInterval(old.timer)
  // The stream mode takes a message as soon as its process runs: there is no screen to wait for.
  if (entries.get(sessionId)?.stream) {
    // Shown at once in the chat, waiting, until the conversation has it (see chat.tsx).
    firstMessageWaiting(sessionId, { text, files: files.attachments.length })
    let since = Date.now()
    const timer = setInterval(() => {
      const e = entries.get(sessionId)
      const running = !!e && e.status !== 'not-started' && e.status !== 'exited'
      // Waiting for its worktree's setup: the time to get ready has not begun.
      if (held.has(sessionId)) since = Date.now()
      if (!running && Date.now() - since < FIRST_MESSAGE_TIMEOUT_MS && e?.status !== 'exited') return
      clearInterval(timer)
      firstMessageDone(sessionId)
      void Promise.resolve(running && sendMessage(sessionId, text, files.vendor, files.attachments)).then((sent) => onDone?.(sent))
    }, 100)
    return
  }
  const m: FirstMessage = {
    text,
    vendor: files.vendor,
    attachments: files.attachments,
    lastOutputAt: 0,
    since: Date.now(),
    timer: setInterval(() => {
      const e = entries.get(sessionId)
      const d = e?.drawing
      const now = Date.now()
      const finish = (sent: boolean | Promise<boolean>) => {
        clearInterval(m.timer)
        firstMessages.delete(sessionId)
        // The chat shows it as waiting until the conversation has it (see chat.tsx).
        firstMessageDone(sessionId)
        void Promise.resolve(sent).then((went) => onDone?.(went))
      }
      // Waiting for its worktree's setup: the time to get ready has not begun.
      if (held.has(sessionId)) m.since = now
      if (now - m.since > FIRST_MESSAGE_TIMEOUT_MS || e?.status === 'exited') {
        d?.term.write(`\r\n\x1b[33m[${t('Oyakata could not send the first message: the agent did not get ready')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      // A session started a moment ago is known to run in the stream mode only once its pane has
      // made its entry: then it takes the message as soon as it runs, with no screen to wait for.
      if (e?.stream) {
        if (e.status !== 'not-started') finish(sendMessage(sessionId, m.text, m.vendor, m.attachments))
        return
      }
      if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || !m.lastOutputAt) return
      // The terminal's own start-up output (before the shell has started the agent, which can
      // take seconds) leaves the screen blank: nothing is ready until something is drawn.
      if (!screenLines(sessionId).some((line) => line.trim())) return
      // Claude Code's empty input box on screen: it takes the message after a short settle. Its
      // footer and status line go on changing for seconds after it has drawn the box, so waiting
      // for the screen to be still kept the message back that long. Anything else on screen (a
      // question, a dialog, something typed in) waits for the screen to be still, as before.
      const quiet = e.vendor === 'claude' && claudeInputEmpty(screenLines(sessionId, 40, { withoutDim: true })) === true ? PROMPT_SETTLE_MS : READY_AFTER_QUIET_MS
      // A selector of the agent's own (trusting the folder, a menu) would take the message as
      // its answer: it waits until the person has answered it, however long that takes (the
      // clock stops meanwhile), and the terminal says so once. Looked at on every round, so
      // the moment it closes is known.
      if (m.toldWaiting || now - m.lastOutputAt >= quiet) {
        if (selectorOpen(screenLines(sessionId))) {
          m.since = now
          m.selectorClosedAt = undefined
          if (!m.toldWaiting) {
            m.toldWaiting = true
            d.term.write(`\r\n\x1b[33m[${t('Oyakata sends the first message once this is answered')}]\x1b[0m\r\n`)
          }
          return
        }
        if (m.toldWaiting) m.selectorClosedAt ??= now
      }
      // Answered: it goes only once the agent waits at its prompt, and only if no one has typed
      // there since (then the person is using the session, and the message is dropped, said so).
      if (m.selectorClosedAt !== undefined && (lastInputAt.get(sessionId) ?? 0) > m.selectorClosedAt) {
        d.term.write(`\r\n\x1b[33m[${t('Oyakata did not send the first message: the session was typed in after the question was answered')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      if (now - m.lastOutputAt < quiet) return
      if (m.toldWaiting && (!['waiting', 'running', 'quiet'].includes(e.status) || inputWithin(sessionId, READY_AFTER_QUIET_MS))) return
      // Ready, but its turn has not come (see goOnNow): the clock stops meanwhile.
      if (turnCome && !turnCome()) {
        m.since = now
        return
      }
      finish(sendMessage(sessionId, m.text, m.vendor, m.attachments))
    }, 300),
  }
  firstMessages.set(sessionId, m)
  // Shown in the chat at once, waiting for the agent.
  firstMessageWaiting(sessionId, { text, files: files.attachments.length })
}

/** When each terminal last drew what its process printed. */
const outputAt = new Map<string, number>()
/** A message from another session waits this long after anything typed in the terminal. */
const MAIL_AFTER_INPUT_MS = 5000

/**
 * Types a message from another session (`oyakata session send`) and sends it, if the agent is at
 * rest at its prompt now: its turn over, its screen drawn and still, no selector of its own open,
 * nothing typed there lately or being put together, and (Claude Code and Codex) its input box empty, so the
 * message never takes in someone's half-written words. False when not now: the app tries again,
 * and why is kept for it (see mailNotTypedWhy). `midTurn`: into the turn under way instead, while
 * Claude Code in a terminal works (see typeIntoTurn).
 */
export function typeMail(sessionId: string, text: string, vendor: string, midTurn = false, checkOnly = false): boolean | Promise<boolean | 'unsure'> {
  const why = mailNotNow(sessionId, vendor, midTurn)
  if (why) {
    mailNotTyped.set(sessionId, { why, at: Date.now() })
    return false
  }
  mailNotTyped.delete(sessionId)
  const e = entries.get(sessionId)
  if (e) e.noInputBoxSince = e.noInputBoxTold = undefined
  if (checkOnly) return true
  if (midTurn) return typeIntoTurn(sessionId, text, vendor)
  if (vendor !== 'claude' || entries.get(sessionId)?.stream) return sendMessage(sessionId, text, vendor)
  return typeMailAtRest(sessionId, text, vendor)
}

/** What was typed in each terminal since the app last pasted a message there (see takeMailBack). */
const typedAfterMail = new Map<string, string>()

/** Keys that take a message out of Claude Code's input box again (see typeMailAtRest). */
const RIGHT_KEY = String.fromCharCode(27) + '[C'
const BACKSPACE_KEY = String.fromCharCode(127)
const LEFT_KEY = String.fromCharCode(27) + '[D'

/**
 * Types a message from another session into Claude Code's box at rest, and sends it. Should
 * someone start typing in the box before Enter (a voice-input app pastes whole sentences), Enter is
 * held back as always; and the message is taken out of the box again, leaving just their words, so
 * that their own Enter sends only what they wrote. It then counts as not typed (why 'typing'):
 * the app gives it again once they have stopped. 'unsure' if it may be left in the box.
 */
function typeMailAtRest(sessionId: string, text: string, vendor: string): Promise<boolean | 'unsure'> | boolean {
  const paste = chatPastes(vendor, text, [])[0]
  return new Promise<boolean | 'unsure'>((resolve) => {
    const hold: MailHold = { paste: paste ?? text, pasted: false, pastedAt: 0, entered: false, cancelled: false }
    const started = sendMessage(sessionId, text, vendor, [], (outcome) => {
      if (mailHolds.get(sessionId) === hold) mailHolds.delete(sessionId)
      if (hold.cancelled) return resolve(false)
      if (outcome === 'sent') return resolve(true)
      if (outcome === 'gone') return resolve('unsure')
      resolve(takeMailBack(sessionId, paste ?? text))
    }, hold)
    if (started === false) return resolve(false)
    mailHolds.set(sessionId, hold)
  })
}

/**
 * Takes the message just pasted out of Claude Code's box, where someone has typed since: it is at
 * the start of the box (the box was empty), their words after it, all of them seen in the box (the
 * message as it was pasted, or what Claude Code shows in place of a long one). The cursor goes back
 * over their words, deletes the message (Backspace past the start of the box does nothing, so a long
 * message shown as one label goes as well), and goes forward again to the end. Anything else (keys
 * other than text typed, a screen of its own, words not all seen) is left in the box: 'unsure'.
 */
function takeMailBack(sessionId: string, pasted: string): boolean | 'unsure' {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || composing.has(sessionId)) return 'unsure'
  const theirs = (typedAfterMail.get(sessionId) ?? '').replace(/\x1b\[20[01]~/g, '').replace(/\r\n?/g, '\n')
  // eslint-disable-next-line no-control-regex
  if (!theirs || /[\x00-\x09\x0b-\x1f\x7f]/.test(theirs)) return 'unsure'
  const lines = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
  if (selectorOpen(lines) || e.status === 'needs-approval') return 'unsure'
  const typed = claudeInputTyped(lines)
  if (typed === null) return 'unsure'
  const words = (text: string) => text.replace(/\s+/g, '')
  const box = words(typed)
  const label = /^\[Pastedtext#\d+(?:\+\d+lines?)?\]/.exec(box)?.[0]
  if (box !== words(pasted) + words(theirs) && !(label && box === label + words(theirs))) return 'unsure'
  // Claude Code may move and delete by a whole picture (a family, a skin tone) or by one code point.
  // That is not checked against the real one, so a message or words with such pictures stay in the box.
  const joined = (text: string) => [...new Intl.Segmenter().segment(text)].length !== [...text].length
  if (joined(theirs) || joined(pasted)) return 'unsure'
  const theirLength = [...theirs].length
  d.term.input(LEFT_KEY.repeat(theirLength) + BACKSPACE_KEY.repeat([...pasted].length) + RIGHT_KEY.repeat(theirLength), true)
  mailNotTyped.set(sessionId, { why: 'typing', at: Date.now() })
  return false
}

/** How long a message typed into a turn may wait in the box for Enter, a screen of Claude Code's own over it (see typeIntoTurn). */
const INTO_TURN_HOLD_MS = 10 * 60_000
/** How often the box is looked at meanwhile. */
const INTO_TURN_LOOK_MS = 250

/**
 * Types a message from another session into Claude Code's input box while it works, and sends it:
 * Claude Code takes it into the turn at its next step, as one a person sends meanwhile. Only into
 * its empty box (see mailNotNow). At work, Claude Code shows a paste in its box only a moment (a few
 * seconds) later: Enter waits till the box shows it, and while a screen of Claude Code's own covers
 * the box (a permission prompt or a question, opened since), as Enter would answer that. It goes
 * once the box is back with the message in it; never once someone types there meanwhile, into the
 * box (it would send their words with it) or over such a screen: keys pressed then may have answered
 * it, or gone into the box after it, and an agent at work may draw them there only later, so where
 * they went is never known for sure. The message is left in the box then, for them to send.
 *
 * Done once it is seen sent (the box empty after Enter); false if its agent ends before Enter (it
 * was never sent: why is kept, as typeMail keeps it); 'unsure' if it may be left in the box, never
 * seen sent (someone typed there, the box stayed covered too long, Enter did not send it, or its
 * terminal was drawn afresh), so that it is never given again.
 */
function typeIntoTurn(sessionId: string, text: string, vendor: string): false | Promise<boolean | 'unsure'> {
  const e = entries.get(sessionId)
  const d = e?.drawing
  const paste = chatPastes(vendor, text, [])[0]
  if (!e || !d?.opened || replaying(d) || !paste) return false
  d.term.paste(paste)
  const pastedAt = Date.now()
  // What was last typed there by this: anything typed after it is someone else's.
  let ours = pastedAt
  const wait = SUBMIT_AFTER_MS + (paste.includes('\n') ? MULTILINE_EXTRA_MS : 0) + Math.min(2000, Math.round(paste.length / 40))
  inputFreeAt.set(sessionId, pastedAt + wait + SUBMIT_AFTER_MS)
  // Times Enter was pressed, and when last; times in a row the box was seen holding the message,
  // free for it, and seen empty after Enter.
  let entered = 0
  let enteredAt = 0
  let seen = 0
  let empty = 0
  return new Promise((resolve) => {
    const end = (outcome: boolean | 'unsure') => {
      if (outcome === false) mailNotTyped.set(sessionId, { why: 'not-at-rest', at: Date.now() })
      resolve(outcome)
    }
    const look = () => {
      // Its agent gone: before Enter, the message went with it, never sent.
      if (e.status === 'exited') return end(entered ? 'unsure' : false)
      if (entries.get(sessionId) !== e || e.drawing !== d || composing.has(sessionId)) return end('unsure')
      // Keys pressed since, into the box or over a screen of Claude Code's own: never sent.
      if ((lastInputAt.get(sessionId) ?? 0) > ours) return end('unsure')
      const open = selectorOpen(screenLines(sessionId, 40, { currentScreen: true })) || e.status === 'needs-approval'
      const boxLines = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
      const typed = claudeInputTyped(boxLines, !open && claudeCursorAtPromptStart(d))
      const box = typed === null ? null : typed === ''
      // Empty after Enter, seen so twice in a row: taken in (nobody's words left in the box).
      empty = box === true && entered && !open ? empty + 1 : 0
      if (empty >= 2) return end(true)
      // Just pressed: given a moment to go before Enter is pressed again.
      const going = entered > 0 && Date.now() - enteredAt < SUBMIT_CHECK_MS
      seen = box === false && !open && !going ? seen + 1 : 0
      // Seen so twice in a row, so the paste has been taken in whole. Pressed again once, should
      // the first Enter have come too soon.
      if (seen >= 2) {
        if (entered === 2) return end('unsure')
        d.term.input('\r', true)
        ours = enteredAt = Date.now()
        entered++
        seen = 0
      }
      if (Date.now() - pastedAt < INTO_TURN_HOLD_MS) setTimeout(look, INTO_TURN_LOOK_MS)
      else end('unsure')
    }
    setTimeout(look, wait)
  })
}

/**
 * Types one of the agent's own commands asked from another session (its /compact), if it is at
 * rest at its prompt now, as typeMail: in a terminal as the agent's command (one paste, one Enter,
 * never pressed again); in a chat, sent as the chat's /compact is.
 */
export function typeAgentCommand(sessionId: string, command: string, vendor: string): boolean | Promise<boolean> {
  if (mailNotNow(sessionId, vendor)) return false
  // Enter is held back only if someone starts typing there meanwhile (the command is in the box by then).
  return entries.get(sessionId)?.stream ? sendMessage(sessionId, command, vendor) : sendCommand(sessionId, command, () => true)
}

/** Why the last message from another session was not typed into each session, and when (see typeMail). */
const mailNotTyped = new Map<string, { why: MailNotNow; at: number }>()
/** Reports the failed attempt and, for a hidden Claude screen, prepares a fresh view for the retry. */
export function mailNotTypedWhy(sessionId: string, since: number): MailNotNow | undefined {
  const last = mailNotTyped.get(sessionId)
  if (!last || last.at < since) return undefined
  // A blank screen can still be waiting for its first output. Only retry if the replay finished.
  if (last.why === 'no-input-box' || (last.why === 'drawing' && entries.get(sessionId)?.drawing?.replayCompleted)) {
    replayHiddenMailScreen(sessionId)
  }
  if (last.why === 'no-input-box') tellNoInputBox(sessionId)
  return last.why
}

/** How long held mail may find no input box before the log is told what the screen shows instead. */
const NO_INPUT_BOX_TELL_MS = 60_000

/**
 * Held mail has found no input box on a session's screen for a while (its screen drawn anew too,
 * if it could be): the log is told, once in each idle period, what the screen shows instead (its
 * words hidden; see screenShape), its size, and where and how it is drawn, so that what keeps a
 * message out can be found.
 */
function tellNoInputBox(id: string): void {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || !d || e.noInputBoxTold) return
  e.noInputBoxSince ??= Date.now()
  if (Date.now() - e.noInputBoxSince < NO_INPUT_BOX_TELL_MS) return
  e.noInputBoxTold = true
  const b = d.term.buffer.active
  const output = outputAt.get(id)
  const facts = [
    `${e.vendor}, ${e.status}`,
    `${d.term.cols}x${d.term.rows}, ${b.type} screen, cursor at ${b.cursorX},${b.cursorY}`,
    !d.host.isConnected ? 'not in the page' : pool && d.host.parentElement === pool ? 'parked' : d.host.offsetParent === null ? 'not shown' : 'shown',
    looksAfter(id) ? 'looked after here' : 'looked after by another window',
    e.mailScreenReplayed ? 'drawn anew' : 'not drawn anew',
    replaying(d) ? 'still drawing' : 'drawn',
    output === undefined ? 'no output drawn' : `last output ${Math.round((Date.now() - output) / 1000)} s ago`,
  ]
  const shape = screenShape(screenLines(id, 40, { currentScreen: true, withoutDim: true }))
  console.warn(`${FOR_THE_LOG}Held mail found no input box on the screen of ${id} for ${Math.round((Date.now() - e.noInputBoxSince) / 1000)} s (${facts.join('; ')}). Its last lines, words hidden: ${JSON.stringify(shape)}`)
}

/**
 * A partial replay can leave an idle terminal's input box missing from its hidden view.
 * Ask for its output and a fresh draw once. The next delivery goes through the same checks.
 */
function replayHiddenMailScreen(id: string): void {
  const e = entries.get(id)
  const d = e?.drawing
  if (!e || (e.vendor !== 'claude' && e.vendor !== 'codex') || e.status === 'working' || !d?.opened || replaying(d) || !looksAfter(id) || e.mailScreenReplayed) return
  if (d.host.parentElement !== pool && d.host.offsetParent !== null) return
  if (Date.now() - (outputAt.get(id) ?? 0) < READY_AFTER_QUIET_MS) return
  e.mailScreenReplayed = true
  const { baseY, viewportY } = d.term.buffer.active
  d.linesBack = baseY - viewportY
  d.awaitingReplay = true
  d.term.reset()
  window.oyakata.releaseTerminalView(id)
  window.oyakata.restoreTerminalView(id)
}

/**
 * Why the agent cannot take a message from another session now; null when it can (see typeMail).
 * `midTurn`: into the turn under way, only Claude Code in a terminal at work: 'not-at-rest' says it
 * is not (its turn over, a question of its own asked).
 */
function mailNotNow(sessionId: string, vendor: string, midTurn = false): MailNotNow | null {
  const e = entries.get(sessionId)
  if (!e || !(midTurn ? e.status === 'working' && vendor === 'claude' && !e.stream : ['waiting', 'running', 'quiet', 'background'].includes(e.status))) return 'not-at-rest'
  if (inputWithin(sessionId, MAIL_AFTER_INPUT_MS)) return 'typing'
  if (composing.has(sessionId)) return 'composing'
  if (firstMessages.has(sessionId)) return 'first-message'
  if (e.stream) return null
  if (!e.drawing?.opened || replaying(e.drawing)) return 'drawing'
  const hasInputBox = vendor === 'claude' || vendor === 'codex'
  const lines = screenLines(sessionId, 40, { currentScreen: hasInputBox })
  if (!lines.some((line) => line.trim())) return 'drawing'
  if (selectorOpen(lines)) return 'menu'
  if (hasInputBox) {
    const text = screenLines(sessionId, 40, { currentScreen: true, withoutDim: true })
    let empty: boolean | null
    if (vendor === 'claude') {
      const cancelAt = e.drawing.claudeDraftCancelAt
      const redrawnAfterCancel = cancelAt !== undefined && (outputAt.get(sessionId) ?? 0) > cancelAt
      empty = claudeInputEmpty(text, (!e.claudeDraftEdited || redrawnAfterCancel) && claudeCursorAtPromptStart(e.drawing))
      if (empty && (redrawnAfterCancel || claudeInputTyped(text) === '')) {
        e.claudeDraftEdited = undefined
        e.claudeEnterPending = undefined
        e.drawing.claudeDraftCancelAt = undefined
      }
    } else {
      empty = codexInputEmpty(text, lines)
    }
    if (empty !== true) return empty === false ? 'draft' : 'no-input-box'
  }
  // At work, its screen never keeps still (what it is doing is drawn as it goes): its empty box will do.
  if (midTurn) return null
  const settle = vendor === 'claude' ? PROMPT_SETTLE_MS : READY_AFTER_QUIET_MS
  if (Date.now() - (outputAt.get(sessionId) ?? 0) < settle) return 'changing'
  return null
}

/** The cursor is just after Claude Code's prompt, rather than after its example's words. */
function claudeCursorAtPromptStart(drawing: Drawing): boolean {
  const buffer = drawing.term.buffer.active
  const row = buffer.getLine(buffer.baseY + buffer.cursorY)
  return !!row && /^\s*❯\s+$/.test(row.translateToString(false, 0, buffer.cursorX))
}

/** How long a sign-in is waited for, its screen looked at, before it is let be. */
const SIGN_IN_WATCH_MS = 10 * 60_000

/** Waits for a terminal to say the sign-in went through, for a session that needs it. */
function watchSignIn(session: Session, terminalId: string): void {
  noteSignIn(session.id, session.vendor, 'signing-in')
  const shown = () => signedInShown(screenLines(terminalId))
  const before = shown()
  const until = Date.now() + SIGN_IN_WATCH_MS
  const timer = setInterval(() => {
    if (signInStateOf(session.id) !== 'signing-in' || Date.now() > until) return clearInterval(timer)
    if (shown() <= before) return
    clearInterval(timer)
    noteSignIn(session.id, session.vendor, 'signed-in')
  }, 1000)
}

/** Starts the agent's sign-in in its own terminal, with its own command. */
export function signInHere(session: Session): void {
  watchSignIn(session, session.id)
  // A screen already open there (the sign-in's own, say) would take the command's Enter as its answer.
  if (!selectorOpen(screenLines(session.id))) sendCommand(session.id, '/login')
}

/** Starts the agent's sign-in in a shell beside it (for a chat with no terminal). */
export function signInBeside(session: Session, shellId: string, command: string): void {
  const signIn = signInCommand(session.vendor, command)
  if (!signIn) return
  watchSignIn(session, shellId)
  sendWhenReady(shellId, signIn)
}

/** Asks a session whose turn failed on the sign-in to go on. */
export function continueAfterSignIn(session: Session): void {
  noteSignIn(session.id, session.vendor, 'tried-again')
  sendMessage(session.id, t('Please continue from where you left off.'), session.vendor)
}

/**
 * Types one of the agent's own commands (such as `/rename …`): one paste and one Enter,
 * never pressed again. A command that runs in the agent starts no turn, so the status
 * would not show it was taken, and a second Enter could send what someone types next.
 */
export function sendCommand(sessionId: string, command: string, stillOk?: () => boolean): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return false
  d.term.paste(command)
  const pastedAt = Date.now()
  inputFreeAt.set(sessionId, pastedAt + 2 * SUBMIT_AFTER_MS)
  setTimeout(() => {
    if (e.drawing !== d) return
    // Looked at again before Enter (when asked): someone may have started typing meanwhile,
    // and Enter would send their words with the command. The command is then left in the box.
    if (stillOk && ((lastInputAt.get(sessionId) ?? 0) > pastedAt || composing.has(sessionId) || !stillOk())) return
    d.term.input('\r', true)
  }, SUBMIT_AFTER_MS)
  return true
}

/** Esc in the agent's terminal: interrupts its turn or declines a prompt. */
export function sendEscape(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e?.stream) void window.oyakata.streamInterrupt(sessionId)
  else if (e?.drawing && !replaying(e.drawing)) e.drawing.term.input('\x1b', true)
}

/** Time between the steps of an answer, so the agent's selector takes each before the next. */
const KEY_STEP_MS = 250

/**
 * Answers an agent's selector (a question, a plan approval) by pressing the keys a person
 * would, a moment apart. False when the session's terminal is not running.
 */
export function typeKeys(sessionId: string, steps: readonly KeyStep[]): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (!e || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited') return false
  inputFreeAt.set(sessionId, Math.max(inputFreeAt.get(sessionId) ?? 0, Date.now() + steps.length * KEY_STEP_MS))
  steps.forEach((step, i) =>
    setTimeout(() => {
      if (e.drawing !== d) return
      if ('raw' in step) d.term.input(step.raw, true)
      else d.term.paste(step.text)
    }, i * KEY_STEP_MS),
  )
  return true
}

/** The screen check and the single key must happen together, since the picker can disappear. */
export function chooseCodexModel(sessionId: string, menu: CodexModelSwitchMenu, number: number): boolean {
  const e = entries.get(sessionId)
  const d = e?.drawing
  if (e?.vendor !== 'codex' || !d?.opened || replaying(d) || e.status === 'not-started' || e.status === 'exited' || e.status === 'needs-approval') return false
  const now = Date.now()
  if ((inputFreeAt.get(sessionId) ?? 0) > now || composing.has(sessionId)) return false
  const current = codexModelSwitchMenu(screenLines(sessionId, 40, { currentScreen: true }))
  if (!current?.options.some((option) => option.number === number) || JSON.stringify(current) !== JSON.stringify(menu)) return false
  inputFreeAt.set(sessionId, now + KEY_STEP_MS)
  d.term.input(String(number), true)
  return true
}

/** The last lines shown in a session's terminal, as text, to read the choices of a selector. */
export function screenLines(sessionId: string, count = 40, options: { withoutDim?: boolean; currentScreen?: boolean } = {}): string[] {
  const e = entries.get(sessionId)?.drawing
  if (!e?.opened || replaying(e)) return []
  const buffer = e.term.buffer.active
  const end = buffer.baseY + e.term.rows
  const lines: string[] = []
  // Faint text (a hint such as an empty input box's example) is left out when asked: it is not typed text.
  const read = (line: ReturnType<typeof buffer.getLine>): string => {
    if (!line) return ''
    if (!options.withoutDim) return line.translateToString(true)
    let text = ''
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)
      if (!cell || cell.getWidth() === 0) continue
      text += cell.isDim() ? ' '.repeat(cell.getWidth()) : cell.getChars() || ' '
    }
    return text.trimEnd()
  }
  // A screen the output has not filled yet ends in blank lines; those are left out.
  // Sending to a terminal must never recognize a prompt that has scrolled off its live screen.
  for (let y = Math.max(options.currentScreen ? buffer.baseY : 0, end - count - e.term.rows); y < end; y++) {
    const line = buffer.getLine(y)
    const text = read(line)
    // A line the terminal wrapped is joined back to the one it continues.
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop()
  return lines.slice(-count)
}

/**
 * Stops and starts a session again. It resumes its conversation when one is
 * known; with `fresh`, it starts a new conversation instead (the caller
 * forgets the stored vendor ID).
 */
export function restart(session: Session, options: { fresh?: boolean } = {}): void {
  // Started by hand: it waits for nothing.
  held.delete(session.id)
  const e = ensure(session)
  const d = openHiddenDrawing(session, e)
  window.oyakata.kill(session.id)
  d.term.reset()
  screenChanged(session.id)
  const { vendorSessionId: _forgotten, forkOf: _source, ...withoutId } = session
  void start(options.fresh ? withoutId : session, e, d)
}

/**
 * Continues a terminal session's conversation as a chat with no terminal (Claude Code's stream
 * mode): its agent is stopped and waited for first, so only one process writes the conversation.
 */
export async function continueInChat(session: Session): Promise<void> {
  const e = ensure(session)
  await window.oyakata.stopProcess(session.id)
  const d = openHiddenDrawing(session, e)
  d.term.reset()
  screenChanged(session.id)
  await start(session, e, d)
}

let settingsSource: () => AppSettings | undefined = () => undefined
/** The app's sessions, for what one's start depends on (see planLaunch). */
let sessionsSource: () => readonly Session[] = () => []
export function setSessionsSource(source: () => readonly Session[]): void {
  sessionsSource = source
}

/** Tells the pool where the app settings are (the command each vendor starts with). */
export function setSettingsSource(source: () => AppSettings | undefined): void {
  settingsSource = source
}

/** Tells the pool which vendor conversation ID each session has. */
export function setVendorSessionIdSource(source: () => KnownVendorSession[]): void {
  knownVendorSessions = source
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

function emitVendorSession(sessionId: string, vendorSessionId: string): void {
  for (const l of vendorSessionListeners) l(sessionId, vendorSessionId)
}

/** Stops the process and forgets the terminal. */
export function dispose(sessionId: string): void {
  window.oyakata.kill(sessionId)
  forgetTerminal(sessionId)
}

/** Lets go of cached terminal state after a process has been told to stop. */
function forgetTerminal(sessionId: string): void {
  const e = entries.get(sessionId)
  const drewElsewhere = drawnElsewhere.delete(sessionId)
  forgetWorking(sessionId)
  // Gone (removed, archived): it does not start by itself when its folder comes back.
  refusedForFolder.delete(sessionId)
  startedIn.delete(sessionId)
  outputAt.delete(sessionId)
  inputFreeAt.delete(sessionId)
  goOnAsking.delete(sessionId)
  goOnGiven.delete(sessionId)
  entered.delete(sessionId)
  setChildren(sessionId, NO_CHILDREN)
  if (e) {
    if (infos.has(sessionId)) setInfo(sessionId, undefined)
    disposeDrawing(sessionId, e)
    scheduleRelease()
    entries.delete(sessionId)
  }
  // It no longer runs: a session brought back (from the archive) starts from not started.
  if (e || drewElsewhere) for (const l of statusListeners) l(sessionId, 'not-started')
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
  if (hovered?.sessionId === id) hovered = null
}

/**
 * Puts sessions to sleep (their workbench's): each one's process is stopped, wherever it runs (in a
 * window, or in the session host unshown), and its terminal let go of, to free memory and CPU. Its
 * conversation is kept: woken, it is continued.
 */
export function sleepSessions(sessionIds: readonly string[]): void {
  for (const id of sessionIds) dispose(id)
}

/** As dispose, once its process has ended: its folder is no longer in use (to delete it). */
export async function disposeWhenStopped(sessionId: string): Promise<void> {
  await window.oyakata.stopProcess(sessionId)
  dispose(sessionId)
}

/**
 * A session taken away (removed, archived) is not working any more: it must not be asked to
 * continue at the next start, nor keep the computer awake. Its exit, which comes later, is
 * not heard (its terminal is gone), so it is forgotten here.
 */
function forgetWorking(id: string): void {
  // Not continued from the last time the app went away, if it was working then. (The main
  // process forgets it from its own list once the state no longer lists it.)
  interruptedAtStart ??= window.oyakata.workingAtStart().then((ids) => new Set(ids), () => new Set<string>())
  void interruptedAtStart.then((ids) => ids.delete(id))
}

/**
 * The sessions whose agent says (by its hooks) that it is working, waiting on the user's answer,
 * or working in the background: quitting would cut them off. An estimate from the terminal's
 * output does not count.
 */
export function workingByHooks(): string[] {
  return [...entries].flatMap(([id, e]) => (e.statusSource === 'hooks' && (e.status === 'working' || e.status === 'needs-approval' || e.status === 'background') ? [id] : []))
}

/**
 * Before restarting to update: asks, as before quitting, unless the sessions run on through it
 * (their host stays while the new version is installed). True to go on.
 */
export async function agreeToRestartForUpdate(): Promise<boolean> {
  return (await window.oyakata.updateKeepsSessions().catch(() => false)) || agreeToStopWork('update')
}

/**
 * Before the app quits (or restarts to update), which stops
 * every agent: asks once when some are working. True to go on.
 */
export function agreeToStopWork(why: 'quit' | 'update' = 'quit'): boolean {
  const n = workingByHooks().length
  if (!n) return true
  if (why === 'update') return confirm(n === 1 ? t('1 session is working. Restart to update anyway? It stops now, and is asked to go on once Oyakata is back.') : t('{n} sessions are working. Restart to update anyway? They stop now, and are asked to go on once Oyakata is back.', { n }))
  return confirm(n === 1 ? t('1 session is working. Quit anyway? It stops now, and is asked to go on when Oyakata starts again.') : t('{n} sessions are working. Quit anyway? They stop now, and are asked to go on when Oyakata starts again.', { n }))
}

/**
 * Whether a session's agent may be in the middle of something. Hooks say so exactly; without
 * them (the activity estimate) a running agent may be working while it reads as quiet.
 */
export function mayBeWorking(sessionId: string): boolean {
  const e = entries.get(sessionId)
  if (!e) return false
  if (e.status === 'working' || e.status === 'needs-approval') return true
  return e.statusSource === 'activity' && (e.status === 'running' || e.status === 'quiet')
}

// When something was last typed or sent into each terminal, so the app does not type
// over someone in the middle of writing there.
const lastInputAt = new Map<string, number>()
/** What a terminal sends as it gains or loses focus, once the program asks for it (focus reporting). */
const FOCUS_REPORT = /^\x1b\[[IO]$/
export function inputWithin(sessionId: string, ms: number): boolean {
  return Date.now() - (lastInputAt.get(sessionId) ?? 0) < ms
}

/** Sessions whose terminal has words being put together with an IME. */
const composing = new Set<string>()
export function composingIn(sessionId: string): boolean {
  return composing.has(sessionId)
}

/** Whether a message waits to be sent once the agent is ready (see sendWhenReady). */
export function messagePending(sessionId: string): boolean {
  return firstMessages.has(sessionId)
}

/** Whether this window has a view ready to use, shown or in the hidden pool. */
export function drawsHere(sessionId: string): boolean {
  const d = entries.get(sessionId)?.drawing
  return !!d?.opened && !replaying(d)
}

export function statusOf(sessionId: string): SessionStatus {
  return entries.get(sessionId)?.status ?? drawnElsewhere.get(sessionId) ?? 'not-started'
}

export function onStatus(listener: StatusListener): () => void {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

/**
 * While a border is dragged, terminals keep their size: each change would have the agent draw
 * its whole screen again (Claude Code does), many times a second. They fit once it is let go.
 */
let holdingSizes = false
export function holdTerminalSizes(hold: boolean): void {
  holdingSizes = hold
  if (!hold) for (const { drawing } of entries.values()) if (drawing) safeFit(drawing)
}

function safeFit(e: Drawing): void {
  if (holdingSizes || !e.opened || replaying(e) || e.host.parentElement === pool) return
  // A terminal behind the chat view is hidden: it keeps its last size, rather than being
  // squeezed to a few columns, which would make the agent draw its screens that narrow.
  if (e.host.offsetParent === null) return
  try {
    e.fit.fit()
  } catch {
    // Fitting fails while the element has no size; the next resize fixes it.
  }
}

// --- Search ---------------------------------------------------------------------

/** How matches are marked, in each theme: all of them, and the current one more strongly. */
const SEARCH_MARKS = {
  light: { matchBackground: '#ffe9a8', activeMatchBackground: '#ffb84d', matchOverviewRuler: '#e0b000', activeMatchColorOverviewRuler: '#e07000' },
  dark: { matchBackground: '#5c4a12', activeMatchBackground: '#9a5a00', matchOverviewRuler: '#b08800', activeMatchColorOverviewRuler: '#e07000' },
} as const

function searchMarks() {
  const foreground = appearance.palette?.foreground
  if (!foreground || appearance.forcedColors) return SEARCH_MARKS[appearance.theme === 'light' ? 'light' : 'dark']
  const rgb = Number.parseInt(foreground.slice(1), 16)
  const brightness = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)
  return SEARCH_MARKS[brightness < 128 ? 'light' : 'dark']
}

export interface FindOptions {
  caseSensitive: boolean
  regex: boolean
  /** While typing: stay on the current match when it still matches. */
  incremental?: boolean
}

function searchOf(e: Drawing): SearchAddon {
  if (!e.search) {
    e.search = new SearchAddon()
    e.term.loadAddon(e.search)
  }
  return e.search
}

/** Finds the next (1) or previous (-1) match in a session's terminal, marking them all. False when there is none. */
export function find(sessionId: string, query: string, options: FindOptions, direction: 1 | -1): boolean {
  const e = entries.get(sessionId)?.drawing
  if (!e || !query) return false
  const search = searchOf(e)
  const opts: ISearchOptions = {
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    incremental: options.incremental,
    decorations: searchMarks(),
  }
  try {
    return direction > 0 ? search.findNext(query, opts) : search.findPrevious(query, opts)
  } catch {
    // A regular expression still being typed may not be valid yet.
    return false
  }
}

/** Takes the marks of a search away. */
export function clearSearch(sessionId: string): void {
  const e = entries.get(sessionId)?.drawing
  e?.search?.clearDecorations()
  e?.term.clearSelection()
}

/** Called with the current match (from 0) and how many there are, each time a search changes them. */
export function onSearchResults(sessionId: string, listener: (index: number, count: number) => void): () => void {
  const e = entries.get(sessionId)?.drawing
  if (!e) return () => {}
  const sub = searchOf(e).onDidChangeResults(({ resultIndex, resultCount }) => listener(resultIndex, resultCount))
  return () => sub.dispose()
}

// --- Links ----------------------------------------------------------------------

// A link, and the event asking for its menu, are the chat view's too (see chatTerminal.ts).
export { LINK_MENU_EVENT, PREVIEW_HTML_LINK_EVENT, type TerminalLink } from './chatTerminal'
import { PREVIEW_HTML_LINK_EVENT } from './chatTerminal'

/** The link under the pointer, for a right-click. */
let hovered: TerminalLink | null = null

/** The same actions are available from a web link's plain click and from a right-click. */
function showLinkMenu(e: MouseEvent, link: TerminalLink): void {
  const detail = { link, x: e.clientX, y: e.clientY, terminalSessionId: link.sessionId }
  window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail }))
}

/** Modifier-click opens directly. The web-link setting only affects an unmodified click. */
function openLink(e: MouseEvent, link: TerminalLink, term?: Terminal): void {
  if (e.button !== 0) return
  if (e.ctrlKey || e.metaKey) {
    if (link.kind === 'url') openWebLink(link.target, e.shiftKey)
    // An HTML file is shown beside the session when it is in its folder, as from the chat.
    else if (/\.html?$/i.test(link.target)) window.dispatchEvent(new CustomEvent(PREVIEW_HTML_LINK_EVENT, { detail: link }))
    else openTerminalLink(link)
  } else if (link.kind === 'url' && /^https?:\/\//i.test(link.target) &&
    term?.modes.mouseTrackingMode === 'none' && !term.hasSelection() && !e.altKey && !e.shiftKey) {
    const action = settingsSource()?.terminalUrlClick
    if (action === 'open') openWebLink(link.target, false)
    else if (action !== 'modifier') showLinkMenu(e, link)
  }
}

export function openWebLink(url: string, alternate: boolean): void {
  if (!/^https?:\/\//i.test(url)) return
  const inApp = settingsSource()?.browserLinksInApp === true
  if (inApp !== alternate) openInBrowser(url)
  else window.open(url)
}

/** Opens a web address in the browser, or a file the way the app opens files. */
export function openTerminalLink(link: TerminalLink): void {
  if (link.kind === 'url') {
    // The main process sends http and https addresses to the browser and nothing else.
    if (/^https?:\/\//i.test(link.target)) window.open(link.target)
  } else {
    void openFile(link.target, link.cwd)
  }
}

/** The pointer is on a link (or left it): remember it for a right-click, and say how it opens. */
function pointAt(host: HTMLElement, e: MouseEvent | null, link: TerminalLink | null): void {
  hovered = e ? link : null
  if (!e) host.title = ''
  else if (link?.kind !== 'url' || !/^https?:\/\//i.test(link.target)) host.title = t('Ctrl+click to open')
  else {
    const action = settingsSource()?.terminalUrlClick
    host.title = t(action === 'open' ? 'Click to open' : action === 'modifier' ? 'Ctrl+click to open' : 'Click for link actions')
  }
}

/** Files on disk this session's output names, checked once each. */
const fileChecks = new Map<string, Promise<boolean>>()

function fileExists(path: string, cwd: string): Promise<boolean> {
  const key = `${cwd}\0${path}`
  let check = fileChecks.get(key)
  if (!check) {
    check = window.oyakata.fileExists(path, cwd)
    fileChecks.set(key, check)
    // A file made later gets its link once this answer is forgotten.
    setTimeout(() => fileChecks.delete(key), 30_000)
  }
  return check
}

/** A line's text, and the cell each character starts in (wide characters take two cells). */
function lineCells(line: IBufferLine, cols: number): { text: string; cells: number[] } {
  let text = ''
  const cells: number[] = []
  for (let x = 0; x < cols; x++) {
    const cell = line.getCell(x)
    if (!cell || cell.getWidth() === 0) continue
    const chars = cell.getChars() || ' '
    for (let i = 0; i < chars.length; i++) cells.push(x)
    text += chars
  }
  cells.push(cols)
  return { text, cells }
}

/** Links for the file paths on a line of the terminal (1-based `y`) that are there on disk. */
function providePathLinks(term: Terminal, session: Session, host: HTMLElement, y: number, done: (links: ILink[] | undefined) => void): void {
  const line = term.buffer.active.getLine(y - 1)
  if (!line) return done(undefined)
  const { text, cells } = lineCells(line, term.cols)
  const found = findPathsInLine(text)
  if (!found.length) return done(undefined)
  // The folder it runs in now: a session moved to another folder keeps its terminal.
  const cwd = startedIn.get(session.id) ?? session.cwd
  void Promise.all(found.map((f) => fileExists(f.path, cwd))).then((there) => {
    const links = found.flatMap((f, i): ILink[] => {
      if (!there[i]) return []
      const link: TerminalLink = { kind: 'file', target: f.path, sessionId: session.id, cwd }
      return [
        {
          range: { start: { x: (cells[f.start] ?? 0) + 1, y }, end: { x: cells[f.end - 1] !== undefined ? cells[f.end - 1]! + 1 : term.cols, y } },
          text: text.slice(f.start, f.end),
          activate: (e) => openLink(e, link),
          hover: (e) => pointAt(host, e, link),
          leave: () => pointAt(host, null, null),
        },
      ]
    })
    done(links.length ? links : undefined)
  })
}

/** Chats that did not start because their folder is not trusted yet. */
const untrusted = new Set<string>()
/** Folders trusted just now, before the saved settings show it. */
const trustedNow = new Set<string>()
let saveFolderTrust: (folder: string) => void = () => {}

/** Tells the pool how to keep a folder the user trusted. */
export function setFolderTrustSaver(save: (folder: string) => void): void {
  saveFolderTrust = save
}

/** Whether a chat waits for the user to say its folder may be trusted. */
export function needsFolderTrust(sessionId: string): boolean {
  return untrusted.has(sessionId)
}

/** The user trusts the chat's folder: it is kept, and the chat starts. */
export function trustFolderAndStart(session: Session): void {
  trustedNow.add(session.cwd)
  saveFolderTrust(session.cwd)
  untrusted.delete(session.id)
  restart(session)
}

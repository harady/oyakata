// Slot-and-pool terminals.
//
// Every session gets exactly one xterm instance for its whole life. Panes do
// not own terminals: when a pane shows a session, the session's terminal host
// element is moved into the pane; when the pane goes away (for example on a
// workbench switch), the host is parked in a hidden pool. The process and the
// scrollback survive every re-arrangement.

import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal, type IBufferLine, type ILink } from '@xterm/xterm'
import { quietSelectionRedraws } from './xtermQuietSelection'
import { LINK_MENU_EVENT, type TerminalLink } from './chatTerminal'
import {
  chatPastes,
  claudePermissionOnScreen,
  findPathsInLine,
  mergeAgentInfo,
  shellLaunch,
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
  runsChatOnly,
  usesAcp,
  usesCodexAppServer,
  sameLaunchOptions,
  startLaunchOptions,
  type LaunchOptions,
  selectorOpen,
  compactionNews,
  signInCommand,
  signInNews,
  signedInShown,
  claudeInputEmpty,
  vendorCommand,
  vendorEnv,
  type AppSettings,
  type Session,
  type SessionStatus,
  childrenAfter,
  describeChild,
  type AgentChild,
} from '@oyakata/core'
import type { StatusSource } from '../../shared/api'
import { t } from './i18n'
import { noteSignIn, signInStateOf } from './signIn'
import { noteCompacting } from './compacting'
import { noteSetup, setupRunOf, setupSessionOf } from './worktreeSetupBar'
import { droppedFiles, openFile } from './files'
import { firstMessageDone, firstMessageWaiting } from './firstMessages'

interface Entry {
  vendor: VendorId
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  /** Reads the screen once its output settles (Claude Code's permission mode). */
  screenTimer: ReturnType<typeof setTimeout> | null
  /** Finds text in the terminal; loaded the first time it is searched. */
  search: SearchAddon | null
  /** As where its process runs keeps it (see shared/statusTracker.ts), told by the main process. */
  status: SessionStatus
  /** Started, its status not told yet: not to be started again meanwhile (shown while started in turn). */
  starting?: boolean
  opened: boolean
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
}

type StatusListener = (sessionId: string, status: SessionStatus) => void

const entries = new Map<string, Entry>()
const statusListeners = new Set<StatusListener>()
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
} as const

export interface Appearance {
  theme: 'light' | 'dark'
  fontSize: number
  /** Lines kept to scroll back to. */
  scrollback: number
  /** A CSS font list. */
  fontFamily: string
  /** The space a line takes, as a multiple of its text's height. */
  lineHeight: number
  cursor: 'block' | 'bar' | 'underline'
  cursorBlink: boolean
}

let appearance: Appearance = { theme: 'light', fontSize: 13, scrollback: 5000, fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace', lineHeight: 1, cursor: 'block', cursorBlink: true }

/** Applies the theme, text, lines kept and cursor to every terminal, shown or parked. */
export function setAppearance(next: Appearance): void {
  const same = (Object.keys(next) as (keyof Appearance)[]).every((k) => next[k] === appearance[k])
  if (same) return
  // What changes the size of a cell changes how many fit in the pane.
  const resized = next.fontSize !== appearance.fontSize || next.fontFamily !== appearance.fontFamily || next.lineHeight !== appearance.lineHeight
  appearance = next
  for (const e of entries.values()) {
    e.term.options.theme = TERMINAL_THEMES[next.theme]
    e.term.options.fontSize = next.fontSize
    e.term.options.fontFamily = next.fontFamily
    e.term.options.lineHeight = next.lineHeight
    e.term.options.cursorStyle = next.cursor
    e.term.options.cursorBlink = next.cursorBlink
    // Fewer lines drops the oldest beyond them; more keeps more from now on.
    if (e.term.options.scrollback !== next.scrollback) e.term.options.scrollback = next.scrollback
    // A parked terminal is fitted when it is shown again.
    if (resized && e.opened && e.host.parentElement !== pool) safeFit(e)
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
  window.oyakata.onData((id, data) => {
    const e = entries.get(id)
    if (!e) return
    const first = firstMessages.get(id)
    // Counted again once the terminal has read it: what the agent shows (a selector) is on its
    // screen before the first message may go.
    e.term.write(data, () => {
      if (first) first.lastOutputAt = Date.now()
      outputAt.set(id, Date.now())
    })
    if (e.vendor === 'claude') readScreenSoon(id, e)
    if (first) first.lastOutputAt = Date.now()
  })
  window.oyakata.onExit((id, code, error) => {
    noteCompacting(id, false)
    setupEnded(id, code)
    const e = entries.get(id)
    if (!e) {
      if (drawnElsewhere.has(id)) setStatusElsewhere(id, 'exited')
      return
    }
    if (e.stream) e.exitError = error
    e.term.write(`\r\n\x1b[90m[${t('process exited with code {code}', { code })}]\x1b[0m\r\n`)
    setChildren(id, NO_CHILDREN)
  })
  // Each session's status, as where its process runs keeps it: from its agent's hooks, its
  // output and the keys sent to it (see shared/statusTracker.ts). Nothing here decides it.
  window.oyakata.onAgentStatus((id, status, source) => {
    const e = entries.get(id)
    if (!e) return setStatusElsewhere(id, status)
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
    // A session run over ACP says how it is through ACP itself: a hook the agent also runs for it
    // (Grok Build's, which every Grok session runs) would say it twice.
    const session = sessionsSource().find((s) => s.id === id)
    if (!event.sessionId && session && usesAcp(session)) return
    // One that names no session reached no status yet: whose it is, is known here (and told by
    // the one window that looks after the terminal).
    if (!event.sessionId && looksAfter(id)) window.oyakata.statusHook(id, event)
    setChildren(id, childrenAfter(childrenOf(id), event))
    const compaction = compactionNews(event)
    if (compaction !== null) noteCompacting(id, compaction)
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
    for (const [id, e] of entries) if (e.opened && e.host.isConnected && e.host.offsetParent) window.oyakata.resize(id, e.term.cols, e.term.rows)
  })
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
function readScreenSoon(id: string, e: Entry): void {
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
function bottomLines(e: Entry, count: number): string[] {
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

/**
 * The status of each session another window draws and this one does not, as the main process tells
 * it: the sidebar here shows it too.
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
  if (e.vendor === 'codex' && e.status === 'working' && (status === 'waiting' || status === 'quiet')) readCodexInfo(id)
  e.status = status
  if (status !== 'not-started') e.starting = false
  e.changes++
  for (const l of statusListeners) l(id, status)
}

function ensure(session: Session): Entry {
  wireIpc()
  let e = entries.get(session.id)
  if (e) return e
  const host = document.createElement('div')
  host.className = 'term-host'
  poolElement().appendChild(host)
  const url = (target: string): TerminalLink => ({ kind: 'url', target, sessionId: session.id })
  const term = new Terminal({
    fontFamily: appearance.fontFamily,
    fontSize: appearance.fontSize,
    lineHeight: appearance.lineHeight,
    cursorStyle: appearance.cursor,
    cursorBlink: appearance.cursorBlink,
    scrollback: appearance.scrollback,
    theme: TERMINAL_THEMES[appearance.theme],
    // Search marks its matches with decorations.
    allowProposedApi: true,
    // Links a program marks as such (OSC 8), as the web addresses below.
    linkHandler: {
      activate: (e, uri) => openLink(e, url(uri)),
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
    },
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  // Web addresses and file paths in the output: Ctrl+click opens them, right-click offers a copy.
  term.loadAddon(
    new WebLinksAddon((e, uri) => openLink(e, url(uri)), {
      hover: (e, uri) => pointAt(host, e, url(uri)),
      leave: () => pointAt(host, null, null),
    }),
  )
  term.registerLinkProvider({ provideLinks: (y, done) => providePathLinks(term, session, host, y, done) })
  // A program in it (an editor, tmux, an agent's copy command) puts text on the clipboard with OSC
  // 52, unless that is turned off in the settings. It is never let read the clipboard back.
  term.parser.registerOscHandler(52, (data) => {
    if (!terminalClipboardWrites(settingsSource())) return true
    const text = osc52Text(data)
    if (text !== null) window.oyakata.copyText(text)
    return true
  })
  host.addEventListener('contextmenu', (ev) => {
    ev.preventDefault()
    const at = { x: ev.clientX, y: ev.clientY }
    if (hovered?.sessionId === session.id) {
      window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail: { link: hovered, ...at, terminalSessionId: session.id } }))
    } else {
      window.dispatchEvent(new CustomEvent(TERMINAL_MENU_EVENT, { detail: { sessionId: session.id, ...at } }))
    }
  })
  // Words being put together with an IME are not in the terminal yet; nothing is typed over them.
  host.addEventListener('compositionstart', () => composing.add(session.id))
  host.addEventListener('compositionend', () => composing.delete(session.id))
  term.onData((data) => {
    window.oyakata.write(session.id, data)
    lastInputAt.set(session.id, Date.now())
    // A lone Escape or Ctrl+C declines a prompt or interrupts the turn (its status follows where
    // its process runs, which sees the same keys): a prompt open in the chat goes.
    if (data === '\x1b' || data === '\x03') window.oyakata.releaseApprovals(session.id)
  })
  term.onResize(({ cols, rows }) => window.oyakata.resize(session.id, cols, rows))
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
  e = { vendor: session.vendor, term, fit, host, screenTimer: null, search: null, status: 'not-started', opened: false, statusSource: 'none', changes: 0, stream: runsChatOnly(session) }
  entries.set(session.id, e)
  drawnElsewhere.delete(session.id)
  return e
}

async function start(session: Session, e: Entry): Promise<void> {
  e.starting = true
  e.stream = runsChatOnly(session)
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
      cols: e.term.cols,
      rows: e.term.rows,
      adopt: true,
      ...(session.vendor === 'grok' && session.vendorSessionId ? { conversationId: session.vendorSessionId } : {}),
      ...(e.stream ? { stream: {} } : {}),
    })
    if (res.ok) {
      e.statusSource = res.statusSource
      refusedForFolder.delete(session.id)
      return
    }
  }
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
  if (plan.resumed) e.term.write(`\x1b[90m[${t('resuming the previous conversation')}]\x1b[0m\r\n`)
  // Its turn was cut short when the app went away: ask it to go on once it is ready. Set up
  // before it starts, so its first output counts towards being ready.
  if (plan.resumed && (await wasInterrupted(session.id))) {
    sendWhenReady(session.id, t('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.'))
  }
  const commandShell = commandShells.get(session.id)
  commandShells.delete(session.id)
  const res = await window.oyakata.spawn({
    sessionId: session.id,
    vendor: session.vendor,
    cwd: session.cwd,
    command: plan.command,
    cols: e.term.cols,
    rows: e.term.rows,
    findVendorSession: session.vendor === 'codex' && !plan.resumed,
    // Grok Build: the conversation it runs, given now or resumed, whose record tells its status.
    ...(session.vendor === 'grok' && (plan.assignedId ?? session.vendorSessionId) ? { conversationId: plan.assignedId ?? session.vendorSessionId } : {}),
    takenVendorSessionIds: knownVendorSessions()
      .filter((k) => k.sessionId !== session.id)
      .map((k) => k.vendorSessionId),
    fastMode: session.vendor === 'claude' ? session.launch?.fast : undefined,
    shell: session.vendor === 'shell' ? (commandShell ?? setupShells.get(session.id) ?? shellLaunch(settingsSource())) : undefined,
    env: vendorEnv(settingsSource(), session.vendor),
  })
  if (res.ok) {
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
  } else {
    if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
    e.term.write(`\x1b[31m${t('Could not start: {error}', { error: res.error })}\x1b[0m\r\n`)
    notStarted(session.id)
    setupEnded(session.id, 1)
  }
}

/**
 * Starts a chat-only session: Claude Code in its stream mode, its conversation continued or given
 * an ID now; or Codex through its app-server, its conversation continued or one it names.
 */
async function startStream(session: Session, e: Entry): Promise<void> {
  // Codex and agents over ACP name their conversation; it is continued once they have.
  const named = usesCodexAppServer(session) || usesAcp(session)
  const conversation = isValidVendorSessionId(session.vendorSessionId) ? session.vendorSessionId : undefined
  const options = startLaunchOptions(session)
  const plan = named
    ? { start: { ...(conversation ? { resume: conversation } : {}), ...(options ? { options } : {}) }, resumed: !!conversation }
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
  })
  if (res.ok) {
    e.statusSource = res.statusSource
    refusedForFolder.delete(session.id)
    // Its turn was cut short when the app went away: asked to go on, as a terminal's is.
    if (plan.resumed && (await wasInterrupted(session.id))) {
      sendMessage(session.id, t('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.'), session.vendor)
    }
    return
  }
  if (res.error?.startsWith('The folder is not there')) refusedForFolder.add(session.id)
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
function openTerminal(e: Entry): void {
  if (e.opened) return
  e.term.open(e.host)
  e.opened = true
  // Marked on its element, for a check that the change still fits the xterm the app ships.
  e.host.dataset.quietSelection = quietSelectionRedraws(e.term) ? 'on' : 'off'
}

/** Shows a session's terminal inside a pane container, starting it on first show. */
export function attach(session: Session, container: HTMLElement): void {
  const e = ensure(session)
  container.appendChild(e.host)
  openTerminal(e)
  safeFit(e)
  if (e.status === 'not-started' && !e.starting && !held.has(session.id)) void start(session, e)
}

/**
 * Starts a session that is not shown (a tab behind another), in the hidden pool, so it runs
 * and takes its first message at once. Showing it later moves the same terminal into its pane.
 */
export function startHidden(session: Session): void {
  const e = ensure(session)
  openTerminal(e)
  if (e.status === 'not-started' && !e.starting && !held.has(session.id)) void start(session, e)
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
      openTerminal(e)
      await start(s, e)
      await new Promise((r) => setTimeout(r, IN_TURN_GAP_MS))
    }
    inTurnRunning = false
  })()
}

/** Sessions that start once their new worktree's setup is done (see runSetup). */
const held = new Set<string>()
/** The shells that run a setup command in place of a shell. */
const setupShells = new Map<string, { file: string; args: string[] }>()
const commandShells = new Map<string, { file: string; args: string[] }>()
const setupDoneListeners = new Set<(shellId: string) => void>()

export const TERMINAL_MENU_EVENT = 'oyakata:terminal-menu'

/** The new tab uses this launch once; a later restart opens an ordinary shell. */
export function prepareCommandShell(id: string, launch: { file: string; args: string[] }): void {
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
export function runSetup(sessionId: string, shellId: string, launch: { file: string; args: string[] }, waiting: boolean): void {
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

/** Parks a session's terminal in the hidden pool. The process keeps running. */
export function detach(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e && e.host.parentElement !== poolElement()) poolElement().appendChild(e.host)
}

/** After the terminal was hidden (by the chat view): fit it to its pane and redraw every row. */
export function showSession(sessionId: string): void {
  const e = entries.get(sessionId)
  if (!e || !e.opened) return
  safeFit(e)
  e.term.refresh(0, e.term.rows - 1)
}

export function fitSession(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e) safeFit(e)
}

export function focusSession(sessionId: string): void {
  entries.get(sessionId)?.term.focus()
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
export function pasteWithoutSending(sessionId: string, text: string): boolean {
  const e = entries.get(sessionId)
  if (!e || !e.opened || e.stream || e.status === 'not-started' || e.status === 'exited') return false
  e.term.paste(text)
  e.term.focus()
  return true
}

/**
 * Sends a message from the chat view's message box to the agent, exactly as
 * if it were pasted into the terminal and Enter pressed. Returns false when
 * the session's terminal is not running.
 */
export function sendMessage(sessionId: string, text: string, vendor = '', attachments: readonly ChatAttachment[] = []): boolean {
  const e = entries.get(sessionId)
  if (e?.stream) {
    if (e.status === 'not-started' || e.status === 'exited' || (!text.trim() && !attachments.length)) return false
    void window.oyakata.streamSend(sessionId, text, attachments)
    return true
  }
  const pastes = chatPastes(vendor, text, attachments)
  if (!e || !e.opened || !pastes.length || e.status === 'not-started' || e.status === 'exited') return false
  // Each paste is its own bracketed paste, a moment apart, so an image path pasted alone is
  // taken in as an image before the next paste begins. A message sent while the one before
  // still waits for its Enter starts after it, so the two do not run into one.
  const now = Date.now()
  let at = Math.max(0, (inputFreeAt.get(sessionId) ?? 0) - now)
  for (const paste of pastes) {
    setTimeout(() => e.term.paste(paste), at)
    at += paste === pastes[pastes.length - 1] ? 0 : IMAGE_PASTE_MS
  }
  const last = pastes[pastes.length - 1] ?? ''
  // A long paste takes the agent longer to take in before Enter counts as sending it. Codex
  // treats an Enter that comes right after many lines as one more line of the paste.
  const wait = at + SUBMIT_AFTER_MS + (last.includes('\n') ? MULTILINE_EXTRA_MS : 0) + Math.min(2000, Math.round(last.length / 40))
  const freeAt = now + wait + SUBMIT_AFTER_MS
  inputFreeAt.set(sessionId, freeAt)
  setTimeout(() => {
    e.term.input('\r', true)
    // A command is never entered again: it may start no turn, and Enter would then answer the
    // screen it opened (as the choice of how to sign in).
    if (!COMMAND.test(text.trimStart())) confirmSubmitted(sessionId, 2, freeAt)
  }, wait)
  return true
}

/** Time for the agent to read an image pasted as its path before the next paste. */
const IMAGE_PASTE_MS = 500

/** Types files' paths into a terminal, a moment apart, so each image path is taken in on its own. */
function pasteFiles(sessionId: string, vendor: string, files: readonly ChatAttachment[]): void {
  const e = entries.get(sessionId)
  if (!e || !e.opened || e.status === 'not-started' || e.status === 'exited') return
  terminalDropPastes(vendor, files).forEach((paste, i) => setTimeout(() => e.term.paste(paste), i * IMAGE_PASTE_MS))
  e.term.focus()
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
    if (!now || tries <= 0 || now.changes !== before || now.status === 'exited' || now.status === 'needs-approval') return
    if (inputFreeAt.get(sessionId) !== freeAt) return
    // A screen of the agent's own has opened since: Enter would answer it.
    if (selectorOpen(screenLines(sessionId))) return
    now.term.input('\r', true)
    confirmSubmitted(sessionId, tries - 1, freeAt)
  }, SUBMIT_CHECK_MS)
}

/**
 * Sends a session's first message (a handoff brief, or what was written on the New session
 * page, with its attached files) once its agent has started and drawn its prompt: the
 * terminal has printed something and then stayed still for a moment.
 */
export function sendWhenReady(
  sessionId: string,
  text: string,
  onDone?: (sent: boolean) => void,
  files: { vendor: string; attachments: readonly ChatAttachment[] } = { vendor: '', attachments: [] },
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
      onDone?.(running && sendMessage(sessionId, text, files.vendor, files.attachments))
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
      const now = Date.now()
      const finish = (sent: boolean) => {
        clearInterval(m.timer)
        firstMessages.delete(sessionId)
        // The chat shows it as waiting until the conversation has it (see chat.tsx).
        firstMessageDone(sessionId)
        onDone?.(sent)
      }
      // Waiting for its worktree's setup: the time to get ready has not begun.
      if (held.has(sessionId)) m.since = now
      if (now - m.since > FIRST_MESSAGE_TIMEOUT_MS || e?.status === 'exited') {
        e?.term.write(`\r\n\x1b[33m[${t('Oyakata could not send the first message: the agent did not get ready')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      // A session started a moment ago is known to run in the stream mode only once its pane has
      // made its entry: then it takes the message as soon as it runs, with no screen to wait for.
      if (e?.stream) {
        if (e.status !== 'not-started') finish(sendMessage(sessionId, m.text, m.vendor, m.attachments))
        return
      }
      if (!e || !e.opened || e.status === 'not-started' || !m.lastOutputAt) return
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
            e.term.write(`\r\n\x1b[33m[${t('Oyakata sends the first message once this is answered')}]\x1b[0m\r\n`)
          }
          return
        }
        if (m.toldWaiting) m.selectorClosedAt ??= now
      }
      // Answered: it goes only once the agent waits at its prompt, and only if no one has typed
      // there since (then the person is using the session, and the message is dropped, said so).
      if (m.selectorClosedAt !== undefined && (lastInputAt.get(sessionId) ?? 0) > m.selectorClosedAt) {
        e.term.write(`\r\n\x1b[33m[${t('Oyakata did not send the first message: the session was typed in after the question was answered')}]\x1b[0m\r\n`)
        finish(false)
        return
      }
      if (now - m.lastOutputAt < quiet) return
      if (m.toldWaiting && (!['waiting', 'running', 'quiet'].includes(e.status) || inputWithin(sessionId, READY_AFTER_QUIET_MS))) return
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
 * nothing typed there lately or being put together, and (Claude Code) its input box empty, so the
 * message never takes in someone's half-written words. False when not now: the app tries again.
 */
export function typeMail(sessionId: string, text: string, vendor: string): boolean {
  const e = entries.get(sessionId)
  if (!e || !['waiting', 'running', 'quiet', 'background'].includes(e.status)) return false
  if (inputWithin(sessionId, MAIL_AFTER_INPUT_MS) || composing.has(sessionId) || firstMessages.has(sessionId)) return false
  if (!e.stream) {
    if (!e.opened) return false
    const lines = screenLines(sessionId)
    if (!lines.some((line) => line.trim()) || selectorOpen(lines)) return false
    const empty = vendor === 'claude' ? claudeInputEmpty(screenLines(sessionId, 40, { withoutDim: true })) : null
    if (vendor === 'claude' && empty !== true) return false
    if (Date.now() - (outputAt.get(sessionId) ?? 0) < (empty ? PROMPT_SETTLE_MS : READY_AFTER_QUIET_MS)) return false
  }
  return sendMessage(sessionId, text, vendor)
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
  if (!e || !e.opened || e.status === 'not-started' || e.status === 'exited') return false
  e.term.paste(command)
  const pastedAt = Date.now()
  inputFreeAt.set(sessionId, pastedAt + 2 * SUBMIT_AFTER_MS)
  setTimeout(() => {
    // Looked at again before Enter (when asked): someone may have started typing meanwhile,
    // and Enter would send their words with the command. The command is then left in the box.
    if (stillOk && ((lastInputAt.get(sessionId) ?? 0) > pastedAt || composing.has(sessionId) || !stillOk())) return
    e.term.input('\r', true)
  }, SUBMIT_AFTER_MS)
  return true
}

/** Esc in the agent's terminal: interrupts its turn or declines a prompt. */
export function sendEscape(sessionId: string): void {
  const e = entries.get(sessionId)
  if (e?.stream) void window.oyakata.streamInterrupt(sessionId)
  else e?.term.input('\x1b', true)
}

/** Time between the steps of an answer, so the agent's selector takes each before the next. */
const KEY_STEP_MS = 250

/**
 * Answers an agent's selector (a question, a plan approval) by pressing the keys a person
 * would, a moment apart. False when the session's terminal is not running.
 */
export function typeKeys(sessionId: string, steps: readonly KeyStep[]): boolean {
  const e = entries.get(sessionId)
  if (!e || !e.opened || e.status === 'not-started' || e.status === 'exited') return false
  steps.forEach((step, i) =>
    setTimeout(() => {
      if ('raw' in step) e.term.input(step.raw, true)
      else e.term.paste(step.text)
    }, i * KEY_STEP_MS),
  )
  return true
}

/** The last lines shown in a session's terminal, as text, to read the choices of a selector. */
export function screenLines(sessionId: string, count = 40, options: { withoutDim?: boolean } = {}): string[] {
  const e = entries.get(sessionId)
  if (!e || !e.opened) return []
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
  for (let y = Math.max(0, end - count - e.term.rows); y < end; y++) {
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
  window.oyakata.kill(session.id)
  e.term.reset()
  const { vendorSessionId: _forgotten, ...withoutId } = session
  void start(options.fresh ? withoutId : session, e)
}

/**
 * Continues a terminal session's conversation as a chat with no terminal (Claude Code's stream
 * mode): its agent is stopped and waited for first, so only one process writes the conversation.
 */
export async function continueInChat(session: Session): Promise<void> {
  const e = ensure(session)
  await window.oyakata.stopProcess(session.id)
  e.term.reset()
  await start(session, e)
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
  const e = entries.get(sessionId)
  window.oyakata.kill(sessionId)
  forgetWorking(sessionId)
  // Gone (removed, archived): it does not start by itself when its folder comes back.
  refusedForFolder.delete(sessionId)
  startedIn.delete(sessionId)
  outputAt.delete(sessionId)
  setChildren(sessionId, NO_CHILDREN)
  if (!e) return
  if (e.screenTimer) clearTimeout(e.screenTimer)
  if (infos.has(sessionId)) setInfo(sessionId, undefined)
  e.term.dispose()
  e.host.remove()
  entries.delete(sessionId)
  // It no longer runs: a session brought back (from the archive) starts from not started.
  for (const l of statusListeners) l(sessionId, 'not-started')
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

/** Whether this window draws the session's terminal (one started or taken up here, shown or not). */
export function drawsHere(sessionId: string): boolean {
  return entries.get(sessionId)?.opened === true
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
  if (!hold) for (const e of entries.values()) safeFit(e)
}

function safeFit(e: Entry): void {
  if (holdingSizes || !e.opened || e.host.parentElement === pool) return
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

export interface FindOptions {
  caseSensitive: boolean
  regex: boolean
  /** While typing: stay on the current match when it still matches. */
  incremental?: boolean
}

function searchOf(e: Entry): SearchAddon {
  if (!e.search) {
    e.search = new SearchAddon()
    e.term.loadAddon(e.search)
  }
  return e.search
}

/** Finds the next (1) or previous (-1) match in a session's terminal, marking them all. False when there is none. */
export function find(sessionId: string, query: string, options: FindOptions, direction: 1 | -1): boolean {
  const e = entries.get(sessionId)
  if (!e || !query) return false
  const search = searchOf(e)
  const opts: ISearchOptions = {
    caseSensitive: options.caseSensitive,
    regex: options.regex,
    incremental: options.incremental,
    decorations: SEARCH_MARKS[appearance.theme],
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
  const e = entries.get(sessionId)
  e?.search?.clearDecorations()
  e?.term.clearSelection()
}

/** Called with the current match (from 0) and how many there are, each time a search changes them. */
export function onSearchResults(sessionId: string, listener: (index: number, count: number) => void): () => void {
  const e = entries.get(sessionId)
  if (!e) return () => {}
  const sub = searchOf(e).onDidChangeResults(({ resultIndex, resultCount }) => listener(resultIndex, resultCount))
  return () => sub.dispose()
}

// --- Links ----------------------------------------------------------------------

// A link, and the event asking for its menu, are the chat view's too (see chatTerminal.ts).
export { LINK_MENU_EVENT, type TerminalLink } from './chatTerminal'

/** The link under the pointer, for a right-click. */
let hovered: TerminalLink | null = null

/** Ctrl+click (Cmd+click on macOS) opens a link; a plain click is for selecting text, as in other terminals. */
function openLink(e: MouseEvent, link: TerminalLink): void {
  if (!(e.ctrlKey || e.metaKey)) return
  openTerminalLink(link)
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
  host.title = e ? t('Ctrl+click to open') : ''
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

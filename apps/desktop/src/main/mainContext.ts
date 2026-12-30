import { app, type BrowserWindow } from 'electron'
import { type AgentInfo, type MailNotNow, mergeAgentInfo, MOBILE_PORT, type MobileAct, type SessionCommandAct, type SessionMailAct, type StatePatch } from '@oyakata/core'
import type { WorkLocationResult, SpawnReply, StatusSource, TerminalSize } from '../shared/api'
import type { TrackedStatus } from '../shared/statusTracker'
import type { Terminal } from './sessionHost'
import { WindowActs } from './windowActs'

// What the main process's parts share: the sessions running and the windows open.

export const ptys = new Map<string, Terminal>()
/** Sessions' programs told to stop and not ended yet (see pty:stop), by session. */
export const ending = new Map<string, Promise<void>>()
/** Sessions whose terminal is being started, and how many times each was stopped (see startTerminal). */
export const starting = new Map<string, Promise<SpawnReply>>()
export const stops = new Map<string, number>()
/** The chats waiting for the person to trust their folder: not started, and shown as needing them. */
export const waitingForTrust = new Set<string>()

export const movingSessions = new Map<string, Promise<WorkLocationResult>>()
/**
 * Codex chats a move has told to stop, till it is committed or reverted: their process (the old one,
 * also when it does not end in time; the destination's) is given nothing, and what its status says
 * is not told to other sessions.
 */
export const unconfirmedCodex = new Set<string>()
/** Where each running session's status comes from, for a renderer that reconnects. */
export const statusSources = new Map<string, StatusSource>()
/** Each running session's status, as where its process runs keeps it (see statusTracker.ts). */
export const statuses = new Map<string, TrackedStatus>()
/** The folder each session was started in (for `oyakata ask`, which asks only there). */
export const sessionFolders = new Map<string, string>()
/**
 * A window of the app, by its page: the workbench it shows, and what its page shows of the
 * sessions. The first one still open leads: the requests that change the state (the oyakata
 * command) go to its page, and it is the one closed to the icon, folded and shown again.
 */
export interface AppWindow {
  win: BrowserWindow
  /** Its page (kept, as the window's is gone once it is destroyed). */
  pageId: number
  /** The workbench it shows; null until its page has the state. */
  workbenchId: string | null
  /** That workbench was made for a tab moved to this window (see core's tabWindow.ts): without it, the window closes. */
  ofTab?: boolean
  /** Closing: its page was asked to put the tab back first. */
  puttingBack?: boolean
  /** The sessions in its panes (see attention:shown), and those shown as chats (approval:chats). */
  shown: Set<string>
  chats: string[]
  hasFileEdits?: boolean
  editedPaths?: string[]
  fileSaves?: { done: Promise<void>; finish: () => void }
  closeAfterFileSaves?: boolean
  /** Its page's state patches applied here, up to this one (see state:patch). */
  applied: number
  /** The sessions whose terminal its page looks after (see owners). */
  owns: string[]
  /** Its page said that it is not drawn (see notDrawn.ts). */
  notDrawn?: boolean
  /** Made in place of one that was never drawn. */
  madeAnew?: boolean
}
export const appWindows = new Map<number, AppWindow>()
/** A detached terminal stays in its original renderer. Its auxiliary window owns no workbench. */
export const terminalWindows = new Map<string, { win: BrowserWindow; opener: number }>()

/** The windows still open, the first made first. */
export function openWindows(): AppWindow[] {
  return [...appWindows.values()].filter((w) => !w.win.isDestroyed())
}

/** The window that leads (see AppWindow); null when none is open (folded, or not made yet). */
export function leadWindow(): BrowserWindow | null {
  return openWindows()[0]?.win ?? null
}

export function windowOf(page: Electron.WebContents): AppWindow | undefined {
  return appWindows.get(page.id)
}

/** Claude Code sessions, whose permission prompts the chat view can answer. */
export const claudeSessions = new Set<string>()
/** What each Claude Code session last said about itself, so only a change is sent. */
export const lastAgentInfo = new Map<string, string>()

/** Codex sessions, whose finished turns move the usage bar. */
export const codexSessions = new Set<string>()

/**
 * All each running session's agent has said about itself (model, effort, context, mode), for a page
 * that was not there to hear it: one loaded again, or another window's (see agent:info-now).
 */
export const agentInfoSaid = new Map<string, AgentInfo>()

/** To every window's page. */
export function send(channel: string, ...args: unknown[]): void {
  const [id, info] = args
  if (channel === 'agent:info' && typeof id === 'string' && info) agentInfoSaid.set(id, mergeAgentInfo(agentInfoSaid.get(id), info as AgentInfo))
  for (const w of openWindows()) w.win.webContents.send(channel, ...args)
}

/** A change to the saved state, to every window's page but the one it came from, each told how much it has applied. */
export function sendStatePatch(patch: StatePatch, ...except: AppWindow[]): void {
  for (const w of openWindows()) if (!except.includes(w)) w.win.webContents.send('state:patched', patch, w.applied)
}

/**
 * Sessions whose agent has ended, its shell left open (see AGENT_ENDED_MARK), and the end of each
 * agent's last output, where a mark may have been cut in two.
 */
export const endedAgents = new Set<string>()
export const markTails = new Map<string, string>()

/**
 * Sessions whose process ended by itself, or could not start, since the app started: their pages
 * show them as exited, and so does the oyakata command (nothing else is kept for them).
 */
export const exitedSessions = new Set<string>()

/**
 * The pages attached to each terminal, in the order they came. A page can stop drawing output
 * without losing its place as owner, then request a replay before receiving live output again.
 */
export type ViewerState = 'live' | 'replay' | 'parked'
export const viewers = new Map<string, Map<number, ViewerState>>()

/** Each running terminal's size, as last set (see pty:resize). */
export const terminalSizes = new Map<string, TerminalSize>()

/** A development build has its own name and data folder (see index.ts), so it runs beside an installed Oyakata. */
export const isDevBuild = !app.isPackaged
export const productName = isDevBuild ? 'Oyakata Dev' : 'Oyakata'
export const baseWindowTitle = isDevBuild ? `${productName} (development build)` : productName

/** A test run (OYAKATA_HIDDEN=1): its windows stay invisible and never take focus, and it asks its questions in the app. */
export const hiddenWindow = process.env.OYAKATA_HIDDEN === '1'

/**
 * Closing the window leaves the app running, with its icon in the notification area (Windows)
 * or the menu bar (macOS): the sessions go on, and so do their notifications and keeping the
 * computer awake. Only quitting completely ends them. Linux, where such an icon often has no
 * place to show, quits on closing as before.
 */
export const closesToTray = process.platform === 'win32' || process.platform === 'darwin'

/** How long a phone's act may take before it counts as not done (or unsure, once its page took it). */
export const PHONE_ACT_MS = 20_000
/** When the message a phone started a session with last did not go, by session: the phone is told with the session. */
export const phoneUnsentAt = new Map<string, number>()
/**
 * What a phone asked to be done in a session's terminal (see MobileAct), and messages from other
 * sessions to type in (see sessionMail.ts), waiting for the page of the window that does it to
 * take it (phone:acts), each answered once (phone:act-done). Not taken within PHONE_ACT_MS (the
 * page still loading, say), one is taken back, never done later (see WindowActs).
 */
export const phoneActs = new WindowActs<MobileAct | SessionMailAct | SessionCommandAct, MailNotNow>(PHONE_ACT_MS)

/** The app's language (see the renderer's i18n.ts), for the few words the main process shows itself. */
export const ui: { language: 'en' | 'ja' } = { language: 'en' }

/** The words for the app's language: `ja` when it is Japanese, else `en`. */
export function say<T>(en: T, ja: T): T {
  return ui.language === 'ja' ? ja : en
}

/** The phone page's port: fixed, so Tailscale keeps serving it; a development build takes the next one, and a test any it is given. */
export function mobilePort(): number {
  const forTest = process.env.OYAKATA_MOBILE_PORT
  if (forTest !== undefined && /^\d+$/.test(forTest)) return Number(forTest)
  return MOBILE_PORT + (isDevBuild ? 1 : 0)
}

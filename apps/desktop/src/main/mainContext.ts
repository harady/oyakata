import type { BrowserWindow } from 'electron'
import type { CodexWorktreeResult, SpawnReply, StatusSource, TerminalSize } from '../shared/api'
import type { TrackedStatus } from '../shared/statusTracker'
import type { Terminal } from './sessionHost'

// What the main process's parts share: the sessions running and the windows open.

export const ptys = new Map<string, Terminal>()
/** Sessions' programs told to stop and not ended yet (see pty:stop), by session. */
export const ending = new Map<string, Promise<void>>()
/** Sessions whose terminal is being started, and how many times each was stopped (see startTerminal). */
export const starting = new Map<string, Promise<SpawnReply>>()
export const stops = new Map<string, number>()
export const movingCodex = new Map<string, Promise<CodexWorktreeResult>>()
/** A destination process cannot receive messages until the move is committed or reverted. */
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
  /** The sessions in its panes (see attention:shown), and those shown as chats (approval:chats). */
  shown: Set<string>
  chats: string[]
  hasFileEdits?: boolean
  fileSaves?: { done: Promise<void>; finish: () => void }
  closeAfterFileSaves?: boolean
  /** Its page's state patches applied here, up to this one (see state:patch). */
  applied: number
  /** The sessions whose terminal its page looks after (see owners). */
  owns: string[]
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

/** To every window's page. */
export function send(channel: string, ...args: unknown[]): void {
  for (const w of openWindows()) w.win.webContents.send(channel, ...args)
}

/**
 * Sessions whose agent has ended, its shell left open (see AGENT_ENDED_MARK), and the end of each
 * agent's last output, where a mark may have been cut in two.
 */
export const endedAgents = new Set<string>()
export const markTails = new Map<string, string>()

/**
 * The pages attached to each terminal, in the order they came. A page can stop drawing output
 * without losing its place as owner, then request a replay before receiving live output again.
 */
export type ViewerState = 'live' | 'replay' | 'parked'
export const viewers = new Map<string, Map<number, ViewerState>>()

/** Each running terminal's size, as last set (see pty:resize). */
export const terminalSizes = new Map<string, TerminalSize>()

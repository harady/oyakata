// What the windows' pages draw and show: the terminals each page draws (and which page looks
// after each), and the sessions the person can see, read as they are.
import { BrowserWindow, powerMonitor } from 'electron'
import type { TerminalEarlier, TerminalSize } from '../shared/api'
import { setChatsShown } from './approvals'
import { seen } from './attention'
import { AWAY_SECONDS, isAway } from './away'
import { type AppWindow, appWindows, hiddenWindow, openWindows, terminalSizes, terminalWindows, viewers } from './mainContext'

/** A page draws a session's terminal: from now on (live), or anew from what it printed lately. */
export function addViewer(sessionId: string, pageId: number, waiting: boolean): void {
  let pages = viewers.get(sessionId)
  if (!pages) viewers.set(sessionId, (pages = new Map()))
  const had = pages.has(pageId)
  pages.set(pageId, waiting ? 'replay' : 'live')
  if (!had) tellOwners()
}

/** A session starting for its pages was found running: they draw it from what it printed lately, which comes next. */
export function drawnFromBefore(sessionId: string): void {
  const pages = viewers.get(sessionId)
  for (const [pageId, state] of pages ?? []) if (state === 'live') pages!.set(pageId, 'replay')
}

/**
 * A page went (reloaded, crashed, closed): it draws no terminal any more. Its window `closed`, the pages looking
 * after the sessions it drew are told so again, though they look after the same ones: what it queued for them is
 * theirs to take now (see takeLeftQueues), not left until they are told of another. A page loading again takes
 * its own back itself.
 */
export function dropViewer(pageId: number, closed = false): void {
  const drew: string[] = []
  for (const [sessionId, pages] of viewers) if (pages.delete(pageId)) drew.push(sessionId)
  if (drew.length) tellOwners(closed ? drew : [])
}

/** What a session's terminal printed: live, to the pages drawing it; again (lately), to those waiting for it. */
export function terminalOutput(sessionId: string, data: string, again: boolean, size?: TerminalSize, earlier?: TerminalEarlier): void {
  const pages = viewers.get(sessionId)
  if (!pages) return
  if (again && size && !terminalSizes.has(sessionId)) terminalSizes.set(sessionId, size)
  const replaySize = again ? size ?? terminalSizes.get(sessionId) : undefined
  for (const [pageId, state] of pages) {
    if (state !== (again ? 'replay' : 'live')) continue
    const w = appWindows.get(pageId)
    if (!w || w.win.isDestroyed()) continue
    w.win.webContents.send('pty:data', sessionId, data, again, replaySize, earlier)
    if (again) pages.set(pageId, 'live')
  }
}

/**
 * Each page is told the sessions whose terminal it looks after: those it was the first to draw
 * (of the pages open). Only that page does what is done to a terminal unasked (typing a name
 * into the agent, starting it again once its folder is back), so two windows drawing it do not
 * both do it.
 */
function tellOwners(again: readonly string[] = []): void {
  const owned = new Map<number, string[]>()
  for (const sessionId of viewers.keys()) {
    const first = ownerOf(sessionId)
    if (first !== undefined) owned.set(first, [...(owned.get(first) ?? []), sessionId])
  }
  for (const w of openWindows()) {
    const owns = (owned.get(w.pageId) ?? []).sort()
    if (owns.join('\n') === w.owns.join('\n') && !owns.some((id) => again.includes(id))) continue
    w.owns = owns
    w.win.webContents.send('pty:owns', owns)
  }
}

/** The page that looks after a session's terminal: the first of the open pages to draw it (see tellOwners). */
export function ownerOf(sessionId: string): number | undefined {
  const pages = viewers.get(sessionId)
  return pages && [...pages.keys()].find((id) => !!appWindows.get(id) && !appWindows.get(id)!.win.isDestroyed())
}

/** Whether the person can see the window: shown, not minimized, and in front (a test run's hidden window counts). */
export function inFront(w: BrowserWindow): boolean {
  return !w.isDestroyed() && w.isVisible() && !w.isMinimized() && (hiddenWindow || w.isFocused())
}

/** When the person last used a window of the app; starting it counts. */
let lastInput = Date.now()
/** Something in front was left unread as the person was away: read once they are back (see readOnReturn). */
let leftUnread = false

/** Whether the person is away from the computer (see away.ts). A test run says so itself: the computer it runs on may be left alone for hours. */
function away(): boolean {
  if (hiddenWindow) return (globalThis as { oyakataTestAway?: boolean }).oyakataTestAway === true
  return isAway({ state: powerMonitor.getSystemIdleState(AWAY_SECONDS), idleSeconds: powerMonitor.getSystemIdleTime(), sinceInputMs: Date.now() - lastInput })
}

/** Whether the person looks at the window: in front, and they are at the computer. */
function lookedAt(w: BrowserWindow): boolean {
  if (!inFront(w)) return false
  if (!away()) return true
  leftUnread = true
  return false
}

/** Whether the person can see the session now: in a window they look at. */
export function sessionLookedAt(id: string): boolean {
  const terminal = terminalWindows.get(id)
  return (terminal !== undefined && lookedAt(terminal.win)) || openWindows().some((w) => workbenchShowsSession(w, id) && lookedAt(w.win))
}

/** Whether the person looks at any window with the workbenches. */
export const appLookedAt = (): boolean => openWindows().some((w) => lookedAt(w.win))

/** Each use of a window (a key, the mouse over it): what it shows is read if it was left unread for them being away. */
export function readOnReturn(w: BrowserWindow, read: () => void): void {
  w.webContents.on('input-event', () => {
    lastInput = Date.now()
    if (!leftUnread || !inFront(w)) return
    leftUnread = false
    read()
  })
}

/** The windows whose page shows Your turn now. */
const turnShown = new Set<BrowserWindow>()

/** A page says it shows (or no longer shows) Your turn. */
export function setTurnShown(w: BrowserWindow, on: boolean): void {
  if (on) turnShown.add(w)
  else turnShown.delete(w)
}

/** Whether the person has Your turn in front of them: shown, in a window that is in front. */
export function turnInFront(): boolean {
  for (const w of turnShown) {
    if (w.isDestroyed()) turnShown.delete(w)
    else if (inFront(w)) return true
  }
  return false
}

/** A detached terminal leaves a button in the opener's pane. An open chat still shows the session. */
export function workbenchShowsSession(w: AppWindow, id: string): boolean {
  return w.shown.has(id) && (terminalWindows.get(id)?.opener !== w.pageId || w.chats.includes(id))
}

export function readWorkbench(w: AppWindow): void {
  if (lookedAt(w.win)) seen([...w.shown].filter((id) => workbenchShowsSession(w, id)))
}

/** A session's terminal in a window of its own: read, when the person looks at it. */
export function readTerminalWindow(w: BrowserWindow, id: string): void {
  if (lookedAt(w)) seen([id])
}

/** The sessions shown as chats in any window (Codex's prompts wait for a chat; see setChatsShown). */
export function chatsShownChanged(): void {
  setChatsShown([...new Set([...openWindows().flatMap((w) => w.chats), ...[...phoneChats.values()].flat()])])
}

/** The sessions each phone shows as a chat now (see mobile.ts). */
export const phoneChats = new Map<string, string[]>()

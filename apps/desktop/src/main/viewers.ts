// What the windows' pages draw and show: the terminals each page draws (and which page looks
// after each), and the sessions the person can see, read as they are.
import { BrowserWindow } from 'electron'
import type { TerminalSize } from '../shared/api'
import { setChatsShown } from './approvals'
import { seen } from './attention'
import { type AppWindow, appWindows, hiddenWindow, openWindows, terminalSizes, terminalWindows, viewers } from './mainContext'

/** A page draws a session's terminal: from now on (live), or anew from what it printed lately. */
export function addViewer(sessionId: string, pageId: number, waiting: boolean): void {
  let pages = viewers.get(sessionId)
  if (!pages) viewers.set(sessionId, (pages = new Map()))
  const had = pages.has(pageId)
  pages.set(pageId, waiting ? 'replay' : 'live')
  if (!had) tellOwners()
}

/** A page went (reloaded, crashed, closed): it draws no terminal any more. */
export function dropViewer(pageId: number): void {
  let changed = false
  for (const pages of viewers.values()) changed = pages.delete(pageId) || changed
  if (changed) tellOwners()
}

/** What a session's terminal printed: live, to the pages drawing it; again (lately), to those waiting for it. */
export function terminalOutput(sessionId: string, data: string, again: boolean, size?: TerminalSize): void {
  const pages = viewers.get(sessionId)
  if (!pages) return
  if (again && size && !terminalSizes.has(sessionId)) terminalSizes.set(sessionId, size)
  const replaySize = again ? size ?? terminalSizes.get(sessionId) : undefined
  for (const [pageId, state] of pages) {
    if (state !== (again ? 'replay' : 'live')) continue
    const w = appWindows.get(pageId)
    if (!w || w.win.isDestroyed()) continue
    w.win.webContents.send('pty:data', sessionId, data, again, replaySize)
    if (again) pages.set(pageId, 'live')
  }
}

/**
 * Each page is told the sessions whose terminal it looks after: those it was the first to draw
 * (of the pages open). Only that page does what is done to a terminal unasked (typing a name
 * into the agent, starting it again once its folder is back), so two windows drawing it do not
 * both do it.
 */
function tellOwners(): void {
  const owned = new Map<number, string[]>()
  for (const sessionId of viewers.keys()) {
    const first = ownerOf(sessionId)
    if (first !== undefined) owned.set(first, [...(owned.get(first) ?? []), sessionId])
  }
  for (const w of openWindows()) {
    const owns = (owned.get(w.pageId) ?? []).sort()
    if (owns.join('\n') === w.owns.join('\n')) continue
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
  if (inFront(w.win)) seen([...w.shown].filter((id) => workbenchShowsSession(w, id)))
}

/** The sessions shown as chats in any window (Codex's prompts wait for a chat; see setChatsShown). */
export function chatsShownChanged(): void {
  setChatsShown([...new Set([...openWindows().flatMap((w) => w.chats), ...[...phoneChats.values()].flat()])])
}

/** The sessions each phone shows as a chat now (see mobile.ts). */
export const phoneChats = new Map<string, string[]>()

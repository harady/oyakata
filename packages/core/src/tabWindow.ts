// A session's tab in a window of its own. A window always shows a workbench, so the tab gets one made
// for it, which knows where the tab came from; it goes away as the tab goes back.

import { newId } from './ids.ts'
import { activeWorkbench, removeWorkbench, setActiveWorkbench, updateLayout, type AppState, type Workbench } from './index.ts'
import { activateTab, closeTab, findPane, isOtherTab, openAtPlace, pane, paneHolding, panePlace, panesOf, putTabBack, setPaneSession, setTabPinned, tabPlace, tabsOf, type PanePlace } from './layout.ts'
import { nextWorkbenchColor } from './workbenchColors.ts'

export interface TabOrigin {
  workbenchId: string
  paneId: string
  /** Only the session that opened this window has a place to return to. */
  sessionId?: string
  index?: number
  /**
   * The tab was alone in its pane, which closed as it left: where that pane was, beside what (see
   * panePlace), to open one there again. Left out by an earlier version, which reads the rest.
   */
  place?: PanePlace
}

const SIDES = new Set(['left', 'right', 'top', 'bottom'])

function parsePlace(raw: unknown): PanePlace | undefined {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!o || typeof o.nodeId !== 'string' || typeof o.side !== 'string' || !SIDES.has(o.side) || typeof o.share !== 'number' || !(o.share > 0 && o.share < 1)) return undefined
  return { nodeId: o.nodeId, side: o.side as PanePlace['side'], share: o.share }
}

export function parseTabOrigin(raw: unknown): TabOrigin | undefined {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!o || typeof o.workbenchId !== 'string' || typeof o.paneId !== 'string') return undefined
  const from = { workbenchId: o.workbenchId, paneId: o.paneId }
  if (!(typeof o.sessionId === 'string' && typeof o.index === 'number' && Number.isSafeInteger(o.index) && o.index >= 0)) return from
  const place = parsePlace(o.place)
  return { ...from, sessionId: o.sessionId, index: o.index, ...(place ? { place } : {}) }
}

/** Positions in the original row still occupied by tabs in windows of their own. */
function awayFrom(state: AppState, home: Workbench, paneId: string): number[] {
  const away: number[] = []
  for (const w of state.workbenches) {
    const from = w.from
    if (from?.workbenchId !== home.id || from.paneId !== paneId || !from.sessionId || from.index === undefined) continue
    if (paneHolding(w.layout, from.sessionId) && !paneHolding(home.layout, from.sessionId)) away.push(from.index)
  }
  return away.sort((a, b) => a - b)
}

/** Takes a session's tab out of the workbench shown, into one made for it (`id`), to be opened in a window. */
export function moveTabToWindow(state: AppState, sessionId: string, id = newId('wb')): AppState {
  const at = activeWorkbench(state)
  const place = tabPlace(at.layout, sessionId)
  const session = state.sessions.find((s) => s.id === sessionId)
  if (!place || !session || state.workbenches.some((w) => w.id === id)) return state
  const layout = pane(sessionId)
  if (place.pinned) layout.pinnedTabs = [sessionId]
  // Count the gaps when leaving and skip the ones still there when coming back.
  let index = place.index
  for (const gap of awayFrom(state, at, place.paneId)) if (gap <= index) index++
  // Alone in its pane, the pane closes: remember what it was beside.
  const alone = tabsOf(findPane(at.layout, place.paneId)!).length === 1 ? panePlace(at.layout, place.paneId) : null
  const from: TabOrigin = { workbenchId: at.id, paneId: place.paneId, sessionId, index, ...(alone ? { place: alone } : {}) }
  const made: Workbench = { id, name: session.title, layout, color: nextWorkbenchColor(state.workbenches), from }
  const left = updateLayout(state, at.id, (l) => closeTab(l, place.paneId, sessionId))
  return { ...left, workbenches: [...left.workbenches, made] }
}

/** Where the tabs of a workbench made for one go back to: where it came from, else another there is. */
function homeOf(workbench: Workbench | undefined, workbenches: readonly Workbench[]): Workbench | undefined {
  const others = workbenches.filter((w) => w.id !== workbench?.id)
  return others.find((w) => w.id === workbench?.from?.workbenchId) ?? others.find((w) => !w.from) ?? others[0]
}

/**
 * Whether closing the window that shows a workbench puts its tabs back: it was made for a tab, and has
 * not been made more of since (split, or given a file or a page). Not while where it came from is
 * asleep: the tab going back would wake all of that, unseen.
 */
export function goesBackWhenClosed(workbenchId: string | null, workbenches: readonly Workbench[]): boolean {
  const made = workbenches.find((w) => w.id === workbenchId)
  return !!made?.from && made.layout.kind === 'pane' && !tabsOf(made.layout).some(isOtherTab) && !homeOf(made, workbenches)?.asleep
}

/** Takes a tab out of the workbench made for it, once another window has taken it: left with nothing, that workbench goes away (and its window with it). */
export function leaveTabWindow(state: AppState, workbenchId: string, sessionId: string): AppState {
  const made = state.workbenches.find((w) => w.id === workbenchId)
  const holder = made?.from && paneHolding(made.layout, sessionId)
  if (!holder || workbenchId === state.activeWorkbenchId) return state
  let next = updateLayout(state, workbenchId, (l) => closeTab(l, holder.id, sessionId))
  if (holder.pinnedTabs?.includes(sessionId)) {
    const target = paneHolding(activeWorkbench(next).layout, sessionId)
    if (target) next = updateLayout(next, next.activeWorkbenchId, (l) => setTabPinned(l, target.id, sessionId, true))
  }
  const empty = !panesOf(next.workbenches.find((w) => w.id === workbenchId)!.layout).some((p) => tabsOf(p).length)
  return empty ? removeWorkbench(next, workbenchId) : next
}

/**
 * Puts a tab moved to its own window (or all of that window's) back where it came from: in the same
 * pane, else the one in use there, else in the first workbench when its own is gone. A workbench left
 * with nothing goes away, and the one the tab went to is shown instead.
 */
export function moveTabBack(state: AppState, workbenchId: string, sessionId?: string): AppState {
  const made = state.workbenches.find((w) => w.id === workbenchId)
  const home = homeOf(made, state.workbenches)
  if (!made?.from || !home) return state
  const from = made.from
  const all = panesOf(made.layout).flatMap((p) => tabsOf(p).map((id) => ({ id, paneId: p.id, shown: p.sessionId === id, pinned: !!p.pinnedTabs?.includes(id) })))
  const going = sessionId ? all.filter((t) => t.id === sessionId) : [...all].sort((a, b) => Number(a.shown) - Number(b.shown))
  let next = state
  for (const tab of going) {
    next = updateLayout(next, workbenchId, (l) => closeTab(l, tab.paneId, tab.id))
    next = updateLayout(next, home.id, (l) => {
      const holder = paneHolding(l, tab.id)
      if (holder) return activateTab(l, holder.id, tab.id)
      const original = home.id === from.workbenchId && findPane(l, from.paneId)
      if (original && tab.id === from.sessionId && from.index !== undefined) {
        const position = from.index
        const index = position - awayFrom(state, home, original.id).filter((gap) => gap < position).length
        return putTabBack(l, tab.id, { paneId: original.id, index, pinned: tab.pinned, shown: true })
      }
      // Its pane closed as it left: opened again beside what it was beside, if that is still there.
      const again = !original && home.id === from.workbenchId && tab.id === from.sessionId && from.place ? openAtPlace(l, from.place, tab.id) : null
      if (again) return tab.pinned ? setTabPinned(again.layout, again.paneId, tab.id, true) : again.layout
      const target = original || findPane(l, home.focusedPaneId ?? '') || panesOf(l)[0]!
      const placed = setPaneSession(l, target.id, tab.id)
      return tab.pinned ? setTabPinned(placed, target.id, tab.id, true) : placed
    })
  }
  const empty = !panesOf(next.workbenches.find((w) => w.id === workbenchId)!.layout).some((p) => tabsOf(p).length)
  return empty ? removeWorkbench(setActiveWorkbench(next, home.id), workbenchId) : next
}

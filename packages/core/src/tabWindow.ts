// A session's tab in a window of its own. A window always shows a workbench, so the tab gets one made
// for it, which knows where the tab came from; it goes away as the tab goes back.

import { newId } from './ids.ts'
import { activeWorkbench, removeWorkbench, setActiveWorkbench, updateLayout, type AppState, type Workbench } from './index.ts'
import { activateTab, closedSince, closeTab, findPane, isOtherTab, openAtPlace, pane, paneHolding, panePlace, panesOf, parseLayout, putTabBack, reopenPane, setPaneSession, setTabPinned, tabPlace, tabsOf, type LayoutNode, type PanePlace } from './layout.ts'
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
  /**
   * The panes there before it left, and before any other tab still away did, to put its pane back just as it
   * was (see reopenPane). Only how they are split is read of it. Left out by an earlier version too.
   */
  before?: LayoutNode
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
  const before = parseLayout(o.before)
  return { ...from, sessionId: o.sessionId, index: o.index, ...(place ? { place } : {}), ...(before && findPane(before, o.paneId) ? { before } : {}) }
}

/** The workbenches made for tabs of `home` that are still away from it. */
const awayOf = (state: AppState, home: Workbench): Workbench[] =>
  state.workbenches.filter((w) => w.from?.workbenchId === home.id && w.from.sessionId && paneHolding(w.layout, w.from.sessionId) && !paneHolding(home.layout, w.from.sessionId))

/** Positions in the original row still occupied by tabs in windows of their own. */
const awayFrom = (state: AppState, home: Workbench, paneId: string): number[] =>
  awayOf(state, home).flatMap(({ from }) => (from!.paneId === paneId && from!.index !== undefined ? [from!.index] : [])).sort((a, b) => a - b)

/** The panes those tabs were in, closed where they were alone. */
const panesAway = (state: AppState, home: Workbench): Set<string> => new Set(awayOf(state, home).map((w) => w.from!.paneId))

/** The panes of `home` with those of the tabs still away, as they were before the first of them left; just its own when they were changed since. */
function wholeOf(state: AppState, home: Workbench): LayoutNode {
  const away = panesAway(state, home)
  return awayOf(state, home).find((w) => w.from!.before && closedSince(w.from!.before, home.layout, away))?.from!.before ?? home.layout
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
  const from: TabOrigin = { workbenchId: at.id, paneId: place.paneId, sessionId, index, ...(alone ? { place: alone } : {}), before: wholeOf(state, at) }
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
      const gone = !original && home.id === from.workbenchId && tab.id === from.sessionId
      // Its pane closed: opened again just as it was, unless the panes there were changed since.
      const whole = gone && from.before ? reopenPane(l, from.before, from.paneId, tab.id, panesAway(state, home)) : null
      if (whole) return tab.pinned ? setTabPinned(whole, from.paneId, tab.id, true) : whole
      // Then beside what it was beside, if that is still there.
      const again = gone && from.place ? openAtPlace(l, from.place, tab.id) : null
      if (again) return tab.pinned ? setTabPinned(again.layout, again.paneId, tab.id, true) : again.layout
      const target = original || findPane(l, home.focusedPaneId ?? '') || panesOf(l)[0]!
      const placed = setPaneSession(l, target.id, tab.id)
      return tab.pinned ? setTabPinned(placed, target.id, tab.id, true) : placed
    })
  }
  const empty = !panesOf(next.workbenches.find((w) => w.id === workbenchId)!.layout).some((p) => tabsOf(p).length)
  return empty ? removeWorkbench(setActiveWorkbench(next, home.id), workbenchId) : next
}

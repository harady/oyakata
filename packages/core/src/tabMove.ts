// A session's tab moved to another workbench: from its menu, where the one shown goes on being shown,
// or dragged, where the other is opened under the pointer to drop it in. The session runs on as it is,
// since a workbench only says what is shown.

import { newId } from './ids.ts'
import { activeWorkbench, listedWorkbenches, removeWorkbench, setActiveWorkbench, updateLayout, type AppState, type Workbench } from './index.ts'
import { closeTab, findPane, openAtPlace, splitPane, pane, paneHolding, panePlace, panesOf, placeSession, placeSessionWithin, putTabBack, reopenPane, setTabPinned, tabPlace, tabsOf, type LayoutNode, type PanePlace, type TabPlace } from './layout.ts'
import { nextWorkbenchColor, type WorkbenchColor } from './workbenchColors.ts'

/** A workbench a tab can be moved to, as the tab's menu lists it. */
export interface TabMoveTarget {
  id: string
  name: string
  color?: WorkbenchColor
  /** The one shown, which the tab is in. */
  here: boolean
  /** It has the session in one of its panes already. */
  holds: boolean
}

/**
 * The workbenches a session's tab can be moved to, in the order of the list in the sidebar, with the
 * one it is in. Not those asleep, whose sessions would have to start, nor the bots' own (`leftOut`),
 * which are not in that list.
 */
export function tabMoveTargets(state: AppState, sessionId: string, leftOut: ReadonlySet<string> = new Set()): TabMoveTarget[] {
  const shown = activeWorkbench(state).id
  return listedWorkbenches(state)
    .filter((w) => !w.asleep && !leftOut.has(w.id))
    .map((w) => ({ id: w.id, name: w.name, ...(w.color ? { color: w.color } : {}), here: w.id === shown, holds: !!paneHolding(w.layout, sessionId) }))
}

/** A tab just moved to another workbench, with what it takes to put it back (see undoTabMove). */
export interface TabMove {
  sessionId: string
  title: string
  from: { id: string; before: LayoutNode; after: LayoutNode; place: TabPlace; /** Alone in its pane, which closed: where that was. */ beside: PanePlace | null }
  to: { id: string; name: string; before: LayoutNode; after: LayoutNode; /** The workbench was made for it. */ made?: true }
  /** It was there already: it only left the workbench it was moved from. */
  already: boolean
  /** Dragged there: the one it was moved to is the one shown. */
  dragged?: true
}

/** Takes the tab out of `from`, with `there` the layout of `to` that holds it, pinned as it was. */
function movedInto(state: AppState, sessionId: string, from: Workbench, to: Workbench, there: LayoutNode): { state: AppState; move: TabMove } | null {
  const place = tabPlace(from.layout, sessionId)
  const session = state.sessions.find((s) => s.id === sessionId)
  const holder = paneHolding(there, sessionId)
  if (!place || !session || !holder) return null
  const already = !!paneHolding(to.layout, sessionId)
  const after = place.pinned && !already ? setTabPinned(there, holder.id, sessionId, true) : there
  const alone = tabsOf(findPane(from.layout, place.paneId)!).length === 1
  const left = closeTab(from.layout, place.paneId, sessionId)
  return {
    state: updateLayout(updateLayout(state, to.id, () => after), from.id, () => left),
    move: {
      sessionId,
      title: session.title,
      from: { id: from.id, before: from.layout, after: left, place, beside: alone ? panePlace(from.layout, place.paneId) : null },
      to: { id: to.id, name: to.name, before: to.layout, after },
      already,
    },
  }
}

/**
 * Moves a session's tab from the workbench shown to another, or to a new one of the given name. It is
 * placed there as a session shown anew is: in an empty pane, else in a new one beside the largest, or,
 * where `area` (the room for the panes, in pixels) is too small for that, as a tab of the pane last
 * used. Null when there is nothing to move, or nowhere.
 */
export function moveTabToWorkbench(state: AppState, sessionId: string, target: { id: string } | { name: string; id?: string }, area?: { width: number; height: number }): { state: AppState; move: TabMove } | null {
  const from = activeWorkbench(state)
  if ('name' in target) {
    const to: Workbench = { id: target.id ?? newId('wb'), name: target.name, layout: pane(null), color: nextWorkbenchColor(state.workbenches) }
    if (state.workbenches.some((w) => w.id === to.id)) return null
    const moved = movedInto({ ...state, workbenches: [...state.workbenches, to] }, sessionId, from, to, placeSession(to.layout, sessionId))
    return moved && { ...moved, move: { ...moved.move, to: { ...moved.move.to, made: true } } }
  }
  const to = state.workbenches.find((w) => w.id === target.id)
  if (!to || to.id === from.id || to.asleep) return null
  return movedInto(state, sessionId, from, to, placeSessionWithin(to.layout, sessionId, area, to.focusedPaneId))
}

/**
 * Shows another workbench while a tab is dragged, to drop it there. Not switched to yet: the last used
 * order stays as it is until the tab is dropped, so letting go anywhere else leaves no trace.
 */
export function lookAtWorkbench(state: AppState, id: string): AppState {
  return state.activeWorkbenchId === id || !state.workbenches.some((w) => w.id === id && !w.asleep) ? state : { ...state, activeWorkbenchId: id }
}

/**
 * Drops a tab dragged from the workbench `homeId` in the one now shown, where `place` puts it. From then on
 * that one is switched to. Null when the tab is not in it then, or not in its own any more.
 */
export function dropTabFrom(state: AppState, homeId: string, sessionId: string, place: (layout: LayoutNode) => LayoutNode): { state: AppState; move: TabMove } | null {
  const from = state.workbenches.find((w) => w.id === homeId)
  const to = activeWorkbench(state)
  if (!from || from.id === to.id) return null
  const moved = movedInto(state, sessionId, from, to, place(to.layout))
  return moved && { state: setActiveWorkbench({ ...moved.state, activeWorkbenchId: homeId }, to.id), move: { ...moved.move, dragged: true } }
}

/** Whether a tab moved away can still be put back: its session and the workbench it left are there, and it is not back already. */
export function canUndoTabMove(state: AppState, { sessionId, from }: TabMove): boolean {
  const home = state.workbenches.find((w) => w.id === from.id)
  return !!home && !home.asleep && !paneHolding(home.layout, sessionId) && state.sessions.some((s) => s.id === sessionId && !s.archived)
}

/** A tab just added to another pane of its workbench, whose own pane it was alone in and has closed. */
export interface TabStacked {
  workbenchId: string
  tabId: string
  before: LayoutNode
  after: LayoutNode
  /** Where its pane was. */
  beside: PanePlace | null
  pinned: boolean
}

/**
 * What it takes to give a tab its own pane back, when a drop has put it among the tabs of another and
 * closed that pane. Null for any other drop: the pane is still there, or the tab has one to itself.
 */
export function tabStacked(workbenchId: string, before: LayoutNode, after: LayoutNode, tabId: string): TabStacked | null {
  const own = paneHolding(before, tabId)
  const holder = paneHolding(after, tabId)
  if (!own || !holder || tabsOf(own).length > 1 || tabsOf(holder).length < 2 || findPane(after, own.id)) return null
  return { workbenchId, tabId, before, after, beside: panePlace(before, own.id), pinned: !!own.pinnedTabs?.includes(tabId) }
}

/** Whether a tab added to another pane is still among that one's tabs. */
export function canUnstackTab(state: AppState, { workbenchId, tabId }: TabStacked): boolean {
  const holder = paneHolding(state.workbenches.find((w) => w.id === workbenchId)?.layout ?? pane(null), tabId)
  return !!holder && tabsOf(holder).length > 1
}

/** Gives the tab its own pane back, all as it was; or, in a workbench changed since, only that pane, where it was. */
export function unstackTab(state: AppState, stacked: TabStacked): AppState {
  if (!canUnstackTab(state, stacked)) return state
  const { workbenchId, tabId, before, after, beside, pinned } = stacked
  return updateLayout(state, workbenchId, (l) => {
    if (same(l, after)) return before
    const holder = paneHolding(l, tabId)!
    const left = closeTab(l, holder.id, tabId)
    const own = paneHolding(before, tabId)!.id
    const whole = reopenPane(left, before, own, tabId)
    const again = whole ? { layout: whole, paneId: own } : (beside && openAtPlace(left, beside, tabId)) ?? splitPane(left, holder.id, 'right', tabId)
    return pinned ? setTabPinned(again.layout, again.paneId, tabId, true) : again.layout
  })
}

const same = (a: LayoutNode, b: LayoutNode) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Puts a tab moved away back in its pane, at its place. A workbench not touched since is as it was
 * before, its panes at their sizes; in one that was, only this tab is taken out or put back. A
 * workbench made for the tab goes away, unless something else has been put in it.
 */
export function undoTabMove(state: AppState, move: TabMove): AppState {
  if (!canUndoTabMove(state, move)) return state
  const { sessionId, from, to, already } = move
  let next = state
  const target = state.workbenches.find((w) => w.id === to.id)
  if (target) {
    if (to.made && !panesOf(target.layout).some((p) => tabsOf(p).some((id) => id !== sessionId))) {
      next = removeWorkbench(next.activeWorkbenchId === to.id ? setActiveWorkbench(next, from.id) : next, to.id)
    } else {
      const holder = paneHolding(target.layout, sessionId)
      if (same(target.layout, to.after)) next = updateLayout(next, to.id, () => to.before)
      else if (holder && !already) next = updateLayout(next, to.id, (l) => closeTab(l, holder.id, sessionId))
    }
  }
  return updateLayout(next, from.id, (l) => {
    if (same(l, from.after)) return from.before
    // Its pane closed: opened again just as it was, or, with the panes changed since, beside what it was
    // beside, if that is still there.
    const gone = !findPane(l, from.place.paneId)
    const whole = gone ? reopenPane(l, from.before, from.place.paneId, sessionId) : null
    const again = whole ?? (gone && from.beside ? openAtPlace(l, from.beside, sessionId)?.layout : null)
    const back = again ?? putTabBack(l, sessionId, from.place)
    return from.place.pinned ? setTabPinned(back, paneHolding(back, sessionId)!.id, sessionId, true) : back
  })
}

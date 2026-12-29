// A session's tab moved to another workbench, which stays off screen: the one shown goes on being
// shown. The session runs on as it is, since a workbench only says what is shown.

import { newId } from './ids.ts'
import { activeWorkbench, listedWorkbenches, removeWorkbench, setActiveWorkbench, updateLayout, type AppState, type Workbench } from './index.ts'
import { closeTab, findPane, openAtPlace, pane, paneHolding, panePlace, panesOf, placeSessionWithin, putTabBack, setTabPinned, tabPlace, tabsOf, type LayoutNode, type PanePlace, type TabPlace } from './layout.ts'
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
  /** It was there already: it only left the workbench shown. */
  already: boolean
}

/**
 * Moves a session's tab from the workbench shown to another, or to a new one of the given name. It is
 * placed there as a session shown anew is: in an empty pane, else in a new one beside the largest, or,
 * where `area` (the room for the panes, in pixels) is too small for that, as a tab of the pane last
 * used. Null when there is nothing to move, or nowhere.
 */
export function moveTabToWorkbench(state: AppState, sessionId: string, target: { id: string } | { name: string; id?: string }, area?: { width: number; height: number }): { state: AppState; move: TabMove } | null {
  const from = activeWorkbench(state)
  const place = tabPlace(from.layout, sessionId)
  const session = state.sessions.find((s) => s.id === sessionId)
  if (!place || !session) return null
  let next = state
  let to: Workbench | undefined
  const made = 'name' in target
  if (made) {
    to = { id: target.id ?? newId('wb'), name: target.name, layout: pane(null), color: nextWorkbenchColor(state.workbenches) }
    if (state.workbenches.some((w) => w.id === to!.id)) return null
    next = { ...state, workbenches: [...state.workbenches, to] }
  } else {
    to = state.workbenches.find((w) => w.id === target.id)
    if (!to || to.id === from.id || to.asleep) return null
  }
  const already = !!paneHolding(to.layout, sessionId)
  let there = placeSessionWithin(to.layout, sessionId, area, to.focusedPaneId)
  const holder = paneHolding(there, sessionId)!
  if (place.pinned && !already) there = setTabPinned(there, holder.id, sessionId, true)
  const alone = tabsOf(findPane(from.layout, place.paneId)!).length === 1
  const left = closeTab(from.layout, place.paneId, sessionId)
  next = updateLayout(updateLayout(next, to.id, () => there), from.id, () => left)
  return {
    state: next,
    move: {
      sessionId,
      title: session.title,
      from: { id: from.id, before: from.layout, after: left, place, beside: alone ? panePlace(from.layout, place.paneId) : null },
      to: { id: to.id, name: to.name, before: to.layout, after: there, ...(made ? { made: true as const } : {}) },
      already,
    },
  }
}

/** Whether a tab moved away can still be put back: its session and the workbench it left are there, and it is not back already. */
export function canUndoTabMove(state: AppState, { sessionId, from }: TabMove): boolean {
  const home = state.workbenches.find((w) => w.id === from.id)
  return !!home && !home.asleep && !paneHolding(home.layout, sessionId) && state.sessions.some((s) => s.id === sessionId && !s.archived)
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
  if (target && !already) {
    if (to.made && !panesOf(target.layout).some((p) => tabsOf(p).some((id) => id !== sessionId))) {
      next = removeWorkbench(next.activeWorkbenchId === to.id ? setActiveWorkbench(next, from.id) : next, to.id)
    } else {
      const holder = paneHolding(target.layout, sessionId)
      if (same(target.layout, to.after)) next = updateLayout(next, to.id, () => to.before)
      else if (holder) next = updateLayout(next, to.id, (l) => closeTab(l, holder.id, sessionId))
    }
  }
  return updateLayout(next, from.id, (l) => {
    if (same(l, from.after)) return from.before
    // Its pane closed as it left: opened again beside what it was beside, if that is still there.
    const again = !findPane(l, from.place.paneId) && from.beside ? openAtPlace(l, from.beside, sessionId) : null
    const back = again?.layout ?? putTabBack(l, sessionId, from.place)
    return from.place.pinned ? setTabPinned(back, paneHolding(back, sessionId)!.id, sessionId, true) : back
  })
}

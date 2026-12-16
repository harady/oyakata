// A session's tab in a window of its own. A window always shows a workbench, so the tab gets one made
// for it, which knows where the tab came from; it goes away as the tab goes back.

import { newId } from './ids.ts'
import { activeWorkbench, removeWorkbench, setActiveWorkbench, updateLayout, type AppState, type Workbench } from './index.ts'
import { closeTab, findPane, isOtherTab, pane, paneHolding, panesOf, setPaneSession, tabsOf } from './layout.ts'
import { nextWorkbenchColor } from './workbenchColors.ts'

export interface TabOrigin {
  workbenchId: string
  paneId: string
}

export function parseTabOrigin(raw: unknown): TabOrigin | undefined {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  return o && typeof o.workbenchId === 'string' && typeof o.paneId === 'string' ? { workbenchId: o.workbenchId, paneId: o.paneId } : undefined
}

/** Takes a session's tab out of the workbench shown, into one made for it (`id`), to be opened in a window. */
export function moveTabToWindow(state: AppState, sessionId: string, id = newId('wb')): AppState {
  const at = activeWorkbench(state)
  const holder = paneHolding(at.layout, sessionId)
  const session = state.sessions.find((s) => s.id === sessionId)
  if (!holder || !session || state.workbenches.some((w) => w.id === id)) return state
  const made: Workbench = { id, name: session.title, layout: pane(sessionId), color: nextWorkbenchColor(state.workbenches), from: { workbenchId: at.id, paneId: holder.id } }
  const left = updateLayout(state, at.id, (l) => closeTab(l, holder.id, sessionId))
  return { ...left, workbenches: [...left.workbenches, made] }
}

/** Whether closing the window that shows a workbench puts its tabs back: it was made for a tab, and has not been made more of since (split, or given a file or a page). */
export function goesBackWhenClosed(workbench: Pick<Workbench, 'from' | 'layout'> | undefined): boolean {
  return !!workbench?.from && workbench.layout.kind === 'pane' && !tabsOf(workbench.layout).some(isOtherTab)
}

/**
 * Puts a tab moved to its own window (or all of that window's) back where it came from: in the same
 * pane, else the one in use there, else in the first workbench when its own is gone. A workbench left
 * with nothing goes away, and the one the tab went to is shown instead.
 */
export function moveTabBack(state: AppState, workbenchId: string, sessionId?: string): AppState {
  const made = state.workbenches.find((w) => w.id === workbenchId)
  const others = state.workbenches.filter((w) => w.id !== workbenchId)
  const home = others.find((w) => w.id === made?.from?.workbenchId) ?? others.find((w) => !w.from) ?? others[0]
  if (!made?.from || !home) return state
  const all = panesOf(made.layout).flatMap((p) => tabsOf(p).map((id) => ({ id, paneId: p.id, shown: p.sessionId === id })))
  const going = sessionId ? all.filter((t) => t.id === sessionId) : [...all].sort((a, b) => Number(a.shown) - Number(b.shown))
  let next = state
  for (const tab of going) {
    next = updateLayout(next, workbenchId, (l) => closeTab(l, tab.paneId, tab.id))
    next = updateLayout(next, home.id, (l) => {
      const holder = paneHolding(l, tab.id)
      const target = holder ?? findPane(l, made.from!.paneId) ?? findPane(l, home.focusedPaneId ?? '') ?? panesOf(l)[0]!
      return setPaneSession(l, target.id, tab.id)
    })
  }
  const empty = !panesOf(next.workbenches.find((w) => w.id === workbenchId)!.layout).some((p) => tabsOf(p).length)
  return empty ? removeWorkbench(setActiveWorkbench(next, home.id), workbenchId) : next
}

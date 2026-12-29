// A session's tab dragged from one workbench to another: held over that one in the sidebar, it opens
// (see tabHold.tsx), and the tab is dropped in it as one of its own. Let go anywhere else, or with
// Esc, the workbench it was dragged from is shown again, the tab where it was.
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { activeWorkbench, dropTabFrom, lookAtWorkbench, moveTabToWindow, newId, tabStacked, type AppState, type LayoutNode } from '@oyakata/core'
import type { DragSource } from '../appTypes'
import type { SessionUndo } from './sessionRemoval'

/** The drag that has opened another workbench: where it began, until the tab is dropped or let go. */
export interface TabCarry {
  homeId: string
  /** The pane in use there. */
  focused: string
  source: DragSource
}

export function createTabCarry(ctx: {
  carry: RefObject<TabCarry | null>
  stateRef: RefObject<AppState | null>
  drag: DragSource | null
  shownId: string
  focusedId: string
  changeLayout: (fn: (layout: LayoutNode) => LayoutNode) => void
  update: (fn: (s: AppState) => AppState) => void
  setDrag: Dispatch<SetStateAction<DragSource | null>>
  setFocusedPaneId: Dispatch<SetStateAction<string | null>>
  setArchiveUndo: Dispatch<SetStateAction<SessionUndo | null>>
}) {
  const { carry, stateRef, drag, shownId, focusedId, changeLayout, update, setDrag, setFocusedPaneId, setArchiveUndo } = ctx

  /** The drag is over: not dropped, the workbench it began in is shown again. */
  const letGo = (e?: DragEvent) => {
    const from = carry.current
    if (!from) return
    carry.current = null
    setDrag(null)
    update((s) => lookAtWorkbench(s, from.homeId))
    setFocusedPaneId(from.focused)
    if (e?.dataTransfer?.dropEffect !== 'none') return
    // Let go outside the app's windows, it gets a window of its own there, as any tab does.
    void window.oyakata.pointerOutside().then((at) => {
      if (!at) return
      const id = newId('wb')
      update((s) => moveTabToWindow(s, from.source.sessionId, id))
      window.oyakata.openWindow(id, at)
    })
  }

  /**
   * Follows the drag of a tab to its end on the tab itself: opening another workbench takes the tab off
   * the page, and what is off the page tells no one but itself that its drag is over.
   */
  const follow = (tab: HTMLElement) => tab.addEventListener('dragend', letGo, { once: true })

  /** Opens a workbench under the tab being dragged; the one it came from, again as it was. */
  const openUnder = (id: string) => {
    if (!drag?.mayLeave || id === shownId) return
    if (!carry.current) {
      carry.current = { homeId: shownId, focused: focusedId, source: drag }
      // While something is dragged the pointer says nothing else: once it moves with no button down, the drag is over, however it ended.
      const moved = (e: PointerEvent) => {
        if (carry.current && e.buttons) return
        window.removeEventListener('pointermove', moved, true)
        letGo()
      }
      window.addEventListener('pointermove', moved, true)
    }
    const { homeId, focused, source } = carry.current
    update((s) => lookAtWorkbench(s, id))
    setFocusedPaneId(id === homeId ? focused : null)
    setDrag(id === homeId ? source : { ...source, fromPaneId: null, homeId })
  }

  /** Puts the dragged tab where `place` says in the workbench shown, and takes it out of the one it was dragged from. */
  const putDragged = (place: (layout: LayoutNode) => LayoutNode) => {
    const homeId = drag?.homeId
    const now = stateRef.current
    if (!homeId) {
      const here = now && activeWorkbench(now)
      if (!here || !drag) return changeLayout(place)
      const next = place(here.layout)
      changeLayout((l) => (l === here.layout ? next : place(l)))
      // Meant for the other pane's place, it may have landed among its tabs, and the arrangement is gone with its own pane.
      const stacked = tabStacked(here.id, here.layout, next, drag.sessionId)
      if (stacked) setArchiveUndo({ stacked, sessions: [], at: Date.now() })
      return
    }
    const put = now && dropTabFrom(now, homeId, drag.sessionId, place)
    if (!put) return
    // The very panes the note's Undo knows, unless something else has changed meanwhile.
    update((s) => (s === now ? put.state : dropTabFrom(s, homeId, drag.sessionId, place)?.state ?? s))
    setArchiveUndo({ moved: put.move, sessions: [], at: Date.now() })
  }

  return { follow, openUnder, putDragged }
}

// Types and names the parts of the app's window share: the sidebar, the panes and their menus.

/** A session dragged from the sidebar (no pane), or a tab dragged from a pane header. */
export interface DragSource {
  sessionId: string
  fromPaneId: string | null
  /** From the space beside the tabs. Stays inside the workbench. */
  wholePane?: boolean
  pinned?: boolean
  /** Dragged in another window, made for this tab: the workbench it leaves when it is dropped here. */
  fromWorkbenchId?: string
  /** A session's tab that can go to another workbench: held over one in the sidebar, that one opens. */
  mayLeave?: true
  /** The workbench it was dragged from in this window, once another has been opened under it. */
  homeId?: string
  /** How far the picture of it reaches to the right of the pointer, in pixels: what is said of it goes beside that. */
  ahead?: number
}

export const DRAG_TYPE = 'application/x-oyakata-session'

export type PaneMenuTarget = { tab: string | null; x: number; y: number; from: HTMLElement }
export type NewTabSearch = 'jump' | 'files' | 'browser'

export type ContinueIn = 'chat' | 'terminal' | 'fork-chat' | 'change-worktree'

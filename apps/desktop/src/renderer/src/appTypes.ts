// Types and names the parts of the app's window share: the sidebar, the panes and their menus.
import type { PullRequest } from '@oyakata/core'

/** A session dragged from the sidebar (no pane), or a tab dragged from a pane header. */
export interface DragSource {
  sessionId: string
  fromPaneId: string | null
  pinned?: boolean
  /** Dragged in another window, made for this tab: the workbench it leaves when it is dropped here. */
  fromWorkbenchId?: string
}

export const DRAG_TYPE = 'application/x-oyakata-session'

export type PaneMenuTarget = { tab: string | null; x: number; y: number; from: HTMLElement }
export type NewTabSearch = 'jump' | 'files' | 'browser'

export type PullFilter = PullRequest['state'] | 'none'

export type ContinueIn = 'chat' | 'terminal' | 'fork-chat' | 'change-worktree'

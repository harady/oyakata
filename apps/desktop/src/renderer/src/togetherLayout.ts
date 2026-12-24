// Where the sessions started together from one page go (see appHooks/startTogether.ts): side by side
// in a workbench made for them.

import { addWorkbenchApart, clearSession, closePane, gridLayout, newId, paneHolding, setActiveWorkbench, setPaneSession, tabsOf, updateLayout, type AppState, type LayoutNode, type Session } from '@oyakata/core'
import type { WorktreeChoiceValue } from './newSession'

/** At most this many agents get one message: each has its worktree, its process and its use of a plan. */
export const TOGETHER_MAX = 6

/** The sessions side by side: in one row up to three, in two rows above that. */
export function togetherLayout(ids: readonly string[]): LayoutNode {
  if (ids.length <= 3) return gridLayout(ids.length, 1, [...ids])
  const top = Math.ceil(ids.length / 2)
  const rows = [ids.slice(0, top), ids.slice(top)].map((row) => gridLayout(row.length, 1, [...row]))
  return { kind: 'split', id: newId('split'), direction: 'column', sizes: rows.map(() => 1 / rows.length), children: rows }
}

/** A name typed for the worktree is the first one's; the others get it with their number. */
export function choiceOfNth(choice: WorktreeChoiceValue | undefined, n: number): WorktreeChoiceValue | undefined {
  return choice?.name && n > 0 ? { ...choice, name: `${choice.name}-${n + 1}` } : choice
}

/** A workbench of their own on screen, with the session started first and a page for each of the others. */
export function showTogether(state: AppState, firstId: string, others: readonly Session[], workbench: { id: string; name: string; layout: LayoutNode }, setupShellId?: string): AppState {
  let next: AppState = { ...state, sessions: [...state.sessions, ...others.filter((o) => !state.sessions.some((s) => s.id === o.id))] }
  // The pane its page was in stays as it was before, with nothing in it or its other tabs.
  for (const w of next.workbenches) next = updateLayout(next, w.id, (l) => clearSession(l, firstId))
  // The shell of its setup command comes along, as a tab behind it, with the pane made for it closed.
  const shell = setupShellId && next.sessions.some((s) => s.id === setupShellId) ? setupShellId : null
  if (shell) {
    for (const w of next.workbenches) {
      const pane = paneHolding(w.layout, shell)
      if (pane) next = updateLayout(next, w.id, (l) => (tabsOf(pane).length === 1 ? closePane(l, pane.id) : clearSession(l, shell)))
    }
  }
  next = addWorkbenchApart(next, workbench.name, workbench.id)
  const firstPane = paneHolding(workbench.layout, firstId)
  const layout = shell && firstPane ? setPaneSession(setPaneSession(workbench.layout, firstPane.id, shell), firstPane.id, firstId, 0) : workbench.layout
  return setActiveWorkbench(updateLayout(next, workbench.id, () => layout), workbench.id)
}

// Moving the keyboard from one pane to the one beside it, by the direction it lies in on screen.

import { matchShortcut, type KeyPress, type LayoutNode, type ShortcutId } from '@oyakata/core'

/**
 * Whether these are the keys the file editor adds a cursor above or below with, as other editors do
 * there: the first keys of the way to the pane above or below, but on Linux. Keys chosen for that way
 * instead go to the pane from the editor too.
 */
export function addsCursor(e: KeyPress, id: ShortcutId, platform: string): boolean {
  return platform !== 'linux' && (id === 'paneUp' || id === 'paneDown') && matchShortcut(e, platform === 'darwin') === id
}

export type PaneSide = 'left' | 'right' | 'up' | 'down'

/** Where a pane is on screen; `collapsed` when only its header shows, which leaves nowhere to write. */
export interface PaneBox { id: string; left: number; top: number; right: number; bottom: number; collapsed?: boolean }

/** How far apart two edges that touch can be read, in pixels: panes have a divider, and sizes are fractions. */
const TOUCHING = 2

/**
 * The pane one step to that side of `from`: the nearest that lies wholly on that side and beside it.
 * Of several stacked there, the one that shares most of its edge; of equals, the first. A collapsed one is
 * passed over, but can be left. Null at the edge.
 */
export function paneToward(panes: readonly PaneBox[], from: string, side: PaneSide): string | null {
  const here = panes.find((p) => p.id === from)
  if (!here) return null
  const across = side === 'left' || side === 'right'
  let best: { id: string; gap: number; shared: number } | null = null
  for (const p of panes) {
    if (p.id === from || p.collapsed) continue
    const gap = side === 'left' ? here.left - p.right : side === 'right' ? p.left - here.right : side === 'up' ? here.top - p.bottom : p.top - here.bottom
    const shared = across ? Math.min(here.bottom, p.bottom) - Math.max(here.top, p.top) : Math.min(here.right, p.right) - Math.max(here.left, p.left)
    if (gap < -TOUCHING || shared <= TOUCHING) continue
    const nearer = !best || gap < best.gap - TOUCHING
    const longer = !!best && Math.abs(gap - best.gap) <= TOUCHING && shared > best.shared + TOUCHING
    if (nearer || longer) best = { id: p.id, gap, shared }
  }
  return best?.id ?? null
}

/** The panes on screen. */
export function panesOnScreen(): PaneBox[] {
  return [...document.querySelectorAll<HTMLElement>('.pane[data-pane-id]')].flatMap((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return right > left && bottom > top ? [{ id: el.dataset.paneId!, left, top, right, bottom, collapsed: el.classList.contains('collapsed') }] : []
  })
}

/** Where the panes of a layout are in an area of this size, also those a maximized one hides. */
export function panesAsSplit(node: LayoutNode, width: number, height: number, left = 0, top = 0): PaneBox[] {
  if (node.kind === 'pane') return [{ id: node.id, left, top, right: left + width, bottom: top + height, collapsed: !!node.collapsed }]
  let before = 0
  return node.children.flatMap((child, i) => {
    const size = node.sizes[i]!
    const at = before
    before += size
    return node.direction === 'row'
      ? panesAsSplit(child, width * size, height, left + width * at, top)
      : panesAsSplit(child, width, height * size, left, top + height * at)
  })
}

/** The pane the keyboard is in; null when it is in none (the sidebar, say). */
export function paneOfKeyboard(): string | null {
  return document.activeElement?.closest<HTMLElement>('.pane[data-pane-id]')?.dataset.paneId ?? null
}

/** Where a pane is written in, best first: the message box, the terminal, the file; else what it shows, else its tab. */
const WRITTEN_IN = ['.chat .composer-box textarea', '.xterm-helper-textarea', '.monaco-editor .native-edit-context, .monaco-editor textarea', '.chat-list', '.composer-box textarea', '.tab-row [role="tab"][aria-selected="true"]']

/** What the keyboard goes to in a pane, or null when it shows nothing that takes it. */
export function writtenIn(paneId: string): HTMLElement | null {
  const pane = document.querySelector(`.pane[data-pane-id="${CSS.escape(paneId)}"]`)
  for (const selector of WRITTEN_IN) {
    for (const el of pane?.querySelectorAll<HTMLElement>(selector) ?? []) {
      if (el.getClientRects().length > 0 && !(el instanceof HTMLTextAreaElement && el.disabled)) return el
    }
  }
  return null
}

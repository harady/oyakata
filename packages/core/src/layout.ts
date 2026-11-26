// Free layout: a workbench's view is a tree of splits with panes at the leaves.
//
// - A pane shows one session or nothing.
// - A split lays its children side by side (`row`) or stacked (`column`), and
//   keeps one size per child as fractions that add up to 1.
// - Every node has an ID, so the UI can keep a pane (and the terminal in it)
//   in place while the tree around it changes.
//
// All functions are pure and return a new tree.

import { newId } from './ids.ts'

export interface PaneNode {
  kind: 'pane'
  id: string
  sessionId: string | null
}

export interface SplitNode {
  kind: 'split'
  id: string
  direction: 'row' | 'column'
  children: LayoutNode[]
  /** One fraction per child; they add up to 1. */
  sizes: number[]
}

export type LayoutNode = PaneNode | SplitNode

/** Where something is dropped on a pane: into it, or beside it on one edge. */
export type DropSide = 'center' | 'left' | 'right' | 'top' | 'bottom'

/** No child is resized below this fraction of its split. */
export const MIN_FRACTION = 0.08

export function pane(sessionId: string | null = null): PaneNode {
  return { kind: 'pane', id: newId('p'), sessionId }
}

function split(direction: 'row' | 'column', children: LayoutNode[], sizes?: number[]): SplitNode {
  return { kind: 'split', id: newId('n'), direction, children, sizes: sizes ?? children.map(() => 1 / children.length) }
}

/** A grid of panes (rows stacked, panes side by side in each row), filled with sessions in order. */
export function gridLayout(cols: number, rows: number, sessionIds: (string | null)[] = []): LayoutNode {
  let i = 0
  const row = (): LayoutNode => {
    const cells = Array.from({ length: cols }, () => pane(sessionIds[i++] ?? null))
    return cells.length === 1 ? cells[0]! : split('row', cells)
  }
  const rowNodes = Array.from({ length: rows }, row)
  return rowNodes.length === 1 ? rowNodes[0]! : split('column', rowNodes)
}

/** Panes in reading order (left to right, top to bottom within each split). */
export function panesOf(node: LayoutNode): PaneNode[] {
  return node.kind === 'pane' ? [node] : node.children.flatMap(panesOf)
}

/** Session IDs shown in a layout, once each, in reading order. */
export function sessionsInLayout(node: LayoutNode): string[] {
  return [...new Set(panesOf(node).flatMap((p) => (p.sessionId ? [p.sessionId] : [])))]
}

export function findPane(node: LayoutNode, paneId: string): PaneNode | null {
  return panesOf(node).find((p) => p.id === paneId) ?? null
}

function mapPanes(node: LayoutNode, fn: (p: PaneNode) => PaneNode): LayoutNode {
  if (node.kind === 'pane') return fn(node)
  return { ...node, children: node.children.map((c) => mapPanes(c, fn)) }
}

/** Shows a session in a pane. A session appears at most once per layout, so any other pane showing it is emptied. */
export function setPaneSession(node: LayoutNode, paneId: string, sessionId: string | null): LayoutNode {
  if (!findPane(node, paneId)) return node
  return mapPanes(node, (p) => {
    if (p.id === paneId) return { ...p, sessionId }
    if (sessionId !== null && p.sessionId === sessionId) return { ...p, sessionId: null }
    return p
  })
}

/** Empties every pane that shows a session (the panes stay). */
export function clearSession(node: LayoutNode, sessionId: string): LayoutNode {
  return mapPanes(node, (p) => (p.sessionId === sessionId ? { ...p, sessionId: null } : p))
}

/** Removes every pane showing a session that is not in `known` (for state loaded from disk). */
export function keepKnownSessions(node: LayoutNode, known: Set<string>): LayoutNode {
  return mapPanes(node, (p) => (p.sessionId !== null && !known.has(p.sessionId) ? { ...p, sessionId: null } : p))
}

/**
 * Splits a pane and puts a new pane on one side of it. A pane inside a split
 * of the same direction becomes a new sibling there (it takes half of the
 * pane's share); otherwise the pane is replaced by a new two-way split.
 */
export function splitPane(
  node: LayoutNode,
  paneId: string,
  side: Exclude<DropSide, 'center'>,
  sessionId: string | null = null,
): { layout: LayoutNode; paneId: string } {
  if (!findPane(node, paneId)) return { layout: node, paneId }
  const fresh = pane(null)
  const direction = side === 'left' || side === 'right' ? 'row' : 'column'
  const before = side === 'left' || side === 'top'

  const visit = (n: LayoutNode): LayoutNode => {
    if (n.kind === 'pane') {
      if (n.id !== paneId) return n
      return split(direction, before ? [fresh, n] : [n, fresh])
    }
    const index = n.children.findIndex((c) => c.kind === 'pane' && c.id === paneId)
    if (index !== -1 && n.direction === direction) {
      const half = n.sizes[index]! / 2
      const children = [...n.children]
      const sizes = [...n.sizes]
      const at = before ? index : index + 1
      children.splice(at, 0, fresh)
      sizes.splice(index, 1, half)
      sizes.splice(at, 0, half)
      return { ...n, children, sizes }
    }
    return { ...n, children: n.children.map(visit) }
  }
  const layout = setPaneSession(visit(node), fresh.id, sessionId)
  return { layout, paneId: fresh.id }
}

/**
 * Closes a pane. Its share goes to its neighbors, a split left with one child
 * is replaced by that child, and nested splits of the same direction are
 * merged. Closing the last pane leaves one empty pane.
 */
export function closePane(node: LayoutNode, paneId: string): LayoutNode {
  if (!findPane(node, paneId)) return node
  if (node.kind === 'pane') return { ...node, sessionId: null }

  const visit = (n: LayoutNode): LayoutNode | null => {
    if (n.kind === 'pane') return n.id === paneId ? null : n
    const kept: { child: LayoutNode; size: number }[] = []
    n.children.forEach((c, i) => {
      const next = visit(c)
      if (next) kept.push({ child: next, size: n.sizes[i]! })
    })
    if (kept.length === 0) return null
    if (kept.length === 1) return kept[0]!.child
    const total = kept.reduce((sum, k) => sum + k.size, 0)
    return flatten({ ...n, children: kept.map((k) => k.child), sizes: kept.map((k) => k.size / total) })
  }
  return visit(node) ?? pane(null)
}

/** Merges child splits that run in the same direction as their parent. */
function flatten(n: SplitNode): SplitNode {
  const children: LayoutNode[] = []
  const sizes: number[] = []
  n.children.forEach((c, i) => {
    if (c.kind === 'split' && c.direction === n.direction) {
      c.children.forEach((cc, j) => {
        children.push(cc)
        sizes.push(n.sizes[i]! * c.sizes[j]!)
      })
    } else {
      children.push(c)
      sizes.push(n.sizes[i]!)
    }
  })
  return { ...n, children, sizes }
}

/**
 * Moves the border after child `index` of a split by `delta` (a fraction of
 * the split). Neither neighbor gets smaller than MIN_FRACTION.
 */
export function resizeSplit(node: LayoutNode, splitId: string, index: number, delta: number): LayoutNode {
  if (node.kind === 'pane') return node
  if (node.id !== splitId) return { ...node, children: node.children.map((c) => resizeSplit(c, splitId, index, delta)) }
  const a = node.sizes[index]
  const b = node.sizes[index + 1]
  if (a === undefined || b === undefined) return node
  const pair = a + b
  const nextA = Math.min(Math.max(a + delta, MIN_FRACTION), pair - MIN_FRACTION)
  const sizes = [...node.sizes]
  sizes[index] = nextA
  sizes[index + 1] = pair - nextA
  return { ...node, sizes }
}

/**
 * Drops a session on a pane.
 * - `center`: shows it in that pane. If it came from another pane of this
 *   layout, the two panes swap sessions.
 * - an edge: opens a new pane on that side. If it came from another pane,
 *   that pane is closed, so the session moves.
 */
export function dropSession(
  node: LayoutNode,
  sessionId: string,
  targetPaneId: string,
  side: DropSide,
  fromPaneId: string | null = null,
): LayoutNode {
  const target = findPane(node, targetPaneId)
  if (!target) return node
  const from = fromPaneId ? findPane(node, fromPaneId) : null
  if (from && from.id === target.id) return node

  if (side === 'center') {
    const displaced = target.sessionId
    let next = setPaneSession(node, target.id, sessionId)
    if (from && displaced && displaced !== sessionId) next = setPaneSession(next, from.id, displaced)
    return next
  }
  // Leave the source first, so the session is not shown twice for a moment.
  let next = node
  if (from) next = closePane(node, from.id)
  else next = clearSession(node, sessionId)
  if (!findPane(next, target.id)) return node
  return splitPane(next, target.id, side, sessionId).layout
}

/** The pane with the largest share of the screen; new sessions open next to it when no pane is empty. */
export function largestPane(node: LayoutNode): PaneNode {
  let best: { pane: PaneNode; area: number } | null = null
  const visit = (n: LayoutNode, area: number): void => {
    if (n.kind === 'pane') {
      if (!best || area > best.area) best = { pane: n, area }
      return
    }
    n.children.forEach((c, i) => visit(c, area * n.sizes[i]!))
  }
  visit(node, 1)
  return best!.pane
}

/** Which way to split a pane so the two halves stay closest to square, given its width and height. */
export function splitSideFor(width: number, height: number): 'right' | 'bottom' {
  return width >= height ? 'right' : 'bottom'
}

/** Rough share of width and height per pane (for choosing a split direction without the DOM). */
function paneShape(node: LayoutNode, paneId: string, w = 16, h = 9): { w: number; h: number } | null {
  if (node.kind === 'pane') return node.id === paneId ? { w, h } : null
  for (let i = 0; i < node.children.length; i++) {
    const s = node.sizes[i]!
    const found = paneShape(node.children[i]!, paneId, node.direction === 'row' ? w * s : w, node.direction === 'column' ? h * s : h)
    if (found) return found
  }
  return null
}

/** Shows a session in the first empty pane, or opens a new pane beside the largest one. */
export function placeSession(node: LayoutNode, sessionId: string): LayoutNode {
  if (panesOf(node).some((p) => p.sessionId === sessionId)) return node
  const empty = panesOf(node).find((p) => p.sessionId === null)
  if (empty) return setPaneSession(node, empty.id, sessionId)
  const target = largestPane(node)
  const shape = paneShape(node, target.id) ?? { w: 16, h: 9 }
  return splitPane(node, target.id, splitSideFor(shape.w, shape.h), sessionId).layout
}

/** Checks a layout loaded from disk. Returns null when it is not a usable tree. */
export function parseLayout(raw: unknown, depth = 0): LayoutNode | null {
  if (!raw || typeof raw !== 'object' || depth > 32) return null
  const n = raw as { kind?: unknown; id?: unknown; sessionId?: unknown; direction?: unknown; children?: unknown; sizes?: unknown }
  if (typeof n.id !== 'string' || !n.id) return null
  if (n.kind === 'pane') {
    const sessionId = typeof n.sessionId === 'string' ? n.sessionId : null
    return { kind: 'pane', id: n.id, sessionId }
  }
  if (n.kind !== 'split' || (n.direction !== 'row' && n.direction !== 'column') || !Array.isArray(n.children)) return null
  const children = n.children.map((c) => parseLayout(c, depth + 1))
  if (children.length < 2 || children.some((c) => c === null)) return null
  const raws = Array.isArray(n.sizes) && n.sizes.length === children.length ? n.sizes : children.map(() => 1)
  const sizes = raws.map((s) => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1))
  const total = sizes.reduce((a, b) => a + b, 0)
  return { kind: 'split', id: n.id, direction: n.direction, children: children as LayoutNode[], sizes: sizes.map((s) => s / total) }
}

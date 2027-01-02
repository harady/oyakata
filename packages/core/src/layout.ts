// Free layout: a workbench's view is a tree of splits with panes at the leaves.
//
// - A pane holds sessions as tabs and shows one of them (`sessionId`), or
//   holds nothing. `tabs` is kept only when there are two or more.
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
  /** The session shown: the active tab. */
  sessionId: string | null
  /** Every session in the pane, in tab order, when there are two or more. Includes `sessionId`. */
  tabs?: string[]
  /** Pinned members of this pane, at the beginning of its tab order. */
  pinnedTabs?: string[]
  /** Only its header row is shown; its neighbors above and below take the room. See setPaneCollapsed. */
  collapsed?: true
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

/** The sessions a pane holds, in tab order. */
export function tabsOf(p: PaneNode): string[] {
  if (p.tabs && p.tabs.length > 1) return p.tabs
  return p.sessionId ? [p.sessionId] : []
}

/** A pane holding these tabs with one of them shown. `tabs` is dropped when one or none is left. */
function withTabs(p: PaneNode, tabs: string[], active: string | null, pins = p.pinnedTabs): PaneNode {
  const { tabs: _old, pinnedTabs: _pins, ...rest } = p
  const members = new Set(pins)
  const pinned = members.size ? tabs.filter((id) => members.has(id)) : []
  if (pinned.length) tabs = [...pinned, ...tabs.filter((id) => !members.has(id))]
  const shown = active && tabs.includes(active) ? active : (tabs[0] ?? null)
  // An empty pane has no header row to be collapsed to.
  if (!tabs.length) delete rest.collapsed
  return { ...rest, sessionId: shown, ...(tabs.length > 1 ? { tabs } : {}), ...(pinned.length ? { pinnedTabs: pinned } : {}) }
}

function expanded(p: PaneNode): PaneNode {
  if (!p.collapsed) return p
  const { collapsed: _, ...rest } = p
  return rest
}

/**
 * Keeps panes collapsed only where they can be: one above or below others, one of which stays
 * open. Elsewhere (beside others, or the only pane) a collapsed pane is opened again.
 */
function tidyCollapsed(node: LayoutNode, stacked = false): LayoutNode {
  if (node.kind === 'pane') return stacked ? node : expanded(node)
  const stack = node.direction === 'column' && node.children.some((c) => !(c.kind === 'pane' && c.collapsed))
  const children = node.children.map((c) => tidyCollapsed(c, stack))
  return children.every((c, i) => c === node.children[i]) ? node : { ...node, children }
}

/** Collapses a pane to its header row, or opens it again. Its size is kept for that. */
export function setPaneCollapsed(node: LayoutNode, paneId: string, collapsed: boolean): LayoutNode {
  const p = findPane(node, paneId)
  if (!p || !!p.collapsed === collapsed || (collapsed && !tabsOf(p).length)) return node
  const next = tidyCollapsed(mapPanes(node, (q) => (q.id !== paneId ? q : collapsed ? { ...q, collapsed: true } : expanded(q))))
  return !!findPane(next, paneId)!.collapsed === collapsed ? next : node
}

/** Pin at the end of the pinned tabs, or unpin at the start of the remaining tabs. */
export function setTabPinned(node: LayoutNode, paneId: string, id: string, pinned: boolean): LayoutNode {
  const holder = findPane(node, paneId)
  if (!holder || !tabsOf(holder).includes(id) || !!holder.pinnedTabs?.includes(id) === pinned) return node
  const pins = (holder.pinnedTabs ?? []).filter((tab) => tab !== id)
  const others = tabsOf(holder).filter((tab) => tab !== id && !pins.includes(tab))
  const tabs = [...pins, id, ...others]
  return mapPanes(node, (p) => p.id === paneId ? withTabs(p, tabs, p.sessionId, pinned ? [...pins, id] : pins) : p)
}

/** Takes a session out of a pane. If it was shown, the tab after it (or else before it) is shown. */
function withoutTab(p: PaneNode, sessionId: string): PaneNode {
  const tabs = tabsOf(p)
  const at = tabs.indexOf(sessionId)
  if (at === -1) return p
  const rest = tabs.filter((t) => t !== sessionId)
  const active = p.sessionId === sessionId ? (rest[at] ?? rest[at - 1] ?? null) : p.sessionId
  return withTabs(p, rest, active)
}

/**
 * A file open as a tab: a pane's tabs hold sessions and files alike, a file by this ID (its full
 * path after `file:`). A session's ID never starts so.
 */
const HTML_TAB = 'html-preview:'
export const htmlPreviewTabId = (path: string): string => HTML_TAB + path
export const isHtmlPreviewTab = (id: string): boolean => id.startsWith(HTML_TAB)
export const htmlPreviewPath = (id: string): string => id.slice(HTML_TAB.length)

const FILE_TAB = 'file:'
export const fileTabId = (path: string): string => `${FILE_TAB}${path}`
export const isFileTab = (id: string): boolean => id.startsWith(FILE_TAB)
export const fileTabPath = (id: string): string => id.slice(FILE_TAB.length)

/** The page of the scheduled tasks, as a tab (there is one; see scheduled.ts). */
export const SCHEDULED_TAB = 'scheduled:'
export const isScheduledTab = (id: string): boolean => id === SCHEDULED_TAB

/** The page of the items, as a tab (there is one; see items.ts). An earlier version leaves it out. */
export const ITEMS_TAB = 'items:'
export const isItemsTab = (id: string): boolean => id === ITEMS_TAB

/** A tab that holds no session: a file, a web page (`web:`, see browserPages.ts), or the scheduled tasks' or the items' page. */
export const isOtherTab = (id: string): boolean => isFileTab(id) || isHtmlPreviewTab(id) || id.startsWith('web:') || isScheduledTab(id) || isItemsTab(id)

/** A tab of a file or a page: a file, a page of HTML or a web page. */
export const isFileOrPageTab = (id: string): boolean => isFileTab(id) || isHtmlPreviewTab(id) || id.startsWith('web:')

/**
 * Where a file or a page opened from a pane goes, so that a session it shows stays in view: to the pane
 * nearest to it that holds a file or a page, whatever that shows now; else to a pane split off its right
 * (`roomToSplit`: it is wide enough), where the next ones go then; else, as before, to a tab of the pane
 * itself, and never to a pane beside it that holds only sessions, whose agent it would hide. One that
 * shows a file or a page takes it itself, unless what it shows is to stay in view too (`keepShown`).
 */
export function besidePlace(layout: LayoutNode, paneId: string, roomToSplit: boolean, keepShown = false): { paneId: string } | { splitFrom: string } {
  const panes = panesOf(layout)
  const at = panes.findIndex((p) => p.id === paneId)
  const source = panes[at]
  if (!source?.sessionId || (!keepShown && isOtherTab(source.sessionId))) return { paneId }
  const near = panes
    .map((p, i) => ({ p, far: Math.abs(i - at) }))
    .filter(({ p }) => p !== source && tabsOf(p).some(isFileOrPageTab))
    .sort((a, b) => a.far - b.far)[0]
  if (near) return { paneId: near.p.id }
  return roomToSplit ? { splitFrom: paneId } : { paneId }
}

/** Session IDs held in a layout, every tab included, once each, in reading order. Not the files nor the pages. */
export function sessionsInLayout(node: LayoutNode): string[] {
  return [...new Set(panesOf(node).flatMap(tabsOf))].filter((id) => !isOtherTab(id))
}

/** The pane that holds a session as one of its tabs. */
export function paneHolding(node: LayoutNode, sessionId: string): PaneNode | null {
  return panesOf(node).find((p) => tabsOf(p).includes(sessionId)) ?? null
}

export function findPane(node: LayoutNode, paneId: string): PaneNode | null {
  return panesOf(node).find((p) => p.id === paneId) ?? null
}

function mapPanes(node: LayoutNode, fn: (p: PaneNode) => PaneNode): LayoutNode {
  if (node.kind === 'pane') return fn(node)
  return { ...node, children: node.children.map((c) => mapPanes(c, fn)) }
}

/**
 * Shows a session in a pane, as a new tab after the shown one (or the shown
 * tab, if the pane already holds it). A session is held by one pane per
 * layout, so it leaves any other pane. `null` empties the pane.
 */
export function setPaneSession(node: LayoutNode, paneId: string, sessionId: string | null, index?: number): LayoutNode {
  if (!findPane(node, paneId)) return node
  const sourcePinned = sessionId && paneHolding(node, sessionId)?.pinnedTabs?.includes(sessionId)
  return mapPanes(node, (p) => {
    if (p.id === paneId) {
      if (sessionId === null) return withTabs(p, [], null)
      const tabs = tabsOf(p).filter((t) => t !== sessionId)
      const at = index ?? (p.sessionId && p.sessionId !== sessionId ? tabs.indexOf(p.sessionId) + 1 : tabsOf(p).indexOf(sessionId))
      tabs.splice(at < 0 ? tabs.length : Math.min(at, tabs.length), 0, sessionId)
      const pins = sourcePinned && !p.pinnedTabs?.includes(sessionId) ? [...(p.pinnedTabs ?? []), sessionId] : p.pinnedTabs
      // What is put in a pane is there to be seen.
      return withTabs(expanded(p), tabs, sessionId, pins)
    }
    return sessionId !== null ? withoutTab(p, sessionId) : p
  })
}

/** Puts another tab where one was in a pane, and shows it (a file opened in the place of one only looked at). */
export function replaceTab(node: LayoutNode, paneId: string, oldId: string, newId: string): LayoutNode {
  const p = findPane(node, paneId)
  if (!p || !tabsOf(p).includes(oldId)) return node
  return mapPanes(node, (q) => {
    if (q.id === paneId) return withTabs(expanded(q), tabsOf(q).flatMap((t) => (t === oldId ? [newId] : t === newId ? [] : [t])), newId)
    return withoutTab(q, newId)
  })
}

/** Shows one of a pane's tabs. */
export function activateTab(node: LayoutNode, paneId: string, sessionId: string): LayoutNode {
  return mapPanes(node, (p) => (p.id === paneId && tabsOf(p).includes(sessionId) ? withTabs(expanded(p), tabsOf(p), sessionId) : p))
}

/** Shows the next or previous matching tab of a pane, wrapping around. */
export function cycleTab(node: LayoutNode, paneId: string, step: 1 | -1, include?: (id: string) => boolean): LayoutNode {
  const p = findPane(node, paneId)
  if (!p) return node
  const tabs = include ? tabsOf(p).filter(include) : tabsOf(p)
  if (tabs.length < 2) return node
  const at = Math.max(tabs.indexOf(p.sessionId ?? ''), 0)
  return activateTab(node, paneId, tabs[(at + step + tabs.length) % tabs.length]!)
}

/** Closes every tab of a pane but one, which it then shows (the sessions keep running). */
export function closeOtherTabs(node: LayoutNode, paneId: string, keepSessionId: string): LayoutNode {
  return mapPanes(node, (p) => (p.id === paneId && tabsOf(p).includes(keepSessionId) ? withTabs(p, tabsOf(p).filter((id) => id === keepSessionId || p.pinnedTabs?.includes(id)), keepSessionId) : p))
}

/**
 * Closes the tabs to one side of a tab (the sessions keep running). The pane goes on
 * showing what it showed, or that tab when the one shown was closed.
 */
export function closeTabsBeside(node: LayoutNode, paneId: string, sessionId: string, side: 'left' | 'right'): LayoutNode {
  return mapPanes(node, (p) => {
    const tabs = tabsOf(p)
    const at = tabs.indexOf(sessionId)
    if (p.id !== paneId || at < 0) return p
    const kept = tabs.filter((id, i) => p.pinnedTabs?.includes(id) || (side === 'left' ? i >= at : i <= at))
    if (kept.length === tabs.length) return p
    return withTabs(p, kept, p.sessionId && kept.includes(p.sessionId) ? p.sessionId : sessionId)
  })
}

/** Closes a tab (the session keeps running). Closing a pane's last tab closes the pane. */
export function closeTab(node: LayoutNode, paneId: string, sessionId: string): LayoutNode {
  const p = findPane(node, paneId)
  if (!p || !tabsOf(p).includes(sessionId)) return node
  if (tabsOf(p).length === 1) return closePane(node, paneId)
  return mapPanes(node, (q) => (q.id === paneId ? withoutTab(q, sessionId) : q))
}

/** Closes file editors in every pane, leaving the panes and their other tabs in place. */
export function closeEditorTabs(node: LayoutNode): LayoutNode {
  if (!panesOf(node).some((p) => tabsOf(p).some(isFileTab))) return node
  return mapPanes(node, (p) => tabsOf(p).filter((id) => isFileTab(id) && !p.pinnedTabs?.includes(id)).reduce(withoutTab, p))
}

/**
 * Moves a tab to a place in a pane's tab row (or within its own row). A pane
 * left with no tabs by the move is closed.
 */
export function moveTab(node: LayoutNode, sessionId: string, targetPaneId: string, index: number): LayoutNode {
  const target = findPane(node, targetPaneId)
  if (!target) return node
  const from = paneHolding(node, sessionId)
  if (from && from.id === target.id) {
    const tabs = tabsOf(target)
    const old = tabs.indexOf(sessionId)
    const rest = tabs.filter((t) => t !== sessionId)
    // Indexes count the tabs as they were, before this one was taken out.
    const at = Math.min(Math.max(index > old ? index - 1 : index, 0), rest.length)
    rest.splice(at, 0, sessionId)
    return mapPanes(node, (p) => (p.id === target.id ? withTabs(p, rest, sessionId) : p))
  }
  const next = setPaneSession(node, target.id, sessionId, index)
  if (from && tabsOf(findPane(next, from.id)!).length === 0) return closePane(next, from.id)
  return next
}

/** Where a tab is in a layout: its pane, its place among the pane's tabs, and whether it is shown and pinned. */
export interface TabPlace {
  paneId: string
  index: number
  shown: boolean
  pinned: boolean
}

/** Where a session is held in a layout (see TabPlace), or null when it is in none of its panes. */
export function tabPlace(node: LayoutNode, sessionId: string): TabPlace | null {
  const p = paneHolding(node, sessionId)
  if (!p) return null
  return { paneId: p.id, index: tabsOf(p).indexOf(sessionId), shown: p.sessionId === sessionId, pinned: !!p.pinnedTabs?.includes(sessionId) }
}

/**
 * Puts a session back where it was (see tabPlace): in its pane at its place, shown and pinned as it
 * was. When that pane has gone, it is placed as a session shown anew is (see placeSession).
 */
export function putTabBack(node: LayoutNode, sessionId: string, place: TabPlace): LayoutNode {
  if (paneHolding(node, sessionId)) return node
  const holder = findPane(node, place.paneId)
  if (!holder) return placeSession(node, sessionId)
  const tabs = [...tabsOf(holder)]
  tabs.splice(Math.max(0, Math.min(place.index, tabs.length)), 0, sessionId)
  const pins = place.pinned ? [...(holder.pinnedTabs ?? []), sessionId] : holder.pinnedTabs
  return mapPanes(node, (p) => (p.id === holder.id ? withTabs(place.shown ? expanded(p) : p, tabs, place.shown ? sessionId : p.sessionId, pins) : p))
}

/** Takes a session out of every pane (the panes stay, possibly empty). */
export function clearSession(node: LayoutNode, sessionId: string): LayoutNode {
  return mapPanes(node, (p) => withoutTab(p, sessionId))
}

/** Takes out every session that is not in `known` (for state loaded from disk). Files stay. */
export function keepKnownSessions(node: LayoutNode, known: Set<string>): LayoutNode {
  return mapPanes(node, (p) => {
    const tabs = tabsOf(p).filter((t) => known.has(t) || isOtherTab(t))
    return tabs.length === tabsOf(p).length ? p : withTabs(p, tabs, p.sessionId)
  })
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
  newPaneId?: string,
): { layout: LayoutNode; paneId: string } {
  if (!findPane(node, paneId)) return { layout: node, paneId }
  const fresh: PaneNode = newPaneId ? { kind: 'pane', id: newPaneId, sessionId: null } : pane(null)
  const direction = side === 'left' || side === 'right' ? 'row' : 'column'
  const before = side === 'left' || side === 'top'

  const visit = (n: LayoutNode): LayoutNode => {
    if (n.kind === 'pane') {
      if (n.id !== paneId) return n
      return split(direction, before ? [fresh, expanded(n)] : [expanded(n), fresh])
    }
    const index = n.children.findIndex((c) => c.kind === 'pane' && c.id === paneId)
    if (index !== -1 && n.direction === direction) {
      const half = n.sizes[index]! / 2
      const children = [...n.children]
      const sizes = [...n.sizes]
      const at = before ? index : index + 1
      children[index] = expanded(children[index] as PaneNode)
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
 * Where a pane sits, told by what is next to it, so that a pane like it can be put there again
 * once it has closed: the node beside it in its split (a pane, or a split of several), the side of
 * that node it is on, and its share of the two. Null for the only pane.
 */
export interface PanePlace {
  nodeId: string
  side: Exclude<DropSide, 'center'>
  share: number
}

export function panePlace(node: LayoutNode, paneId: string): PanePlace | null {
  if (node.kind === 'pane') return null
  const index = node.children.findIndex((c) => c.kind === 'pane' && c.id === paneId)
  if (index === -1) {
    for (const child of node.children) {
      const found = panePlace(child, paneId)
      if (found) return found
    }
    return null
  }
  // The one before it, else the one after it.
  const other = index > 0 ? index - 1 : index + 1
  const after = other < index
  const side = node.direction === 'row' ? (after ? 'right' : 'left') : (after ? 'bottom' : 'top')
  const share = node.sizes[index]! / (node.sizes[index]! + node.sizes[other]!)
  return { nodeId: node.children[other]!.id, side, share }
}

/**
 * Opens a pane holding `sessionId` at a place told by panePlace: beside that node, taking its share
 * of the node's room. Unchanged when the node is gone.
 */
export function openAtPlace(node: LayoutNode, place: PanePlace, sessionId: string): { layout: LayoutNode; paneId: string } | null {
  const fresh: PaneNode = { kind: 'pane', id: newId('p'), sessionId: null }
  const direction = place.side === 'left' || place.side === 'right' ? 'row' : 'column'
  const before = place.side === 'left' || place.side === 'top'
  const share = Number.isFinite(place.share) ? Math.min(1 - MIN_FRACTION, Math.max(MIN_FRACTION, place.share)) : 0.5
  let done = false
  const visit = (n: LayoutNode): LayoutNode => {
    if (done) return n
    if (n.id === place.nodeId) {
      done = true
      return flatten(split(direction, before ? [fresh, n] : [n, fresh], before ? [share, 1 - share] : [1 - share, share]))
    }
    if (n.kind === 'pane') return n
    const index = n.children.findIndex((c) => c.id === place.nodeId)
    if (index !== -1 && n.direction === direction) {
      done = true
      const room = n.sizes[index]!
      const children = [...n.children]
      const sizes = [...n.sizes]
      children.splice(before ? index : index + 1, 0, fresh)
      sizes.splice(index, 1, ...(before ? [room * share, room * (1 - share)] : [room * (1 - share), room * share]))
      return { ...n, children, sizes }
    }
    return { ...n, children: n.children.map(visit) }
  }
  const layout = visit(node)
  return done ? { layout: setPaneSession(layout, fresh.id, sessionId), paneId: fresh.id } : null
}

/**
 * Closes a pane. Its share goes to its neighbors, a split left with one child
 * is replaced by that child, and nested splits of the same direction are
 * merged. Closing the last pane leaves one empty pane.
 */
export function closePane(node: LayoutNode, paneId: string): LayoutNode {
  if (!findPane(node, paneId)) return node
  if (node.kind === 'pane') return withTabs(node, [], null)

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
  return tidyCollapsed(visit(node) ?? pane(null))
}

/** Whether two layouts have the same panes, split the same way and at the same sizes, whatever the panes hold. */
function sameSplits(a: LayoutNode, b: LayoutNode): boolean {
  if (a.kind === 'pane' || b.kind === 'pane') return a.kind === b.kind && a.id === b.id
  return a.direction === b.direction && a.children.length === b.children.length &&
    a.children.every((c, i) => Math.abs(a.sizes[i]! - b.sizes[i]!) < 1e-6 && sameSplits(c, b.children[i]!))
}

/**
 * The order in which closing the panes `gone` turns `before` into `now`, or null when none does: the
 * panes were changed since. The order counts, as closing one can merge the splits around it. Every order
 * of a few is tried; of more, only the one given.
 */
function closedInOrder(before: LayoutNode, gone: readonly string[], now: LayoutNode): string[] | null {
  if (!gone.length) return sameSplits(before, now) ? [] : null
  for (const id of gone.length > 4 ? gone.slice(0, 1) : gone) {
    const rest = closedInOrder(closePane(before, id), gone.filter((g) => g !== id), now)
    if (rest) return [id, ...rest]
  }
  return null
}

/** The panes of `before` that closed since, in an order that makes it `now`; null when another than `away` closed, or `now` was changed in any other way. */
export function closedSince(before: LayoutNode, now: LayoutNode, away: ReadonlySet<string>): string[] | null {
  const left = new Set(panesOf(now).map((p) => p.id))
  const gone = panesOf(before).map((p) => p.id).filter((id) => !left.has(id))
  return gone.every((id) => away.has(id)) ? closedInOrder(before, gone, now) : null
}

/**
 * Opens a pane that closed, holding `sessionId`, just where and as large as it was in `before`, with all
 * the others as they were around it. The panes of `away`, whose tabs left too, stay closed. Null when the
 * panes were split, moved, resized or closed since: `before` says nothing of them then (see openAtPlace).
 */
export function reopenPane(node: LayoutNode, before: LayoutNode, paneId: string, sessionId: string, away: Iterable<string> = []): LayoutNode | null {
  const closed = closedSince(before, node, new Set([...away, paneId]))
  if (!closed?.includes(paneId)) return null
  const shape = closed.filter((id) => id !== paneId).reduce(closePane, before)
  const now = new Map(panesOf(node).map((p) => [p.id, p]))
  return tidyCollapsed(mapPanes(shape, (p) => {
    const kept = now.get(p.id)
    if (!kept) return { kind: 'pane', id: p.id, sessionId }
    // Collapsed before, and opened only because the pane that left was the one that let it be.
    return p.collapsed && setPaneCollapsed(node, p.id, true) === node ? { ...kept, collapsed: true } : kept
  }))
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
 * The same size for every pane, once (sizes dragged later stay as dragged): along each split,
 * each child gets a share by how many panes it lays side by side in that direction, so panes in
 * a row are as wide as each other however they are nested, and panes in a column as tall.
 */
export function evenLayout(node: LayoutNode): LayoutNode {
  if (node.kind === 'pane') return node
  const children = node.children.map(evenLayout)
  const weights = children.map((c) => across(c, node.direction))
  const total = weights.reduce((a, b) => a + b, 0)
  return { ...node, children, sizes: weights.map((w) => w / total) }
}

/**
 * The same size for the children of one split only, as evenLayout gives them (by how many panes
 * each lays side by side), and nothing inside them changed: what a double click on its border does.
 */
export function evenSplit(node: LayoutNode, splitId: string): LayoutNode {
  if (node.kind === 'pane') return node
  if (node.id !== splitId) return { ...node, children: node.children.map((c) => evenSplit(c, splitId)) }
  const weights = node.children.map((c) => across(c, node.direction))
  const total = weights.reduce((a, b) => a + b, 0)
  return { ...node, sizes: weights.map((w) => w / total) }
}

/**
 * How small a node can get in a direction before one of its panes gets smaller than `least`: a
 * split along it needs room for its smallest share to keep `least`, one across it for its largest
 * child. Panes collapsed to their header rows take no share.
 */
function leastExtent(node: LayoutNode, direction: 'row' | 'column', least: number): number {
  if (node.kind === 'pane') return least
  if (node.direction !== direction) return Math.max(...node.children.map((c) => leastExtent(c, direction, least)))
  const open = node.children.map((c) => !(node.direction === 'column' && c.kind === 'pane' && c.collapsed))
  const sum = node.sizes.reduce((s, size, i) => s + (open[i] ? size : 0), 0)
  let needed = 0
  node.children.forEach((c, i) => {
    const share = open[i] && sum > 0 ? node.sizes[i]! / sum : 0
    if (share > 0) needed = Math.max(needed, leastExtent(c, direction, least) / share)
  })
  return needed
}

/**
 * Places the border after child `index` of a split `moved` from where it was grabbed, when the
 * split's sizes were `from` (in the split's own units, as `least` is). The border follows the
 * pointer back from a stop, as it is placed from the grab, not moved step by step. It stops before
 * any pane on either side, nested ones too, gets smaller than `least`. When the two sides have not
 * room enough for that, the least is what room there is, shared by the same rule, so the border
 * still moves; and a side already smaller, as a layout saved in a narrower window, can grow but not
 * shrink further. The other side of the border is child `other`: the next one, unless collapsed
 * panes lie between.
 */
export function placeSplitBorder(node: LayoutNode, splitId: string, index: number, other: number, from: readonly number[], moved: number, least: number): LayoutNode {
  if (node.kind === 'pane') return node
  if (node.id !== splitId) return { ...node, children: node.children.map((c) => placeSplitBorder(c, splitId, index, other, from, moved, least)) }
  const a = from[index]
  const b = from[other]
  const childA = node.children[index]
  const childB = node.children[other]
  if (a === undefined || b === undefined || !childA || !childB || !Number.isFinite(moved)) return node
  // A pane added to the split or taken from it while the border is held: the sizes grabbed are of another row.
  if (from.length !== node.sizes.length || node.sizes.some((size, i) => i !== index && i !== other && Math.abs(size - from[i]!) > 1e-9)) return node
  const pair = a + b
  let leastA = leastExtent(childA, node.direction, least)
  let leastB = leastExtent(childB, node.direction, least)
  const room = pair * (1 - 2 * MIN_FRACTION)
  if (leastA + leastB > room) {
    const scale = room / (leastA + leastB)
    leastA *= scale
    leastB *= scale
  }
  const lower = Math.min(leastA, a)
  const upper = Math.max(pair - leastB, a)
  const nextA = Math.min(Math.max(a + moved, lower), upper)
  const sizes = [...node.sizes]
  sizes[index] = nextA
  sizes[other] = pair - nextA
  return { ...node, sizes }
}

/** How many panes a node lays side by side in a direction: its widest run of them. */
function across(node: LayoutNode, direction: 'row' | 'column'): number {
  if (node.kind === 'pane') return 1
  const counts = node.children.map((c) => across(c, direction))
  return node.direction === direction ? counts.reduce((a, b) => a + b, 0) : Math.max(...counts)
}

/**
 * Moves the border after child `index` of a split by `delta` (a fraction of
 * the split). Neither neighbor gets smaller than MIN_FRACTION. The other side of the border is
 * child `other`: the next one, unless collapsed panes lie between.
 */
export function resizeSplit(node: LayoutNode, splitId: string, index: number, delta: number, other = index + 1): LayoutNode {
  if (node.kind === 'pane') return node
  if (node.id !== splitId) return { ...node, children: node.children.map((c) => resizeSplit(c, splitId, index, delta, other)) }
  const a = node.sizes[index]
  const b = node.sizes[other]
  if (a === undefined || b === undefined) return node
  const pair = a + b
  const nextA = Math.min(Math.max(a + delta, MIN_FRACTION), pair - MIN_FRACTION)
  const sizes = [...node.sizes]
  sizes[index] = nextA
  sizes[other] = pair - nextA
  return { ...node, sizes }
}

/** A header drag takes the pane itself, keeping its ID, selected tab, pinning and tab order.
 * At the center the two panes swap places. A null target is the edge of the whole workbench. */
export function dropPane(node: LayoutNode, fromId: string, targetId: string | null, side: DropSide): LayoutNode {
  const from = findPane(node, fromId)
  if (!from || node.kind === 'pane' || fromId === targetId) return node
  const target = targetId ? findPane(node, targetId) : null
  if (targetId && !target) return node
  if (side === 'center') {
    if (!target) return node
    return tidyCollapsed(mapPanes(node, (p) => p === from ? target : p === target ? from : p))
  }
  const rest = closePane(node, fromId)
  if (!target) return atWorkbenchEdge(rest, expanded(from), side)
  const placed = splitPane(rest, target.id, side, null, from.id)
  return mapPanes(placed.layout, (p) => p.id === from.id ? expanded(from) : p)
}

function atWorkbenchEdge(next: LayoutNode, fresh: PaneNode, side: Exclude<DropSide, 'center'>): LayoutNode {
  const direction = side === 'left' || side === 'right' ? 'row' : 'column'
  const before = side === 'left' || side === 'top'
  if (next.kind === 'split' && next.direction === direction) {
    const share = 1 / (next.children.length + 1)
    const scaled = next.sizes.map((s) => s * (1 - share))
    return { ...next, children: before ? [fresh, ...next.children] : [...next.children, fresh], sizes: before ? [share, ...scaled] : [...scaled, share] }
  }
  return split(direction, before ? [fresh, next] : [next, fresh], before ? [1 / 3, 2 / 3] : [2 / 3, 1 / 3])
}

/**
 * Drops a session on a pane.
 * - `center`: adds it to that pane as a tab and shows it. A pane it came
 *   from is closed if that leaves it with no tabs.
 * - an edge: opens a new pane on that side. The session leaves the pane it
 *   came from, which is closed if that leaves it with no tabs.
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
  // From the sidebar the source pane is not given: for an edge it is the one holding the session now, if any.
  const from = (fromPaneId ? findPane(node, fromPaneId) : null) ?? (side === 'center' ? null : paneHolding(node, sessionId)) ?? null
  // Its own pane: an edge splits the tab off into a new pane, but only when other tabs stay behind.
  if (from && from.id === target.id && (side === 'center' || tabsOf(from).length < 2)) return node

  if (side === 'center') return moveTab(node, sessionId, target.id, tabsOf(target).length)
  // Leave the source first, so the session is not held twice for a moment.
  let next = clearSession(node, sessionId)
  if (from && tabsOf(findPane(next, from.id)!).length === 0) next = closePane(next, from.id)
  if (!findPane(next, target.id)) return node
  const placed = splitPane(next, target.id, side, sessionId)
  return paneHolding(node, sessionId)?.pinnedTabs?.includes(sessionId) ? setTabPinned(placed.layout, placed.paneId, sessionId, true) : placed.layout
}

/**
 * Drops a session on an outer edge of the whole layout: a new pane that runs the full height (left,
 * right) or width (top, bottom) of it, whatever the panes inside are. Next to the other panes of a
 * split in that direction at the top level it takes an even share; around anything else it takes a
 * third. The session leaves the pane it came from, which is closed if that leaves it with no tabs.
 */
export function dropSessionAtEdge(
  node: LayoutNode,
  sessionId: string,
  side: Exclude<DropSide, 'center'>,
  fromPaneId: string | null = null,
): { layout: LayoutNode; paneId: string } {
  // From the sidebar the source pane is not given: it is the one holding the session now, if any.
  const from = (fromPaneId ? findPane(node, fromPaneId) : null) ?? paneHolding(node, sessionId) ?? null
  // The only pane, with nothing else in it: nothing to split off from.
  if (node.kind === 'pane' && from && tabsOf(from).length < 2) return { layout: node, paneId: node.id }
  let next = clearSession(node, sessionId)
  if (from && tabsOf(findPane(next, from.id)!).length === 0) next = closePane(next, from.id)
  const fresh: PaneNode = { kind: 'pane', id: newId('p'), sessionId: null }
  let layout = setPaneSession(atWorkbenchEdge(next, fresh, side), fresh.id, sessionId)
  if (from?.pinnedTabs?.includes(sessionId)) layout = setTabPinned(layout, fresh.id, sessionId, true)
  return { layout, paneId: fresh.id }
}

/** The pane with the largest share of the screen; new sessions open next to it when no pane is empty. */
export function largestPane(node: LayoutNode): PaneNode {
  let best: { pane: PaneNode; area: number } | null = null
  const visit = (n: LayoutNode, area: number): void => {
    if (n.kind === 'pane') {
      // A collapsed one shows nothing to put something beside; its column has an open one.
      if (!n.collapsed && (!best || area > best.area)) best = { pane: n, area }
      return
    }
    n.children.forEach((c, i) => visit(c, area * n.sizes[i]!))
  }
  visit(node, 1)
  return best!.pane
}

/** Narrowest (and lowest) a pane is made by a split, in pixels: room for its message box beside its buttons, or a few lines of a terminal. */
export const MIN_SPLIT_PANE = 140

/**
 * Whether a pane of this width and height has room to be split on the given side: both halves,
 * past the 6 px border between them, keep MIN_SPLIT_PANE. As in a terminal that splits panes,
 * a pane with no room is left as it is, rather than split into slivers nothing can be typed in.
 */
export function canSplit(width: number, height: number, side: 'right' | 'bottom'): boolean {
  return ((side === 'right' ? width : height) - 6) / 2 >= MIN_SPLIT_PANE
}

/**
 * The width each half keeps when a file or page is opened beside a session by splitting its pane
 * (see besidePlace). Wider than MIN_SPLIT_PANE: a split the person did not ask for must leave the
 * session readable and the file's tabs and tools usable, or the file opens in the same pane instead.
 */
export const MIN_BESIDE_PANE = 480

/** Whether a pane of this width has room for a file or page beside it (see MIN_BESIDE_PANE). */
export const roomToOpenBeside = (width: number): boolean => (width - 6) / 2 >= MIN_BESIDE_PANE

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
  if (paneHolding(node, sessionId)) return node
  const empty = panesOf(node).find((p) => tabsOf(p).length === 0)
  if (empty) return setPaneSession(node, empty.id, sessionId)
  const target = largestPane(node)
  const shape = paneShape(node, target.id) ?? { w: 16, h: 9 }
  return splitPane(node, target.id, splitSideFor(shape.w, shape.h), sessionId).layout
}

/**
 * Shows a session in a layout that is not on screen, as `placeSession` does; but where the pane it would
 * split has no room for it (`area`: the room for all the panes, in pixels), it is a tab of the pane
 * last used there (`usedPaneId`), else of that largest one.
 */
export function placeSessionWithin(node: LayoutNode, sessionId: string, area?: { width: number; height: number }, usedPaneId?: string): LayoutNode {
  if (!area || paneHolding(node, sessionId) || panesOf(node).some((p) => tabsOf(p).length === 0)) return placeSession(node, sessionId)
  const target = largestPane(node)
  const shape = paneShape(node, target.id) ?? { w: 16, h: 9 }
  const room = paneShape(node, target.id, area.width, area.height)
  if (!room || canSplit(room.w, room.h, splitSideFor(shape.w, shape.h))) return placeSession(node, sessionId)
  return setPaneSession(node, (findPane(node, usedPaneId ?? '') ?? target).id, sessionId)
}

/** Checks a layout loaded from disk. Returns null when it is not a usable tree. */
export function parseLayout(raw: unknown, depth = 0): LayoutNode | null {
  if (!raw || typeof raw !== 'object' || depth > 32) return null
  const n = raw as { kind?: unknown; id?: unknown; sessionId?: unknown; tabs?: unknown; pinnedTabs?: unknown; collapsed?: unknown; direction?: unknown; children?: unknown; sizes?: unknown }
  if (typeof n.id !== 'string' || !n.id) return null
  if (n.kind === 'pane') {
    const sessionId = typeof n.sessionId === 'string' ? n.sessionId : null
    const tabs = Array.isArray(n.tabs) ? [...new Set(n.tabs.filter((t): t is string => typeof t === 'string'))] : []
    if (sessionId && !tabs.includes(sessionId)) tabs.unshift(sessionId)
    const pins = Array.isArray(n.pinnedTabs) ? n.pinnedTabs.filter((t): t is string => typeof t === 'string') : undefined
    const read = withTabs({ kind: 'pane', id: n.id, sessionId: null, ...(n.collapsed === true ? { collapsed: true } : {}) }, tabs, sessionId, pins)
    return depth ? read : expanded(read)
  }
  if (n.kind !== 'split' || (n.direction !== 'row' && n.direction !== 'column') || !Array.isArray(n.children)) return null
  const children = n.children.map((c) => parseLayout(c, depth + 1))
  if (children.length < 2 || children.some((c) => c === null)) return null
  const raws = Array.isArray(n.sizes) && n.sizes.length === children.length ? n.sizes : children.map(() => 1)
  const sizes = raws.map((s) => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1))
  const total = sizes.reduce((a, b) => a + b, 0)
  // Shares that already make a whole are kept to the last digit. Dividing them by a sum a rounding error off 1
  // gives other numbers each time, and a window that reads other numbers than it was sent sends them back.
  const shares = Math.abs(total - 1) < 1e-9 ? sizes : sizes.map((s) => s / total)
  const read: LayoutNode = { kind: 'split', id: n.id, direction: n.direction, children: children as LayoutNode[], sizes: shares }
  return depth ? read : tidyCollapsed(read)
}

/** Shows a session in a new pane beside the pane showing another one, or as `placeSession` does when that one is not shown. */
export function placeBeside(node: LayoutNode, besideSessionId: string, sessionId: string): LayoutNode {
  if (paneHolding(node, sessionId)) return node
  const next = paneHolding(node, besideSessionId)
  if (!next) return placeSession(node, sessionId)
  const shape = paneShape(node, next.id) ?? { w: 16, h: 9 }
  return splitPane(node, next.id, splitSideFor(shape.w, shape.h), sessionId).layout
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activateTab,
  besidePlace,
  roomToOpenBeside,
  canSplit,
  clearSession,
  closePane,
  closeTab,
  cycleTab,
  keepKnownSessions,
  moveTab,
  paneHolding,
  parseLayout,
  setTabPinned,
  closeOtherTabs,
  closeTabsBeside,
  sessionsInLayout,
  tabsOf,
  dropPane,
  dropSession,
  dropSessionAtEdge,
  evenLayout,
  evenSplit,
  placeSplitBorder,
  fileTabId,
  fileTabPath,
  isFileTab,
  gridLayout,
  MIN_FRACTION,
  panesOf,
  placeSession,
  replaceTab,
  resizeSplit,
  setPaneSession,
  splitPane,
  findPane,
  largestPane,
  setPaneCollapsed,
  type LayoutNode,
  type SplitNode,
} from './layout.ts'

/** A compact picture of a tree: panes by session (or "_"), splits as row(...) / col(...). */
function shape(n: LayoutNode): string {
  if (n.kind === 'pane') return n.sessionId ?? '_'
  return `${n.direction === 'row' ? 'row' : 'col'}(${n.children.map(shape).join(' ')})`
}
const ids = (n: LayoutNode) => panesOf(n).map((p) => p.id)
const sizes = (n: LayoutNode) => (n as SplitNode).sizes.map((s) => Math.round(s * 100) / 100)

test('dragging a pane swaps places or moves the entire group to an edge', () => {
  const start = gridLayout(3, 1, ['a', 'b', 'c'])
  const [a, b, c] = ids(start) as [string, string, string]
  const tabs = setTabPinned(setPaneSession(start, a, 'd'), a, 'a', true)
  const pane = findPane(tabs, a)!
  assert.deepEqual(tabsOf(pane), ['a', 'd'])
  assert.equal(pane.sessionId, 'd')
  const swapped = dropPane(tabs, a, c, 'center')
  assert.deepEqual(ids(swapped), [c, b, a])
  assert.deepEqual(findPane(swapped, a), pane)
  assert.deepEqual(dropPane(swapped, a, c, 'center'), tabs)
  const beside = dropPane(tabs, a, b, 'bottom')
  assert.equal(shape(beside), 'row(col(b d) c)')
  assert.deepEqual(findPane(beside, a), pane)
  const across = dropPane(beside, a, null, 'top')
  assert.equal(shape(across), 'col(d row(b c))')
  assert.deepEqual(findPane(across, a), pane)
  assert.equal(dropPane(tabs, a, a, 'left'), tabs)
  assert.equal(dropPane(tabs, 'gone', c, 'right'), tabs)
  assert.equal(dropPane(tabs, a, 'gone', 'right'), tabs)
})

test('a grid is rows of panes, filled in order', () => {
  assert.equal(shape(gridLayout(1, 1, ['a'])), 'a')
  assert.equal(shape(gridLayout(2, 1, ['a'])), 'row(a _)')
  assert.equal(shape(gridLayout(2, 2, ['a', 'b', 'c'])), 'col(row(a b) row(c _))')
})

test('splitting beside a pane in a split of the same direction adds a sibling with half its share', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const { layout, paneId } = splitPane(g, ids(g)[1]!, 'right', 'c')
  assert.equal(shape(layout), 'row(a b c)')
  assert.deepEqual(sizes(layout), [0.5, 0.25, 0.25])
  assert.equal(panesOf(layout)[2]!.id, paneId)
})

test('splitting across the direction nests a new split, on the chosen side', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  assert.equal(shape(splitPane(g, ids(g)[0]!, 'bottom', 'c').layout), 'row(col(a c) b)')
  assert.equal(shape(splitPane(g, ids(g)[0]!, 'top', 'c').layout), 'row(col(c a) b)')
  assert.equal(shape(splitPane(gridLayout(1, 1, ['a']), ids(gridLayout(1, 1))[0]!, 'left').layout), 'a')
})

test('a single pane splits into a two-way split', () => {
  const one = gridLayout(1, 1, ['a'])
  assert.equal(shape(splitPane(one, ids(one)[0]!, 'left', 'b').layout), 'row(b a)')
})

test('closing a pane gives its share to the rest and collapses single-child splits', () => {
  const g = gridLayout(2, 2, ['a', 'b', 'c', 'd'])
  const [, b] = ids(g)
  const closed = closePane(g, b!)
  assert.equal(shape(closed), 'col(a row(c d))')
  const twice = closePane(closed, ids(closed)[0]!)
  assert.equal(shape(twice), 'row(c d)')
  const last = closePane(closePane(twice, ids(twice)[0]!), ids(closePane(twice, ids(twice)[0]!))[0]!)
  assert.equal(shape(last), '_')
})

test('closing merges a leftover split into a parent of the same direction', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const nested = splitPane(g, ids(g)[1]!, 'bottom', 'c').layout // row(a col(b c))
  const inner = splitPane(nested, ids(nested)[1]!, 'right', 'd').layout // row(a col(row(b d) c))
  assert.equal(shape(inner), 'row(a col(row(b d) c))')
  const closed = closePane(inner, ids(inner)[3]!) // close c
  assert.equal(shape(closed), 'row(a b d)')
  assert.deepEqual(sizes(closed), [0.5, 0.25, 0.25])
})

test('resizing moves one border and keeps both neighbors above the minimum', () => {
  const g = gridLayout(3, 1, ['a', 'b', 'c']) as SplitNode
  const r = resizeSplit(g, g.id, 0, 0.1)
  assert.deepEqual(sizes(r), [0.43, 0.23, 0.33])
  const clamped = resizeSplit(g, g.id, 0, 5)
  assert.ok(Math.abs((clamped as SplitNode).sizes[1]! - MIN_FRACTION) < 1e-9)
  assert.ok(Math.abs((clamped as SplitNode).sizes.reduce((x, y) => x + y) - 1) < 1e-9)
})

test('a border placed from where it was grabbed stops at the least and follows the pointer back', () => {
  const g = gridLayout(2, 1, ['a', 'b']) as SplitNode
  const from = g.sizes
  assert.deepEqual(sizes(placeSplitBorder(g, g.id, 0, 1, from, 0.2, 0.1)), [0.7, 0.3])
  // Dragged far past the least, the right pane keeps it.
  const far = placeSplitBorder(g, g.id, 0, 1, from, 5, 0.1)
  assert.deepEqual(sizes(far), [0.9, 0.1])
  // Back from there, the border is where the pointer is, not 4.5 behind it.
  assert.deepEqual(sizes(placeSplitBorder(far, g.id, 0, 1, from, 0.1, 0.1)), [0.6, 0.4])
  assert.deepEqual(sizes(placeSplitBorder(far, g.id, 0, 1, from, -5, 0.1)), [0.1, 0.9])
})

test('a border held while a pane joins or leaves its row leaves the new row as it is', () => {
  const two = gridLayout(2, 1, ['a', 'b']) as SplitNode
  const three = { ...(gridLayout(3, 1, ['a', 'b', 'c']) as SplitNode), id: two.id }
  assert.equal(placeSplitBorder(three, two.id, 0, 1, two.sizes, 0.1, 0.1), three)
  assert.equal(placeSplitBorder(two, two.id, 0, 1, three.sizes, 0.1, 0.1), two)
})

test('a border keeps nested panes above the least too', () => {
  const pane = (s: string): LayoutNode => ({ kind: 'pane', id: `p_${s}`, sessionId: s })
  const sp = (id: string, direction: 'row' | 'column', children: LayoutNode[], s: number[]): SplitNode => ({ kind: 'split', id, direction, children, sizes: s })
  // row(col(row(a b) c) d): a and b lie side by side in the left half, so it needs room for two.
  const inner = sp('inner', 'row', [pane('a'), pane('b')], [0.5, 0.5])
  const layout = sp('outer', 'row', [sp('left', 'column', [inner, pane('c')], [0.5, 0.5]), pane('d')], [0.5, 0.5])
  const placed = placeSplitBorder(layout, 'outer', 0, 1, layout.sizes, -5, 0.1) as SplitNode
  assert.deepEqual(sizes(placed), [0.2, 0.8])
  // An uneven inner split needs more, for its smaller pane: a quarter of the side has to be 0.1.
  const uneven = sp('outer', 'row', [sp('inner', 'row', [pane('a'), pane('b')], [0.75, 0.25]), pane('d')], [0.5, 0.5])
  assert.deepEqual(sizes(placeSplitBorder(uneven, 'outer', 0, 1, uneven.sizes, -5, 0.1)), [0.4, 0.6])
})

test('a border still moves when the panes have not room enough for the least', () => {
  const g = gridLayout(4, 1, ['a', 'b', 'c', 'd']) as SplitNode
  // Each pair is half the room, with a least of 0.4 a pane: the least shrinks to what there is.
  const right = placeSplitBorder(g, g.id, 1, 2, g.sizes, 1, 0.4) as SplitNode
  const left = placeSplitBorder(g, g.id, 1, 2, g.sizes, -1, 0.4) as SplitNode
  assert.ok(right.sizes[1]! > 0.25 && left.sizes[1]! < 0.25, `${sizes(right)} / ${sizes(left)}`)
  assert.ok(right.sizes[2]! >= 0.2 && left.sizes[1]! >= 0.2, `${sizes(right)} / ${sizes(left)}`)
  assert.ok(Math.abs(right.sizes.reduce((x, y) => x + y) - 1) < 1e-9)
})

test('a pane saved smaller than the least can grow but does not shrink further', () => {
  const g = { ...(gridLayout(2, 1, ['a', 'b']) as SplitNode), sizes: [0.04, 0.96] }
  assert.deepEqual(placeSplitBorder(g, g.id, 0, 1, g.sizes, 0, 0.1), g)
  assert.deepEqual(sizes(placeSplitBorder(g, g.id, 0, 1, g.sizes, -0.02, 0.1)), [0.04, 0.96])
  assert.deepEqual(sizes(placeSplitBorder(g, g.id, 0, 1, g.sizes, 0.2, 0.1)), [0.24, 0.76])
})

test('evening one split leaves the others as they were', () => {
  const pane = (s: string): LayoutNode => ({ kind: 'pane', id: `p_${s}`, sessionId: s })
  const sp = (id: string, direction: 'row' | 'column', children: LayoutNode[], s: number[]): SplitNode => ({ kind: 'split', id, direction, children, sizes: s })
  const inner = sp('inner', 'column', [pane('b'), pane('c')], [0.9, 0.1])
  const layout = sp('outer', 'row', [pane('a'), inner, pane('d')], [0.6, 0.3, 0.1])
  const outer = evenSplit(layout, 'outer') as SplitNode
  assert.deepEqual(sizes(outer), [0.33, 0.33, 0.33])
  assert.deepEqual(sizes(outer.children[1]!), [0.9, 0.1])
  const down = evenSplit(layout, 'inner') as SplitNode
  assert.deepEqual(sizes(down), [0.6, 0.3, 0.1])
  assert.deepEqual(sizes(down.children[1]!), [0.5, 0.5])
})

/** Each pane's tabs, with the shown one in brackets: "[a] x | b". */
const tabsPicture = (n: LayoutNode) =>
  panesOf(n)
    .map((p) => tabsOf(p).map((t) => (t === p.sessionId ? `[${t}]` : t)).join(' ') || '_')
    .join(' | ')

test('dropping in the center adds the session there as a tab', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const [pa, pb] = ids(g)
  assert.equal(tabsPicture(dropSession(g, 'x', pa!, 'center')), 'a [x] | [b]')
  // From another pane: that pane is left with no tabs, so it closes.
  const moved = dropSession(g, 'a', pb!, 'center', pa!)
  assert.equal(tabsPicture(moved), 'b [a]')
  assert.equal(panesOf(moved).length, 1)
  // From the sidebar while another pane holds it: it moves, and that pane, now without tabs, closes too.
  assert.equal(tabsPicture(dropSession(g, 'b', pa!, 'center')), 'a [b]')
})

test('a pane holds tabs: shown, cycled, reordered, moved and closed', () => {
  let l: LayoutNode = gridLayout(2, 1, ['a', 'b'])
  const [pa, pb] = ids(l)
  l = setPaneSession(l, pa!, 'c')
  l = setPaneSession(l, pa!, 'd')
  assert.equal(tabsPicture(l), 'a c [d] | [b]')
  // A new tab goes right after the shown one.
  l = activateTab(l, pa!, 'a')
  l = setPaneSession(l, pa!, 'e')
  assert.equal(tabsPicture(l), 'a [e] c d | [b]')
  assert.equal(tabsPicture(cycleTab(l, pa!, 1)), 'a e [c] d | [b]')
  assert.equal(tabsPicture(cycleTab(activateTab(l, pa!, 'a'), pa!, -1)), 'a e c [d] | [b]')
  // Reorder within the row: d before a.
  assert.equal(tabsPicture(moveTab(l, 'd', pa!, 0)), '[d] a e c | [b]')
  assert.equal(tabsPicture(moveTab(l, 'a', pa!, 3)), 'e c [a] d | [b]')
  // Move to another pane's row.
  assert.equal(tabsPicture(moveTab(l, 'c', pb!, 0)), 'a [e] d | [c] b')
  // Closing the shown tab shows the one after it; closing the last tab closes the pane.
  assert.equal(tabsPicture(closeTab(l, pa!, 'e')), 'a [c] d | [b]')
  const single = closeTab(l, pb!, 'b')
  assert.equal(panesOf(single).length, 1)
  assert.deepEqual(sessionsInLayout(l), ['a', 'e', 'c', 'd', 'b'])
  assert.equal(paneHolding(l, 'c')?.id, pa)
})

test('a tab dropped on an outer edge makes a pane across the whole layout', () => {
  const g = gridLayout(2, 2, ['a', 'b', 'c', 'd'])
  const [pa] = ids(g)
  const right = dropSessionAtEdge(g, 'x', 'right')
  assert.equal(shape(right.layout), 'row(col(row(a b) row(c d)) x)')
  assert.deepEqual(sizes(right.layout), [0.67, 0.33])
  assert.equal(shape(dropSessionAtEdge(g, 'x', 'bottom').layout), 'col(row(a b) row(c d) x)')
  assert.deepEqual(sizes(dropSessionAtEdge(g, 'x', 'bottom').layout), [0.33, 0.33, 0.33])
  assert.equal(shape(dropSessionAtEdge(g, 'x', 'top').layout), 'col(x row(a b) row(c d))')
  // A row of panes takes one more in the same row, not a nested split.
  const row = gridLayout(2, 1, ['a', 'b'])
  assert.equal(shape(dropSessionAtEdge(row, 'x', 'left').layout), 'row(x a b)')
  // A tab that comes from a pane with others leaves it; from a pane with only it, the pane closes.
  const moved = dropSessionAtEdge(g, 'a', 'right', pa!)
  assert.equal(shape(moved.layout), 'row(col(b row(c d)) a)')
  const single = gridLayout(1, 1, ['a'])
  assert.equal(dropSessionAtEdge(single, 'a', 'right', ids(single)[0]!).layout, single)
  // From the sidebar no source pane is given: a session already shown still leaves its own.
  assert.equal(shape(dropSessionAtEdge(g, 'a', 'right').layout), 'row(col(b row(c d)) a)')
  assert.equal(dropSessionAtEdge(single, 'a', 'right').layout, single)
})

test('a tab dragged to an edge of its own pane splits off into a new pane', () => {
  let l: LayoutNode = gridLayout(1, 1, ['a'])
  const [p] = ids(l)
  l = setPaneSession(l, p!, 'b')
  assert.equal(shape(dropSession(l, 'b', p!, 'right', p!)), 'row(a b)')
  assert.equal(dropSession(l, 'b', p!, 'center', p!), l)
  // A pane with one tab cannot split itself off.
  const single = gridLayout(1, 1, ['a'])
  assert.equal(dropSession(single, 'a', ids(single)[0]!, 'right', ids(single)[0]!), single)
})

test('a session removed everywhere leaves the tabs around it', () => {
  let l: LayoutNode = gridLayout(1, 1, ['a'])
  const [p] = ids(l)
  l = setPaneSession(l, p!, 'b')
  assert.equal(tabsPicture(clearSession(l, 'b')), '[a]')
  assert.equal(tabsPicture(keepKnownSessions(l, new Set(['b']))), '[b]')
  // One tab left: the pane goes back to holding a single session, with no tab list.
  assert.equal('tabs' in panesOf(clearSession(l, 'b'))[0]!, false)
})

test('a file is a tab among the sessions, kept on load, and not taken for a session', () => {
  let l: LayoutNode = gridLayout(1, 1, ['a'])
  const file = fileTabId('C:\\work\\app\\src\\main.ts')
  l = setPaneSession(l, ids(l)[0]!, file)
  assert.equal(isFileTab(file), true)
  assert.equal(isFileTab('a'), false)
  assert.equal(fileTabPath(file), 'C:\\work\\app\\src\\main.ts')
  assert.deepEqual(tabsOf(panesOf(l)[0]!), ['a', file])
  // Kept when the sessions are checked against those known, and left out of the sessions.
  assert.deepEqual(tabsOf(panesOf(keepKnownSessions(l, new Set(['a'])))[0]!), ['a', file])
  assert.deepEqual(sessionsInLayout(l), ['a'])
  assert.deepEqual(tabsOf(panesOf(parseLayout(JSON.parse(JSON.stringify(l)))!)[0]!), ['a', file])
})

test('a tab can be put in the place of another, the only one too', () => {
  let l: LayoutNode = gridLayout(1, 1, ['a'])
  const [p] = ids(l)
  l = setPaneSession(l, p!, 'f1')
  l = setPaneSession(l, p!, 'b')
  assert.deepEqual(tabsOf(panesOf(replaceTab(l, p!, 'f1', 'f2'))[0]!), ['a', 'f2', 'b'])
  assert.equal(panesOf(replaceTab(l, p!, 'f1', 'f2'))[0]!.sessionId, 'f2')
  // The only tab: the pane stays.
  const single = gridLayout(1, 1, ['f1'])
  assert.equal(tabsPicture(replaceTab(single, ids(single)[0]!, 'f1', 'f2')), '[f2]')
  // Not there: nothing changes.
  assert.equal(replaceTab(l, p!, 'x', 'f2'), l)
})

test('tabs survive a save and load; bad tab lists are cleaned', () => {
  let l: LayoutNode = gridLayout(1, 1, ['a'])
  l = setPaneSession(l, ids(l)[0]!, 'b')
  assert.equal(tabsPicture(parseLayout(JSON.parse(JSON.stringify(l)))!), 'a [b]')
  const raw = { kind: 'pane', id: 'p1', sessionId: 'x', tabs: ['y', 'y', 3, 'z'] }
  assert.equal(tabsPicture(parseLayout(raw)!), 'x y z'.replace('x', '[x]'))
  assert.equal(tabsPicture(parseLayout({ kind: 'pane', id: 'p1', sessionId: null, tabs: ['y', 'z'] })!), '[y] z')
})

test('dropping on an edge opens a pane there and moves the session out of its old pane', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const [pa, pb] = ids(g)
  assert.equal(shape(dropSession(g, 'x', pb!, 'bottom')), 'row(a col(b x))')
  assert.equal(shape(dropSession(g, 'a', pb!, 'bottom', pa!)), 'col(b a)')
  assert.equal(shape(dropSession(g, 'a', pa!, 'left', pa!)), 'row(a b)')
})

test('a session dragged from the sidebar to an edge leaves no empty pane behind, as one dragged by its tab', () => {
  const g = gridLayout(3, 1, ['a', 'b', 'c'])
  const [pa, , pc] = ids(g)
  assert.equal(shape(dropSession(g, 'c', pa!, 'bottom')), 'row(col(a c) b)')
  // Alone in the pane it is dropped on: nothing to split off from.
  assert.equal(dropSession(g, 'c', pc!, 'left'), g)
  // Its pane stays for the tabs left in it, and an empty pane that was there already stays too.
  const two = setPaneSession(g, pc!, 'd')
  assert.equal(shape(dropSession(two, 'd', pa!, 'bottom')), 'row(col(a d) b c)')
  const empty = gridLayout(3, 1, ['a', 'b'])
  assert.equal(shape(dropSession(empty, 'b', ids(empty)[0]!, 'right')), 'row(a b _)')
})

test('a placed session fills an empty pane first, then opens beside the largest pane', () => {
  let l = gridLayout(2, 1)
  l = placeSession(l, 'a')
  l = placeSession(l, 'b')
  assert.equal(shape(l), 'row(a b)')
  l = placeSession(l, 'c')
  assert.equal(shape(l), 'row(col(a c) b)')
  assert.equal(placeSession(l, 'a'), l)
})

test('setting a pane removes the session from any other pane', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  assert.equal(shape(setPaneSession(g, ids(g)[1]!, 'a')), 'row(_ a)')
})

test('evening out gives every pane the same size, however the splits are nested', () => {
  const pane = (s: string): LayoutNode => ({ kind: 'pane', id: `p_${s}`, sessionId: s })
  const sp = (direction: 'row' | 'column', children: LayoutNode[], sizes: number[]): SplitNode => ({ kind: 'split', id: `n_${children.length}_${direction}`, direction, children, sizes })
  // Left one pane, right two side by side: three panes across, each a third.
  const nested = sp('row', [pane('a'), sp('row', [pane('b'), pane('c')], [0.8, 0.2])], [0.7, 0.3])
  const even = evenLayout(nested) as SplitNode
  assert.deepEqual(sizes(even), [0.33, 0.67])
  assert.deepEqual(sizes(even.children[1]!), [0.5, 0.5])
  // Left one pane, right two stacked: half and half across, the right two half and half down.
  const stacked = evenLayout(sp('row', [pane('a'), sp('column', [pane('b'), pane('c')], [0.9, 0.1])], [0.2, 0.8])) as SplitNode
  assert.deepEqual(sizes(stacked), [0.5, 0.5])
  assert.deepEqual(sizes(stacked.children[1]!), [0.5, 0.5])
  // Two rows, of three and of two panes: the rows half and half, each row's panes even.
  const grid = evenLayout(sp('column', [sp('row', [pane('a'), pane('b'), pane('c')], [0.6, 0.2, 0.2]), sp('row', [pane('d'), pane('e')], [0.9, 0.1])], [0.8, 0.2])) as SplitNode
  assert.deepEqual(sizes(grid), [0.5, 0.5])
  assert.deepEqual(sizes(grid.children[0]!), [0.33, 0.33, 0.33])
  assert.deepEqual(sizes(grid.children[1]!), [0.5, 0.5])
  // The panes and what they show stay as they were.
  assert.equal(shape(grid), shape(evenLayout(grid)))
  assert.equal(evenLayout(pane('a')).kind, 'pane')
})

test('pinned tabs keep their group, protection and order across moves and reloads', () => {
  const initial = parseLayout({ kind: 'pane', id: 'p', sessionId: 'a', tabs: ['a', 'b', 'c', 'd'] })!
  const pinned = setTabPinned(setTabPinned(initial, 'p', 'c', true), 'p', 'b', true)
  const ordered = moveTab(moveTab(pinned, 'b', 'p', 0), 'd', 'p', 0)
  const saved = parseLayout(JSON.parse(JSON.stringify(ordered)))!
  const held = panesOf(saved)[0]!
  assert.deepEqual(tabsOf(held), ['b', 'c', 'd', 'a'])
  assert.deepEqual(held.pinnedTabs, ['b', 'c'])
  assert.deepEqual(tabsOf(panesOf(closeOtherTabs(saved, 'p', 'a'))[0]!), ['b', 'c', 'a'])
  assert.deepEqual(tabsOf(panesOf(closeTabsBeside(saved, 'p', 'a', 'left'))[0]!), ['b', 'c', 'a'])
  const unpinned = setTabPinned(saved, 'p', 'b', false)
  assert.deepEqual(tabsOf(panesOf(unpinned)[0]!), ['c', 'b', 'd', 'a'])
  const split = splitPane(unpinned, 'p', 'right')
  const moved = moveTab(split.layout, 'c', split.paneId, 0)
  assert.equal(panesOf(moved)[0]!.pinnedTabs, undefined)
  assert.deepEqual(panesOf(moved)[1]!.pinnedTabs, ['c'])
  const stale = parseLayout({ ...held, pinnedTabs: ['a', 'a', 42, 'missing'] })!
  assert.deepEqual(panesOf(stale)[0]!.pinnedTabs, ['a'])
})

test('a pane above or below another collapses, all but the last', () => {
  const layout = gridLayout(1, 2, ['a', 'b'])
  const [top, bottom] = panesOf(layout)
  const folded = setPaneCollapsed(layout, top!.id, true)
  assert.equal(findPane(folded, top!.id)!.collapsed, true)
  // The only open one stays open, and so does a pane beside others.
  assert.equal(setPaneCollapsed(folded, bottom!.id, true), folded)
  const beside = gridLayout(2, 1, ['a', 'b'])
  assert.equal(setPaneCollapsed(beside, panesOf(beside)[0]!.id, true), beside)
  assert.deepEqual(findPane(setPaneCollapsed(folded, top!.id, false), top!.id), top)
})

test('a collapsed pane opens when something is shown in it or it can no longer be collapsed', () => {
  const layout = gridLayout(1, 2, ['a', 'b'])
  const [top, bottom] = panesOf(layout)
  const folded = setPaneCollapsed(layout, top!.id, true)
  const isFolded = (l: LayoutNode) => !!findPane(l, top!.id)?.collapsed
  assert.equal(isFolded(activateTab(folded, top!.id, 'a')), false)
  assert.equal(isFolded(setPaneSession(folded, top!.id, 'c')), false)
  assert.equal(isFolded(splitPane(folded, top!.id, 'bottom').layout), false)
  assert.equal(isFolded(closePane(folded, bottom!.id)), false)
  assert.equal(largestPane(folded).id, bottom!.id)
})

test('collapsed panes are kept when saved, only where they can be', () => {
  const layout = gridLayout(1, 2, ['a', 'b'])
  const [top] = panesOf(layout)
  const folded = setPaneCollapsed(layout, top!.id, true)
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(folded))), folded)
  const alone = { kind: 'pane', id: 'p1', sessionId: 'a', collapsed: true }
  assert.equal((parseLayout(alone) as { collapsed?: true }).collapsed, undefined)
})

/** The same numbers each run, so a layout that fails is there again. */
function numbers(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const readAgain = (n: LayoutNode) => parseLayout(JSON.parse(JSON.stringify(n)))!

test('a layout read again is the same to the last digit, whatever was split, moved and closed', () => {
  // The fewest steps whose shares do not add up to exactly 1: three panes split to the right, the last closed.
  const four: LayoutNode = { kind: 'split', id: 's', direction: 'row', sizes: [0.5, 0.125, 0.125, 0.25], children: ['a', 'b', 'c', 'd'].map((id) => ({ kind: 'pane', id, sessionId: id })) }
  const three = closePane(four, 'd')
  assert.notEqual((three as SplitNode).sizes.reduce((a, b) => a + b, 0), 1)
  assert.deepEqual(readAgain(three), three)

  const random = numbers(1)
  const any = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
  const splits = (n: LayoutNode): SplitNode[] => (n.kind === 'pane' ? [] : [n, ...n.children.flatMap(splits)])
  for (let i = 0; i < 3000; i++) {
    let layout: LayoutNode = { kind: 'pane', id: 'p', sessionId: 'a' }
    for (let step = 0; step < 10; step++) {
      const panes = panesOf(layout)
      const kind = random()
      if (kind < 0.5 && panes.length < 7) layout = splitPane(layout, any(panes).id, any(['right', 'bottom'] as const), `s${step}`).layout
      else if (kind < 0.75 && panes.length > 1) layout = closePane(layout, any(panes).id)
      else if (layout.kind === 'split') {
        const split = any(splits(layout))
        const index = Math.floor(random() * (split.children.length - 1))
        // Two panes with room for both at their least; narrower ones are not split on the screen.
        if (split.sizes[index]! + split.sizes[index + 1]! > 2 * MIN_FRACTION) layout = resizeSplit(layout, split.id, index, (random() - 0.5) / 3)
      }
    }
    assert.deepEqual(readAgain(layout), layout)
  }
})

test('sizes that are no shares of a whole become shares once, and stay', () => {
  const random = numbers(2)
  const layout = (sizes: unknown[]) => parseLayout({ kind: 'split', id: 's', direction: 'row', sizes, children: sizes.map((_, i) => ({ kind: 'pane', id: `p${i}`, sessionId: null })) })!
  assert.deepEqual(sizes(layout([3, 1])), [0.75, 0.25])
  assert.deepEqual(sizes(layout([1, 'wide', -2, 0])), [0.25, 0.25, 0.25, 0.25])
  for (let i = 0; i < 20000; i++) {
    const read = layout(Array.from({ length: 2 + Math.floor(random() * 6) }, () => random() * 10 ** Math.floor(random() * 5) + 0.001))
    assert.ok(Math.abs((read as SplitNode).sizes.reduce((a, b) => a + b, 0) - 1) < 1e-9)
    assert.deepEqual(readAgain(read), read)
  }
})

test('the border past a collapsed pane moves the open panes on both sides of it', () => {
  const layout = gridLayout(1, 3, ['a', 'b', 'c'])
  const moved = resizeSplit(layout, layout.id, 0, 0.1, 2)
  assert.ok(moved.kind === 'split')
  assert.deepEqual(moved.sizes.map((s) => Math.round(s * 100)), [43, 33, 23])
})

test('a pane is split only while both halves keep room', () => {
  assert.equal(canSplit(400, 300, 'right'), true)
  assert.equal(canSplit(286, 300, 'right'), true)
  assert.equal(canSplit(285, 900, 'right'), false)
  assert.equal(canSplit(900, 285, 'bottom'), false)
  assert.equal(canSplit(0, 292, 'right'), false)
})

test('a file or a page opened from a session goes beside it, and never makes pane after pane', () => {
  const pane = (id: string, ...tabs: string[]): LayoutNode => ({ kind: 'pane', id, sessionId: tabs[0] ?? null, ...(tabs.length > 1 ? { tabs } : {}) })
  const row = (...children: LayoutNode[]): LayoutNode => ({ kind: 'split', id: 'n', direction: 'row', sizes: children.map(() => 100 / children.length), children })
  // Room means both halves stay readable, more than a split by hand needs.
  assert.equal(roomToOpenBeside(966), true)
  assert.equal(roomToOpenBeside(965), false)
  assert.equal(canSplit(965, 600, 'right'), true)
  // Alone, it is split once, with room; without room, the tab goes where the session is, as before.
  assert.deepEqual(besidePlace(pane('chat', 's1'), 'chat', true), { splitFrom: 'chat' })
  assert.deepEqual(besidePlace(pane('chat', 's1'), 'chat', false), { paneId: 'chat' })
  // Beside a pane of sessions only, still split: their agent is not hidden. Never into it, even without room.
  assert.deepEqual(besidePlace(row(pane('chat', 's1'), pane('shell', 's2')), 'chat', true), { splitFrom: 'chat' })
  assert.deepEqual(besidePlace(row(pane('chat', 's1'), pane('shell', 's2')), 'chat', false), { paneId: 'chat' })
  // A pane that holds a file or a page takes the next one, whatever it shows now (a session the person moved there).
  assert.deepEqual(besidePlace(row(pane('chat', 's1'), pane('files', 's3', 'file:/a.md')), 'chat', true), { paneId: 'files' })
  assert.deepEqual(besidePlace(row(pane('chat', 's1'), pane('pages', 'web:w1')), 'chat', true), { paneId: 'pages' })
  // Of two, the nearest.
  assert.deepEqual(besidePlace(row(pane('far', 'file:/b.md'), pane('x', 's2'), pane('y', 's4'), pane('chat', 's1'), pane('near', 'html-preview:/c.html')), 'chat', true), { paneId: 'near' })
  // From a pane that shows a file, it is opened there; a preview keeps that file in view too.
  assert.deepEqual(besidePlace(row(pane('ed', 'file:/a.html'), pane('chat', 's1')), 'ed', true), { paneId: 'ed' })
  assert.deepEqual(besidePlace(row(pane('ed', 'file:/a.html'), pane('chat', 's1')), 'ed', true, true), { splitFrom: 'ed' })
})

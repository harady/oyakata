import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  closePane,
  dropSession,
  gridLayout,
  MIN_FRACTION,
  panesOf,
  placeSession,
  resizeSplit,
  setPaneSession,
  splitPane,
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

test('dropping in the center shows the session there, and swaps when it came from another pane', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const [pa, pb] = ids(g)
  assert.equal(shape(dropSession(g, 'x', pa!, 'center')), 'row(x b)')
  assert.equal(shape(dropSession(g, 'a', pb!, 'center', pa!)), 'row(b a)')
  assert.equal(shape(dropSession(g, 'b', pa!, 'center')), 'row(b _)')
})

test('dropping on an edge opens a pane there and moves the session out of its old pane', () => {
  const g = gridLayout(2, 1, ['a', 'b'])
  const [pa, pb] = ids(g)
  assert.equal(shape(dropSession(g, 'x', pb!, 'bottom')), 'row(a col(b x))')
  assert.equal(shape(dropSession(g, 'a', pb!, 'bottom', pa!)), 'col(b a)')
  assert.equal(shape(dropSession(g, 'a', pa!, 'left', pa!)), 'row(a b)')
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

import assert from 'node:assert/strict'
import test from 'node:test'
import type { LayoutNode } from '@oyakata/core'
import { addsCursor, panesAsSplit, paneToward, type PaneBox } from './renderer/src/paneFocus.ts'

const box = (id: string, left: number, top: number, right: number, bottom: number): PaneBox => ({ id, left, top, right, bottom })

test('in a grid, each way leads to the pane beside, and nowhere at the edge', () => {
  const grid = [box('a', 0, 0, 100, 100), box('b', 104, 0, 200, 100), box('c', 0, 104, 100, 200), box('d', 104, 104, 200, 200)]
  assert.deepEqual((['left', 'right', 'up', 'down'] as const).map((side) => paneToward(grid, 'a', side)), [null, 'b', null, 'c'])
  assert.deepEqual((['left', 'right', 'up', 'down'] as const).map((side) => paneToward(grid, 'd', side)), ['c', null, 'b', null])
})

test('beside a tall pane, the longest shared edge is chosen, and the upper of equals', () => {
  const tall = box('tall', 0, 0, 100, 300)
  assert.equal(paneToward([tall, box('small', 100, 0, 200, 80), box('large', 100, 84, 200, 300)], 'tall', 'right'), 'large')
  assert.equal(paneToward([tall, box('upper', 100, 0, 200, 148.4), box('lower', 100, 152, 200, 300)], 'tall', 'right'), 'upper')
})

test('of three in a row the next one is reached, not the far one', () => {
  const row = [box('far', 200, 0, 300, 100), box('here', 0, 0, 100, 100), box('next', 100, 0, 200, 100)]
  assert.equal(paneToward(row, 'here', 'right'), 'next')
  assert.equal(paneToward(row, 'far', 'left'), 'next')
})

test('a collapsed pane is passed over, and can be left', () => {
  const column = [box('top', 0, 0, 100, 100), { ...box('folded', 0, 100, 100, 130), collapsed: true }, box('low', 0, 130, 100, 200), box('side', 100, 0, 200, 200)]
  assert.equal(paneToward(column, 'top', 'down'), 'low')
  assert.equal(paneToward(column, 'side', 'left'), 'top')
  assert.equal(paneToward(column, 'folded', 'right'), 'side')
})

test('the panes a maximized one hides are where the layout has them', () => {
  const pane = (id: string, more = {}): LayoutNode => ({ kind: 'pane', id, sessionId: id, ...more })
  const layout: LayoutNode = {
    kind: 'split', id: 'row', direction: 'row', sizes: [0.25, 0.75],
    children: [pane('a'), { kind: 'split', id: 'col', direction: 'column', sizes: [0.5, 0.25, 0.25], children: [pane('b'), pane('c', { collapsed: true }), pane('d')] }],
  }
  const panes = panesAsSplit(layout, 1000, 800)
  assert.deepEqual(panes.map((p) => [p.id, p.left, p.top, p.right, p.bottom, p.collapsed]), [
    ['a', 0, 0, 250, 800, false], ['b', 250, 0, 1000, 400, false], ['c', 250, 400, 1000, 600, true], ['d', 250, 600, 1000, 800, false],
  ])
  assert.deepEqual((['left', 'right', 'up', 'down'] as const).map((side) => paneToward(panes, 'b', side)), ['a', null, null, 'd'])
})

test('the editor keeps the first keys to add a cursor, and lets chosen ones go to the pane', () => {
  const keys = (key: string, held: object) => ({ key, code: key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...held })
  const windows = keys('ArrowUp', { ctrlKey: true, altKey: true })
  const mac = keys('ArrowDown', { metaKey: true, altKey: true })
  assert.equal(addsCursor(windows, 'paneUp', 'win32'), true)
  assert.equal(addsCursor(mac, 'paneDown', 'darwin'), true)
  assert.equal(addsCursor(windows, 'paneUp', 'linux'), false)
  assert.equal(addsCursor(keys('ArrowLeft', { ctrlKey: true, altKey: true }), 'paneLeft', 'win32'), false)
  // Ctrl+Up, or Command+Down on a Mac, chosen for the way to the pane.
  assert.equal(addsCursor(keys('ArrowUp', { ctrlKey: true }), 'paneUp', 'win32'), false)
  assert.equal(addsCursor(keys('ArrowDown', { metaKey: true }), 'paneDown', 'darwin'), false)
})

test('one that only touches a corner, or a pane that is not there, leads nowhere', () => {
  assert.equal(paneToward([box('a', 0, 0, 100, 100), box('b', 100, 100, 200, 200)], 'a', 'right'), null)
  assert.equal(paneToward([box('a', 0, 0, 100, 100)], 'gone', 'right'), null)
})

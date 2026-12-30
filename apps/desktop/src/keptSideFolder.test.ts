import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pane, type LayoutNode } from '@oyakata/core'
import { keptSideFolder } from './renderer/src/keptSideFolder.ts'

const twoPanes = (first: string | null, second: string | null): LayoutNode =>
  ({ kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.5], children: [pane(first), pane(second)] })
const shown = { workbenchId: 'wb', tabId: 's_app', folder: '/w/app' }
const here = (gone = false) => () => gone

test('an empty pane, or a browser, keeps the folder shown last in the workbench', () => {
  assert.equal(keptSideFolder(shown, { id: 'wb', layout: twoPanes('s_app', null) }, here()), '/w/app')
  assert.equal(keptSideFolder(shown, { id: 'wb', layout: twoPanes('s_app', 'web:about:blank') }, here()), '/w/app')
})

test('in another workbench there is none, even with the same session in it', () => {
  assert.equal(keptSideFolder(shown, { id: 'other', layout: pane(null) }, here()), null)
  assert.equal(keptSideFolder(shown, { id: 'other', layout: twoPanes('s_app', null) }, here()), null)
})

test('with the tab it was of closed, or its folder gone, there is none', () => {
  assert.equal(keptSideFolder(shown, { id: 'wb', layout: twoPanes('s_plain', null) }, here()), null)
  assert.equal(keptSideFolder(shown, { id: 'wb', layout: twoPanes('s_app', null) }, here(true)), null)
})

test('a tab among several in a pane still counts', () => {
  const layout: LayoutNode = { ...pane('s_plain'), tabs: ['s_plain', 's_app'] }
  assert.equal(keptSideFolder(shown, { id: 'wb', layout }, here()), '/w/app')
})

test('nothing shown yet: none', () => {
  assert.equal(keptSideFolder(null, { id: 'wb', layout: pane(null) }, here()), null)
})

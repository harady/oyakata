import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseState, type AppState, type Workbench } from './index.ts'
import {
  moveWorkbenchGroup, removeWorkbenchGroup, renameWorkbenchGroup, setWorkbenchGroup, workbenchGroupNames,
} from './workbenchGroups.ts'

const wb = (id: string, group?: string): Workbench =>
  ({ id, name: id, layout: { type: 'pane', id: 'p' + id, tabs: [], active: null }, ...(group ? { group } : {}) }) as unknown as Workbench
const stateOf = (...workbenches: Workbench[]): AppState =>
  ({ version: 2, sessions: [], workbenches, activeWorkbenchId: workbenches[0]!.id }) as unknown as AppState
const ids = (s: AppState) => s.workbenches.map((w) => w.id + (w.group ? ':' + w.group : ''))

test('groups are listed in the order of their first workbench', () => {
  assert.deepEqual(workbenchGroupNames(stateOf(wb('a'), wb('b', 'Games'), wb('c', 'Apps'), wb('d', 'Games'))), ['Games', 'Apps'])
})

test('a workbench joins a group next to the others of it, and leaves it again', () => {
  let s = stateOf(wb('a', 'Games'), wb('b'), wb('c'), wb('d', 'Games'))
  s = setWorkbenchGroup(s, 'c', 'Games')
  assert.deepEqual(ids(s), ['a:Games', 'b', 'd:Games', 'c:Games'])
  s = setWorkbenchGroup(s, 'a', null)
  assert.deepEqual(ids(s), ['a', 'b', 'd:Games', 'c:Games'])
  assert.equal(setWorkbenchGroup(s, 'a', null), s)
  assert.equal(setWorkbenchGroup(s, 'a', '   '), s)
})

test('a group is renamed, joined to another of that name, removed and moved', () => {
  const s = stateOf(wb('a', 'One'), wb('b', 'Two'), wb('c', 'One'), wb('d'))
  assert.deepEqual(ids(renameWorkbenchGroup(s, 'One', 'Two')), ['a:Two', 'b:Two', 'c:Two', 'd'])
  assert.deepEqual(ids(removeWorkbenchGroup(s, 'One')), ['a', 'b:Two', 'c', 'd'])
  assert.deepEqual(ids(moveWorkbenchGroup(s, 'One', true)), ['b:Two', 'a:One', 'c:One', 'd'])
  assert.equal(moveWorkbenchGroup(s, 'One', false), s)
})

test('a group survives saving and loading, and a bad one is dropped', () => {
  const saved = JSON.parse(JSON.stringify(stateOf(wb('a', 'Games'), wb('b'))))
  saved.workbenches[1].group = 42
  const loaded = parseState(saved)!
  assert.deepEqual(loaded.workbenches.map((w) => w.group), ['Games', undefined])
})

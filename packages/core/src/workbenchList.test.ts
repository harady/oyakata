import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addWorkbench, createInitialState, listedWorkbenches, moveWorkbench, parseState, setActiveWorkbench, sleepWorkbench, type AppState } from './index.ts'
import { updateSettings } from './settings.ts'

const names = (state: AppState) => listedWorkbenches(state).map((w) => w.name).join(',')
const idOf = (state: AppState, name: string) => state.workbenches.find((w) => w.name === name)!.id
const three = () => addWorkbench(addWorkbench(createInitialState(), 'Zeta'), 'Alpha')

test('workbenches are listed as arranged until another order is chosen', () => {
  const state = three()
  assert.equal(names(state), 'Main,Zeta,Alpha')
  assert.equal(names(updateSettings(state, { workbenchSort: 'name' })), 'Alpha,Main,Zeta')
  const byName = updateSettings(state, { workbenchSort: 'name' })
  assert.equal('workbenchSort' in updateSettings(byName, { workbenchSort: 'manual' }).settings!, false)
})

test('the recently used order follows the switches, the one just left second', () => {
  let state = updateSettings(three(), { workbenchSort: 'recent' })
  state = setActiveWorkbench(state, idOf(state, 'Main'), 10_000_000_000_000)
  assert.equal(names(state), 'Main,Alpha,Zeta')
  state = setActiveWorkbench(state, idOf(state, 'Zeta'), 10_000_000_000_010)
  assert.equal(names(state), 'Zeta,Main,Alpha')
  // Showing the one already shown changes nothing.
  assert.equal(setActiveWorkbench(state, state.activeWorkbenchId), state)
})

test('one moved by hand stays there, and those asleep are listed last', () => {
  let state = three()
  state = moveWorkbench(state, idOf(state, 'Alpha'), idOf(state, 'Main'), false)
  assert.equal(names(state), 'Alpha,Main,Zeta')
  assert.equal(moveWorkbench(state, idOf(state, 'Alpha'), idOf(state, 'Main'), false), state)
  state = sleepWorkbench(state, idOf(state, 'Main'))
  assert.equal(names(state), 'Alpha,Zeta,Main')
})

test('the items added are read back, and data without them reads as before', () => {
  const state = updateSettings(three(), { workbenchSort: 'recent' })
  const read = parseState(JSON.parse(JSON.stringify(state)))!
  assert.equal(read.settings?.workbenchSort, 'recent')
  assert.equal(names(read), names(state))
  const old = JSON.parse(JSON.stringify(three()))
  for (const w of old.workbenches) delete w.usedAt
  assert.equal(names(parseState(old)!), 'Main,Zeta,Alpha')
  assert.equal(parseState({ ...old, settings: { workbenchSort: 'other' } })!.settings?.workbenchSort, undefined)
})

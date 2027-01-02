// A session on another machine cut off mid-turn as the app went away (src/main/waitedForMachine.ts):
// asked to go on on the machine it was cut off on, kept as waiting for that over another start of
// the app, and never asked on another machine that answers to its name.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-go-on-there-'))
after(async () => {
  await workingWriteOnItsWay()
  // The state is written a moment after it changed: done now, or it would make the folder anew.
  await saveState()
  rmSync(dir, { recursive: true, force: true })
})
const said = new Set<string>()
;(globalThis as unknown as { said: Set<string> }).said = said
loadAsBuilt({
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './machineReady': 'export const machineHasSaidWho = (name) => said.has(name)',
  './goOnTurns': `export const goOnTurn = (id) => id !== 's_later'`,
  './mobile': 'export const mobileChanged = () => {}',
  './telemetry': 'export const noteAgentsWorking = () => {}',
  './keepAwake': 'export const setWorkingForKeepAwake = () => {}',
  './farPorts': 'export const keepPortsTo = () => {}',
})
const file = join(dir, 'working-sessions.json')
const ids = ['s_same', 's_other', 's_silent', 's_later']
writeFileSync(file, JSON.stringify(ids))
const { cutOffNow, noteGoOnTurn, noteWorking, hasUnfinishedWork, keepState, saveState, waitsToGoOn, workingWriteOnItsWay } = await import('./main/appState.ts')
const { noteMachineIdentity, noteStartedThere, startMachineIdentities } = await import('./main/machineIdentity.ts')
const { turnToGoOn } = await import('./main/waitedForMachine.ts')

test('one cut off on another machine is asked there once, waits on till then, and never on another', async () => {
  keepState({ version: 2, sessions: ids.map((id) => ({ id, title: id, vendor: 'claude', cwd: `ssh://${id}/work`, createdAt: 1 })), workbenches: [{ id: 'wb', name: 'Main', layout: null }], activeWorkbenchId: 'wb', settings: {} } as unknown as AppState)
  startMachineIdentities(join(dir, 'machines-known.json'), () => {})
  const since = Date.now() - 1000
  assert.equal(hasUnfinishedWork('s_silent'), true, 'even before it has been asked to go on')
  assert.equal(hasUnfinishedWork('s_finished'), false)
  for (const id of ids) {
    noteMachineIdentity(`ssh:${id}`, 'one')
    noteStartedThere(id, 0, false)
  }
  const kept = async () => {
    await workingWriteOnItsWay()
    return (JSON.parse(readFileSync(file, 'utf8')) as (string | { waits: string })[]).map((one) => (typeof one === 'string' ? one : `${one.waits} waits`))
  }

  // None has said who it is: all wait on, over another start of the app too.
  for (const id of ids) assert.equal(turnToGoOn(id, false, since), false)
  assert.deepEqual(await kept(), ids.map((id) => `${id} waits`))

  noteMachineIdentity('ssh:s_other', 'two')
  for (const id of ['s_same', 's_other', 's_later']) said.add(`ssh:${id}`)
  assert.equal(turnToGoOn('s_same', false, since), true)
  // The host stops between the grant and the next poll in the window. No prompt went in.
  noteWorking('s_same', 'exited')
  assert.equal(waitsToGoOn('s_same'), 'turn')
  assert.deepEqual(await kept(), ids.map((id) => `${id} waits`))
  const { startAttention, notePrompt } = await import('./main/attention.ts')
  startAttention({
    looking: () => false, notify() {}, sound() {}, changed() {}, language: () => 'en',
    continued: (id) => noteGoOnTurn(id, true),
  })
  assert.equal(turnToGoOn('s_same', false, since), true)
  const asked = Date.now()
  notePrompt('s_same', 'restart')
  assert.equal(hasUnfinishedWork('s_same'), false)
  // Another window that waited since before then has nothing to ask; one that waits for its usage limit has, as has a start since.
  assert.equal(turnToGoOn('s_same', false, asked, true), 'never')
  assert.equal(turnToGoOn('s_same', false, asked), true)
  assert.equal(turnToGoOn('s_same', false, Date.now() + 1, true), true)
  assert.equal(turnToGoOn('s_other', false, since), 'never')
  assert.equal(turnToGoOn('s_silent', false, since), false)
  assert.equal(turnToGoOn('s_later', false, since), false)
  assert.deepEqual(await kept(), ['s_silent waits', 's_later waits'])
  assert.deepEqual([cutOffNow(), waitsToGoOn('s_other'), waitsToGoOn('s_later')], [['s_silent', 's_later'].map((sessionId) => ({ sessionId, background: false })), null, 'turn'])
})

test('one not opened as another machine took the name is not asked there after another start of the app', () => {
  const at = join(dir, 'machines-known.json')
  startMachineIdentities(at, () => {}, () => ['s_later'])
  noteMachineIdentity('ssh:s_later', 'two')
  startMachineIdentities(at, () => {})
  const since = Date.now() - 1000
  noteStartedThere('s_later', 0, false)
  assert.equal(turnToGoOn('s_later', false, since), 'never')
  assert.deepEqual(cutOffNow(), [{ sessionId: 's_silent', background: false }])
})

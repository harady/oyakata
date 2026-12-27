import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { codexSandboxBegins, codexSandboxDone, codexSandboxEnded, codexSandboxGone, codexSandboxNeeded, codexSandboxNeeds, codexSandboxNotNeeded, codexSandboxSetUp, onCodexSandboxChange, SETUP_WAIT_MS } from './main/codexSandbox.ts'

console.warn = () => {}
let home = 0
beforeEach(() => {
  for (const id of Object.keys(codexSandboxNeeds())) codexSandboxGone(id)
  home++
})
const at = () => `home-${home}`
const phases = () => Object.fromEntries(Object.entries(codexSandboxNeeds()).map(([id, need]) => [id, need.phase]))

test('one set-up counts for every chat of the same Codex folder', () => {
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxNeeded('b', at(), 1, false)
  codexSandboxNeeded('other', `${at()}-other`, 1, false)
  assert.deepEqual(phases(), { a: 'asks', b: 'asks', other: 'asks' })
  assert.ok(codexSandboxBegins('a', 'elevated'))
  assert.equal(codexSandboxBegins('b', 'elevated'), false, 'one at a time')
  assert.deepEqual(phases(), { a: 'working', b: 'working', other: 'asks' })
  codexSandboxEnded('a', true)
  assert.deepEqual(phases(), { a: 'done', b: 'done', other: 'asks' })
  assert.ok(codexSandboxDone('b'))
  assert.equal(codexSandboxDone('other'), false)
})

test('a failure can be tried again, either way, and each try has its own number', () => {
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxBegins('a', 'elevated')
  const first = codexSandboxNeeds().a!
  codexSandboxEnded('a', false, 'declined')
  assert.deepEqual(codexSandboxNeeds().a, { phase: 'failed', mode: 'elevated', serial: first.serial })
  assert.ok(codexSandboxBegins('a', 'unelevated'))
  const second = codexSandboxNeeds().a!
  assert.equal(second.phase, 'working')
  assert.equal(second.mode, 'unelevated')
  assert.notEqual(second.serial, first.serial)
})

test('without an administrator only where that is allowed, and only for a chat that needs it', () => {
  codexSandboxNeeded('a', at(), 1, true)
  assert.equal(codexSandboxBegins('a', 'unelevated'), false)
  assert.equal(codexSandboxNeeds().a?.onlyAdmin, true)
  assert.ok(codexSandboxBegins('a', 'elevated'))
  assert.equal(codexSandboxBegins('nobody', 'elevated'), false)
})

test('with no answer it counts as failed after a while; one that comes later still counts', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxBegins('a', 'elevated')
  t.mock.timers.tick(SETUP_WAIT_MS - 1)
  assert.deepEqual(phases(), { a: 'working' })
  t.mock.timers.tick(1)
  assert.deepEqual(phases(), { a: 'failed' })
  codexSandboxEnded('a', true)
  assert.deepEqual(phases(), { a: 'done' })
})

test('when the Codex that sets it up ends, the others are told it failed', () => {
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxNeeded('b', at(), 1, false)
  codexSandboxBegins('a', 'elevated')
  codexSandboxGone('a')
  assert.deepEqual(phases(), { b: 'failed' })
  assert.ok(codexSandboxBegins('b', 'elevated'))
})

test('a Codex started after the set-up that lacks it still is offered it anew', () => {
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxBegins('a', 'elevated', 10)
  codexSandboxEnded('a', true, undefined, 20)
  codexSandboxNeeded('b', at(), 15, false)
  assert.ok(codexSandboxDone('b'), 'started before it was done: only to be started again')
  codexSandboxNeeded('b', at(), 21, false)
  assert.equal(codexSandboxNeeds().b?.phase, 'asks')
})

test('a set-up seen by nobody here counts for the chats taken up, until a Codex started since lacks it', () => {
  codexSandboxNeeded('kept', at(), 0, false)
  codexSandboxNeeded('other', `${at()}-other`, 0, false)
  assert.equal(codexSandboxEnded('kept', true), false, 'asked for before the app started again')
  assert.deepEqual(phases(), { kept: 'asks', other: 'asks' })
  codexSandboxSetUp(at(), 50)
  assert.deepEqual(phases(), { kept: 'done', other: 'asks' })
  codexSandboxNeeded('b', at(), 0, false)
  assert.ok(codexSandboxDone('b'), 'taken up after that')
  assert.equal(codexSandboxBegins('b', 'elevated'), false, 'not to be approved again')
  codexSandboxNeeded('b', at(), 60, false)
  assert.deepEqual(phases(), { kept: 'asks', b: 'asks', other: 'asks' })
})

test('the page is told of each change', () => {
  let told = 0
  onCodexSandboxChange(() => told++)
  codexSandboxNeeded('a', at(), 1, false)
  codexSandboxBegins('a', 'elevated')
  codexSandboxEnded('a', true)
  codexSandboxNotNeeded('a')
  assert.equal(told, 4)
  codexSandboxNotNeeded('a')
  assert.equal(told, 4)
  onCodexSandboxChange(() => {})
})

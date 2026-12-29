// Which sessions a page asks to go on as they start (src/renderer/src/terminalGoOn.ts): the main
// process keeps the list of those cut off, and the page has it from its first look.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

/** Those cut off and not asked to go on yet, as the main process has them. */
const cutOff = new Map<string, { background: boolean; host?: true }>()
Object.assign(globalThis, {
  window: { oyakata: { workingAtStart: async () => [...cutOff].map(([sessionId, one]) => ({ sessionId, ...one })) } },
})
loadAsBuilt({ './terminalState': 'export const entries = new Map(), settingsSource = () => undefined' })
const { wasInterrupted, interruptedStill, noteInterrupted } = await import('./renderer/src/terminalGoOn.ts')

test('one cut off is asked as it is started; one that got to work by itself is not, however late it is started again', async () => {
  for (const id of ['resumed', 'given-a-message']) cutOff.set(id, { background: false })
  cutOff.set('left-work', { background: true })
  assert.equal(await wasInterrupted('resumed'), 'app')
  assert.equal(await wasInterrupted('left-work'), 'app-background')
  // Started by a message of the person's: at work, it is none of those cut off any more.
  cutOff.delete('given-a-message')
  assert.equal(await wasInterrupted('given-a-message'), null)
  // Given its turn to be asked, as the main process has it: asked once.
  cutOff.delete('resumed')
  assert.equal(await wasInterrupted('resumed'), null, 'each is asked once')
})

test('one that ended while it waited for its turn is asked as it is started again, and not after its turn', async () => {
  cutOff.set('waits', { background: false, host: true })
  noteInterrupted(['waits'], [])
  assert.equal(await wasInterrupted('waits'), 'host')
  // Its session host stopped again before its turn came: not at work then, no page is told of it.
  assert.equal(await wasInterrupted('waits'), 'host')
  cutOff.delete('waits')
  assert.equal(await wasInterrupted('waits'), null)
})

test('one cut off with its session host in another window is asked in the one it is started in', async () => {
  cutOff.set('elsewhere', { background: false, host: true })
  cutOff.set('its-work-elsewhere', { background: true, host: true })
  assert.equal(await wasInterrupted('elsewhere'), 'host')
  assert.equal(await wasInterrupted('its-work-elsewhere'), 'host-background')
})

test('one whose start came to nothing is asked whatever the list says', async () => {
  interruptedStill('resumed', 'app')
  interruptedStill('resumed-there', 'host')
  assert.equal(await wasInterrupted('resumed'), 'app')
  assert.equal(await wasInterrupted('resumed-there'), 'host')
})

test('one cut off with the session host is asked, unless it got to work since', async () => {
  for (const id of ['with-host', 'written-to']) cutOff.set(id, { background: false, host: true })
  cutOff.set('its-work', { background: true, host: true })
  noteInterrupted(['with-host', 'written-to'], ['its-work'])
  assert.equal(await wasInterrupted('with-host'), 'host')
  assert.equal(await wasInterrupted('its-work'), 'host-background')
  cutOff.delete('written-to')
  assert.equal(await wasInterrupted('written-to'), null)
})

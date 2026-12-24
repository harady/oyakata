// Which sessions a page asks to go on as they start (src/renderer/src/terminalGoOn.ts): the main
// process keeps the list of those cut off, and the page has it from its first look.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

/** Those cut off as the app went away and not asked to go on yet, as the main process has them. */
const cutOff = new Map<string, boolean>()
Object.assign(globalThis, {
  window: { oyakata: { workingAtStart: async () => [...cutOff].map(([sessionId, background]) => ({ sessionId, background })) } },
})
loadAsBuilt({ './terminalState': 'export const entries = new Map(), settingsSource = () => undefined' })
const { wasInterrupted, interruptedStill, noteInterrupted } = await import('./renderer/src/terminalGoOn.ts')

test('one cut off is asked as it is started; one that got to work by itself is not, however late it is started again', async () => {
  for (const id of ['resumed', 'given-a-message']) cutOff.set(id, false)
  cutOff.set('left-work', true)
  assert.equal(await wasInterrupted('resumed'), 'app')
  assert.equal(await wasInterrupted('left-work'), 'app-background')
  // Started by a message of the person's: at work, it is none of those cut off any more.
  cutOff.delete('given-a-message')
  assert.equal(await wasInterrupted('given-a-message'), null)
  assert.equal(await wasInterrupted('resumed'), null, 'each is asked once')
})

test('one whose start came to nothing, or cut off with the session host, is asked whatever the list says', async () => {
  interruptedStill('resumed', 'app')
  noteInterrupted(['with-host'], ['its-work'])
  assert.equal(await wasInterrupted('resumed'), 'app')
  assert.equal(await wasInterrupted('with-host'), 'host')
  assert.equal(await wasInterrupted('its-work'), 'host-background')
})

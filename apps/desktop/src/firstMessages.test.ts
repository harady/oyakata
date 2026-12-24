// What a chat says of a first message that did not go (src/renderer/src/firstMessages.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({})
const { firstMessageNotSent, unsentWords } = await import('./renderer/src/firstMessages.ts')

test('one kept is said to wait, by its reason, and only one that failed to have failed', () => {
  firstMessageNotSent('s', 'First words', 'closed')
  assert.match(unsentWords('s')!, /because Oyakata was closed/)
  firstMessageNotSent('s', 'First words', 'away')
  assert.equal(unsentWords('s'), 'Not sent yet. Send it when you are ready.')
  firstMessageNotSent('s', 'First words')
  assert.equal(unsentWords('s'), undefined)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setChatTerminal, type ChatTerminal } from './renderer/src/chatTerminal.ts'
import { heldOf, holdMessage, keepWhileMoving, releaseHeld } from './renderer/src/heldMessages.ts'

const settled = () => new Promise((done) => setTimeout(done, 0))

/** A session whose chat is not on the page, with the messages it took. */
function hidden(takes: (text: string) => boolean): string[] {
  const taken: string[] = []
  setChatTerminal({
    sendMessage: async (_id: string, text: string) => {
      if (!takes(text)) return false
      taken.push(text)
      return true
    },
  } as unknown as ChatTerminal)
  return taken
}

test('a kept message that is refused stays, with those after it, and goes once the next time', async () => {
  let refused = 'second'
  const taken = hidden((text) => text !== refused)
  for (const text of ['first', 'second', 'third']) holdMessage('a', text, 'claude')
  releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(taken, ['first'])
  assert.deepEqual(heldOf('a').map((m) => m.text), ['second', 'third'])
  refused = ''
  releaseHeld('a', 'waiting')
  await settled()
  releaseHeld('a', 'waiting')
  await settled()
  assert.deepEqual(taken, ['first', 'second', 'third'])
  assert.equal(heldOf('a').length, 0)
})

test('nothing kept is handed over while the session moves to another folder', async () => {
  const taken = hidden(() => true)
  holdMessage('b', 'after the move', 'claude')
  const moved = keepWhileMoving('b')
  releaseHeld('b', 'waiting')
  await settled()
  assert.deepEqual([taken.length, heldOf('b').length], [0, 1])
  moved()
  releaseHeld('b', 'running')
  await settled()
  assert.deepEqual(taken, ['after the move'])
})

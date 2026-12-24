import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setChatTerminal, type ChatTerminal } from './renderer/src/chatTerminal.ts'
import { heldOf, holdMessage, keepWhileMoving, noteQueueState, noteWorking, pauseStopped, queuePause, releaseHeld, sendHeld } from './renderer/src/heldMessages.ts'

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

test('a session stopped with messages kept is not sent them as it starts again, until the person says so', async () => {
  const taken = hidden(() => true)
  holdMessage('s', 'for the turn cut off', 'claude')
  pauseStopped('s')
  // What is still heard of that turn.
  noteQueueState('s', 'pending')
  noteQueueState('s', 'failed')
  releaseHeld('s', 'running')
  releaseHeld('s', 'waiting')
  await settled()
  assert.deepEqual([queuePause('s'), taken.length], ['stopped', 0])
  await sendHeld('s')
  assert.deepEqual(taken, ['for the turn cut off'])
})

test('or once a turn they start has ended', async () => {
  const taken = hidden(() => true)
  holdMessage('t', 'kept', 'claude')
  pauseStopped('t')
  noteWorking('t', true)
  assert.equal(queuePause('t'), null)
  noteWorking('t', false)
  releaseHeld('t', 'waiting')
  await settled()
  assert.deepEqual(taken, ['kept'])
})

test('a session stopped with nothing kept is not paused', () => {
  noteQueueState('u', 'failed')
  pauseStopped('u')
  assert.equal(queuePause('u'), null)
})

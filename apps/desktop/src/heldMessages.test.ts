import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setChatTerminal, type ChatTerminal } from './renderer/src/chatTerminal.ts'
import { heldOf, holdMessage, keepWhileChanging, keepWhileMoving, noteQueueState, noteWorking, pauseStopped, queuePause, releaseHeld, sendHeld, setReleaser } from './renderer/src/heldMessages.ts'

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
    statusOf: () => 'working',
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

test('a visible chat keeps a refused attachment and everything after it until resumed', async () => {
  for (const vendor of ['claude', 'grok', 'antigravity']) {
    const file = { path: 'sample.png', image: true }
    const shown: string[] = []
    const attempted: string[] = []
    let refuse = true
    const taken = hidden((text) => {
      attempted.push(text)
      if (!refuse || text) return true
      if (vendor === 'grok') throw new Error('Disconnected')
      return false
    })
    const off = setReleaser(vendor, (m) => () => void shown.push(m.text || m.attachments![0]!.path))
    holdMessage(vendor, 'first', vendor)
    holdMessage(vendor, '', vendor, [file])
    holdMessage(vendor, 'last', vendor)
    await sendHeld(vendor)
    assert.deepEqual(shown, ['first'])
    assert.deepEqual(heldOf(vendor).map((m) => [m.text, m.attachments]), [['', [file]], ['last', undefined]])
    assert.equal(queuePause(vendor), 'refused')
    // A render checks again even though the status has not changed.
    releaseHeld(vendor, 'waiting')
    await settled()
    assert.deepEqual(attempted, ['first', ''])
    refuse = false
    await sendHeld(vendor)
    assert.deepEqual(taken, ['first', '', 'last'])
    assert.deepEqual(shown, ['first', file.path, 'last'])
    assert.equal(queuePause(vendor), null)
    assert.equal(heldOf(vendor).length, 0)
    off()
  }
})

test('a visible chat notes what its conversation had before a kept message goes, and shows it once taken', async () => {
  const happened: string[] = []
  let refuse = false
  setChatTerminal({
    sendMessage: async (_id: string, text: string) => {
      // The message is in the conversation before the agent says it took it.
      happened.push('in the conversation: ' + text)
      return !refuse
    },
    statusOf: () => 'working',
  } as unknown as ChatTerminal)
  const off = setReleaser('n', (m) => {
    happened.push('noted before: ' + m.text)
    return () => void happened.push('shown: ' + m.text)
  })
  holdMessage('n', 'first', 'claude')
  await sendHeld('n')
  assert.deepEqual(happened, ['noted before: first', 'in the conversation: first', 'shown: first'])
  // One refused is not shown.
  happened.length = 0
  refuse = true
  holdMessage('n', 'second', 'claude')
  await sendHeld('n')
  assert.deepEqual(happened, ['noted before: second', 'in the conversation: second'])
  off()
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

test('messages sent by hand while one is being changed go with the words written there', async () => {
  const taken = hidden(() => true)
  for (const text of ['first', 'second']) holdMessage('w', text, 'claude')
  const open = { id: heldOf('w')[1]!.id, text: 'second, changed', was: 'second' }
  const over = keepWhileChanging('w', () => open)
  releaseHeld('w', 'waiting')
  await settled()
  assert.equal(taken.length, 0, 'the end of the turn waits for the change')
  await sendHeld('w', 1)
  assert.deepEqual(taken, ['first'])
  assert.equal('went' in open, false, 'it did not go yet')
  await sendHeld('w')
  over()
  assert.deepEqual(taken, ['first', 'second, changed'])
  assert.equal('went' in open, true)
})

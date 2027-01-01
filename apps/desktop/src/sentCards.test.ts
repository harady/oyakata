import assert from 'node:assert/strict'
import test from 'node:test'
import { beganAnew, keepSentCards, ofConversation, restoredSentCards } from './renderer/src/sentCards.ts'
import { undelivered, unshownMessages } from '@oyakata/core'

test('a closed tab can distinguish a phone message from the same words recorded earlier', () => {
  const s = store()
  keepSentCards('phone', [{ id: 1, text: 'go on', before: [], sentAt: 500 }], s.read, s.write)
  const cards = restoredSentCards('phone', s.read)
  const old = { kind: 'user' as const, id: 'old', text: 'go on', images: [], at: 400 }
  const next = { ...old, id: 'next', at: 550 }
  assert.equal(undelivered(cards[0]!, [old]), true)
  assert.deepEqual(unshownMessages(cards, [old]), cards)
  assert.equal(undelivered(cards[0]!, [old, next]), false)
  assert.deepEqual(unshownMessages(cards, [old, next]), [])
})

function store() {
  let value: unknown
  return { read: () => value, write: (v: unknown) => { value = v } }
}

test('what a chat shows as waiting comes back after a restart, to be looked for in the conversation', () => {
  const s = store()
  keepSentCards('s_a', [{ id: 4, text: 'then add tests', before: ['u1'], files: 2 }, { id: 5, text: 'and docs', before: [], lost: true }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read), [
    { id: 1, text: 'then add tests', files: 2, before: ['u1'], kept: true },
    { id: 2, text: 'and docs', before: [], kept: true, lost: true },
  ])
  assert.deepEqual(restoredSentCards('s_other', s.read), [])
})

test('one that is delivered, or a session with none left, is forgotten; other sessions keep theirs', () => {
  const s = store()
  keepSentCards('s_a', [{ id: 1, text: 'one', before: [] }], s.read, s.write)
  keepSentCards('s_b', [{ id: 1, text: 'two', before: [] }], s.read, s.write)
  keepSentCards('s_a', [], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read), [])
  assert.equal(restoredSentCards('s_b', s.read)[0]?.text, 'two')
})

test('a compaction under way and empty messages are not kept', () => {
  const s = store()
  keepSentCards('s_a', [{ id: 1, text: '/compact', before: [], begun: true }, { id: 2, text: '   ', before: [] }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read), [])
})

test('what cannot be read is no messages, and the oldest sessions are let go past forty', () => {
  assert.deepEqual(restoredSentCards('s_a', () => 'not an object'), [])
  assert.deepEqual(restoredSentCards('s_a', () => ({ s_a: [{ text: 5 }, null, { text: ' ' }] })), [])
  const s = store()
  for (let i = 0; i < 45; i++) keepSentCards(`s_${i}`, [{ id: 1, text: `m${i}`, before: [] }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_0', s.read), [])
  assert.equal(restoredSentCards('s_44', s.read)[0]?.text, 'm44')
})

test('a message keeps the conversation\'s messages it was sent after, so an earlier one of the same words is not taken for it', () => {
  const s = store()
  keepSentCards('s_a', [{ id: 1, text: 'continue', before: ['u1', 'u2', 'u3'] }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read)[0]?.before, ['u1', 'u2', 'u3'])
  const many = Array.from({ length: 2500 }, (_, i) => `u${i}`)
  keepSentCards('s_b', [{ id: 1, text: 'x', before: many }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_b', s.read)[0]?.before, many.slice(-2000))
})

test('a message too long to keep is not kept, never cut', () => {
  const s = store()
  const long = 'a'.repeat(200_010)
  keepSentCards('s_a', [{ id: 1, text: long, before: [] }, { id: 2, text: 'short', before: [] }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read).map((c) => c.text), ['short'])
  assert.deepEqual(restoredSentCards('s_a', () => ({ s_a: [{ text: long }] })), [])
})

test('the conversation a phone message went into is kept with it, and one kept before that was noted is read as before', () => {
  const s = store()
  keepSentCards('phone', [{ id: 1, text: 'go on', before: [], sentAt: 5, typedAt: 6, conversation: 'c1' }], s.read, s.write)
  assert.equal(restoredSentCards('phone', s.read)[0]?.typedAt, 6)
  assert.equal(restoredSentCards('phone', s.read)[0]?.conversation, 'c1')
  const old = restoredSentCards('phone', () => ({ phone: [{ text: 'kept earlier', before: [], sentAt: 5 }, { text: 'odd', conversation: 7 }] }))
  assert.deepEqual(old.map((c) => c.conversation), [undefined, undefined])
  assert.equal(ofConversation(old, 'c2'), old)
})

test('one sent into a conversation that was begun anew, nothing recorded in it, is looked for in the new one', () => {
  const s = store()
  keepSentCards('s_new', [{ id: 1, text: 'first', before: [], conversation: 'c1' }, { id: 2, text: 'other', before: [], conversation: 'c0' }], s.read, s.write)
  beganAnew('s_new', 'c1', s.read, s.write)
  assert.deepEqual(ofConversation(restoredSentCards('s_new', s.read), 'c2').map((c) => c.text), ['first'])
})

test('files sent with a message come back after a restart, and so does a message of files alone', () => {
  const s = store()
  keepSentCards('s_a', [{ id: 1, text: 'see these', before: [], files: 2, paths: ['/a/note.txt', '/a/dot.png'] }, { id: 2, text: '', before: [], files: 1, paths: ['/a/dot.png'] }], s.read, s.write)
  assert.deepEqual(restoredSentCards('s_a', s.read), [
    { id: 1, text: 'see these', files: 2, paths: ['/a/note.txt', '/a/dot.png'], before: [], kept: true },
    { id: 2, text: '', files: 1, paths: ['/a/dot.png'], before: [], kept: true },
  ])
  // As a version that did not keep the paths wrote it.
  assert.deepEqual(restoredSentCards('s_a', () => ({ s_a: [{ text: 'see these', before: [], files: 2 }] })), [{ id: 1, text: 'see these', files: 2, before: [], kept: true }])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionMarks, noteCleared, noteStartedByAgent, notePersonSpoke, noteState, personSpokeAt, startAttention } from './main/attention.ts'

test('a removed session put back with Undo keeps its marks', () => {
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  const kept = { id: 'kept', vendor: 'claude' }
  const back = { id: 'back', vendor: 'claude', unread: true, personReply: true, yourTurnAt: 5000, lastActiveAt: 4000, askedByAgent: true, personAt: 1000 }
  noteState({ sessions: [kept, back] })
  const before = attentionMarks()
  assert.deepEqual(before.unread, ['back'])
  noteState({ sessions: [kept] })
  assert.deepEqual(attentionMarks().unread, [])
  noteState({ sessions: [kept, back] })
  assert.deepEqual(attentionMarks(), before)
})

test('undoing an archive keeps an unread mark with no recipient out of the personal replies', () => {
  const unread = { id: 'unknown', vendor: 'claude', unread: true }
  noteState({ sessions: [{ ...unread, archived: true }] })
  noteState({ sessions: [unread] })
  assert.deepEqual(attentionMarks().unread, [unread.id])
  assert.deepEqual(attentionMarks().personReplies, [])
  assert.deepEqual(attentionMarks().forAgent, [])
})

test('a conversation from before this was kept counts as one a person just typed in, open or not', () => {
  const before = Date.now()
  noteState({ sessions: [{ id: 'open', vendor: 'claude', vendorSessionId: 'c1' }, { id: 'shut', vendor: 'claude', vendorSessionId: 'c2', archived: true }] })
  for (const id of ['open', 'shut']) assert.ok(personSpokeAt(id)! >= before, id)
  assert.equal(attentionMarks().personIn?.shut, 'c2')
})

test('only a clear leaves a conversation with no person’s words, and what was typed since stands', () => {
  const at = (conversation: string) => noteState({ sessions: [{ id: 'one', vendor: 'claude', vendorSessionId: conversation, personAt: 5, personIn: 'first' }] })
  at('first')
  assert.equal(personSpokeAt('one'), 5)
  noteCleared('one', Date.now(), 'first')
  at('first')
  at('second')
  assert.equal(personSpokeAt('one'), 0)
  // Another conversation the session takes up without a clear is one seen for the first time.
  at('third')
  assert.notEqual(personSpokeAt('one'), 0)
  const typedAt = Date.now()
  notePersonSpoke('one')
  noteCleared('one', typedAt, 'third')
  at('fourth')
  assert.ok(personSpokeAt('one')! >= typedAt)
})

test('one an agent started holds no person’s words until a person types there', () => {
  noteState({ sessions: [{ id: 'started', vendor: 'claude', vendorSessionId: 's1' }, { id: 'typed', vendor: 'claude', vendorSessionId: 's2' }] })
  notePersonSpoke('typed')
  noteStartedByAgent('started')
  noteStartedByAgent('typed')
  assert.equal(personSpokeAt('started'), 0)
  assert.notEqual(personSpokeAt('typed'), 0)
})

test('a new conversation heard of before the clear is said done holds no person’s words', () => {
  const at = (conversation: string) => noteState({ sessions: [{ id: 'codex', vendor: 'codex', vendorSessionId: conversation, personAt: 0, personIn: 'first' }] })
  at('first')
  const typedAt = Date.now()
  at('second')
  noteCleared('codex', typedAt, 'first')
  at('second')
  assert.equal(personSpokeAt('codex'), 0)
})

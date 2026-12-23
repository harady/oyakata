import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionMarks, noteState, startAttention } from './main/attention.ts'

test('a removed session put back with Undo keeps its marks', () => {
  startAttention({ looking: () => false, notify: () => {}, sound: () => {}, changed: () => {}, language: () => 'en' })
  const kept = { id: 'kept', vendor: 'claude' }
  const back = { id: 'back', vendor: 'claude', unread: true, personReply: true, yourTurnAt: 5000, lastActiveAt: 4000, askedByAgent: true }
  noteState({ sessions: [kept, back] })
  const before = attentionMarks()
  assert.deepEqual(before.unread, ['back'])
  noteState({ sessions: [kept] })
  assert.deepEqual(attentionMarks().unread, [])
  noteState({ sessions: [kept, back] })
  assert.deepEqual(attentionMarks(), before)
})

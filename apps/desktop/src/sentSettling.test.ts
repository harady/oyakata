import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem, SentMessage } from '@oyakata/core'
import { UNSURE_MS, connectionEnded, markPassed, nextDue, settleDue } from './renderer/src/sentSettling.ts'

const said = (id: string, text: string) => ({ kind: 'user', id, text }) as ChatItem
const m = (id: number, text: string, more: Partial<SentMessage> = {}): SentMessage => ({ id, text, before: [], ...more })

test('a message is due by its own clock, whatever is sent after it', () => {
  const held = m(1, 'held up', { unsure: 1000 })
  assert.equal(nextDue([held], true), 1000 + UNSURE_MS)
  assert.equal(nextDue([held, m(2, 'next'), m(3, 'another', { unsure: 50_000 })], true), 1000 + UNSURE_MS)
  const after = settleDue([held, m(2, 'next')], [], true, 1000 + UNSURE_MS)
  assert.deepEqual(after.map((x) => !!x.lost), [true, false])
})

test('while the agent works it is not due: it may be waiting to be read', () => {
  const held = m(1, 'held up', { unsure: 1000 })
  assert.equal(nextDue([held], false), null)
  assert.equal(settleDue([held], [], false, 1_000_000)[0]!.lost, undefined)
})

test('one passed by a later message is due though the agent works, but not sooner', () => {
  const sent = [m(1, 'held up', { unsure: 1000 }), m(2, 'next'), m(3, 'last')]
  const items = [said('a', 'next')]
  const left = markPassed(sent, [sent[0]!, sent[2]!], items, 5000)
  assert.deepEqual(left.map((x) => !!x.passed), [true, false])
  assert.equal(nextDue(left, false), 1000 + UNSURE_MS)
  assert.equal(settleDue(left, items, false, UNSURE_MS)[0]!.lost, undefined)
  assert.equal(settleDue(left, items, false, 1000 + UNSURE_MS)[0]!.lost, true)
})

test('a passed message not said to be unknown yet is given the whole time', () => {
  const sent = [m(1, 'held up'), m(2, 'next')]
  assert.equal(nextDue(markPassed(sent, [sent[0]!], [said('a', 'next')], 5000), false), 5000 + UNSURE_MS)
})

test('one whose connection ended is due at once when the agent is idle, also after connecting again', () => {
  const ended = connectionEnded([m(1, 'held up', { unsure: 1000 }), m(2, 'lost before', { lost: true })])
  assert.deepEqual(ended.map((x) => !!x.gone), [true, false])
  assert.equal(nextDue(ended, true), 0)
  assert.equal(nextDue(ended, false), null)
  assert.equal(connectionEnded(ended), ended)
})

test('one the conversation has goes, and is not offered again', () => {
  assert.deepEqual(settleDue(connectionEnded([m(1, 'held up')]), [said('a', 'held up')], true, 1), [])
})

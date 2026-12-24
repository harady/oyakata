import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMobileConversation, parseMobileHistoryAsk, PHONE_HISTORY_MAX } from './index.ts'

const ID = '11111111-1111-4111-8111-111111111111'

test('what a phone asks of the history is taken as it may be asked, and nothing else', () => {
  assert.deepEqual(parseMobileHistoryAsk({ word: ' price ', limit: 32, text: true, agents: 'yes' }), { word: 'price', limit: 32, text: true })
  assert.equal(parseMobileHistoryAsk({ word: '', limit: 1e6 })?.limit, PHONE_HISTORY_MAX)
  for (const bad of [null, {}, { word: 1, limit: 3 }, { word: 'x'.repeat(201), limit: 3 }, { word: '', limit: 0 }, { word: '', limit: 1.5 }]) assert.equal(parseMobileHistoryAsk(bad), null)
})

test('a conversation is named by its agent and ID, never by a path', () => {
  assert.deepEqual(parseMobileConversation({ vendor: 'claude', id: ID, file: '/etc/passwd' }), { vendor: 'claude', id: ID })
  for (const bad of [null, { vendor: 'claude', id: '../../x' }, { vendor: 'shell', id: ID }, { vendor: 'claude' }]) assert.equal(parseMobileConversation(bad), null)
})

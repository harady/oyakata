// The chat's drafts kept in the page (src/renderer/src/chatDraft.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'

const kept = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
})
const { isItemReply, quoteItemQuestion, draftCaret, draftReply, draftText, forgetChatDrafts, saveDraftReply, saveDraftText, setDraftCaret } = await import('./renderer/src/chatDraft.ts')

test('drafts let go leave nothing behind', () => {
  saveDraftText('one', 'half a message')
  saveDraftText('two', 'another')
  saveDraftReply('one', 'the words replied to')
  setDraftCaret('one', 4)
  assert.equal(draftText('one'), 'half a message')
  assert.equal(draftReply('one'), 'the words replied to')
  forgetChatDrafts()
  assert.deepEqual([...kept], [])
  assert.deepEqual([draftText('one'), draftText('two'), draftReply('one'), draftCaret('one')], ['', '', '', undefined])
})

test('an item’s question is quoted beside what is written, and never over another reply', () => {
  saveDraftText('three', 'half a message')
  quoteItemQuestion('three', '#1 A\nWhich?', false)
  assert.deepEqual([draftText('three'), draftReply('three'), isItemReply('three', draftReply('three'))], ['half a message', '#1 A\nWhich?', true])
  quoteItemQuestion('three', '#2 B\nNow?', false)
  assert.equal(draftReply('three'), '#1 A\nWhich?')
  saveDraftReply('three', 'words replied to')
  assert.equal(isItemReply('three', draftReply('three')), false)
  quoteItemQuestion('three', '#2 B\nNow?', false)
  assert.equal(draftReply('three'), 'words replied to')
  forgetChatDrafts()
  assert.deepEqual([...kept], [])
})

test('a question quoted with nothing written under it gives way to another', () => {
  quoteItemQuestion('four', '#1 A\nWhich?', false)
  quoteItemQuestion('four', '#2 B\nNow?', false)
  assert.deepEqual([draftReply('four'), isItemReply('four', draftReply('four'))], ['#2 B\nNow?', true])
  quoteItemQuestion('four', '#1 A\nWhich?', true)
  assert.equal(draftReply('four'), '#2 B\nNow?')
  forgetChatDrafts()
})

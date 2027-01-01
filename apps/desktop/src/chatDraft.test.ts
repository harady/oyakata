// The chat's drafts kept in the page (src/renderer/src/chatDraft.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'

const kept = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
})
const { draftEmptiedElsewhere, isItemReply, quoteItemQuestion, draftCaret, draftReply, draftText, forgetChatDrafts, saveDraftReply, saveDraftText, sentEdits, setDraftCaret } = await import('./renderer/src/chatDraft.ts')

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

test('an edit of a sent message is given back to that message only', () => {
  const here = sentEdits('five', 'conversation')
  here.set('m1', 'what it said', 'rewritten')
  assert.equal(sentEdits('five', 'conversation').get('m1', 'what it said'), 'rewritten')
  assert.deepEqual([
    here.get('m2', 'what it said'),
    here.get('m1', 'something else'),
    sentEdits('five', 'another').get('m1', 'what it said'),
    sentEdits('six', 'conversation').get('m1', 'what it said'),
  ], [undefined, undefined, undefined, undefined])
  here.delete('m1')
  assert.equal(here.get('m1', 'what it said'), undefined)
  for (let i = 0; i < 25; i++) here.set(`n${i}`, 'said', 'rewritten')
  assert.deepEqual([here.get('n4', 'said'), here.get('n5', 'said'), here.get('n24', 'said')], [undefined, 'rewritten', 'rewritten'])
  forgetChatDrafts()
  assert.deepEqual([...kept], [])
})

test('an edit is let go by the one whose words are kept, not over another window’s', () => {
  const here = sentEdits('five', 'conversation')
  here.set('m1', 'said', 'written in another window')
  here.delete('m1', 'written here')
  assert.equal(here.get('m1', 'said'), 'written in another window')
  here.delete('m1', 'written in another window')
  assert.equal(here.get('m1', 'said'), undefined)
  forgetChatDrafts()
})

test('another window emptying a chat\'s draft is told apart from its other changes', () => {
  const change = (was: Record<string, string>, now: Record<string, string>, key = 'oyakata.chatDrafts') => ({ key, oldValue: JSON.stringify(was), newValue: JSON.stringify(now) })
  assert.equal(draftEmptiedElsewhere(change({ a: 'x', b: 'kept' }, { b: 'kept' }), 'a'), 'x')
  assert.equal(draftEmptiedElsewhere(change({ a: 'x' }, { a: '   ' }), 'a'), 'x')
  assert.equal(draftEmptiedElsewhere(change({ a: 'x' }, { a: 'xy' }), 'a'), null)
  assert.equal(draftEmptiedElsewhere(change({ b: 'x' }, {}), 'a'), null)
  assert.equal(draftEmptiedElsewhere(change({ a: 'x' }, {}, 'oyakata.other'), 'a'), null)
  assert.equal(draftEmptiedElsewhere({ key: 'oyakata.chatDrafts', oldValue: '{', newValue: null }, 'a'), null)
})

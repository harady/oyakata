import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownMessage, railItem, railLength, railMarks, railReader } from './shared/messageRail.ts'

test('a message the person wrote is kept in one line', () => {
  assert.equal(ownMessage('Fix the\n\nsettings page'), 'Fix the settings page')
  assert.equal(ownMessage('x'.repeat(500))!.length, 160)
})

test('what another session or the app sent is not theirs', () => {
  assert.equal(ownMessage('[Oyakata: a message from the session "docs" (Claude), another agent, not the person you work for.]\nhi'), null)
  assert.equal(ownMessage('/rename docs review'), null)
})

test('all messages get a mark while they fit, else some from the first to the last with the one read', () => {
  assert.deepEqual(railMarks(4, 30, 1), [0, 1, 2, 3])
  const marks = railMarks(500, 40, 137)
  assert.equal(marks.length, 30)
  assert.equal(marks[0], 0)
  assert.equal(marks.at(-1), 499)
  assert.ok(marks.includes(137))
  assert.deepEqual(marks, [...marks].sort((a, b) => a - b))
  assert.equal(new Set(marks).size, marks.length)
  assert.equal(railMarks(500, 3, 0).length, 3)
})

test('a growing conversation does not make the unread list again, nor look at a message twice', () => {
  const outline = { size: 30, at: [0, 10, 20], askHead: ['one', 'two', 'three'], ask: [], askBreaks: [], pictures: [], steps: [], reply: [], replyBreaks: [], replyAt: [] }
  let looked = 0
  const asked = { kind: 'user' as const, id: 'u', images: [], get text() { looked++; return 'four' } }
  const read = railReader()
  const before = read([asked], outline, 20, null)
  const after = read([asked, { kind: 'text', id: 'a', text: 'Done.' }], outline, 20, null)
  assert.deepEqual(Array.from({ length: railLength(after) }, (_, i) => [railItem(after, i).text, railItem(after, i).reply]), [['one', undefined], ['two', undefined], ['four', 'Done.']])
  // The same ones, not made again.
  assert.equal(after.earlier, before.earlier)
  assert.equal(looked, 1)
  // More of the file read: made again.
  assert.equal(railLength(read([asked], outline, 10, null)), 2)
})

test('a block that changes is read again, with the message it answers', () => {
  const said = (id: string, text: string) => ({ kind: 'user' as const, id, text, images: [] })
  const reply = (text: string) => ({ kind: 'text' as const, id: text, text })
  const read = railReader()
  const first = said('1', 'one')
  const second = said('2', 'two')
  assert.equal(read([first, reply('a')], undefined, 0, null).loaded[0]!.reply, 'a')
  assert.deepEqual(read([first, reply('b'), second], undefined, 0, null).loaded.map((i) => [i.text, i.reply, i.index]), [['one', 'b', 0], ['two', undefined, 2]])
  assert.deepEqual(read([second, reply('c')], undefined, 0, null).loaded.map((i) => [i.text, i.reply, i.index]), [['two', 'c', 0]])
  assert.deepEqual(read([], undefined, 0, null).loaded, [])
})

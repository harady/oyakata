import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownMessage, railItem, railLength, railMarks, railReader, railRows, railStill } from './shared/messageRail.ts'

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
  assert.equal(railItem(after, 2).text, 'four')
  assert.deepEqual(railRows(after, [asked, { kind: 'text', id: 'a', text: 'Done.' }]).map((row) => [row.text, row.reply]), [['one', undefined], ['two', undefined], ['four', 'Done.']])
  // The outline is gone through once.
  assert.equal(after.own, before.own)
  assert.equal(looked, 1)
  // More of the file read: made again.
  assert.equal(railLength(read([asked], outline, 10, null)), 2)
})

test('a block that changes is read again, and an answer is the last before the next message', () => {
  const said = (id: string, text: string) => ({ kind: 'user' as const, id, text, images: [] })
  const reply = (text: string) => ({ kind: 'text' as const, id: text, text })
  const read = railReader()
  const first = said('1', 'one')
  const second = said('2', 'two')
  const rows = (blocks: Parameters<typeof read>[0]) => railRows(read(blocks, undefined, 0, null), blocks).map((i) => [i.text, i.reply, i.index])
  assert.deepEqual(rows([first, reply('a')]), [['one', 'a', 0]])
  assert.deepEqual(rows([first, reply('a'), reply('b'), second]), [['one', 'b', 0], ['two', undefined, 3]])
  assert.deepEqual(rows([first, reply('b'), said('m', '/rename x'), reply('z')]), [['one', 'b', 0]])
  assert.deepEqual(rows([second, reply('c')]), [['two', 'c', 0]])
  assert.deepEqual(read([], undefined, 0, null).loaded, [])
})

test('the marks are made again whenever the person\'s messages may have moved, and only then', () => {
  const user = (id: string) => ({ kind: 'user' as const, id, text: id, images: [] })
  const text = (id: string, said = id) => ({ kind: 'text' as const, id, text: said })
  const outline = { size: 0, at: [], askHead: [], ask: [], askBreaks: [], pictures: [], steps: [], reply: [], replyBreaks: [], replyAt: [] }
  const blocks = [user('u1'), text('t1'), user('u2'), text('t2')] as never[]
  const was = { blocks, outline, before: 0, after: null }
  const now = (change: Partial<typeof was>) => ({ ...was, ...change })
  // A reply going on, or more of it: the same.
  assert.equal(railStill(was, now({ blocks: [...blocks.slice(0, 3), text('t2', 'longer')] as never[] })), true)
  assert.equal(railStill(was, now({ blocks: [...blocks, text('t3')] as never[] })), true)
  // A message of theirs added, changed or gone; another conversation; more read; another outline.
  assert.equal(railStill(was, now({ blocks: [...blocks, user('u3')] as never[] })), false)
  assert.equal(railStill(was, now({ blocks: [blocks[0], blocks[1], user('u2'), blocks[3]] as never[] })), false)
  assert.equal(railStill(was, now({ blocks: blocks.slice(0, 3) })), false)
  assert.equal(railStill(was, now({ blocks: [user('v1'), text('w1'), user('v2'), text('w2')] as never[] })), false)
  assert.equal(railStill(was, now({ blocks: [text('x'), ...blocks.slice(1)] as never[] })), false)
  assert.equal(railStill(was, now({ before: 10 })), false)
  assert.equal(railStill(was, now({ after: 99 })), false)
  assert.equal(railStill(was, now({ outline: { ...outline } })), false)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { itemAnswerMessage } from '@oyakata/core'
import { ownMessage, ownWords, railItem, railLength, railMarks, railPlaceAt, railReader, railRows, wheelSteps } from './shared/messageRail.ts'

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
  const outline = { size: 30, at: [0, 10, 20], ownTurns: [0, 1, 2], ownHeads: 'one\ntwo\nthree', ask: [], askBreaks: [], pictures: [], steps: [], reply: [], replyBreaks: [], replyAt: [] }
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

test('while only replies grow, the list given back is the one given before', () => {
  const said = (id: string, text: string) => ({ kind: 'user' as const, id, text, images: [] })
  const reply = (id: string, text: string) => ({ kind: 'text' as const, id, text })
  const read = railReader()
  const earlier = [said('1', 'one'), reply('a', 'Done.'), said('2', 'two')]
  let lines = ''
  let made = 0
  let list = read([...earlier, said('3', 'three')], undefined, 0, null)
  // The turn going on is made anew with each line: its message too, the same in all but the object.
  for (let line = 0; line < 50; line++) {
    lines += `Line ${line}. `
    const next = read([...earlier, said('3', 'three'), reply('b', lines)], undefined, 0, null)
    if (next !== list) made++
    list = next
  }
  assert.equal(made, 0, 'the list is not made again as a reply grows')
  assert.equal(railLength(list), 3)
  // A message of the person's: made again, once.
  const after = read([...earlier, said('3', 'three'), reply('b', lines), said('4', 'four')], undefined, 0, null)
  assert.notEqual(after, list)
  assert.equal(railItem(after, 3).text, 'four')
  assert.equal(read([...earlier, said('3', 'three'), reply('b', lines), said('4', 'four')], undefined, 0, null), after)
})

test('an answer given in Your turn is listed by what was answered', () => {
  assert.equal(ownMessage(itemAnswerMessage({ n: 4, title: 'Pick a colour' }, 'Which one?', 'The blue one')), 'The blue one')
})

test('a picture sent by its path is not among the words, and alone it is listed as a picture is', () => {
  assert.equal(ownMessage('C:\\chat images\\a.png\n`/home/dev/b.jpg`\nMake it\nbrighter'), 'Make it brighter')
  assert.equal(ownMessage('`C:\\chat\\a.png`'), '')
  assert.equal(ownMessage(''), '')
  assert.deepEqual(ownWords(ownMessage('C:\\chat\\a.png\n> Run it.\n\nWhy?')!), { said: 'Why?', quote: 'Run it.' })
  assert.equal(ownMessage('Compare with C:\\chat\\a.png'), 'Compare with C:\\chat\\a.png')
})

test('the pointer on the marks points at one mark at a time, the whole of each', () => {
  // 5 marks of 9 px and 2 px above: the first mark's middle is at 6.5, the last one's at 42.5.
  assert.equal(railPlaceAt(6.5, 5, 2), 0)
  assert.equal(railPlaceAt(42.5, 5, 2), 4)
  assert.equal(railPlaceAt(24.5, 5, 2), 2)
  // Along one mark, the same one.
  assert.equal(railPlaceAt(20.5, 5, 2), 2)
  assert.equal(railPlaceAt(28.5, 5, 2), 2)
  assert.equal(railPlaceAt(-10, 5, 2), 0)
  assert.equal(railPlaceAt(500, 5, 2), 4)
})

test('a notch of the wheel steps one message', () => {
  assert.equal(wheelSteps({ deltaMode: 0, deltaY: 100, wheelDeltaY: -120 }, 5), 1)
  assert.equal(wheelSteps({ deltaMode: 0, deltaY: -200, wheelDeltaY: 240 }, 5), -2)
  assert.equal(wheelSteps({ deltaMode: 1, deltaY: 3 }, 5), 1)
  assert.equal(wheelSteps({ deltaMode: 2, deltaY: -1 }, 5), -5)
  // A touchpad's small moves add up.
  assert.equal(wheelSteps({ deltaMode: 0, deltaY: 12, wheelDeltaY: -15 }, 5), 0.12)
})

test('a message that quotes is listed by its own words, and keeps the quote for the filter', () => {
  const kept = ownMessage('> Run the tests first.\n> Then the build.\n\nWhy the tests?')!
  assert.deepEqual(ownWords(kept), { said: 'Why the tests?', quote: 'Run the tests first. Then the build.' })
  // Only a quote: listed as it is.
  assert.deepEqual(ownWords(ownMessage('> only a quote')!), { said: '> only a quote', quote: '' })
  assert.deepEqual(ownWords(ownMessage('no quote at all')!), { said: 'no quote at all', quote: '' })
})

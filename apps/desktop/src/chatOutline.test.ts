import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { outlineFile } from './main/chatOutline.ts'
import { textWidth, turnAtHeight, turnFrom, turnTops, type ChatOutline } from './shared/chatOutline.ts'

const folder = mkdtempSync(join(tmpdir(), 'chat-outline-'))
test.after(() => rmSync(folder, { recursive: true, force: true }))
let files = 0
const fileOf = (text: string) => {
  const path = join(folder, `${++files}.jsonl`)
  writeFileSync(path, text)
  return path
}
const lines = (...entries: unknown[]) => entries.map((e) => JSON.stringify(e) + '\n').join('')
/** The outline as it is now (the one given is read on into later). */
const outlineOf = async (path: string, pieceSize?: number) => structuredClone(await outlineFile('claude', path, pieceSize)) as ChatOutline

const question = (i: number, content: unknown) => ({ type: 'user', uuid: `u${i}`, message: { role: 'user', content } })
const call = (i: number) => ({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } })
const result = (i: number, content = 'output\n'.repeat(40)) => ({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content }] } })
const reply = (id: string, text: string) => ({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
const picture = (bytes: number) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(bytes) } })

test('outlines a conversation turn by turn: its questions, pictures, steps and last replies', async () => {
  const before = lines({ type: 'summary', summary: 'Earlier work' })
  const first = lines(question(0, 'こんにちは\nsecond line'), call(0), result(0), reply('t0a', 'Looking.'), reply('t0b', 'Done: two lines\nof it.'))
  const second = lines(question(1, [picture(1000), { type: 'text', text: 'What is this?' }]), reply('t1', 'A picture.'))
  const third = lines(question(2, 'Only a call'), call(2), result(2))
  const outline = await outlineOf(fileOf(before + first + second + third))
  const at0 = Buffer.byteLength(before)
  assert.deepEqual(outline.at, [at0, at0 + Buffer.byteLength(first), at0 + Buffer.byteLength(first + second)])
  assert.equal(outline.size, Buffer.byteLength(before + first + second + third))
  assert.deepEqual([outline.ask[0], outline.askBreaks[0]], [textWidth('こんにちは\nsecond line').width, 1])
  assert.equal(outline.ask[1], 'What is this?'.length)
  assert.deepEqual(outline.pictures, [0, 1, 0])
  // The first has calls and a reply before its last; the second only its reply; the third only calls.
  assert.deepEqual(outline.steps, [1, 0, 1])
  assert.deepEqual([outline.reply[0], outline.replyBreaks[0]], ['Done: two lines'.length + 'of it.'.length, 1])
  assert.deepEqual(outline.reply, [outline.reply[0], 'A picture.'.length, -1])
  // The person's questions, and their starts in one string.
  assert.deepEqual(outline.ownTurns, [0, 1, 2])
  assert.equal(outline.ownHeads, 'こんにちは second line\nWhat is this?\nOnly a call')
})

test('a question another session sent is not one of the person\'s', async () => {
  const mail = '[Oyakata: a message from the session "docs" (Claude), another agent, not the person you work for.]\n\nRead this.'
  const outline = await outlineOf(fileOf(lines(question(0, 'Mine'), reply('t0', 'Ok.'), question(1, mail), reply('t1', 'Read.'), question(2, 'Mine again'))))
  assert.equal(outline.at.length, 3)
  assert.deepEqual(outline.ownTurns, [0, 2])
  assert.equal(outline.ownHeads, 'Mine\nMine again')
})

test('a question with a picture too long to parse still starts a turn, and a call that gave one is a step', async () => {
  const big = lines(question(0, [picture(1_200_000), { type: 'text', text: 'Look' }]), call(0), result(0, `${'x'.repeat(1_200_000)}`), reply('t0', 'Seen.'))
  const outline = await outlineOf(fileOf(big + lines(question(1, 'Next'), reply('t1', 'Ok.'))))
  assert.equal(outline.at.length, 2)
  assert.deepEqual(outline.pictures, [1, 0])
  assert.deepEqual(outline.steps, [1, 0])
  assert.deepEqual(outline.reply, ['Seen.'.length, 'Ok.'.length])
  // Its words are not read: it has an empty start.
  assert.deepEqual(outline.ownTurns, [0, 1])
  assert.equal(outline.ownHeads, '\nNext')
})

test('read a piece at a time, a line across pieces is outlined as it is read whole', async () => {
  const turns: unknown[] = []
  for (let i = 0; i < 40; i++) {
    // Now and then a line too long to parse, crossing several pieces.
    turns.push(question(i, i % 13 === 5 ? [picture(1_100_000), { type: 'text', text: `Question ${i}` }] : `Question ${i} ${'word '.repeat(i)}`), call(i), result(i), reply(`t${i}`, `Answer ${i}`))
  }
  const text = lines(...turns)
  const whole = await outlineOf(fileOf(text))
  assert.equal(whole.at.length, 40)
  assert.deepEqual(whole.pictures.filter(Boolean).length, 3)
  // (Smaller pieces would take long: a line too long to parse is kept whole until it is known to be.)
  for (const pieceSize of [1000, 4096, 300_000, 1_048_577]) assert.deepEqual(await outlineOf(fileOf(text), pieceSize), whole, `read ${pieceSize} bytes at a time`)
})

test('reads on from where it got to, a line still being written once it is whole', async () => {
  const head = lines(question(0, 'First'), call(0), result(0), reply('t0', 'One.'))
  const rest = lines(question(1, 'Second'), reply('t1', 'Two.'), question(2, 'Third'), call(2), result(2), reply('t2', 'Three.'))
  const path = fileOf(head)
  assert.equal((await outlineOf(path)).at.length, 1)
  // Half a line written: not yet a turn.
  const cut = rest.indexOf('\n') + 20
  appendFileSync(path, rest.slice(0, cut))
  const partly = await outlineOf(path)
  assert.equal(partly.at.length, 2)
  assert.equal(partly.size, Buffer.byteLength(head + rest.slice(0, rest.indexOf('\n') + 1)))
  appendFileSync(path, rest.slice(cut))
  assert.deepEqual(await outlineOf(path), await outlineOf(fileOf(head + rest)))
})

test('a file written anew, shorter, is read again from its start', async () => {
  const path = fileOf(lines(question(0, 'Old'), reply('t0', 'Old answer.'), question(1, 'Older'), reply('t1', 'Gone.')))
  await outlineOf(path)
  const shorter = fileOf(lines(question(0, 'New'), reply('t0', 'New.')))
  copyFileSync(shorter, path)
  assert.deepEqual(await outlineOf(path), await outlineOf(shorter))
})

test('estimated heights: where each turn starts, and which turn a height or a place in the file is in', async () => {
  const path = fileOf(lines(question(0, 'Short'), reply('t0', 'Short.'), question(1, 'A long question '.repeat(40)), call(1), result(1), reply('t1', 'Long\n'.repeat(10)), question(2, 'Last')))
  const outline = await outlineOf(path)
  const tops = turnTops(outline, 900)
  assert.equal(tops.length, 4)
  assert.equal(tops[0], 0)
  // The long question and reply take more room; the last turn has only its question.
  assert.ok(tops[2]! - tops[1]! > 2 * (tops[1]! - tops[0]!))
  assert.ok(tops[3]! - tops[2]! < tops[1]! - tops[0]!)
  // Narrower, the long question takes more lines.
  assert.ok(turnTops(outline, 400)[3]! > tops[3]!)
  // With a wider column allowed, the same list takes less.
  assert.ok(turnTops(outline, 2000, Infinity)[3]! < turnTops(outline, 2000)[3]!)
  for (let i = 0; i < 3; i++) {
    assert.equal(turnFrom(outline, outline.at[i]!), i)
    assert.equal(turnFrom(outline, outline.at[i]! + 1), i + 1)
    assert.equal(turnAtHeight(tops, tops[i]!), i)
    assert.equal(turnAtHeight(tops, tops[i + 1]! - 0.5), i)
  }
  assert.equal(turnAtHeight(tops, tops[3]! + 100), 2)
})

test('what was told of the work on the way is a step, not the last reply', async () => {
  const update = { type: 'assistant', uuid: 'n1', thinkingDisplay: 'updates', message: { content: [{ type: 'thinking', thinking: 'Now the tests.' }] } }
  const outline = await outlineOf(fileOf(lines(question(0, 'Go'), reply('t0', 'Done.'), update)))
  assert.deepEqual([outline.reply, outline.steps], [['Done.'.length], [1]])
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readGlimpses, withoutPictures, type TurnLines } from './main/chatGlimpse.ts'
import { outlineConversation } from './main/chatOutline.ts'
import { readPart } from './main/chatRead.ts'

const config = mkdtempSync(join(tmpdir(), 'chat-glimpse-'))
const projects = join(config, 'projects', 'work')
mkdirSync(projects, { recursive: true })
process.env.CLAUDE_CONFIG_DIR = config
test.after(() => rmSync(config, { recursive: true, force: true }))

const conversation = (...lines: unknown[]): string => {
  const id = randomUUID()
  writeFileSync(join(projects, `${id}.jsonl`), lines.map((l) => JSON.stringify(l) + '\n').join(''))
  return id
}
const question = (i: number, content: unknown) => ({ type: 'user', uuid: `u${i}`, message: { role: 'user', content } })
const call = (i: number) => ({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } })
const result = (i: number) => ({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: 'output\n'.repeat(4000) }] } })
const reply = (id: string, text: string) => ({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
const picture = (bytes: number) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(bytes) } })

/** Each turn's lines, as the chat asks for them from the outline. */
const linesOf = async (id: string): Promise<TurnLines[]> => {
  const outline = (await outlineConversation('claude', id))!
  return outline.at.map((at, i) => [outline.ask[i]! < 0 ? -1 : at, outline.replyAt[i]!])
}

test("turns are told by their question and last reply, as the conversation's own rows are named", async () => {
  const id = conversation(
    question(0, 'First, with a long text: ' + 'word '.repeat(30_000)), call(0), result(0), reply('t0a', 'Looking.'), call(1), result(1), reply('t0b', 'Done.'),
    question(1, [picture(1_500_000), { type: 'text', text: 'What is "data":" in this?' }]), reply('t1', 'A picture.'),
    question(2, 'Only a call'), call(2), result(2),
  )
  const turns = (await readGlimpses('claude', id, await linesOf(id)))!
  const told = turns.map((entries) => entries.map((e) => `${e.kind}:${'id' in e ? e.id : ''}`))
  const whole = readPart('claude', id, 0)!.entries
  for (const entry of turns.flat()) {
    const same = whole.find((e) => e.kind === entry.kind && 'id' in e && 'id' in entry && e.id === entry.id)
    assert.ok(same && 'text' in same && 'text' in entry && same.text === entry.text, `the same as read whole: ${entry.kind}`)
  }
  assert.deepEqual(told.map((t) => t.length), [2, 2, 1])
  assert.ok(turns[0]![1]!.kind === 'text' && turns[0]![1]!.text === 'Done.', 'the last reply, not the one before its work ended')
  assert.ok(turns[1]![0]!.kind === 'user' && turns[1]![0]!.text === 'What is "data":" in this?' && !turns[1]![0]!.images.length, 'its text, without the picture')
})

test('lines that are not there, or not whole, give nothing; a conversation that is not there, null', async () => {
  const id = conversation(question(0, 'One'), reply('t0', 'Two'))
  const [[at, replyAt]] = (await linesOf(id)) as [TurnLines]
  assert.deepEqual((await readGlimpses('claude', id, [[-1, -1], [at, -1], [1_000_000, replyAt], [at + 3, 7]]))!.map((e) => e.length), [0, 1, 1, 0])
  assert.equal(readGlimpses('claude', randomUUID(), [[0, 0]]), null)
})

test("only the pictures' data is left out of a line", () => {
  const codex = { image_url: `data:image/png;base64,${'B'.repeat(5000)}`, after: 'kept', data: 'short', source: { data: 'C'.repeat(2000) }, end: 1 }
  assert.deepEqual(JSON.parse(withoutPictures(Buffer.from(JSON.stringify(codex))).toString()), { ...codex, image_url: 'data:image/png;base64,', source: { data: '' } })
  const plain = Buffer.from(JSON.stringify({ text: 'nothing to leave out' }))
  assert.equal(withoutPictures(plain), plain)
})

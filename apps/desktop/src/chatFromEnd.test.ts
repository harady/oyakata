import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { reduceChat, shedToolDetail, type ChatEntry } from '@oyakata/core'
import { END_BYTES, LIGHT_SENT, newReading, readNew, readOlder, readToolDetail, type FromEnd } from './main/chatRead.ts'

// A Claude Code conversation of turns (a question, a command, its output) over three times as long
// as the end a chat is given at first. One command's output comes after a long answer, which the
// end given at first starts in: it starts with that output, and the command is in the part before.
const config = mkdtempSync(join(tmpdir(), 'chat-from-end-'))
const projects = join(config, 'projects', 'work')
mkdirSync(projects, { recursive: true })
process.env.CLAUDE_CONFIG_DIR = config
test.after(() => rmSync(config, { recursive: true, force: true }))

function conversation(turns: number, longAt = -1): string {
  const id = randomUUID()
  const lines: string[] = []
  const line = (o: unknown) => lines.push(JSON.stringify(o))
  const output = 'output line of the command, long enough to make the conversation long\n'.repeat(60)
  for (let i = 0; i < turns; i++) {
    line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
    line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } })
    if (i === longAt) line({ type: 'assistant', uuid: `long${i}`, message: { content: [{ type: 'text', text: 'x'.repeat(3 * 1024 * 1024) }] } })
    line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: output }] } })
  }
  writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')
  return id
}

const order = (entries: ChatEntry[]) => entries.map((e) => (e.kind === 'tool-result' ? `result:${e.toolId}` : e.kind === 'revision' ? `revision:${e.item.id}` : `${e.kind}:${e.id}`))

/** Reads a conversation as a chat does, from its end (or its start), to the end of its file. */
function readEnd(id: string, fromEnd: FromEnd = true): { entries: ChatEntry[]; before: number | undefined } {
  const r = newReading('claude', id, 0, undefined, fromEnd)
  const entries: ChatEntry[] = []
  let before: number | undefined
  for (let i = 0; i < 100; i++) {
    const read = readNew(r)
    if (i === 0) before = read.before
    else assert.equal(read.before, undefined, 'told where the end starts only once')
    entries.push(...read.entries)
    if (!read.more) break
  }
  return { entries, before }
}

test('a long conversation is read from its end, and what came before a part at a time, to the same entries', () => {
  const turns = 9000
  // About 6.6 MB of turns after the long answer: the end given at first (8 MB) starts in it.
  const longAt = turns - 1401
  const id = conversation(turns, longAt)
  const file = readFileSync(join(projects, `${id}.jsonl`))
  assert.ok(file.length > 3 * END_BYTES)
  const whole = readEnd(id, false).entries

  const end = readEnd(id)
  assert.ok(end.before !== undefined && end.before >= file.length - END_BYTES && end.before < file.length)
  assert.equal(file[end.before - 1], 0x0a, 'the end starts where a line starts')
  assert.deepEqual(order(end.entries), order(whole.slice(whole.length - end.entries.length)))
  assert.equal(order(end.entries)[0], `result:toolu_${longAt}`, 'the end starts after the long answer, with the output of the command before it')

  // What came before, read as the chat is scrolled up: each part ends where the last started, the
  // first starts the file, and with the results of their calls that came later they make the whole.
  const parts: ChatEntry[][] = []
  let before = end.before
  for (let i = 0; before > 0; i++) {
    assert.ok(i < 10, 'reaches the start')
    const older = readOlder('claude', id, before)
    assert.ok(older.from < before && (older.from === 0 || file[older.from - 1] === 0x0a))
    assert.ok(before - older.from <= END_BYTES + 64 * 1024)
    parts.unshift(older.entries)
    before = older.from
  }
  assert.ok(parts.length >= 3)
  const lines = (entries: ChatEntry[]) => order(entries).filter((key) => !key.startsWith('result:'))
  assert.deepEqual([...parts.flatMap(lines), ...lines(end.entries)], lines(whole))
  // Every call read before the end has its result, the one past where its part stops too.
  for (const part of parts) {
    const results = new Set(part.flatMap((e) => (e.kind === 'tool-result' ? [e.toolId] : [])))
    for (const e of part) if (e.kind === 'tool') assert.ok(results.has(e.id), `the result of ${e.id}`)
  }
})

test('a conversation shorter than the end given at first is read from its start', () => {
  const id = conversation(20)
  const end = readEnd(id)
  assert.equal(end.before, undefined)
  assert.deepEqual(order(end.entries), order(readEnd(id, false).entries))
  assert.deepEqual(readOlder('claude', id, 0), { entries: [], from: 0 })
})

test('what came before a place past the end of a file shortened since is not read', () => {
  const id = conversation(20)
  assert.deepEqual(readOlder('claude', id, 10 * 1024 * 1024), { entries: [], from: 0 })
})

test('calls read again in full are found from the end back, the first of a long conversation too', () => {
  // Longer than the part searched at once.
  const id = conversation(5000)
  const detail = readToolDetail('claude', id, ['toolu_4999', 'toolu_0', 'toolu_2500', 'toolu_missing'])
  assert.deepEqual(order(detail), ['tool:toolu_0', 'result:toolu_0', 'tool:toolu_2500', 'result:toolu_2500', 'tool:toolu_4999', 'result:toolu_4999'])
})

/** A conversation of `turns` (each some lines) written to a file. */
function written(turns: unknown[][]): string {
  const id = randomUUID()
  writeFileSync(join(projects, `${id}.jsonl`), turns.flat().map((o) => JSON.stringify(o)).join('\n') + '\n')
  return id
}
const sentSize = (entries: ChatEntry[]) => JSON.stringify(entries).length
const said = (entries: ChatEntry[]) => entries.filter((e) => e.kind === 'user' || e.kind === 'text').length

test('a phone is given the end by what it is sent, and the rest a part at a time, to the same rows', () => {
  // Long answers and long outputs: a window is given all 5 MB of it at once.
  const id = written(
    Array.from({ length: 1000 }, (_, i) => [
      { type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } },
      { type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } },
      { type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: 'line\n'.repeat(700) }] } },
      { type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i} ${'word '.repeat(200)}` }] } },
    ]),
  )
  const end = readEnd(id, 'light')
  assert.ok(end.before)
  assert.ok(sentSize(end.entries) < LIGHT_SENT * 1.2, `${sentSize(end.entries)} sent`)
  assert.ok(sentSize(end.entries) > LIGHT_SENT / 2, `${sentSize(end.entries)} sent`)
  let items = reduceChat([], end.entries)
  for (let before = end.before!, i = 0; before > 0; i++) {
    assert.ok(i < 20, 'reaches the start')
    const older = readOlder('claude', id, before, true)
    assert.ok(older.from < before)
    assert.ok(sentSize(older.entries) < LIGHT_SENT * 1.2, `${sentSize(older.entries)} sent`)
    items = [...reduceChat([], older.entries), ...items]
    before = older.from
  }
  assert.deepEqual(items, reduceChat([], readEnd(id, false).entries).map((i) => (i.kind === 'tool' ? shedToolDetail(i) : i)))
})

test('a phone is given enough to fill its screen of a file full of screenshots', () => {
  const picture = 'A'.repeat(700 * 1024)
  const id = written(
    Array.from({ length: 60 }, (_, i) => [
      { type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Looking ${i}` }] } },
      { type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Read', input: { file_path: `${i}.png` } }] } },
      { type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture } }] }] } },
    ]),
  )
  const end = readEnd(id, 'light')
  assert.ok(end.before)
  assert.ok(said(end.entries) >= 20, `${said(end.entries)} said`)
  assert.ok(said(readEnd(id).entries) < 14, 'the last 8 MB hold few')
})

test('a message too long for a phone part is sent, alone; a short conversation is sent whole', () => {
  const long = written([[{ type: 'user', uuid: 'u', message: { role: 'user', content: 'Hello' } }, { type: 'assistant', uuid: 'a', message: { content: [{ type: 'text', text: 'x'.repeat(3 * LIGHT_SENT) }] } }]])
  const end = readEnd(long, 'light')
  assert.deepEqual(order(end.entries).length, 1)
  assert.deepEqual(order(readOlder('claude', long, end.before!, true).entries), ['user:u'])
  const short = conversation(20)
  assert.equal(readEnd(short, 'light').before, undefined)
})

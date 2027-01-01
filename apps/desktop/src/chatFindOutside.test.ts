import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ChatEntry } from '@oyakata/core'
import { END_BYTES, newReading, readNew, readNewer, readPart } from './main/chatRead.ts'
import { searchBodies } from './main/historySearch.ts'
import { findInConversation } from './main/chatSearch.ts'
import { countMatches, findPattern, findText, rawWordOf, userText, wordsShown, quoteShown } from './shared/chatFindText.ts'

// A Claude Code conversation (questions, commands and their output, replies in Markdown) a few
// times as long as the part a chat reads at a time, to find things in and go to.
const config = mkdtempSync(join(tmpdir(), 'chat-find-outside-'))
const projects = join(config, 'projects', 'work')
mkdirSync(projects, { recursive: true })
process.env.CLAUDE_CONFIG_DIR = config
test.after(() => rmSync(config, { recursive: true, force: true }))

function conversation(turns: number): string {
  const id = randomUUID()
  const lines: string[] = []
  const line = (o: unknown) => lines.push(JSON.stringify(o))
  const output = 'output line of the command, long enough to make the conversation long\n'.repeat(60)
  for (let i = 0; i < turns; i++) {
    line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: i % 1000 === 7 ? `Question ${i} about 設計 and the "quoted" word` : `Question ${i}` } })
    line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } })
    line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: i % 1000 === 9 ? `${output}Needle in a result` : output }] } })
    // A reply whose Markdown is drawn: "**bold** words" reads "bold words"; a link reads as its label.
    if (i % 500 === 3) line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}: **bold** words, a [label](https://example.com/needle) and NEEDLE needle.` }] } })
  }
  writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')
  return id
}

/** Every entry of the conversation, read from its start to its end as a chat would. */
function readAll(id: string): ChatEntry[] {
  const r = newReading('claude', id, 0)
  const entries: ChatEntry[] = []
  for (let i = 0; i < 1000; i++) {
    const read = readNew(r)
    entries.push(...read.entries)
    if (!read.more) break
  }
  return entries
}

/** What find counts in the whole conversation, by message: as the page counts what it has read. */
function countsIn(entries: ChatEntry[], query: string): Map<string, number> {
  const pattern = findPattern(query)
  const counts = new Map<string, number>()
  for (const e of entries) {
    if (e.kind !== 'user' && e.kind !== 'text') continue
    const count = countMatches(findText(e), pattern)
    if (count) counts.set(e.id, count)
  }
  return counts
}

test('History identifies the original line across blocks, and a stale excerpt never selects a duplicate', async () => {
  const session = randomUUID()
  const file = join(projects, `${session}.jsonl`)
  const line = (uuid: string, content: string) => JSON.stringify({ type: 'user', uuid, message: { role: 'user', content } }) + '\r\n'
  const prefix = line('intro', 'a'.repeat(65536) + '図').repeat(64)
  // The matching line ends in LF, unlike the CRLF prefix.
  const first = line('first', 'A winter map').replace('\r\n', '\n')
  const text = prefix + first + line('second', 'Another winter map')
  writeFileSync(file, text)
  const [match] = (await searchBodies([file], 'winter map')).matches
  assert.ok(match)
  assert.equal(match.at, Buffer.byteLength(prefix))
  assert.equal(match.snippet, 'A winter map')
  const resolve = () => findInConversation('claude', session, 'winter map', match, () => true)
  assert.equal((await resolve())?.hits[0]?.id, 'first')
  writeFileSync(file, text + line('later', 'A winter map'))
  assert.equal((await resolve())?.hits[0]?.id, 'first')
  assert.equal(await findInConversation('claude', session, 'winter map', { ...match, file: file + '.old' }, () => true), null)
  writeFileSync(file, prefix + first)
  assert.equal(await resolve(), null)
  writeFileSync(file, text.replace('first', 'other'))
  assert.equal(await resolve(), null)
})

const id = conversation(6000)
const size = readFileSync(join(projects, `${id}.jsonl`)).length
const whole = readAll(id)

test('find in the file counts as find on the page does, in the file\'s order', async () => {
  assert.ok(size > 3 * END_BYTES)
  for (const query of ['question 12', '設計', 'bold words', 'needle', '"quoted" word', 'no such words here']) {
    const found = await findInConversation('claude', id, query, [[0, null]], () => true)
    assert.ok(found, query)
    const want = countsIn(whole, query)
    assert.deepEqual(new Map(found.hits.map((h) => [h.id, h.count])), want, query)
    const ats = found.hits.map((h) => h.at)
    assert.deepEqual(ats, [...ats].sort((a, b) => a - b), `${query}: in the file's order`)
  }
  // A result's output and a link's address are not what a chat shows, and are not found.
  const needle = await findInConversation('claude', id, 'needle', [[0, null]], () => true)
  assert.ok(needle!.hits.every((h) => h.id.startsWith('t')))
  assert.equal(needle!.hits[0]!.count, 2)
})

test('find looks only in the parts asked for, and stops when no longer wanted', async () => {
  const all = await findInConversation('claude', id, 'Question 5', [[0, null]], () => true)
  const half = lineStartAfter(Math.floor(size / 2))
  const parts = await findInConversation('claude', id, 'Question 5', [[0, half], [half, null]], () => true)
  assert.deepEqual(parts!.hits, all!.hits)
  const first = await findInConversation('claude', id, 'Question 5', [[0, half]], () => true)
  assert.ok(first!.hits.length > 0 && first!.hits.length < all!.hits.length)
  assert.ok(first!.hits.every((h) => h.at < half))
  let asked = 0
  const stopped = await findInConversation('claude', id, 'Question 5', [[0, null]], () => ++asked < 2)
  assert.equal(stopped, null)
})

/** Where the first line at or after `pos` starts. */
function lineStartAfter(pos: number): number {
  const file = readFileSync(join(projects, `${id}.jsonl`))
  return file.indexOf(0x0a, pos - 1) + 1
}

test('a part read around a place has its line, and reading on from it reaches the end with every entry', () => {
  const key = (e: ChatEntry) => (e.kind === 'tool-result' ? `result:${e.toolId}` : `${e.kind}:${'id' in e ? e.id : ''}`)
  const at = lineStartAfter(Math.floor(size / 3))
  const part = readPart('claude', id, at)
  assert.ok(part)
  assert.ok(part.from <= at && at < part.to, 'the place is in the part')
  assert.ok(part.to - part.from <= END_BYTES + 1024 * 1024)
  assert.equal(part.end, false)
  assert.equal(part.size, size)
  const lineAtFrom = readFileSync(join(projects, `${id}.jsonl`)).subarray(part.from - 1, part.from)
  assert.equal(lineAtFrom[0], 0x0a, 'it starts where a line starts')
  // Read on to the end: the entries from the part's start on, as the whole file has them.
  const entries = [...part.entries]
  let to = part.to
  for (let i = 0; i < 100; i++) {
    const next = readNewer('claude', id, to)
    assert.ok(next)
    entries.push(...next.entries)
    to = next.to
    if (next.end) break
  }
  assert.equal(to, size)
  const first = key(part.entries.find((e) => e.kind !== 'tool-result')!)
  const start = whole.findIndex((e) => key(e) === first)
  assert.ok(start > 0)
  const want = whole.slice(start).map(key).filter((k) => !k.startsWith('result:'))
  const got = [...new Set(entries.map(key))].filter((k) => !k.startsWith('result:'))
  assert.deepEqual(got, want)
  // A place past the end, or a file shorter than where a part ended, gives nothing.
  assert.equal(readPart('claude', id, size + 10), null)
  assert.equal(readNewer('claude', id, size + 10), null)
})

test('the word looked for in the file is the query\'s longest, without Markdown or what JSON writes otherwise', () => {
  assert.equal(rawWordOf('a **bold** move'), 'bold')
  assert.equal(rawWordOf('say "hello there"'), 'hello')
  assert.equal(rawWordOf('C:\\path\\to'), 'path')
  assert.equal(rawWordOf('**'), '')
  assert.equal(rawWordOf('設計 へ'), '設計')
})

test('a sent message is looked in as it reads: no paths of pictures, an item answer as a reply', () => {
  const said = (text: string) => userText({ kind: 'user', id: 'u', text, images: [] })
  assert.equal(said('/w/banana.png\nPeel the banana'), 'Peel the banana')
  assert.equal(said('> /w/banana.png\n> Peel the banana\n\nDone?'), '> Peel the banana\n\nDone?')
  assert.equal(said('> /w/banana.png\n\nWhich one?'), '> /w/banana.png\n\nWhich one?')
  const answer = said('The person answered your question on item 1 (Release).\nQuestion: Which day?\nAnswer: After lunch')
  assert.ok(answer.endsWith('After lunch') && !answer.includes('answered'), answer)
  // A picture that cannot be shown stays in the words.
  assert.equal(userText({ kind: 'user', id: 'u', text: '/w/gone.png\nLook', images: [] }, () => []), '/w/gone.png\nLook')
  assert.equal(wordsShown('plain words'), 'plain words')
  assert.equal(quoteShown('/w/banana.png\nPeel the banana'), 'Peel the banana')
  assert.equal(quoteShown('/w/banana.png'), '/w/banana.png')
})

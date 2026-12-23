import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ChatEntry } from '@oyakata/core'
import { readGlimpses } from './main/chatGlimpse.ts'
import { outlineConversation } from './main/chatOutline.ts'
import { newReading, readConversation, readNew, readOlder, readToolDetail, type FromEnd } from './main/chatRead.ts'
import { findInConversation } from './main/chatSearch.ts'

// A copy as Codex 0.180.0 writes it: its own turns only, and where in the original it goes on from.
const home = mkdtempSync(join(tmpdir(), 'codex-copy-'))
const day = join(home, 'sessions', '2026', '12', '23')
mkdirSync(day, { recursive: true })
process.env.CODEX_HOME = home
test.after(() => rmSync(home, { recursive: true, force: true }))

const line = (type: string, payload: unknown) => JSON.stringify({ timestamp: '2026-12-23T10:00:00.000Z', type, payload }) + '\n'
const turn = (text: string) =>
  line('response_item', { type: 'message', id: `q-${text}`, role: 'user', content: [{ type: 'input_text', text }] }) +
  line('response_item', { type: 'function_call', call_id: `call-${text}`, name: 'exec_command', arguments: JSON.stringify({ cmd: `echo ${text}` }) }) +
  line('response_item', { type: 'function_call_output', call_id: `call-${text}`, output: `Output of ${text}` }) +
  line('response_item', { type: 'message', id: `a-${text}`, role: 'assistant', content: [{ type: 'output_text', text: `Heard: ${text}` }] })
const fileOf = (id: string) => join(day, `rollout-2026-12-23T10-00-00-${id}.jsonl`)
function conversation(turns: string[], from?: { id: string; end?: number }): string {
  const id = randomUUID()
  const base = from && { history_base: { thread_id: from.id, end_ordinal_exclusive: 9, end_byte_offset: from.end ?? statSync(fileOf(from.id)).size } }
  // Longer than what is read of it first.
  writeFileSync(fileOf(id), line('session_meta', { id, cwd: '/work', base_instructions: { text: 'é'.repeat(50_000) }, ...base }) + turns.map(turn).join(''))
  return id
}
const said = (entries: ChatEntry[]) => entries.flatMap((e) => (e.kind === 'user' || e.kind === 'text' ? [e.text] : []))
const both = (...turns: string[]) => turns.flatMap((t) => [t, `Heard: ${t}`])
function readAll(id: string, fromEnd: FromEnd = false) {
  const r = newReading('codex', id, 0, undefined, fromEnd)
  return { r, entries: readNew(r).entries }
}

test('a copy shows what was said before it, and not what the original was told since', () => {
  const original = conversation(['One', 'Two'])
  const copy = conversation(['Mine'], { id: original })
  appendFileSync(fileOf(original), turn('Later'))
  assert.deepEqual(said(readAll(copy).entries), both('One', 'Two', 'Mine'))
  assert.deepEqual(said(readAll(copy, true).entries), both('One', 'Two', 'Mine'))
  assert.deepEqual(said(readAll(copy, 'light').entries), both('One', 'Two', 'Mine'))
  assert.deepEqual(said(readConversation('codex', copy).entries), both('One', 'Two', 'Mine'))
  assert.deepEqual(said(readAll(original).entries), both('One', 'Two', 'Later'))
})

test('a copy of a copy goes back to the first', () => {
  const first = conversation(['One'])
  const second = conversation(['Two'], { id: first })
  const third = conversation(['Three'], { id: second })
  assert.deepEqual(said(readAll(third).entries), both('One', 'Two', 'Three'))
})

test('what is added to a copy is read on, once', () => {
  const copy = conversation(['Mine'], { id: conversation(['One']) })
  const { r } = readAll(copy)
  assert.deepEqual(readNew(r).entries, [])
  appendFileSync(fileOf(copy), turn('More'))
  const next = readNew(r)
  assert.deepEqual([said(next.entries), next.reset], [both('More'), false])
})

test('what finds its way by places in the file works across the two', async () => {
  const copy = conversation(['Mine'], { id: conversation(['One', 'Two']) })
  const outline = (await outlineConversation('codex', copy))!
  assert.equal(outline.at.filter((_, i) => outline.ask[i]! >= 0).length, 3)
  const asked = outline.at.flatMap((at, i) => (outline.ask[i]! >= 0 ? [[at, outline.replyAt[i]!] as [number, number]] : []))
  assert.deepEqual(readGlimpses('codex', copy, asked)!.map(said), [both('One'), both('Two'), both('Mine')])
  assert.equal((await findInConversation('codex', copy, 'Heard', [[0, null]], () => true))!.hits.length, 3)
  assert.deepEqual(said(readOlder('codex', copy, asked[2]![0]).entries), both('One', 'Two'))
  assert.deepEqual(readToolDetail('codex', copy, ['call-One', 'call-Mine']).map((e) => e.kind), ['tool', 'tool-result', 'tool', 'tool-result'])
})

test('an original archived since is still found; one that is gone, or does not hold the place, is left out', () => {
  const original = conversation(['One'])
  const copy = conversation(['Mine'], { id: original })
  const { r, entries } = readAll(copy)
  assert.deepEqual(said(entries), both('One', 'Mine'))
  const archived = join(home, 'archived_sessions')
  mkdirSync(archived, { recursive: true })
  const moved = join(archived, `rollout-2026-12-23T10-00-00-${original}.jsonl`)
  renameSync(fileOf(original), moved)
  readNew(newReading('codex', copy, 0))
  assert.deepEqual(said(readAll(copy).entries), both('One', 'Mine'))
  rmSync(moved)
  const gone = readNew(r)
  assert.deepEqual([gone.reset, said(gone.entries)], [true, both('Mine')])
  assert.deepEqual(said(readAll(conversation(['Mine'], { id: conversation(['One']), end: 10_000_000 })).entries), both('Mine'))
  assert.deepEqual(said(readAll(conversation(['Mine'], { id: conversation(['One']), end: 20 })).entries), both('Mine'))
})

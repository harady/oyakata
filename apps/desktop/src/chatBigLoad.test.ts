import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ChatEntry } from '@oyakata/core'
import { END_BYTES, entriesOfLine, newReading, readNew, readOlder, type ChatVendor } from './main/chatRead.ts'
import { outlineConversation, outlineFile } from './main/chatOutline.ts'
import { findInConversation } from './main/chatSearch.ts'
import type { ChatOutline } from './shared/chatOutline.ts'

// Loading a big conversation in steps: a line longer than a step that comes where one ends, a file
// written to while it is read or searched, and a Codex conversation's outline. (The reading from
// the end and the find in the file are tried on ordinary lines in chatFromEnd.test.ts and
// chatFindOutside.test.ts.)
const root = mkdtempSync(join(tmpdir(), 'chat-big-load-'))
const claudeFolder = join(root, 'claude', 'projects', 'work')
const codexFolder = join(root, 'codex', 'sessions', '2026', '12', '05')
mkdirSync(claudeFolder, { recursive: true })
mkdirSync(codexFolder, { recursive: true })
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
process.env.CODEX_HOME = join(root, 'codex')
test.after(() => rmSync(root, { recursive: true, force: true }))

const MB = 1024 * 1024

// Claude Code lines.
const ask = (i: number, text = `Question ${i}`) => ({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: text } })
const call = (i: number) => ({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } })
const result = (i: number, content: string) => ({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content }] } })
const answer = (id: string, text: string) => ({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
const text = (...entries: unknown[]) => entries.map((e) => JSON.stringify(e) + '\n').join('')

/** Turns of a question, a call and its short result, as many as make about `bytes` of file. */
function turns(from: number, bytes: number): string {
  const out: string[] = []
  const output = 'output of the command, long enough to make the file long\n'.repeat(40)
  let size = 0
  for (let i = from; size < bytes; i++) {
    const turn = text(ask(i), call(i), result(i, output))
    out.push(turn)
    size += turn.length
  }
  return out.join('')
}
/** The index after the last turn `turns(from, bytes)` made. */
const turnsEnd = (from: number, bytes: number) => from + turns(from, bytes).split('"type":"user","uuid":"u').length - 1

function claudeFile(body: string): { id: string; path: string } {
  const id = randomUUID()
  const path = join(claudeFolder, `${id}.jsonl`)
  writeFileSync(path, body)
  return { id, path }
}

const keyOf = (e: ChatEntry) => (e.kind === 'tool-result' ? `result:${e.toolId}` : e.kind === 'revision' ? `revision:${e.item.id}` : `${e.kind}:${e.id}`)

/** The entries of the whole lines of a file's bytes from `from`, each parsed on its own: what any reading must come to. */
function expected(vendor: ChatVendor, file: Buffer, from = 0): ChatEntry[] {
  const entries: ChatEntry[] = []
  for (let start = from; start < file.length; ) {
    const end = file.indexOf(0x0a, start)
    if (end === -1) break
    entries.push(...entriesOfLine(vendor, file.subarray(start, end).toString('utf8'), start))
    start = end + 1
  }
  return entries
}

/** Everything `readNew` gives from the start (or the end) of a file, to the end of it. */
function readAll(vendor: ChatVendor, id: string, fromEnd = false): { entries: ChatEntry[]; before?: number; steps: number } {
  const r = newReading(vendor, id, 0, undefined, fromEnd)
  const entries: ChatEntry[] = []
  let before: number | undefined
  let steps = 0
  for (; steps < 100; ) {
    const read = readNew(r)
    steps++
    if (read.before !== undefined) before = read.before
    entries.push(...read.entries)
    if (!read.more) break
  }
  return { entries, before, steps }
}

// A line of 9 MB (the output of a command), longer than the 8 MB end a chat is given and than the
// 4 MB it reads at a time, in the middle of a file.
const HUGE = 9 * MB

/**
 * About `mb` MB of a reply, in words of 1 KB: turning a reply into its text takes memory by the
 * number of its words, and millions of short ones run a machine with a small heap out of it.
 */
const filler = (letter: string, mb: number) => `${letter.repeat(1023)} `.repeat(mb * 1024)

test('a line longer than the end a chat is given, across the pieces it is read in, is read whole and in its place', () => {
  const head = turns(0, 3 * MB)
  const at = turnsEnd(0, 3 * MB)
  const body = head + text(ask(at), call(at), result(at, 'y'.repeat(HUGE)), answer('after-huge', 'Back to short lines.')) + turns(at + 1, 2 * MB)
  const { id, path } = claudeFile(body)
  const file = readFileSync(path)
  const want = expected('claude', file).map(keyOf)
  assert.ok(want.includes(`result:toolu_${at}`) && want.includes('text:after-huge:0'))

  // From the start: the long line crosses the 4 MB pieces, and nothing before or after it is lost.
  const whole = readAll('claude', id)
  assert.ok(whole.steps >= 3)
  assert.deepEqual(whole.entries.map(keyOf), want)
})

test('read from the end, where the end given starts inside a long line, it starts at the line after it, and what came before is not lost', () => {
  // Less than the end given of short lines after the long one: the end starts inside the long line.
  const head = turns(0, 3 * MB)
  const at = turnsEnd(0, 3 * MB)
  const tailFrom = at + 1
  const body = head + text(ask(at), call(at), result(at, 'y'.repeat(HUGE))) + turns(tailFrom, 2 * MB)
  const { id, path } = claudeFile(body)
  const file = readFileSync(path)
  assert.ok(file.length > END_BYTES + 2 * MB)

  const end = readAll('claude', id, true)
  assert.ok(end.before !== undefined, 'told where the end starts')
  assert.equal(file[end.before - 1], 0x0a, 'the end starts where a line starts')
  assert.deepEqual(end.entries.map(keyOf), expected('claude', file, end.before).map(keyOf))

  // Going back: each part ends where the last began and starts a line, to the start of the file.
  const lines: string[] = []
  let before = end.before
  for (let i = 0; before > 0; i++) {
    assert.ok(i < 10, 'reaches the start')
    const older = readOlder('claude', id, before)
    assert.ok(older.from < before, 'goes back')
    assert.ok(older.from === 0 || file[older.from - 1] === 0x0a, 'starts a line')
    lines.unshift(...older.entries.map(keyOf).filter((k) => !k.startsWith('result:')))
    before = older.from
  }
  const all = [...lines, ...end.entries.map(keyOf).filter((k) => !k.startsWith('result:'))]
  assert.deepEqual(all, expected('claude', file).map(keyOf).filter((k) => !k.startsWith('result:')))
})

test('a line written to a file in parts, over the pieces it is read in, shows once whole and not before', () => {
  const half = 'z'.repeat(5 * MB)
  const first = turns(0, 1 * MB)
  const at = turnsEnd(0, 1 * MB)
  const line = JSON.stringify(result(at, half + half))
  const { id, path } = claudeFile(first + text(ask(at), call(at)) + line.slice(0, line.length / 2))
  const r = newReading('claude', id, 0)
  const seen: ChatEntry[] = []
  const readOn = () => {
    for (let i = 0; i < 20; i++) {
      const read = readNew(r)
      seen.push(...read.entries)
      if (!read.more) break
    }
  }
  readOn()
  assert.ok(!seen.some((e) => e.kind === 'tool-result' && e.toolId === `toolu_${at}`), 'a line not ended is not shown')
  assert.deepEqual(seen.map(keyOf), expected('claude', readFileSync(path)).map(keyOf))
  // The rest of the line, and then another turn.
  appendFileSync(path, line.slice(line.length / 2) + '\n')
  readOn()
  appendFileSync(path, text(ask(at + 1)))
  readOn()
  assert.deepEqual(seen.map(keyOf), expected('claude', readFileSync(path)).map(keyOf))
  assert.equal(seen.filter((e) => e.kind === 'tool-result' && e.toolId === `toolu_${at}`).length, 1)
})

test('find in the file counts a reply that is longer than a piece looked in, and is in two of them', async () => {
  // The reply starts before the 16 MB a piece is, and ends after it.
  const head = turns(0, 15 * MB)
  const at = turnsEnd(0, 15 * MB)
  const long = `Start needle ${filler('w', 3)} middle needle ${filler('v', 3)} end needle`
  const body = head + text(ask(at, 'Question with a needle'), answer('long-reply', long)) + turns(at + 1, 1 * MB) + text(answer('last-reply', 'The last needle.'))
  const { id, path } = claudeFile(body)
  const file = readFileSync(path)
  assert.ok(file.indexOf('Start needle') < 16 * MB && file.indexOf('end needle') > 16 * MB, 'the reply is across the piece')

  const found = await findInConversation('claude', id, 'needle', [[0, null]], () => true)
  assert.ok(found)
  assert.deepEqual(
    found.hits.map((h) => [h.id, h.count]),
    [[`u${at}`, 1], ['long-reply:0', 3], ['last-reply:0', 1]],
  )
  // The same, looked for in the parts of it on either side of the piece.
  const place = file.indexOf('Start needle')
  const from = file.lastIndexOf(0x0a, place) + 1
  const second = await findInConversation('claude', id, 'needle', [[from, null]], () => true)
  assert.deepEqual(second!.hits.map((h) => h.id), ['long-reply:0', 'last-reply:0'])
})

test('find in a file written to while it is looked in finds what was whole when it began, then what is whole after', async () => {
  // Two pieces, so that the file is written to between them.
  const body = turns(0, 20 * MB) + text(answer('first-reply', 'The first needle.'))
  const { id, path } = claudeFile(body)
  const before = readFileSync(path).length
  let calls = 0
  const found = await findInConversation('claude', id, 'needle', [[0, null]], () => {
    // Between the pieces: a reply whole, and the start of another.
    if (++calls === 1) appendFileSync(path, text(answer('written-reply', 'Another needle.')) + JSON.stringify(answer('half-reply', 'A needle')).slice(0, 30))
    return true
  })
  assert.ok(calls >= 2)
  assert.deepEqual(found!.hits.map((h) => h.id), ['first-reply:0'], 'what was written after it began is left for the next find')
  assert.ok(readFileSync(path).length > before)

  const again = await findInConversation('claude', id, 'needle', [[0, null]], () => true)
  assert.deepEqual(again!.hits.map((h) => h.id), ['first-reply:0', 'written-reply:0'], 'the line not ended is not looked in')
  // Ended, it is.
  appendFileSync(path, JSON.stringify(answer('half-reply', 'A needle')).slice(30) + '\n')
  const last = await findInConversation('claude', id, 'needle', [[0, null]], () => true)
  assert.deepEqual(last!.hits.map((h) => h.id), ['first-reply:0', 'written-reply:0', 'half-reply:0'])
})

test('find looks in a reply of 9 MB, and goes on to the line after it', async () => {
  const body = turns(0, 1 * MB) + text(answer('huge-reply', `Start ${filler('f', HUGE / MB)} needle`)) + text(answer('next-reply', 'needle'))
  const { id } = claudeFile(body)
  const found = await findInConversation('claude', id, 'needle', [[0, null]], () => true)
  assert.deepEqual(found!.hits.map((h) => [h.id, h.count]), [['huge-reply:0', 1], ['next-reply:0', 1]])
})

// Codex: `{ timestamp, type, payload }` lines in <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl.
const item = (payload: unknown, type = 'response_item') => ({ timestamp: '2026-12-05T00:00:00.000Z', type, payload })
const codexAsk = (i: number, extra: unknown[] = []) => item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: `Question ${i}\nsecond line` }, ...extra] })
const codexReply = (i: number, t = `Answer ${i}`) => item({ type: 'message', role: 'assistant', id: `msg_${i}`, content: [{ type: 'output_text', text: t }] })
const codexCall = (i: number) => item({ type: 'function_call', name: 'shell', call_id: `call_${i}`, arguments: JSON.stringify({ command: ['echo', String(i)] }) })
const codexOutput = (i: number, output: string) => item({ type: 'function_call_output', call_id: `call_${i}`, output })

function codexFile(body: string): { id: string; path: string } {
  const id = randomUUID()
  const path = join(codexFolder, `rollout-2026-12-05T00-00-00-${id}.jsonl`)
  writeFileSync(path, body)
  return { id, path }
}

/** Codex turns of about `bytes`: a question, a call and its output, a reply. */
function codexTurns(from: number, bytes: number): string {
  const out: string[] = []
  const output = 'output of the command, long enough to make the file long\n'.repeat(40)
  let size = 0
  for (let i = from; size < bytes; i++) {
    const turn = text(codexAsk(i), codexCall(i), codexOutput(i, output), codexReply(i))
    out.push(turn)
    size += turn.length
  }
  return out.join('')
}

const outlineOf = (outline: ChatOutline | null) => structuredClone(outline) as ChatOutline

test("a Codex conversation is outlined turn by turn, whatever the pieces it is read in, with its long lines", async () => {
  const first = codexTurns(0, 2 * MB)
  const at = 1000
  const picture = { type: 'input_image', image_url: `data:image/png;base64,${'A'.repeat(1_200_000)}` }
  const body = first + text(codexAsk(at, [picture]), codexCall(at), codexOutput(at, 'x'.repeat(HUGE)), codexReply(at, 'Seen.')) + codexTurns(at + 1, 1 * MB)
  const { id, path } = codexFile(body)
  const file = readFileSync(path)
  const questions = file.toString('utf8').split('"role":"user"').length - 1

  const whole = outlineOf(await outlineConversation('codex', id))
  assert.equal(whole.size, file.length)
  assert.equal(whole.at.length, questions)
  for (const [i, place] of whole.at.entries()) assert.equal(file[place - 1] === 0x0a || place === 0, true, `turn ${i} starts a line`)
  const withPicture = whole.at.findIndex((place) => file.subarray(place, place + 400).toString().includes(`Question ${at}`))
  assert.ok(withPicture >= 0)
  assert.equal(whole.pictures[withPicture], 1, 'the question with a picture is told by its start')
  assert.equal(whole.pictures.filter((n) => n > 0).length, 1)
  assert.equal(whole.steps.every((s) => s === 1), true, 'every turn has a call')
  assert.equal(whole.reply[withPicture], 'Seen.'.length, 'the reply after the long lines is read')

  // Small pieces: every line is across several, and the outline is the same.
  const small = outlineOf(await outlineFile('codex', copyOf(path), 100 * 1024))
  assert.deepEqual({ ...small, size: whole.size }, whole)
})

let copies = 0
/** A copy of a file, as another file (an outline is kept for a file, and read on from there). */
function copyOf(path: string): string {
  const copy = join(root, `copy-${++copies}.jsonl`)
  writeFileSync(copy, readFileSync(path))
  return copy
}

test('a Codex conversation read from the end, and as it is written to, comes to the same entries', async () => {
  const body = codexTurns(0, 1 * MB) + text(codexAsk(500), codexCall(500), codexOutput(500, 'y'.repeat(HUGE))) + codexTurns(501, 2 * MB)
  const { id, path } = codexFile(body)
  const file = readFileSync(path)
  assert.deepEqual(readAll('codex', id).entries.map(keyOf), expected('codex', file).map(keyOf))

  const end = readAll('codex', id, true)
  assert.ok(end.before !== undefined && file[end.before - 1] === 0x0a)
  assert.deepEqual(end.entries.map(keyOf), expected('codex', file, end.before).map(keyOf))

  // The outline read on as the file is written to: the line not ended waits, then a turn is added.
  const outline = outlineOf(await outlineFile('codex', path))
  const turnsBefore = outline.at.length
  const next = JSON.stringify(codexAsk(501))
  appendFileSync(path, next.slice(0, 20))
  assert.equal(outlineOf(await outlineFile('codex', path)).at.length, turnsBefore, 'a line not ended is not a turn')
  appendFileSync(path, next.slice(20) + '\n' + text(codexReply(501)))
  const grown = outlineOf(await outlineFile('codex', path))
  assert.equal(grown.at.length, turnsBefore + 1)
  assert.equal(grown.size, readFileSync(path).length)
  assert.equal(grown.reply[turnsBefore], 'Answer 501'.length)
})

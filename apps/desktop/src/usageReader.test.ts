import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import {
  conversationsUsed,
  emptyUsageCache,
  listUsageRecords,
  readUsageRecord,
  tidyUsageCache,
  usageBucket,
  usageByConversation,
  usageBySession,
  usageProgress,
  usageRecordChanged,
  USAGE_HOURS_MS,
  USAGE_KEEP_MS,
  type ConversationUse,
  type UsageReadCache,
  type UsagePace,
} from './main/usageReader.ts'

const SESSION = '11111111-2222-4333-8444-555555555555'
const THREAD = '019cc17a-f965-7fa2-a767-b2970a6a71af'
const NOW = Date.parse('2026-12-20T12:30:00.000Z')
const fast: UsagePace = { bytesPerSecond: 1e12, stopped: () => false }

const reply = (id: string, at: string, output = 10) =>
  JSON.stringify({ type: 'assistant', timestamp: at, cwd: '/work/api', message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, output_tokens: output } } }) + '\n'
const codexCount = (total: number, input: number, at: string) =>
  JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total }, last_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: 1 } } } }) + '\n'
const codexStart = JSON.stringify({ timestamp: '2026-12-20T09:00:00.000Z', type: 'session_meta', payload: { cwd: '/work/docs', model: 'gpt-6.3-astra' } }) + '\n'

function homes() {
  const root = mkdtempSync(join(tmpdir(), 'oyakata-usage-'))
  const claude = join(root, 'claude')
  const codex = join(root, 'codex')
  const project = join(claude, 'projects', '-work-api')
  mkdirSync(join(project, SESSION, 'subagents'), { recursive: true })
  mkdirSync(join(codex, 'sessions', '2026', '12', '20'), { recursive: true })
  return { root, claude, codex, project, done: () => rmSync(root, { recursive: true, force: true }) }
}

async function readAll(h: ReturnType<typeof homes>, cache: UsageReadCache, pace = fast) {
  for (const file of await listUsageRecords({ claude: [h.claude], codex: [h.codex] }, 0)) {
    if (usageRecordChanged(file, cache.records[file.key])) cache.records[file.key] = await readUsageRecord(file, cache.records[file.key], pace, NOW)
  }
  return cache
}

const outputOf = (cache: UsageReadCache, session: string) => {
  const s = usageBySession(cache, 0).find((x) => x.session === session)
  return s && Object.values(s.models).reduce((n, t) => n + t.output, 0)
}

test('a time is counted once the records written to since are read, whatever older ones are left', () => {
  const pass = { listedAt: 5, changedAt: [90, 80, 40, 10], readAt: [] as number[] }
  assert.deepEqual(usageProgress(null, 50), { done: 0, total: 0, reading: true, readAt: 0 })
  assert.deepEqual(usageProgress(pass, 50), { done: 0, total: 2, reading: true, readAt: 0 })
  pass.readAt = [101, 102, 103]
  assert.deepEqual(usageProgress(pass, 50), { done: 2, total: 2, reading: false, readAt: 102 })
  assert.deepEqual(usageProgress(pass, 0), { done: 3, total: 4, reading: true, readAt: 0 })
  // None since then to read again: counted as soon as they are listed.
  assert.deepEqual(usageProgress(pass, 95), { done: 0, total: 0, reading: false, readAt: 5 })
})

test('a conversation and its subagents count as one, each reply once', async () => {
  const h = homes()
  try {
    writeFileSync(join(h.project, SESSION + '.jsonl'), reply('m1', '2026-12-20T10:00:00Z') + reply('m1', '2026-12-20T10:00:00Z') + reply('m2', '2026-12-20T11:00:00Z'))
    writeFileSync(join(h.project, SESSION, 'subagents', 'agent-a.jsonl'), reply('s1', '2026-12-20T10:30:00Z', 5))
    const cache = await readAll(h, emptyUsageCache())
    const [s] = usageBySession(cache, 0)
    assert.equal(s?.session, SESSION)
    assert.equal(s?.cwd, '/work/api')
    assert.equal(s?.models['claude-opus-5-5']?.calls, 3)
    assert.equal(outputOf(cache, SESSION), 25)
    assert.equal(s?.lastAt, Date.parse('2026-12-20T11:00:00Z'))
  } finally {
    h.done()
  }
})

test('a copied conversation counts only what was said in it, while the first one is counted', async () => {
  const h = homes()
  const [KEEPS, TAKES] = ['22222222-2222-4333-8444-555555555555', '33333333-2222-4333-8444-555555555555']
  const of = (line: string, ids: object) => JSON.stringify({ ...JSON.parse(line), ...ids }) + '\n'
  const m1 = reply('m1', '2026-12-20T10:00:00Z')
  const m2 = reply('m2', '2026-12-20T10:10:00Z')
  try {
    const first = join(h.project, SESSION + '.jsonl')
    writeFileSync(first, of(m1, { sessionId: SESSION }) + of(m2, { sessionId: SESSION }))
    // The two forms of a copy: the first's ID left on its lines, or the copy's with the first's beside it.
    writeFileSync(join(h.project, KEEPS + '.jsonl'), of(m1, { sessionId: SESSION }) + of(m2, { sessionId: SESSION }) + of(reply('k', '2026-12-20T11:00:00Z', 3), { sessionId: KEEPS }))
    writeFileSync(join(h.project, TAKES + '.jsonl'), of(m1, { sessionId: TAKES, requestSessionId: SESSION }) + of(reply('t', '2026-12-20T11:00:00Z', 4), { sessionId: TAKES }))
    const cache = await readAll(h, emptyUsageCache())
    assert.deepEqual([SESSION, KEEPS, TAKES].map((s) => outputOf(cache, s)), [20, 3, 4])
    // What was copied goes into days and out with the rest.
    tidyUsageCache(cache, NOW + 3 * 24 * 3_600_000)
    assert.deepEqual([SESSION, KEEPS, TAKES].map((s) => outputOf(cache, s)), [20, 3, 4])
    // Deleted once it was counted: its count stays, and the copies do not add to it.
    rmSync(first)
    assert.deepEqual([SESSION, KEEPS, TAKES].map((s) => outputOf(cache, s)), [20, 3, 4])
    // Deleted before it was: what the copies hold of it is counted, not lost, and once.
    const later = await readAll(h, emptyUsageCache())
    assert.deepEqual([SESSION, KEEPS, TAKES].map((s) => outputOf(later, s)), [undefined, 23, 4])
    tidyUsageCache(later, NOW + USAGE_KEEP_MS + 24 * 3_600_000)
    assert.ok(Object.values(later.records).every((r) => !r.copied))
  } finally {
    h.done()
  }
})

test('what other machines counted is summed with what is here, a conversation on two of them once', async () => {
  const h = homes()
  const at = (hours: number) => NOW - hours * 3_600_000
  const use = (session: string, output: number, hours: number, more: Partial<ConversationUse> = {}): ConversationUse =>
    ({ vendor: 'claude', session, cwd: '/there', lastAt: at(hours), used: { [usageBucket(at(hours), NOW)]: { m: [0, 0, 0, 0, output, 0, 1] } }, ...more })
  try {
    // Moved here from there: it starts with what was said there.
    const moved = (id: string, session: string, output: number) => JSON.stringify({ ...JSON.parse(reply(id, '2026-12-20T10:00:00Z', output)), sessionId: session }) + '\n'
    writeFileSync(join(h.project, SESSION + '.jsonl'), moved('m1', 'first', 7).replace('/work/api', '/there') + moved('m2', SESSION, 5) + moved('m3', SESSION, 0).replace('/work/api', '/work/api/inside'))
    const cache = await readAll(h, emptyUsageCache())
    assert.equal(usageBySession(cache, 0)[0]?.cwd, '/work/api', 'the folder it went on in')
    const sum = (elsewhere: Record<string, ConversationUse[]>, from = 0) => Object.fromEntries(usageBySession(cache, from, elsewhere).map((s) => [`${s.machine ?? 'here'}/${s.session}`, Object.values(s.models).reduce((n, t) => n + t.output, 0)]))
    assert.deepEqual(sum({}), { [`here/${SESSION}`]: 12 })
    assert.deepEqual(sum({ 'ssh:box': [use('first', 7, 3)] }), { [`here/${SESSION}`]: 5, 'ssh:box/first': 7 })
    // One machine under two names, one of them asked later.
    assert.deepEqual(sum({ 'ssh:box': [use('x', 1, 5)], 'ssh:same': [use('x', 4, 1)] }), { [`here/${SESSION}`]: 12, 'ssh:same/x': 4 })
    assert.deepEqual(sum({ 'ssh:box': [use('x', 1, 5)] }, at(4)), { [`here/${SESSION}`]: 12 })
    // What a machine says goes over as it is, and what is not of that form is left out.
    const said = JSON.parse(JSON.stringify(usageByConversation(cache)))
    assert.deepEqual(conversationsUsed(said), said)
    assert.deepEqual(conversationsUsed([...said, null, { ...use('y', 1, 1), vendor: 'other' }, { ...use('y', 1, 1), used: { 1: { m: [1, 2] } } }, { ...use('y', 1, 1), used: { 1: { m: [0, 0, 0, 0, -5, 0, 1] } } }]), said)
    assert.deepEqual(conversationsUsed({}), [])
  } finally {
    h.done()
  }
})

test('a record read before is read on from where it was; a line still being written waits', async () => {
  const h = homes()
  try {
    const file = join(h.project, SESSION + '.jsonl')
    const half = reply('m2', '2026-12-20T11:00:00Z')
    writeFileSync(file, reply('m1', '2026-12-20T10:00:00Z') + half.slice(0, 40))
    const cache = await readAll(h, emptyUsageCache())
    assert.equal(outputOf(cache, SESSION), 10)
    appendFileSync(file, half.slice(40) + reply('m1', '2026-12-20T10:00:00Z'))
    await readAll(h, cache)
    assert.equal(outputOf(cache, SESSION), 20, 'the second reply once whole; the first not again')
    // Nothing changed: not read again.
    const [listed] = await listUsageRecords({ claude: [h.claude], codex: [] }, 0)
    assert.equal(usageRecordChanged(listed!, cache.records[listed!.key]), false)
    // Written anew, shorter: read from its start.
    writeFileSync(file, reply('m9', '2026-12-20T10:00:00Z', 1))
    await readAll(h, cache)
    assert.equal(outputOf(cache, SESSION), 1)
  } finally {
    h.done()
  }
})

test('Codex: counted when its total moves; packed, it is the same record, read on where it was', async () => {
  const h = homes()
  try {
    const name = `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`
    const plain = join(h.codex, 'sessions', '2026', '12', '20', name)
    const head = codexStart + codexCount(10, 10, '2026-12-20T09:01:00Z') + codexCount(10, 10, '2026-12-20T09:01:00Z')
    writeFileSync(plain, head)
    const cache = await readAll(h, emptyUsageCache())
    let [s] = usageBySession(cache, 0)
    assert.equal(s?.session, THREAD)
    assert.equal(s?.cwd, '/work/docs')
    assert.equal(s?.models['gpt-6.3-astra']?.input, 10)
    // Codex packs it, with one more request in it.
    const whole = head + codexCount(30, 20, '2026-12-20T09:02:00Z')
    writeFileSync(plain + '.zst', zstdCompressSync(Buffer.from(whole)))
    rmSync(plain)
    await readAll(h, cache)
    ;[s] = usageBySession(cache, 0)
    assert.equal(s?.models['gpt-6.3-astra']?.input, 30)
    assert.equal(Object.keys(cache.records).length, 1)
  } finally {
    h.done()
  }
})

test('a packed record gone before it is read fails the read, not the process', async () => {
  const h = homes()
  try {
    const plain = join(h.codex, 'sessions', '2026', '12', '20', `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`)
    writeFileSync(plain + '.zst', zstdCompressSync(Buffer.from(codexStart)))
    const [file] = await listUsageRecords({ claude: [], codex: [h.codex] }, 0)
    assert.equal(file?.packed, true)
    rmSync(plain + '.zst')
    await assert.rejects(readUsageRecord(file!, undefined, fast), { code: 'ENOENT' })
  } finally {
    h.done()
  }
})

test('Codex: unpacked and packed both there, the unpacked one is read', async () => {
  const h = homes()
  try {
    const plain = join(h.codex, 'sessions', '2026', '12', '20', `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`)
    writeFileSync(plain, codexStart)
    writeFileSync(plain + '.zst', zstdCompressSync(Buffer.from(codexStart)))
    const listed = await listUsageRecords({ claude: [], codex: [h.codex] }, 0)
    assert.deepEqual(listed.map((f) => f.packed), [false])
  } finally {
    h.done()
  }
})

test('records changed before `since` are not listed; the newest comes first', async () => {
  const h = homes()
  try {
    const old = join(h.project, 'aaaaaaaa-2222-4333-8444-555555555555.jsonl')
    const recent = join(h.project, SESSION + '.jsonl')
    writeFileSync(old, reply('o', '2026-10-01T00:00:00Z'))
    writeFileSync(recent, reply('r', '2026-12-20T00:00:00Z'))
    utimesSync(old, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-01T00:00:00Z'))
    const since = statSync(recent).mtimeMs - 1000
    assert.deepEqual((await listUsageRecords({ claude: [h.claude], codex: [] }, since)).map((f) => f.session), [SESSION])
  } finally {
    h.done()
  }
})

test('stopped, a record is read on next time from as far as it got', async () => {
  const h = homes()
  try {
    let lines = ''
    for (let i = 0; i < 3000; i++) lines += reply('m' + i, '2026-12-20T10:00:00Z', 1)
    writeFileSync(join(h.project, SESSION + '.jsonl'), lines)
    let pieces = 0
    const cache = await readAll(h, emptyUsageCache(), { bytesPerSecond: 1e12, stopped: () => ++pieces > 1 })
    const part = outputOf(cache, SESSION)!
    assert.ok(part > 0 && part < 3000, String(part))
    await readAll(h, cache)
    assert.equal(outputOf(cache, SESSION), 3000)
  } finally {
    h.done()
  }
})

test('reading keeps to its pace', async () => {
  const h = homes()
  try {
    let lines = ''
    for (let i = 0; i < 200; i++) lines += reply('m' + i, '2026-12-20T10:00:00Z', 1)
    writeFileSync(join(h.project, SESSION + '.jsonl'), lines)
    const started = Date.now()
    await readAll(h, emptyUsageCache(), { bytesPerSecond: lines.length * 4, stopped: () => false })
    assert.ok(Date.now() - started >= 200, 'a quarter of a second at the least')
  } finally {
    h.done()
  }
})

test('hours become days after two days, and what is older than kept goes', () => {
  const hour = (h: number) => NOW - h * 3_600_000
  assert.equal(usageBucket(hour(1), NOW) % 3_600_000, 0)
  const old = usageBucket(hour(50), NOW)
  assert.equal(new Date(old).getHours(), 0, 'the start of its day')
  const t = [1, 0, 0, 0, 2, 0, 1] as [number, number, number, number, number, number, number]
  const cache: UsageReadCache = {
    version: 2,
    records: {
      a: { vendor: 'claude', session: 's', offset: 1, size: 1, mtimeMs: NOW, used: { [usageBucket(hour(50), hour(50))]: { m: t }, [usageBucket(hour(51), hour(51))]: { m: t }, [usageBucket(hour(1), NOW)]: { m: t } } },
      gone: { vendor: 'claude', session: 'g', offset: 1, size: 1, mtimeMs: NOW - USAGE_KEEP_MS - 1, used: { [NOW - USAGE_KEEP_MS - 1]: { m: t } } },
    },
  }
  tidyUsageCache(cache, NOW)
  assert.equal(cache.records.gone, undefined)
  const used = cache.records.a!.used
  const days = Object.keys(used).filter((k) => NOW - Number(k) >= USAGE_HOURS_MS)
  assert.equal(days.length, new Date(hour(50)).getDate() === new Date(hour(51)).getDate() ? 1 : 2)
  assert.equal(Object.values(used).reduce((n, m) => n + m.m![4], 0), 6, 'nothing lost')
  // From an hour ago: only the last hour.
  assert.equal(usageBySession(cache, hour(2))[0]?.models.m?.output, 2)
})

test('Antigravity: a record for each conversation, counted on after its last step', async () => {
  const h = homes()
  try {
    const agy = join(h.root, 'agy')
    const logs = join(agy, 'brain', 'conv-1', '.system_generated', 'logs')
    mkdirSync(logs, { recursive: true })
    mkdirSync(join(agy, 'brain', 'empty'))
    const step = (n: number) => JSON.stringify({ step_index: n, created_at: '2026-12-20T10:00:00Z', model: 'gemini-4-hydrogen-high', input_tokens: 1, cache_read_tokens: 2, output_tokens: 3 }) + '\n'
    writeFileSync(join(logs, 'transcript.jsonl'), step(1))
    const list = () => listUsageRecords({ claude: [], codex: [], antigravity: [agy] }, 0)
    assert.deepEqual((await list()).map((f) => [f.vendor, f.session]), [['antigravity', 'conv-1']])
    const cache = emptyUsageCache()
    const read = async () => {
      for (const f of await list()) if (usageRecordChanged(f, cache.records[f.key])) cache.records[f.key] = await readUsageRecord(f, cache.records[f.key], fast, NOW)
    }
    await read()
    // Written anew from its start, with one more step.
    writeFileSync(join(logs, 'transcript.jsonl'), step(1) + step(2))
    await read()
    const [s] = usageBySession(cache, 0)
    assert.equal(s?.vendor, 'antigravity')
    assert.equal(s?.models['antigravity:gemini-4-hydrogen-high']?.calls, 2)
  } finally {
    h.done()
  }
})

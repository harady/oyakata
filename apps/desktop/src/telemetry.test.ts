import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { applyStatePatch, createInitialState, diffState, parseState, savedState, updateSettings } from '@oyakata/core'
import { DailyCounts, metrics, type Metric } from './main/telemetry/counts.ts'
import { collectionBlock, usagePreference } from './main/telemetry/policy.ts'

test('the published list names every event, field and category that is sent', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const list = readFileSync(new URL('../../../docs/telemetry.md', import.meta.url), 'utf8')
  let sent: { event: string; properties: Record<string, unknown> }[] = []
  let today = '2026-01-01'
  const counts = new DailyCounts(folder, '1.0.0', 'win32', async (events) => { sent = events as typeof sent; return true }, () => today)
  for (const metric of Object.keys(metrics) as Metric[]) counts.add(metric)
  today = '2026-01-02'
  await counts.flush()
  counts.close(false)
  assert.equal(sent.length, 1)
  const [{ event, properties }] = sent as [(typeof sent)[number]]
  for (const name of [event, ...Object.keys(properties)]) {
    assert.ok(list.includes(`\`${name}\``), `docs/telemetry.md does not name ${name}`)
  }
  for (const property of Object.values(metrics)) assert.equal(properties[property], 1)
})

test('collection requires a release with a token and a readable preference', () => {
  assert.equal(collectionBlock(true, 'test', {}), null)
  assert.equal(collectionBlock(false, 'test', {}), 'build')
  assert.equal(collectionBlock(true, '', {}), 'build')
  for (const key of ['DO_NOT_TRACK', 'OYAKATA_TELEMETRY_DISABLED']) {
    assert.equal(collectionBlock(true, 'test', { [key]: '1' }), 'environment')
  }
  for (const env of [{ CI: 'true' }, { NODE_ENV: 'test' }, { NODE_TEST_CONTEXT: 'child' }, { OYAKATA_HIDDEN: '1' }, { OYAKATA_USER_DATA: 'test' }]) {
    assert.equal(collectionBlock(true, 'test', env), 'build')
  }
  const legacy = { version: 2, workbenches: [{}], sessions: [] }
  assert.equal(usagePreference(legacy), true)
  assert.equal(usagePreference({ ...legacy, shareUsageCounts: false }), false)
  assert.equal(usagePreference({ ...legacy, shareUsageCounts: 'yes' }), undefined)
  assert.equal(usagePreference({}), undefined)
})

test('a day goes out once it is over, and a failed delivery waits for the next try', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'telemetry-counts.json')
  const first = new DailyCounts(folder, '1.0.0', 'linux', async () => assert.fail('today is not over'), () => '2026-01-01')
  first.add('crash')
  first.add('private message' as Metric)
  await first.flush()
  first.close(false)
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(stored.rows, [['2026-01-01', '1.0.0', 'crash', 1]])
  stored.rows.push(['2026-01-01', 'private version', 'other', 1], ['2026-01-01', '1.0.0', 'private event', 1])
  writeFileSync(file, JSON.stringify(stored))

  let online = false
  const sent: object[][] = []
  const next = new DailyCounts(folder, '1.1.0', 'linux', async (events) => { sent.push(events); return online }, () => '2026-01-02')
  await next.flush()
  online = true
  await next.flush()
  assert.deepEqual(sent[1], [{ event: 'usage_day', properties: { distinct_id: stored.id, day: '2026-01-01', version: '1.0.0',
    os: 'linux', failed_crash: 1, $geoip_disable: true, $process_person_profile: false } }])
  // Gone from the disk at once, so a crash now cannot send the day again.
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, [])
  next.add('codex')
  await next.flush()
  assert.equal(sent.length, 2)
  next.close(false)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, [['2026-01-02', '1.1.0', 'codex', 1]])
})

test('an app left running sends the day after midnight, and an update within a day makes one record', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let today = '2026-01-01'
  const sent: { properties: Record<string, unknown> }[][] = []
  const send = async (events: object[]) => { sent.push(events as (typeof sent)[number]); return true }
  const before = new DailyCounts(folder, '1.9.0', 'win32', send, () => today)
  before.add('app_started')
  before.close(false)
  const after = new DailyCounts(folder, '1.10.0', 'win32', send, () => today)
  after.add('app_started')
  await after.flush()
  assert.equal(sent.length, 0)
  today = '2026-01-02'
  await after.flush()
  assert.equal(sent[0]!.length, 1)
  assert.equal(sent[0]![0]!.properties.version, '1.10.0')
  assert.equal(sent[0]![0]!.properties.app_started, 2)
  after.close(false)
})

test('days that were not sent go together, and only the latest thirty are kept', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let today = ''
  let online = false
  const sent: { properties: { day: string } }[][] = []
  const counts = new DailyCounts(folder, '1.0.0', 'win32', async (events) => { sent.push(events as (typeof sent)[number]); return online }, () => today)
  const date = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
  for (let i = 0; i < 40; i += 2) {
    today = date(i)
    counts.add('app_started')
  }
  today = date(40)
  await counts.flush()
  assert.equal(sent[0]!.length, 20)
  for (let i = 40; i < 55; i++) {
    today = date(i)
    counts.add('app_started')
  }
  today = date(55)
  online = true
  await counts.flush()
  assert.equal(sent[1]!.length, 30)
  assert.equal(sent[1]![0]!.properties.day, date(10))
  assert.equal(sent[1]!.at(-1)!.properties.day, date(54))
  counts.close(false)
})

test('an unrelated settings edit from another window preserves the opt-out', () => {
  const before = createInitialState()
  const theme = diffState(savedState(before), savedState(updateSettings(before, { theme: 'dark' })))!
  const off = applyStatePatch({ ...before, shareUsageCounts: false }, theme)
  assert.equal(parseState(savedState(off))?.shareUsageCounts, false)
})

test('a burst of launches occupies one bounded counter and does not request delivery', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let requests = 0
  let today = '2026-01-01'
  const counts = new DailyCounts(folder, '1.0.0', 'darwin', async () => { requests++; return true }, () => today)
  for (let i = 0; i < 70_000; i++) counts.add('claude')
  counts.checkpoint()
  const stored = JSON.parse(readFileSync(join(folder, 'telemetry-counts.json'), 'utf8'))
  assert.equal(stored.rows.length, 1)
  assert.equal(stored.rows[0][3], 65_535)
  await counts.flush()
  assert.equal(requests, 0)
  today = '2026-01-02'
  await counts.flush()
  await counts.flush()
  assert.equal(requests, 1)
  counts.close(false)
})

test('one request is out at a time, and opting out cancels it and clears disk', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let finish!: (ok: boolean) => void
  let signal!: AbortSignal
  let requests = 0
  let today = '2026-01-01'
  const counts = new DailyCounts(folder, '1.0.0', 'win32', (_events, s) => {
    requests++
    signal = s
    return new Promise((resolve) => { finish = resolve })
  }, () => today)
  counts.add('workbench_created')
  today = '2026-01-02'
  const sending = counts.flush()
  await counts.flush()
  assert.equal(requests, 1)
  counts.close(true)
  assert.equal(signal.aborted, true)
  finish(true)
  await sending
  assert.equal(existsSync(join(folder, 'telemetry-counts.json')), false)
})

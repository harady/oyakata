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
  const counts = new DailyCounts(folder, '1.0.0', 'win32', async (events) => { sent = events as typeof sent; return true })
  for (const metric of Object.keys(metrics) as Metric[]) counts.add(metric)
  await counts.flush()
  counts.close(false)
  assert.equal(sent.length, Object.keys(metrics).length)
  for (const { event, properties } of sent) {
    for (const name of [event, ...Object.keys(properties), properties.agent, properties.kind]) {
      if (name !== undefined) assert.ok(list.includes(`\`${name}\``), `docs/telemetry.md does not name ${String(name)}`)
    }
  }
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

test('short runs, failed delivery and a change of version preserve only daily totals', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'telemetry-counts.json')
  const day = () => '2026-01-01'
  const first = new DailyCounts(folder, '1.0.0', 'linux', async () => false, day)
  first.add('crash')
  first.add('private message' as Metric)
  await first.flush()
  first.close(false)
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(stored.rows, [[day(), '1.0.0', 'crash', 1, 0]])
  stored.rows.push([day(), 'private version', 'other', 1, 0], [day(), '1.0.0', 'private event', 1, 0])
  writeFileSync(file, JSON.stringify(stored))

  const sent: object[][] = []
  const next = new DailyCounts(folder, '1.1.0', 'linux', async (events) => { sent.push(events); return true }, () => '2026-01-02')
  await next.flush()
  assert.deepEqual(sent[0], [{ event: 'operation_failed', properties: { distinct_id: stored.id, day: day(), version: '1.0.0',
    os: 'linux', kind: 'crash', count: 1, $geoip_disable: true, $process_person_profile: false } }])
  await next.flush()
  assert.equal(sent.length, 1)
  next.add('codex')
  next.close(false)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, [['2026-01-02', '1.1.0', 'codex', 1, 0]])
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
  const counts = new DailyCounts(folder, '1.0.0', 'darwin', async () => { requests++; return true })
  for (let i = 0; i < 70_000; i++) counts.add('claude')
  counts.checkpoint()
  const stored = JSON.parse(readFileSync(join(folder, 'telemetry-counts.json'), 'utf8'))
  assert.equal(stored.rows.length, 1)
  assert.equal(stored.rows[0][3], 65_535)
  assert.equal(requests, 0)
  await counts.flush()
  await counts.flush()
  assert.equal(requests, 1)
  counts.close(false)
})

test('a send acknowledges only its snapshot, and opting out cancels delivery and clears disk', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  let finish!: (ok: boolean) => void
  let signal!: AbortSignal
  const sent: object[][] = []
  const counts = new DailyCounts(folder, '1.0.0', 'win32', (rows, s) => {
    sent.push(rows)
    signal = s
    return new Promise((resolve) => { finish = resolve })
  })
  counts.add('workbench_created')
  const sending = counts.flush()
  counts.add('workbench_created', 2)
  await counts.flush()
  assert.equal(sent.length, 1)
  finish(true)
  await sending
  const second = counts.flush()
  assert.deepEqual(sent.map((batch) => (batch[0] as { properties: { count: number } }).properties.count), [1, 3])
  counts.close(true)
  assert.equal(signal.aborted, true)
  finish(true)
  await second
  assert.equal(existsSync(join(folder, 'telemetry-counts.json')), false)
})

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { applyStatePatch, archiveWorkbench, createInitialState, diffState, parseState, PERMISSION_LEVELS, restoreWorkbench, savedState, updateSettings, type AppState } from '@oyakata/core'
import { DailyCounts, facts, metrics, type Fact, type Metric } from './main/telemetry/counts.ts'
import { memoryBand, seen, settingFacts, setupStep, startupBand, used, workbenchesHeld } from './main/telemetry/observe.ts'
import { collectionBlock, usagePreference } from './main/telemetry/policy.ts'

test('the published list names every event, field and category that is sent', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const list = readFileSync(new URL('../../../docs/telemetry.md', import.meta.url), 'utf8')
  let sent: { event: string; properties: Record<string, unknown> }[] = []
  let today = '2026-01-01'
  const counts = new DailyCounts(folder, '1.0.0', 'win32', async (events) => { sent = events as typeof sent; return true }, () => today)
  for (const metric of Object.keys(metrics) as Metric[]) counts.add(metric)
  for (const [fact, values] of Object.entries(facts)) {
    counts.note(fact as Fact, values[0])
    for (const value of values) assert.ok(list.includes(`\`${value}\``), `docs/telemetry.md does not name ${value}`)
  }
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
    os: 'linux', failed_crash: 1, $process_person_profile: false } }])
  // Gone from the disk at once, so a crash now cannot send the day again.
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, [])
  next.add('codex')
  await next.flush()
  assert.equal(sent.length, 2)
  next.close(false)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).rows, [['2026-01-02', '1.1.0', 'codex', 1]])
})

test('a new installation says so once, at once, and tries again until it is taken', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const list = readFileSync(new URL('../../../docs/telemetry.md', import.meta.url), 'utf8')
  let today = '2026-01-01'
  let online = false
  const sent: { event: string; properties: Record<string, unknown> }[][] = []
  const send = async (events: object[]) => { sent.push(events as (typeof sent)[number]); return online }
  const first = new DailyCounts(folder, '1.0.0', 'win32', send, () => today, true)
  first.add('app_started')
  await first.flush()
  first.close(false)
  const { id } = JSON.parse(readFileSync(join(folder, 'telemetry-counts.json'), 'utf8'))

  // The next start, on the same day and after an update: what was not taken goes now.
  online = true
  const next = new DailyCounts(folder, '1.1.0', 'win32', send, () => today)
  await next.flush()
  assert.deepEqual(sent[1], [{ event: 'first_start', properties: { distinct_id: id, day: '2026-01-01', version: '1.0.0',
    os: 'win32', $process_person_profile: false } }])
  assert.ok(list.includes('`first_start`'))
  await next.flush()
  assert.equal(sent.length, 2)
  next.close(false)

  // Never again, even if asked to; the day itself still goes once it is over.
  today = '2026-01-02'
  const later = new DailyCounts(folder, '1.1.0', 'win32', send, () => today, true)
  await later.flush()
  assert.deepEqual(sent[2]!.map((e) => e.event), ['usage_day'])
  later.close(false)
})

test('the app is said to be in use once in a clock hour with activity, and no hour is made up for', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const list = readFileSync(new URL('../../../docs/telemetry.md', import.meta.url), 'utf8')
  let now = '2026-01-01T09:05:00.000Z'
  let online = true
  const sent: { event: string; properties: Record<string, unknown> }[][] = []
  const send = async (events: object[]) => { sent.push(events as (typeof sent)[number]); return online }
  // Delivery is under way when active() returns; this waits for it.
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const act = async (counts: DailyCounts) => { counts.active(); await settle() }
  const first = new DailyCounts(folder, '1.0.0', 'win32', send, () => now)
  await first.flush()
  assert.equal(sent.length, 0)
  await act(first)
  const { id } = JSON.parse(readFileSync(join(folder, 'telemetry-counts.json'), 'utf8'))
  assert.deepEqual(sent, [[{ event: 'in_use', properties: { distinct_id: id, day: '2026-01-01', version: '1.0.0',
    os: 'win32', $process_person_profile: false } }]])
  assert.ok(list.includes('\`in_use\`'))
  for (const minute of ['20', '35', '50']) {
    now = `2026-01-01T09:${minute}:00.000Z`
    await act(first)
    await first.flush()
  }
  first.close(false)
  // Starting again within the hour says nothing new.
  const next = new DailyCounts(folder, '1.0.0', 'win32', send, () => now)
  await act(next)
  assert.equal(sent.length, 1)

  // An hour with nothing done says nothing, however often it is looked at.
  now = '2026-01-01T10:00:00.000Z'
  await next.flush()
  assert.equal(sent.length, 1)

  // Active while offline, as before sleep: those hours are gone by the next activity.
  online = false
  for (const hour of ['11', '12']) {
    now = `2026-01-01T${hour}:00:00.000Z`
    await act(next)
  }
  online = true
  now = '2026-01-01T17:30:00.000Z'
  await next.flush()
  assert.equal(sent.length, 3)
  await act(next)
  assert.equal(sent.length, 4)
  assert.equal(sent.at(-1)!.length, 1)
  next.close(false)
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

test('only values from the lists are said of a day, and a day keeps the furthest of the ordered ones', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'telemetry-counts.json')
  let today = '2026-01-01'
  const sent: { properties: Record<string, unknown> }[][] = []
  const send = async (events: object[]) => { sent.push(events as (typeof sent)[number]); return true }
  const first = new DailyCounts(folder, '1.0.0', 'win32', send, () => today)
  first.note('setup_step', 'message_sent')
  first.note('setup_step', 'installed')
  first.note('memory_use', 'under_800mb')
  first.note('memory_use', 'under_500mb')
  first.note('setting_theme', 'dark')
  first.note('setting_theme', 'light')
  first.note('setting_language', 'my own words')
  first.note('private fact' as Fact, 'on')
  first.close(false)
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  stored.said.push([today, '1.0.0', 'setting_phone', 'private text'], [today, '1.0.0', 'private fact', 'on'])
  writeFileSync(file, JSON.stringify(stored))

  today = '2026-01-02'
  const next = new DailyCounts(folder, '1.0.0', 'win32', send, () => today)
  await next.flush()
  assert.deepEqual(sent[0]![0]!.properties, { distinct_id: stored.id, day: '2026-01-01', version: '1.0.0', os: 'win32',
    setup_step: 'message_sent', memory_use: 'under_800mb', setting_theme: 'light', $process_person_profile: false })
  // The furthest step is remembered, though this day shows none of it.
  next.note('setup_step', 'installed')
  today = '2026-01-03'
  await next.flush()
  assert.equal(sent[1]![0]!.properties.setup_step, 'message_sent')
  next.close(false)
})

test('what the state says carries nothing a person typed', () => {
  const state = createInitialState()
  const typed: AppState = {
    ...state,
    sessions: [{ id: 's_private', vendor: 'claude', cwd: 'C:/private', title: 'private title', createdAt: 1 }],
    farConversations: [{ id: 'far:claude:private', vendor: 'claude', conversation: 'private', cwd: 'ssh://private/work', title: 'private title', createdAt: 1, updatedAt: 1 }],
    settings: { defaultVendor: 'custom:private' as never, commands: { claude: 'private command' }, shell: 'private shell' },
  }
  const said = settingFacts(typed)
  assert.ok(!JSON.stringify(said).includes('private'))
  for (const [fact, value] of said) assert.ok((facts[fact] as readonly string[]).includes(value), `${fact}: ${value}`)
  for (const permission of Object.keys(PERMISSION_LEVELS)) assert.ok((facts.setting_permission as readonly string[]).includes(permission), permission)
  assert.equal(setupStep(state), undefined)
  assert.equal(setupStep(typed), 'session_started')
  assert.equal(setupStep({ ...typed, sessions: [{ ...typed.sessions[0]!, lastActiveAt: 2 }] }), 'message_sent')
})

test('new tabs and a change of workbench count as uses, once', () => {
  const before = seen(createInitialState())
  const after = { tabs: new Set(['s_1', 'file:a', 'web:b', 'scheduled:']), workbench: 'other' }
  assert.deepEqual(used(before, after), ['editor', 'browser', 'scheduled', 'workbench_switch'])
  assert.deepEqual(used(after, after), [])
})

test('a workbench put away and taken out again is neither made nor its tabs opened anew', () => {
  const start = createInitialState()
  const state: AppState = { ...start, workbenches: [...start.workbenches, { id: 'wb_job', name: 'Job', layout: { kind: 'pane', id: 'p_job', sessionId: 'file:/work/notes.md' } }] }
  const put = archiveWorkbench(state, 'wb_job')
  const back = restoreWorkbench(put, 'wb_job')
  assert.deepEqual([state, put, back].map(workbenchesHeld), [2, 2, 2])
  assert.deepEqual(used(seen(state), seen(put)), [])
  assert.deepEqual(used(seen(put), seen(back)), ['workbench_switch'])
  for (const damaged of [null, undefined, 7, {}, { workbenches: 'no', archivedWorkbenches: {} }]) assert.equal(workbenchesHeld(damaged), 0)
})

test('speed and memory are said as bands from the lists', () => {
  for (const seconds of [0, 1, 3, 7, 60]) assert.ok((facts.startup_time as readonly string[]).includes(startupBand(seconds)))
  for (const megabytes of [0, 300, 700, 1000, 1500, 9000]) assert.ok((facts.memory_use as readonly string[]).includes(memoryBand(megabytes)))
  assert.equal(memoryBand(499), 'under_500mb')
  assert.equal(startupBand(1.5), 'under_2s')
})

test('a new installation says how far it has come as it gets there, once for each step', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const list = readFileSync(new URL('../../../docs/telemetry.md', import.meta.url), 'utf8')
  let online = true
  let take: (() => void) | undefined
  const sent: { event: string; properties: Record<string, unknown> }[][] = []
  const send = async (events: object[]) => {
    sent.push(events as (typeof sent)[number])
    if (take) await new Promise<void>((resolve) => { take = resolve })
    return online
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const steps = () => sent.flat().filter((e) => e.event === 'setup_progress').map((e) => e.properties.setup_step)
  const first = new DailyCounts(folder, '1.0.0', 'win32', send, () => '2026-01-01T09:00:00.000Z', true)
  first.note('setup_step', 'installed')
  await first.flush()
  assert.deepEqual(steps(), [])

  first.note('setup_step', 'agent_found')
  await settle()
  const { id } = JSON.parse(readFileSync(join(folder, 'telemetry-counts.json'), 'utf8'))
  assert.deepEqual(sent[1], [{ event: 'setup_progress', properties: { distinct_id: id, day: '2026-01-01', version: '1.0.0',
    os: 'win32', setup_step: 'agent_found', $process_person_profile: false } }])
  assert.ok(list.includes('`setup_progress`'))
  // Seeing the same step again, or an earlier one, says nothing.
  first.note('setup_step', 'agent_found')
  first.note('setup_step', 'installed')
  await settle()
  assert.equal(sent.length, 2)

  // Not taken: it is held over a restart and goes with the next try.
  online = false
  first.note('setup_step', 'session_started')
  await settle()
  first.close(false)
  online = true
  const next = new DailyCounts(folder, '1.0.0', 'win32', send, () => '2026-01-01T10:00:00.000Z')
  await next.flush()
  assert.deepEqual(sent.at(-1)!.map((e) => e.event), ['setup_progress'])
  assert.equal(sent.at(-1)![0]!.properties.setup_step, 'session_started')

  // A step reached while a request is under way goes right after it.
  take = () => {}
  next.active()
  next.note('setup_step', 'message_sent')
  const release = take
  take = undefined
  release()
  await settle()
  assert.deepEqual(sent.at(-2)!.map((e) => e.event), ['in_use'])
  assert.deepEqual(steps(), ['agent_found', 'session_started', 'session_started', 'message_sent'])
  await next.flush()
  assert.equal(steps().length, 4)
  next.close(false)
})

test('an installation that was already in use never says how far it has come as it gets there', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const sent: { event: string }[][] = []
  const send = async (events: object[]) => { sent.push(events as (typeof sent)[number]); return true }
  const counts = new DailyCounts(folder, '1.0.0', 'win32', send, () => '2026-01-01T09:00:00.000Z')
  for (const step of ['installed', 'agent_found', 'session_started', 'message_sent']) counts.note('setup_step', step)
  await counts.flush()
  assert.equal(sent.length, 0)
  counts.close(false)
  // Nor after a later start, even one that says it is new: the file of counts was there.
  const next = new DailyCounts(folder, '1.0.0', 'win32', send, () => '2026-01-01T10:00:00.000Z', true)
  await next.flush()
  assert.equal(sent.length, 0)
  next.close(false)
})

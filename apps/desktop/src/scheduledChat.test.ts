// A task that goes on in one chat: it waits for the chat, never starts another, and stops when the
// chat is not there or its time is over.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { lookNow, runScheduledTaskNow, saveScheduledTask, scheduledTasks, startScheduledTasks, stopScheduledTasks } = await import('./main/scheduledTasks.ts')
type ChatNow = import('./main/scheduledTasks.ts').ChatNow

const MINUTE = 60_000
/** Past the last hour's start, so an hourly task's next times are told from it. */
const hour = Math.floor(Date.now() / (60 * MINUTE)) * 60 * MINUTE + 60 * 60 * MINUTE

async function setup(chat: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-sch-'))
  const file = join(dir, 'scheduled-tasks.json')
  const minute = new Date(hour).getMinutes()
  writeFileSync(file, JSON.stringify({ tasks: [{ id: 't1', name: 'Morning', enabled: true, schedule: { kind: 'hourly', minute }, vendor: 'claude', prompt: 'Go on', chat: { sessionId: 's1', folder: dir, ...chat }, createdAt: hour - MINUTE }], runs: {}, checkedAt: { t1: hour - MINUTE }, waiting: {} }))
  const it = { now: 'waits' as ChatNow, takes: true, sent: [] as string[], started: [] as (string | undefined)[], file, dir }
  startScheduledTasks(dir, async (t) => { it.started.push(t.continueSessionId); return { ok: true, sessionId: 's1' } }, () => true, () => {}, undefined, undefined, undefined, undefined, {
    now: () => it.now,
    send: async (_id, prompt) => { if (it.takes) it.sent.push(prompt); return it.takes },
  })
  await new Promise((r) => setTimeout(r, 20))
  return it
}
const task = () => scheduledTasks().tasks[0]!
const statuses = () => (scheduledTasks().runs.t1 ?? []).map((r) => r.status)

test('a chat that waits is given the prompt, also when its last run is all it did', async () => {
  const it = await setup()
  await lookNow(hour)
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual(it.sent, ['Go on', 'Go on'])
  assert.deepEqual(it.started, [])
  assert.deepEqual(statuses(), ['started', 'started'])
  stopScheduledTasks()
})

test('one not free is waited for, and the times that come meanwhile are skipped', async () => {
  const it = await setup()
  it.now = 'busy'
  await lookNow(hour)
  assert.deepEqual([it.sent.length, statuses()], [0, []])
  // Free, but its box is not (the person is writing there).
  it.now = 'waits'
  it.takes = false
  await lookNow(hour + MINUTE)
  assert.deepEqual([it.sent.length, statuses()], [0, []])
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual(statuses(), ['skipped-busy'])
  assert.equal(scheduledTasks().runs.t1?.[0]?.dueAt, hour + 60 * MINUTE)
  it.takes = true
  await lookNow(hour + 61 * MINUTE)
  assert.deepEqual([it.sent, statuses()], [['Go on'], ['skipped-busy', 'started']])
  assert.equal(scheduledTasks().runs.t1?.at(-1)?.dueAt, hour)
  stopScheduledTasks()
})

test('one at its usage limit is not given it, and one that ended is started again', async () => {
  const it = await setup()
  it.now = { limit: '' }
  await lookNow(hour)
  assert.deepEqual([it.sent.length, statuses()], [0, ['skipped-limit']])
  it.now = 'ended'
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual([it.sent.length, it.started, statuses()], [0, ['s1'], ['skipped-limit', 'started']])
  stopScheduledTasks()
})

for (const why of ['gone', 'elsewhere', 'looser'] as const)
  test(`a chat that is ${why}: the task is paused, and nothing is started`, async () => {
    const it = await setup()
    it.now = why
    await lookNow(hour)
    assert.deepEqual([task().enabled, task().chat?.paused, it.sent.length, it.started.length, statuses()], [false, why, 0, 0, []])
    // Resumed, it is paused for nothing.
    it.now = 'waits'
    saveScheduledTask({ ...task(), enabled: true })
    assert.deepEqual([task().enabled, task().chat], [true, { sessionId: 's1' }])
    stopScheduledTasks()
  })

test('past its time it is paused, and not run once more', async () => {
  const it = await setup({ until: hour + 30 * MINUTE })
  await lookNow(hour)
  assert.equal(it.sent.length, 1)
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual([task().enabled, task().chat?.paused, it.sent.length], [false, 'over', 1])
  stopScheduledTasks()
})

test('run by hand, a chat not free is waited for too', async () => {
  const it = await setup()
  it.now = 'busy'
  assert.equal(await runScheduledTaskNow('t1'), null)
  it.now = 'waits'
  await lookNow(hour - MINUTE / 2)
  assert.deepEqual(it.sent, ['Go on'])
  stopScheduledTasks()
})

test('saved so that a version with no such tasks reads none, and with its folder', async () => {
  const it = await setup()
  await lookNow(hour)
  stopScheduledTasks()
  const [saved] = JSON.parse(readFileSync(it.file, 'utf8')).tasks
  assert.deepEqual([saved.cwd, saved.chat], [undefined, { sessionId: 's1', folder: it.dir }])
  assert.deepEqual([task().cwd, task().chat], [it.dir, { sessionId: 's1' }])
})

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
  const it = { now: 'free' as ChatNow, held: false, dropped: 0, sent: [] as (string | undefined)[], folders: [] as string[], folder: dir, file, dir }
  startScheduledTasks(dir, async (t) => { it.sent.push(t.continueSessionId); it.folders.push(t.cwd); return { ok: true, sessionId: 's1' } }, () => true, () => {}, undefined, undefined, undefined, undefined,
    () => { it.dropped++; return it.held ? ['s1'] : [] }, { now: () => it.now, folder: () => it.folder, held: () => it.held })
  await new Promise((r) => setTimeout(r, 20))
  return it
}
const task = () => scheduledTasks().tasks[0]!
const statuses = () => (scheduledTasks().runs.t1 ?? []).map((r) => r.status)

test('its chat goes on, whatever it is at', async () => {
  const it = await setup()
  await lookNow(hour)
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual([it.sent, statuses()], [['s1', 's1'], ['started', 'started']])
  stopScheduledTasks()
})

test('while its prompt still waits for the chat, the next time is skipped', async () => {
  const it = await setup()
  await lookNow(hour)
  it.held = true
  await lookNow(hour + 60 * MINUTE)
  assert.equal((await runScheduledTaskNow('t1'))?.status, 'skipped-running')
  it.held = false
  await lookNow(hour + 120 * MINUTE)
  assert.deepEqual([it.sent.length, statuses()], [2, ['started', 'skipped-running', 'skipped-running', 'started']])
  stopScheduledTasks()
})

test('a chat that moved to another folder here is followed there', async () => {
  const it = await setup()
  await lookNow(hour)
  it.folder = join(it.dir, 'worktree')
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual([it.folders, task().enabled, task().cwd, statuses()], [[it.dir, it.folder], true, it.folder, ['started', 'started']])
  stopScheduledTasks()
  assert.equal(JSON.parse(readFileSync(it.file, 'utf8')).tasks[0].chat.folder, it.folder)
})

test('at its usage limit it is not sent', async () => {
  const it = await setup()
  it.now = 'limit'
  await lookNow(hour)
  assert.deepEqual([it.sent.length, statuses()], [0, ['skipped-limit']])
  stopScheduledTasks()
})

for (const why of ['gone', 'elsewhere', 'looser'] as const)
  test(`a chat that is ${why}: the task is paused, and nothing is started`, async () => {
    const it = await setup()
    it.now = why
    await lookNow(hour)
    assert.deepEqual([task().enabled, task().chat?.paused, it.sent.length, statuses()], [false, why, 0, []])
    // Resumed, it is paused for nothing.
    it.now = 'free'
    saveScheduledTask({ ...task(), enabled: true })
    assert.deepEqual([task().enabled, task().chat], [true, { sessionId: 's1' }])
    stopScheduledTasks()
  })

test('past its time it is paused, and what still waits is taken back', async () => {
  const it = await setup({ until: hour + 30 * MINUTE })
  await lookNow(hour)
  assert.equal(it.sent.length, 1)
  it.held = true
  await lookNow(hour + 60 * MINUTE)
  assert.deepEqual([task().enabled, task().chat?.paused, it.sent.length, it.dropped, statuses()], [false, 'over', 1, 1, ['skipped-canceled']])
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

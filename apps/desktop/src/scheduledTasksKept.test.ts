// The scheduled tasks keep what a newer version saved that this one does not know (docs/development.md,
// Saved data): a task's unknown keys, a task of a kind it cannot read with its runs, and the file's
// other keys are written back as they were, for going back to that version.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register, syncBuiltinESMExports } from 'node:module'
import { scheduledTaskChanges } from '@oyakata/core'

// The app's files import each other without an extension (its bundler adds it): this test lets Node do the same.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(specifier, context, next) {
  try { return await next(specifier, context) } catch (err) {
    if (err?.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.')) return next(specifier + '.ts', context)
    throw err
  }
}`),
)
const { botRunFailed, cancelWaitingPrompt, lookNow, taskPromptNotSent, removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks, startScheduledTasks, stopScheduledTasks } = await import('./main/scheduledTasks.ts')
const { tryWaiting, writeDone } = await import('./main/fileInPlace.ts')

test('a prompt said not to be sent before the runs are read is recorded once they are', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const task = { id: 't1', name: 'Look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', reuseSession: true, createdAt: 1 }
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({ tasks: [task], runs: { t1: [{ taskId: 't1', dueAt: 1, at: 1, status: 'started', sessionId: 's_1' }] }, checkedAt: {}, waiting: {} }))
  taskPromptNotSent('t1', 's_1', true)
  startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => {})
  try {
    assert.deepEqual(scheduledTasks().runs.t1!.map((r) => [r.status, r.detail]), [['failed', 'It was not started in time']])
  } finally {
    stopScheduledTasks()
  }
})

test('what a newer version saved in the scheduled tasks is written back as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const file = join(dir, 'scheduled-tasks.json')
  const known = { id: 't1', name: 'Known', enabled: false, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', createdAt: 1, fromLater: { a: 1 } }
  const ofLaterKind = { id: 't2', name: 'Later', enabled: true, schedule: { kind: 'when-the-moon-is-full' }, vendor: 'claude', cwd: 'ssh://box/work', prompt: 'Look', pullRequest: { number: 1 }, createdAt: 2 }
  const runs = { t1: [{ at: 1 }], t2: [{ at: 2 }] }
  // One not read with the ID of one read is not written back beside it.
  const sameId = { ...ofLaterKind, id: 't1' }
  const pending = { waiting: { t2: 3 }, news: { t2: 4 }, apart: { t2: { since: 3, triedAt: 5 } } }
  writeFileSync(file, JSON.stringify({ tasks: [known, ofLaterKind, sameId], runs, checkedAt: { t2: 5 }, ...pending, laterKey: true }))
  startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => {})
  try {
    // Only what it reads is shown.
    assert.deepEqual(scheduledTasks().tasks.map((t) => t.id), ['t1'])
    // A change saves the file: what it did not read goes back with it.
    saveScheduledTask({ ...scheduledTasks().tasks[0], name: 'Renamed' }, true)
    const written = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(written.laterKey, true)
    assert.deepEqual(written.tasks.find((t: { id: string }) => t.id === 't2'), ofLaterKind)
    assert.deepEqual(written.runs.t2, runs.t2)
    assert.equal(written.checkedAt.t2, 5)
    assert.deepEqual({ waiting: written.waiting, news: written.news, apart: written.apart }, pending)
    assert.deepEqual(scheduledTasks().apart, {})
    const t1 = written.tasks.find((t: { id: string }) => t.id === 't1')
    assert.equal(t1.name, 'Renamed')
    assert.equal(written.tasks.filter((t: { id: string }) => t.id === 't1').length, 1)
    assert.deepEqual(t1.fromLater, { a: 1 })
    // One removed here goes, with what it did not know.
    removeScheduledTask('t1')
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tasks.map((t: { id: string }) => t.id), ['t2'])
  } finally {
    stopScheduledTasks()
  }
})

test('tasks whose time passed with no run for it are told of together, once, also over a start of the app', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const hour = 3_600_000
  const made = new Date(2026, 11, 7, 9, 30).getTime()
  const hourly = { enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'claude', cwd: dir, prompt: 'Look', createdAt: made }
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({
    tasks: [
      { ...hourly, id: 'late', name: 'Late', catchUpMinutes: 5 },
      { ...hourly, id: 'later', name: 'Later', catchUpMinutes: 10 },
      { ...hourly, id: 'caught', name: 'Caught up' },
      { ...hourly, id: 'paused', name: 'Paused', enabled: false, catchUpMinutes: 5 },
    ],
    // Looked at last at a time far ahead: the looks below are the only ones.
    checkedAt: Object.fromEntries(['late', 'later', 'caught', 'paused'].map((id) => [id, Date.now() + 1000 * hour])),
    runs: {}, waiting: {},
  }))
  const told: string[][] = []
  const start = async () => {
    startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => {}, undefined, undefined, undefined, (tasks) => told.push(tasks.map((t) => t.name)))
    // It looks at once itself: no other look is taken meanwhile.
    await new Promise((r) => setImmediate(r))
  }
  await start()
  try {
    const due = new Date(Date.now() + 1003 * hour)
    due.setMinutes(30, 0, 0)
    // Three times missed, and half an hour late for the last: too late for two, not for the third.
    await lookNow(due.getTime())
    assert.deepEqual(told.splice(0), [['Late', 'Later']])
    await lookNow(due.getTime() + 60_000)
    assert.equal(told.length, 0)
    stopScheduledTasks()
    await start()
    await lookNow(due.getTime() + 120_000)
    assert.equal(told.length, 0)
    // On time, nothing was missed.
    due.setHours(due.getHours() + 1, 1)
    await lookNow(due.getTime())
    assert.equal(told.length, 0)
  } finally {
    stopScheduledTasks()
  }
})

test("a bot's task looks in the bot's folder where the data is now", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  mkdirSync(join(dir, 'bots', 'helper'), { recursive: true })
  const gone = join(dir, 'before', 'bots', 'helper')
  const task = { enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: gone, prompt: 'Look', precheck: 'exit 0', createdAt: 1 }
  const tasks = [{ ...task, id: 't1', name: 'Of the bot', botId: 'bot_a' }, { ...task, id: 't2', name: 'Of a project' }]
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({ tasks, runs: {}, checkedAt: {}, waiting: {} }))
  startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => {}, () => true)
  try {
    // A project's folder that is gone is never taken for a bot's of the same name.
    assert.deepEqual(scheduledTasks().tasks.map((t) => t.cwd), [join(dir, 'bots', 'helper'), gone])
  } finally {
    stopScheduledTasks()
  }
})

test('a run given to a bot is recorded as failed once its turn failed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  let given: { taskId: string; at: number } | undefined
  startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => {}, (_bot, _name, _prompt, run) => ((given = run), true))
  try {
    saveScheduledTask({ id: 't1', name: 'Look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', botId: 'bot_a', createdAt: 1 })
    await runScheduledTaskNow('t1')
    const last = () => scheduledTasks().runs.t1?.at(-1)
    assert.equal(last()?.status, 'completed')
    botRunFailed({ taskId: 't1', at: given!.at + 1 }, 'Another')
    botRunFailed({ taskId: 'gone', at: 1 }, 'Another')
    assert.equal(last()?.status, 'completed')
    botRunFailed(given!, 'Not logged in')
    assert.equal(last()?.status, 'failed')
    assert.equal(last()?.detail, 'Given to the bot: Not logged in')
  } finally {
    stopScheduledTasks()
  }
})

test('a prompt that waits for its session: canceled, paused or never sent, its run says so, and the next run is not stacked on it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const held = new Set<string>()
  startScheduledTasks(dir, async (task) => (held.add(task.id), { ok: true, sessionId: 's_1' }), () => false, () => {}, undefined, undefined, () => held.size > 0, undefined, (id) => (held.delete(id) ? ['s_1'] : []))
  try {
    const task = { id: 't1', name: 'Look', enabled: true, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'claude', cwd: dir, prompt: 'Look', reuseSession: true, createdAt: 1 }
    saveScheduledTask(task)
    const runs = () => scheduledTasks().runs.t1!.map((r) => r.status)
    await runScheduledTaskNow('t1')
    await runScheduledTaskNow('t1')
    assert.deepEqual(runs(), ['started', 'skipped-running'])
    assert.equal(cancelWaitingPrompt('t1'), true)
    assert.equal(cancelWaitingPrompt('t1'), false)
    assert.deepEqual(runs(), ['skipped-canceled', 'skipped-running'])
    await runScheduledTaskNow('t1')
    // An edit keeps it waiting; pausing the task does not.
    saveScheduledTask({ ...task, name: 'Look again' }, true)
    assert.equal(held.size, 1)
    saveScheduledTask({ ...task, enabled: false })
    assert.deepEqual([held.size, runs().at(-1)], [0, 'skipped-canceled'])
    await runScheduledTaskNow('t1')
    held.clear()
    taskPromptNotSent('t1', 's_1')
    assert.equal(runs().at(-1), 'failed')
    await runScheduledTaskNow('t1')
    taskPromptNotSent('t1', 's_1', true)
    assert.equal(scheduledTasks().runs.t1!.at(-1)!.detail, 'It was not started in time')
    removeScheduledTask('t1')
    assert.equal(held.size, 0)
  } finally {
    stopScheduledTasks()
  }
})

test('the form edits only its fields and a late resume cannot bring back a removed task', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  startScheduledTasks(dir, async () => ({ ok: false, error: 'unused' }), () => false, () => {})
  try {
    const first = saveScheduledTask({ id: 't1', name: 'Look', enabled: false, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', catchUpMinutes: 20, createdAt: 1 })
    assert.ok(first)
    const id = first.id
    assert.ok(saveScheduledTask({ ...first, name: 'New name' }, true))
    const patch = scheduledTaskChanges(first, { ...first, prompt: 'New prompt', catchUpMinutes: undefined })
    assert.deepEqual(patch.fields, { prompt: 'New prompt', catchUpMinutes: undefined })
    const edited = saveScheduledTask(structuredClone(patch), 'patch')
    assert.ok(edited)
    assert.deepEqual([edited.name, edited.prompt, edited.catchUpMinutes, edited.enabled], ['New name', 'New prompt', undefined, false])
    const resumed = saveScheduledTask({ id, enabled: true }, 'enabled')
    assert.ok(resumed)
    assert.deepEqual([resumed.name, resumed.prompt, resumed.enabled], ['New name', 'New prompt', true])
    assert.ok(saveScheduledTask({ ...resumed, vendor: 'shell' }, true))
    assert.equal(saveScheduledTask(patch, 'patch'), null)
    assert.ok(removeScheduledTask(id))
    assert.equal(saveScheduledTask({ id, enabled: true }, 'enabled'), null)
    assert.equal(saveScheduledTask(patch, 'patch'), null)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'scheduled-tasks.json'), 'utf8')).tasks, [])
  } finally {
    stopScheduledTasks()
  }
})

test('changing agents does not inherit launch options or an account saved in another window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  startScheduledTasks(dir, async () => ({ ok: false, error: 'unused' }), () => false, () => {})
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    const opened = saveScheduledTask({ id: 't1', enabled: false, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look' })
    assert.ok(opened)
    const launch = { model: 'opus', permission: 'bypassPermissions' }
    const account = { name: 'Work', folder: join(dir, 'work') }
    const changed = saveScheduledTask({ ...opened, launch, account }, true)
    assert.deepEqual([changed?.launch, changed?.account], [launch, account])
    const patch = scheduledTaskChanges(opened, { ...opened, vendor: 'codex' })
    const saved = saveScheduledTask(structuredClone(patch), 'patch')
    assert.deepEqual([saved?.vendor, saved?.launch, saved?.account], ['codex', undefined, undefined])
    const bot = scheduledTaskChanges(opened, { ...opened, botId: 'helper' })
    assert.deepEqual(bot.fields, { botId: 'helper', launch: undefined, account: undefined })
  } finally {
    stopScheduledTasks()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('moving a task does not pick up commands or run settings saved for the old folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  startScheduledTasks(dir, async () => ({ ok: false, error: 'unused' }), () => false, () => {})
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    const opened = saveScheduledTask({ id: 't1', enabled: false, schedule: { kind: 'manual' }, vendor: 'shell', cwd: dir, prompt: 'Look' })
    assert.ok(opened)
    const changed = saveScheduledTask({ ...opened, precheck: 'echo ready', background: true }, true)
    assert.deepEqual([changed?.precheck, changed?.background], ['echo ready', true])
    const cwd = join(dir, 'next')
    const patch = scheduledTaskChanges(opened, { ...opened, cwd })
    const saved = saveScheduledTask(structuredClone(patch), 'patch')
    assert.deepEqual([saved?.cwd, saved?.precheck, saved?.background], [cwd, undefined, undefined])
    assert.ok(Object.hasOwn(patch.fields, 'worktree'))
  } finally {
    stopScheduledTasks()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('failed edits leave the schedule and pending prompts alone, even after disk space returns', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const file = join(dir, 'scheduled-tasks.json')
  const task = { id: 't1', name: 'Look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', createdAt: 1 }
  let changes = 0
  const dropped: string[] = []
  const start = async () => {
    startScheduledTasks(dir, async () => ({ ok: false, error: 'not here' }), () => false, () => { changes++ }, undefined, undefined, undefined, undefined, (id) => { dropped.push(id); return [] })
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  let code = ''
  const open = fs.openSync
  const mock = t.mock.method(fs, 'openSync', (path: string, flags: string, mode?: number) => {
    if (code && path === file + '.tmp') throw Object.assign(new Error(code), { code })
    return open(path, flags, mode)
  })
  syncBuiltinESMExports()
  try {
    await start()
    assert.ok(saveScheduledTask(task))
    const before = changes
    code = 'EACCES'
    assert.equal(saveScheduledTask({ ...task, id: 't2' }), null)
    assert.equal(saveScheduledTask({ ...task, name: 'Changed' }, true), null)
    assert.equal(saveScheduledTask({ ...task, enabled: false }), null)
    assert.equal(removeScheduledTask(task.id), false)
    code = 'ENOSPC'
    assert.equal(removeScheduledTask(task.id), false)
    assert.deepEqual(scheduledTasks().tasks.map((t) => [t.name, t.enabled]), [['Look', true]])
    assert.equal(changes, before)
    assert.deepEqual(dropped, [])
    code = ''
    tryWaiting()
    stopScheduledTasks()
    await start()
    assert.deepEqual(scheduledTasks().tasks.map((t) => [t.name, t.enabled]), [['Look', true]])
    assert.ok(saveScheduledTask({ ...task, enabled: false }))
    assert.deepEqual(dropped, ['t1'])
    stopScheduledTasks()
    await start()
    assert.equal(scheduledTasks().tasks[0]?.enabled, false)
    assert.equal(removeScheduledTask(task.id), true)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tasks, [])
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
    stopScheduledTasks()
    writeDone(file)
    rmSync(dir, { recursive: true, force: true })
  }
})

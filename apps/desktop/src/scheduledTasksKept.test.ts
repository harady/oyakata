// The scheduled tasks keep what a newer version saved that this one does not know (docs/development.md,
// Saved data): a task's unknown keys, a task of a kind it cannot read with its runs, and the file's
// other keys are written back as they were, for going back to that version.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'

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
const { botRunFailed, removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks, startScheduledTasks, stopScheduledTasks } = await import('./main/scheduledTasks.ts')

test('what a newer version saved in the scheduled tasks is written back as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stk-'))
  const file = join(dir, 'scheduled-tasks.json')
  const known = { id: 't1', name: 'Known', enabled: false, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', createdAt: 1, fromLater: { a: 1 } }
  const ofLaterKind = { id: 't2', name: 'Later', enabled: true, schedule: { kind: 'when-the-moon-is-full' }, vendor: 'claude', cwd: dir, prompt: 'Look', createdAt: 2 }
  const runs = { t1: [{ at: 1 }], t2: [{ at: 2 }] }
  // One not read with the ID of one read is not written back beside it.
  const sameId = { ...ofLaterKind, id: 't1' }
  writeFileSync(file, JSON.stringify({ tasks: [known, ofLaterKind, sameId], runs, checkedAt: { t2: 5 }, waiting: {}, laterKey: true }))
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

// A task that goes on in its previous run's session does not send its prompt there once that session
// may do more than the task starts with: it is paused, with the reason, as a chat's task is.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { REUSED_LOOSER, runScheduledTaskNow, scheduledTasks, startScheduledTasks, stopScheduledTasks, wakeTaskForPullRequest } = await import('./main/scheduledTasks.ts')
const { runDetail } = await import('./renderer/src/ownWords.ts')

async function setup(looser: boolean, over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-rsl-'))
  const task = { id: 't1', name: 'Look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look', reuseSession: true, createdAt: 1, ...over }
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({ tasks: [task], runs: { t1: [{ taskId: 't1', dueAt: 1, at: 1, status: 'started', sessionId: 's_1' }] }, checkedAt: {}, waiting: {}, ...more }))
  const it = { sent: [] as (string | undefined)[], asked: [] as string[], dropped: [] as string[] }
  startScheduledTasks(dir, async (t) => { it.sent.push(t.continueSessionId); return { ok: true, sessionId: 's_2' } }, () => false, () => {}, undefined, undefined, undefined, undefined, (id) => { it.dropped.push(id); return [] },
    { now: () => 'gone', folder: () => undefined, held: () => false, looser: (id) => { it.asked.push(id); return looser } })
  await new Promise((r) => setTimeout(r, 20))
  return it
}

test('its session may do more now: nothing is sent, the task is paused and says why', async () => {
  const it = await setup(true)
  try {
    const run = await runScheduledTaskNow('t1')
    assert.deepEqual([it.asked, it.sent, run?.status, run?.detail, scheduledTasks().tasks[0]!.enabled], [['s_1'], [], 'failed', REUSED_LOOSER, false])
    // What an earlier run left waiting for that session is let go too.
    assert.deepEqual(it.dropped, ['t1'])
    // The person reads why, in their words.
    const t = (s: string) => `«${s}»`
    assert.equal(runDetail(REUSED_LOOSER, t), t('Paused: the session it continues in now has more permissions than this task starts with'))
  } finally {
    stopScheduledTasks()
  }
})

test('its session may do no more: it goes on there as before', async () => {
  const it = await setup(false)
  try {
    const run = await runScheduledTaskNow('t1')
    assert.deepEqual([it.sent, run?.status, scheduledTasks().tasks[0]!.enabled, it.dropped], [['s_1'], 'started', true, []])
  } finally {
    stopScheduledTasks()
  }
})

test('paused so by news of its pull request, it is not said to have been run by hand', async () => {
  const it = await setup(true, { pullRequest: { number: 7 } })
  try {
    assert.equal(await wakeTaskForPullRequest('t1', 'NEWS'), true)
    const run = scheduledTasks().runs['t1']!.at(-1)!
    assert.deepEqual([it.sent, run.detail, run.manual], [[], REUSED_LOOSER, undefined])
  } finally {
    stopScheduledTasks()
  }
})

test('paused so while news waited for its machine: it is not shown as waiting for it any more', async () => {
  const at = Date.now()
  await setup(true, { cwd: 'ssh://box/home/me', pullRequest: { number: 7 } }, { news: { t1: at }, apart: { t1: { since: at, triedAt: at } } })
  try {
    assert.deepEqual(scheduledTasks().apart, { t1: at })
    await runScheduledTaskNow('t1')
    assert.deepEqual([scheduledTasks().tasks[0]!.enabled, scheduledTasks().apart], [false, {}])
  } finally {
    stopScheduledTasks()
  }
})

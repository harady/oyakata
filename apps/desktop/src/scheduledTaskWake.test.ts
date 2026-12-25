import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
const { endPullRequestWait, runScheduledTaskNow, scheduledTaskExists, scheduledTasks, startScheduledTasks, stopScheduledTasks, wakeTaskForPullRequest } = await import('./main/scheduledTasks.ts')

function setup(over: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-stw-'))
  const task = { id: 't1', name: 'Fix', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: dir, prompt: 'Look at it', pullRequest: { number: 7 }, createdAt: 1, ...over }
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({ tasks: [task], runs: {}, checkedAt: {}, waiting: {} }))
  const started: string[] = []
  const working = new Set<string>()
  const waiting = new Set<string>()
  startScheduledTasks(dir, async (t) => { started.push(t.prompt); return { ok: true, sessionId: 's1' } }, (id) => working.has(id), () => {}, () => true, () => {}, (id) => waiting.has(id))
  return { started, working, waiting }
}

test('news for a waiting task runs it with the news after its prompt, and not as run by hand', async () => {
  const { started } = setup()
  assert.equal(await wakeTaskForPullRequest('t1', 'NEWS'), true)
  assert.deepEqual(started, ['Look at it\n\nNEWS'])
  const run = scheduledTasks().runs.t1?.at(-1)
  assert.equal(run?.status, 'started')
  assert.equal(run?.detail, 'Pull request #7')
  assert.equal(run?.manual, undefined)
  stopScheduledTasks()
})

test('news is held while the last run is still going, then told', async () => {
  const { started, working } = setup()
  assert.equal(await wakeTaskForPullRequest('t1', 'ONE'), true)
  working.add('s1')
  assert.equal(await wakeTaskForPullRequest('t1', 'TWO'), false)
  assert.equal(started.length, 1)
  working.delete('s1')
  // Just started, its agent may not say yet that it is at work.
  assert.equal(await wakeTaskForPullRequest('t1', 'TWO'), false)
  scheduledTasks().runs.t1!.at(-1)!.at -= 60_000
  assert.equal(await wakeTaskForPullRequest('t1', 'TWO'), true)
  assert.equal(started.length, 2)
  stopScheduledTasks()
})

test('a run waiting for its folder to be trusted is not over: nothing is started beside it', async () => {
  const { started, waiting } = setup()
  await runScheduledTaskNow('t1')
  waiting.add('s1')
  assert.equal((await runScheduledTaskNow('t1'))?.status, 'skipped-running')
  assert.equal(await wakeTaskForPullRequest('t1', 'NEWS'), false)
  assert.equal(started.length, 1)
  waiting.delete('s1')
  assert.equal((await runScheduledTaskNow('t1'))?.status, 'started')
  stopScheduledTasks()
})

test('news for a paused or removed task is let go, not held', async () => {
  const paused = setup({ enabled: false })
  assert.equal(await wakeTaskForPullRequest('t1', 'NEWS'), true)
  assert.equal(paused.started.length, 0)
  assert.equal(await wakeTaskForPullRequest('nope', 'NEWS'), true)
  assert.equal(scheduledTaskExists('nope'), false)
  stopScheduledTasks()
})

test('when the wait is over the task stays, without its trigger', () => {
  setup()
  endPullRequestWait('t1')
  assert.equal(scheduledTaskExists('t1'), true)
  assert.equal(scheduledTasks().tasks[0]?.pullRequest, undefined)
  stopScheduledTasks()
})

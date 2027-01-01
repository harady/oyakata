import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ electron: 'export const powerMonitor = undefined' })
process.env.OYAKATA_SCHEDULED_APART_TRY_MS = '3600000'
const { tasksWaitingForPullRequest, scheduledTaskExists, endPullRequestWait, lookNow, runScheduledTaskNow, saveScheduledTask, scheduledMachineReached, scheduledTasks, startScheduledTasks, stopScheduledTasks, wakeTaskForPullRequest } = await import('./main/scheduledTasks.ts')
const { PullRequestWatches, taskOfWatcher, taskWatcher } = await import('./main/pullRequestWatches.ts')

const HOUR = 3_600_000
/** The last full hour: an hourly task was due then. */
const due = Math.floor(Date.now() / HOUR) * HOUR
// The clock starts 20 minutes past it and runs on: with the real one, another run could come due while a test runs.
const RealDate = Date
const ahead = due + HOUR / 3 - RealDate.now()
globalThis.Date = class extends RealDate {
  constructor(...args: [] | [number]) {
    super(...(args.length ? args : [RealDate.now() + ahead] as [number]))
  }
  static override now() { return RealDate.now() + ahead }
} as DateConstructor
const settled = () => new Promise((r) => setTimeout(r, 30))

type No = { why: string; apart: boolean } | null
async function setup(answers: Record<string, No>, over: Record<string, Record<string, unknown>> = {}, more: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-apart-'))
  const task = (id: string) => ({ id, name: id, enabled: true, schedule: { kind: 'cron', expression: '0 * * * *' }, vendor: 'claude', cwd: `ssh://${id.split('-')[0]}/home/me`, prompt: 'Look', createdAt: due - 1000, ...over[id] })
  const ids = Object.keys(answers)
  writeFileSync(join(dir, 'scheduled-tasks.json'), JSON.stringify({ tasks: ids.map(task), runs: {}, checkedAt: Object.fromEntries(ids.map((id) => [id, due - 1000])), waiting: {}, ...more }))
  const asked: string[] = []
  const started: string[] = []
  const told: [string, number][] = []
  const stopped: string[] = []
  const expired: string[] = []
  const prompts: string[] = []
  const news = { given: 0, give: () => {} }
  const untrusted = new Set<string>()
  const lost = new Set<string>()
  const atWork = new Set<string>()
  const box = { reached: (_id: string) => {} }
  /** What was started, and what was ended before it. */
  const order: string[] = []
  const startedOn: (number | undefined)[] = []
  startScheduledTasks(dir, async (t, replacedSeen) => (started.push(t.id), order.push(`start ${t.id}`), prompts.push(t.prompt), startedOn.push(replacedSeen), { ok: true, sessionId: `s-${t.id}` }), (id) => atWork.has(id), () => {}, undefined, undefined, undefined, undefined, undefined, undefined, {
    reach: async (t) => (asked.push(t.id), box.reached(t.id), answers[t.id]!),
    connected: (t) => !lost.has(t.id),
    untrusted: (t) => (untrusted.has(t.id) ? NOT_TRUSTED : null),
    replacedSeen: () => 3,
    endLeft: async (t, sessionId) => {
      await settled()
      order.push(`end ${sessionId}`)
    },
    waits: (t, at) => told.push([t.id, at]),
    expired: (t) => expired.push(t.id),
    stopped: (t) => stopped.push(t.id),
    giveNews: () => (news.given++, news.give()),
  })
  await settled()
  return { dir, asked, started, order, startedOn, prompts, news, told, expired, stopped, untrusted, lost, atWork, box, answers, kept: () => JSON.parse(readFileSync(join(dir, 'scheduled-tasks.json'), 'utf8')) }
}
const runs = (id: string) => (scheduledTasks().runs[id] ?? []).map((r) => r.status)
const NOT_TRUSTED = 'the folder is not trusted on box, so nothing was started: /home/me'
const APART: No = { why: 'could not connect', apart: true }

test('a run on a machine that is reached starts, once', async () => {
  const { asked, started } = await setup({ 'box-1': null })
  assert.deepEqual([asked, started, runs('box-1')], [['box-1'], ['box-1'], ['started']])
  await lookNow()
  assert.equal(started.length, 1)
  stopScheduledTasks()
})

test('the agent of the run before that was left there has ended before the next run starts', async () => {
  const { order } = await setup({ 'box-1': null })
  assert.deepEqual(order, ['start box-1'])
  await runScheduledTaskNow('box-1')
  assert.deepEqual(order, ['start box-1', 'end s-box-1', 'start box-1'])
  stopScheduledTasks()
})

test('one that is not waits, and holds up no other; reached for something else, it starts once', async () => {
  const { asked, started, answers, kept } = await setup({ 'box-1': APART, 'box-2': APART, 'spare-1': APART, 'near-1': null })
  assert.deepEqual(started, ['near-1'])
  assert.equal(runs('box-1').length, 0)
  assert.ok(kept().waiting['box-1'] === due && kept().apart['box-1'], JSON.stringify(kept()))
  // Not tried at every look.
  await lookNow()
  await settled()
  assert.equal(asked.length, 4)
  answers['box-1'] = answers['box-2'] = null
  scheduledMachineReached('ssh:box')
  await settled()
  await settled()
  assert.ok(started.includes('box-1') && !started.includes('spare-1'), started.join())
  assert.equal(started.filter((id) => id === 'box-1').length, 1)
  assert.equal(kept().apart['box-1'], undefined)
  stopScheduledTasks()
})

test('at a later time only the later run waits, and past its time none does', async () => {
  const { started, told } = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 90 } })
  assert.deepEqual(scheduledTasks().apart, { 'box-1': due })
  await lookNow(due + HOUR + 1000)
  await settled()
  assert.deepEqual(runs('box-1'), ['skipped-apart'])
  assert.equal(scheduledTasks().runs['box-1']![0]!.dueAt, due)
  assert.equal(scheduledTasks().runs['box-1']![0]!.detail, 'box')
  assert.deepEqual(scheduledTasks().apart, { 'box-1': due + HOUR })
  // Two hours on, the one of an hour ago is replaced; that of now waits.
  await lookNow(due + 2 * HOUR + 1000)
  await settled()
  assert.deepEqual(scheduledTasks().runs['box-1']!.map((r) => r.dueAt), [due, due + HOUR])
  // The person is told as it starts to wait, not again for the runs after it.
  assert.deepEqual(told, [['box-1', due]])
  assert.equal(started.length, 0)
  stopScheduledTasks()
  // A yearly task whose day is half a year off, so that no new run of it comes due here.
  const farDay = `0 0 1 ${(new Date().getMonth() + 6) % 12 + 1} *`
  const once = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 5, schedule: { kind: 'cron', expression: farDay } } }, { waiting: { 'box-1': Date.now() - 10 * 60_000 }, apart: { 'box-1': { since: 1, triedAt: Date.now() } } })
  assert.deepEqual(runs('box-1'), ['skipped-apart'])
  assert.deepEqual([once.started.length, Object.keys(once.kept().waiting).length, Object.keys(once.kept().apart).length], [0, 0, 0])
  stopScheduledTasks()
})

test('a machine reached just after the catch-up deadline cannot start the expired run', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due + 299_000 })
  const { started, asked, answers, kept } = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 5 } })
  t.after(stopScheduledTasks)
  answers['box-1'] = null
  scheduledMachineReached('ssh:box')
  assert.equal(asked.length, 2)
  t.mock.timers.setTime(due + 301_000)
  await settled()
  assert.deepEqual(started, [])
  assert.deepEqual(runs('box-1'), ['skipped-apart'])
  assert.deepEqual([kept().waiting, kept().apart], [{}, {}])
})

test('a machine reached exactly at the catch-up deadline can still start the run', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due + 299_000 })
  const { started, answers } = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 5 } })
  t.after(stopScheduledTasks)
  answers['box-1'] = null
  scheduledMachineReached('ssh:box')
  t.mock.timers.setTime(due + 300_000)
  await settled()
  assert.deepEqual(started, ['box-1'])
  assert.deepEqual(runs('box-1'), ['started'])
})

test('waiting for a free slot while connected does not expire a remote run', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due + 1000 })
  const { started, asked } = await setup({ one: null, two: null, 'box-1': null }, {
    one: { cwd: tmpdir() }, two: { cwd: tmpdir() }, 'box-1': { catchUpMinutes: 5 },
  })
  t.after(stopScheduledTasks)
  assert.deepEqual(started, ['one', 'two'])
  t.mock.timers.setTime(due + 600_000)
  await lookNow()
  await settled()
  await lookNow()
  assert.deepEqual(asked, ['box-1', 'box-1'])
  assert.deepEqual(runs('box-1'), ['started'])
})

test('what waiting does not mend is said at once', async () => {
  const { started } = await setup({ 'box-1': { why: 'the folder is not there on box', apart: false } })
  const [run] = scheduledTasks().runs['box-1']!
  assert.deepEqual([run!.status, run!.detail, started.length], ['failed', 'the folder is not there on box', 0])
  stopScheduledTasks()
})

test('run by hand, it does not wait: it fails, saying why', async () => {
  const { started } = await setup({ 'box-1': APART }, { 'box-1': { schedule: { kind: 'manual' } } })
  const run = await runScheduledTaskNow('box-1')
  assert.deepEqual([run?.status, run?.detail, run?.manual, started.length], ['failed', 'could not connect', true, 0])
  stopScheduledTasks()
})

test('paused, it no longer waits', async () => {
  const { answers, started, kept } = await setup({ 'box-1': APART })
  saveScheduledTask({ ...scheduledTasks().tasks[0]!, enabled: false })
  answers['box-1'] = null
  scheduledMachineReached('ssh:box')
  await settled()
  assert.deepEqual([started.length, Object.keys(kept().waiting).length, Object.keys(kept().apart).length], [0, 0, 0])
  stopScheduledTasks()
})

test('the app opened again tries at once', async () => {
  const { asked, started } = await setup({ 'box-1': null }, {}, { checkedAt: { 'box-1': Date.now() }, waiting: { 'box-1': due }, apart: { 'box-1': { since: due, triedAt: Date.now() } } })
  await settled()
  assert.deepEqual([asked, started], [['box-1'], ['box-1']])
  stopScheduledTasks()
})

test('with nothing else reaching the machine, it is tried again by itself', async () => {
  process.env.OYAKATA_SCHEDULED_APART_TRY_MS = '60'
  try {
    const { asked, started, answers } = await setup({ 'box-1': APART })
    assert.deepEqual([asked.length, started.length], [1, 0])
    answers['box-1'] = null
    // The look comes two seconds after the time at the soonest.
    for (let i = 0; i < 300 && !started.length; i++) await settled()
    assert.deepEqual(started, ['box-1'])
  } finally {
    process.env.OYAKATA_SCHEDULED_APART_TRY_MS = '3600000'
    stopScheduledTasks()
  }
})

test('the times that passed while a machine was away are not made up one by one: one run starts as it is back', async () => {
  const { started, answers } = await setup({ 'box-1': APART })
  for (const hours of [1, 2, 3, 4]) {
    await lookNow(due + hours * HOUR + 1000)
    await settled()
  }
  assert.equal(started.length, 0)
  answers['box-1'] = null
  // Told of it more than once, as when its chats and its folders are read on.
  for (let i = 0; i < 3; i++) scheduledMachineReached('ssh:box')
  await settled()
  await settled()
  assert.deepEqual(started, ['box-1'])
  assert.deepEqual(runs('box-1'), ['skipped-apart', 'skipped-apart', 'skipped-apart', 'skipped-apart', 'started'])
  stopScheduledTasks()
})

test('a run that waited too long for its machine is said not to have run, once through the night', async () => {
  const { told, expired, answers, started, lost } = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 30 } })
  for (const hours of [0, 1, 2]) {
    if (hours) {
      await lookNow(due + hours * HOUR + 1000)
      scheduledMachineReached('ssh:box')
      await settled()
      await settled()
    }
    await lookNow(due + hours * HOUR + 31 * 60_000)
    await settled()
  }
  assert.deepEqual([runs('box-1'), told.length, expired], [['skipped-apart', 'skipped-apart', 'skipped-apart'], 1, ['box-1']])
  // One that only gives way to a later run is not: that one starts.
  answers['box-1'] = null
  await lookNow(due + 3 * HOUR + 1000)
  await settled()
  await settled()
  assert.deepEqual([started, expired.length], [['box-1'], 1])
  // Gone once more after a run, it is said again.
  answers['box-1'] = APART
  lost.add('box-1')
  await lookNow(due + 4 * HOUR + 1000)
  await settled()
  await lookNow(due + 4 * HOUR + 31 * 60_000)
  await settled()
  assert.deepEqual([told.length, expired.length], [2, 2])
  stopScheduledTasks()
})

test('a machine reached a moment ago whose connection went is reached again, and what still works there is not started beside', async () => {
  const { asked, started, lost, atWork, box } = await setup({ 'box-1': null })
  // What it says as it is reached again: the run before works there.
  box.reached = (id) => void (lost.delete(id) && atWork.add(`s-${id}`))
  assert.deepEqual([asked, started], [['box-1'], ['box-1']])
  lost.add('box-1')
  await lookNow(due + HOUR + 1000)
  for (let i = 0; i < 100 && runs('box-1').length < 2; i++) await settled()
  assert.deepEqual([asked, started, runs('box-1')], [['box-1', 'box-1'], ['box-1'], ['started', 'skipped-running']])
  // Nor when the person runs it, its connection gone once more.
  lost.add('box-1')
  atWork.clear()
  assert.equal((await runScheduledTaskNow('box-1'))?.status, 'skipped-running')
  assert.deepEqual(started, ['box-1'])
  stopScheduledTasks()
})

test('in a folder not trusted any more nothing starts, and the person is told, once', async () => {
  const { started, stopped, untrusted, answers } = await setup({ 'box-1': APART })
  // Trust taken back, or another machine answers to the name, while the run waited.
  untrusted.add('box-1')
  answers['box-1'] = { why: NOT_TRUSTED, apart: false }
  scheduledMachineReached('ssh:box')
  await settled()
  await settled()
  assert.deepEqual([started.length, runs('box-1'), stopped], [0, ['failed'], ['box-1']])
  await lookNow(due + HOUR + 1000)
  await settled()
  assert.deepEqual([started.length, runs('box-1'), stopped], [0, ['failed', 'failed'], ['box-1']])
  // Trusted again, the next one starts.
  untrusted.clear()
  answers['box-1'] = null
  await lookNow(due + 2 * HOUR + 1000)
  await settled()
  await settled()
  assert.deepEqual(started, ['box-1'])
  stopScheduledTasks()
})

test('trust taken back between a machine being reached and the run starting stops it', async () => {
  const { asked, started, stopped, untrusted } = await setup({ 'box-1': null })
  assert.deepEqual([asked.length, started.length], [1, 1])
  untrusted.add('box-1')
  // Reached a moment ago: it is not asked for again, but the trust is.
  const run = await runScheduledTaskNow('box-1')
  assert.deepEqual([asked.length, started.length, run?.status, run?.detail, stopped], [1, 1, 'failed', NOT_TRUSTED, ['box-1']])
  stopScheduledTasks()
})

test('a run starts only on the machine whose folder was found trusted, looked at again as it starts', async () => {
  const { started, startedOn } = await setup({ 'box-1': null })
  assert.deepEqual([started, startedOn], [['box-1'], [3]])
  stopScheduledTasks()
  // Not trusted by the time its machine has answered for it, asked for by hand.
  const by = await setup({ 'box-2': APART })
  by.answers['box-2'] = null
  by.untrusted.add('box-2')
  const run = await runScheduledTaskNow('box-2')
  assert.deepEqual([by.started, run?.status, run?.detail], [[], 'failed', NOT_TRUSTED])
  stopScheduledTasks()
})

test('a machine that was away for a run no longer waiting is forgotten as the app starts', async () => {
  const long = { since: due - HOUR, triedAt: due - HOUR }
  const { kept } = await setup({ 'box-1': APART, 'box-2': APART }, { 'box-1': { enabled: false } }, { waiting: { 'box-2': due }, apart: { 'box-1': long, 'box-2': long } })
  await lookNow()
  await settled()
  assert.deepEqual(Object.keys(kept().apart), ['box-2'])
  stopScheduledTasks()
})

/** A task that waits for a pull request, and for no time. */
const onPr = { schedule: { kind: 'manual' }, pullRequest: { number: 7 } }

test('news of a pull request waits for the machine too, and runs once it is reached', async () => {
  const { asked, started, prompts, told, news, answers, kept } = await setup({ 'box-1': APART }, { 'box-1': onPr })
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  const cameAt = kept().news['box-1']
  assert.deepEqual([asked.length, told, runs('box-1'), scheduledTasks().apart], [1, [['box-1', cameAt]], [], { 'box-1': cameAt }])
  // Given again at every look at the pull request: not tried each time, and told once.
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE and TWO'), false)
  await settled()
  assert.deepEqual([asked.length, told.length, news.given], [1, 1, 0])
  answers['box-1'] = null
  scheduledMachineReached('ssh:box')
  assert.equal(news.given, 1)
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE and TWO'), false)
  await settled()
  assert.deepEqual([asked.length, news.given, started.length], [2, 2, 0])
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE and TWO'), true)
  assert.deepEqual([prompts, runs('box-1')], [['Look\n\nONE and TWO'], ['started']])
  assert.deepEqual([kept().news, kept().apart, scheduledTasks().apart], [{}, {}, {}])
  stopScheduledTasks()
})

test('news that waited past the time a run may be caught up with is let go, saying so', async () => {
  const old = Date.now() - 10 * 60_000
  const { started, kept } = await setup({ 'box-1': APART }, { 'box-1': { ...onPr, catchUpMinutes: 5 } }, { news: { 'box-1': old }, apart: { 'box-1': { since: old, triedAt: old } } })
  // Its machine is tried once more first, as the app was closed.
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), true)
  const [run] = scheduledTasks().runs['box-1']!
  assert.deepEqual([run!.status, run!.detail, run!.dueAt, started.length], ['skipped-apart', 'box', old, 0])
  assert.deepEqual([kept().news, kept().apart], [{}, {}])
  stopScheduledTasks()
})

test('the first successful connection after restart delivers news that may have arrived while closed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due + 60 * 60_000 })
  const { prompts } = await setup({ 'box-1': null }, { 'box-1': { ...onPr, catchUpMinutes: 5 } }, {
    news: { 'box-1': due }, apart: { 'box-1': { since: due, triedAt: due } },
  })
  t.after(stopScheduledTasks)
  assert.equal(await wakeTaskForPullRequest('box-1', 'NEW'), false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'NEW'), true)
  assert.deepEqual(runs('box-1'), ['started'])
  assert.deepEqual(prompts, ['Look\n\nNEW'])
})

test('news that expires during reconnection does not start a run', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due })
  const { started, answers, kept } = await setup({ 'box-1': APART }, { 'box-1': { ...onPr, catchUpMinutes: 5 } })
  t.after(stopScheduledTasks)
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  answers['box-1'] = null
  t.mock.timers.setTime(due + 299_000)
  scheduledMachineReached('ssh:box')
  const retry = wakeTaskForPullRequest('box-1', 'ONE')
  t.mock.timers.setTime(due + 301_000)
  assert.equal(await retry, false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), true)
  assert.deepEqual(started, [])
  assert.deepEqual(runs('box-1'), ['skipped-apart'])
  assert.deepEqual([kept().news, kept().apart], [{}, {}])
})

test('news held for another run while connected does not expire', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: due })
  const { prompts } = await setup({ 'box-1': null }, { 'box-1': { ...onPr, catchUpMinutes: 5 } })
  t.after(stopScheduledTasks)
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  assert.equal((await runScheduledTaskNow('box-1'))?.status, 'started')
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  t.mock.timers.setTime(due + 540_000)
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), true)
  assert.deepEqual(prompts, ['Look', 'Look\n\nONE'])
})

test('newer news starts the wait anew', async () => {
  const old = Date.now() - 10 * 60_000
  await setup({ 'box-1': APART }, { 'box-1': { ...onPr, catchUpMinutes: 5 } }, { news: { 'box-1': old }, apart: { 'box-1': { since: old, triedAt: old } } })
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE and TWO'), false)
  assert.ok(scheduledTasks().apart['box-1']! > old)
  assert.deepEqual(runs('box-1'), [])
  stopScheduledTasks()
})

test('what waiting does not mend is said of news too, and the news is let go', async () => {
  const { started, stopped, untrusted } = await setup({ 'box-1': { why: NOT_TRUSTED, apart: false } }, { 'box-1': onPr })
  untrusted.add('box-1')
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  await settled()
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), true)
  assert.deepEqual([runs('box-1'), scheduledTasks().runs['box-1']![0]!.detail, stopped, started.length], [['failed'], NOT_TRUSTED, ['box-1'], 0])
  stopScheduledTasks()
})

test('paused, or with its pull request over, a task waits for no machine for news', async () => {
  for (const over of [() => saveScheduledTask({ ...scheduledTasks().tasks[0]!, enabled: false }), () => endPullRequestWait('box-1')]) {
    const { kept } = await setup({ 'box-1': APART }, { 'box-1': onPr })
    await wakeTaskForPullRequest('box-1', 'ONE')
    await settled()
    assert.equal(Object.keys(scheduledTasks().apart).length, 1)
    over()
    assert.deepEqual([scheduledTasks().apart, kept().news, kept().apart], [{}, {}, {}])
    stopScheduledTasks()
  }
})

test('the last word on a pull request is not held: it is not given again', async () => {
  const { started, told } = await setup({ 'box-1': APART }, { 'box-1': onPr })
  assert.equal(await wakeTaskForPullRequest('box-1', 'OVER', true), true)
  assert.deepEqual([runs('box-1'), started.length, told.length, scheduledTasks().apart], [['failed'], 0, 0, {}])
  stopScheduledTasks()
})

test('news for another machine survives a lost watch only with its matching backup', async () => {
  for (const source of ['matching', 'absent', 'another number', 'another task', 'old watch', 'already sent', 'two matches']) {
    const newsAt = Date.now()
    const { dir, prompts, news, kept } = await setup({ 'box-1': null }, { 'box-1': onPr }, {
      news: { 'box-1': newsAt }, apart: { 'box-1': { since: newsAt, triedAt: newsAt } },
    })
    const file = join(dir, 'pr-watches.json')
    const watch = {
      id: 'w1', by: taskWatcher(source === 'another task' ? 'box-2' : 'box-1'), number: source === 'another number' ? 8 : 7,
      root: '/original', createdAt: source === 'old watch' ? 1 : newsAt - 10, until: newsAt + HOUR,
      held: source === 'already sent' ? [] : [{ kind: 'checks', names: ['lint'], links: [] }],
    }
    writeFileSync(file, JSON.stringify({ version: 2, watches: [] }))
    if (source !== 'absent') writeFileSync(file + '.bak', JSON.stringify({ version: 2, watches: source === 'two matches' ? [watch, { ...watch, root: '/other' }] : [watch] }))
    const roots: string[] = []
    const watches = new PullRequestWatches({
      now: Date.now,
      read: async (root) => {
        roots.push(root)
        return new Map([[7, { url: 'https://github.com/o/r/pull/7', snapshot: { state: 'open' as const, head: 'h1', checks: [], comments: [], actor: 'me' } }]])
      },
      wake: (by, text, last) => wakeTaskForPullRequest(taskOfWatcher(by)!, text, last),
    })
    try {
      const pending = tasksWaitingForPullRequest()
      watches.restore(file, (by) => scheduledTaskExists(taskOfWatcher(by)!), pending)
      news.give = () => watches.lookSoon()
      const asked: string[] = []
      await watches.watchTasksAgain(tasksWaitingForPullRequest, async (folder) => { asked.push(folder); return '/wrong' })
      assert.deepEqual(asked, [])
      await watches.look()
      scheduledMachineReached('ssh:box')
      await settled()
      await watches.look()
      await settled()
      if (source === 'matching') {
        assert.deepEqual([...new Set(roots)], ['/original'])
        assert.equal(prompts.length, 1)
        assert.match(prompts[0]!, /lint/)
        assert.deepEqual([kept().news, scheduledTasks().apart], [{}, {}])
      } else {
        assert.deepEqual([roots, prompts], [[], []], source)
      }
    } finally {
      watches.stop()
      stopScheduledTasks()
    }
  }
})

test('a watch for an unreadable task is kept intact and inactive while other watches are saved', async () => {
  const { dir } = await setup({ 'box-1': null }, { 'box-1': { schedule: { kind: 'future' }, pullRequest: { number: 7 } } })
  const file = join(dir, 'pr-watches.json')
  const watch = { id: 'w1', root: '/r', number: 7, by: taskWatcher('box-1'), until: Date.now() + HOUR,
    held: [{ kind: 'checks', names: ['lint'], links: [] }], future: true }
  writeFileSync(file, JSON.stringify({ version: 2, watches: [watch] }))
  let reads = 0
  const watches = new PullRequestWatches({ now: Date.now, read: async () => { reads++; return new Map() }, wake: () => true })
  try {
    watches.restore(file, (by) => scheduledTaskExists(taskOfWatcher(by)!))
    await watches.look()
    assert.equal(reads, 0)
    assert.deepEqual(watches.all(), [])
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).watches, [watch])
  } finally {
    watches.stop()
    stopScheduledTasks()
  }
})

test('all that came of a pull request while the machine was away goes in one run', async () => {
  const { dir, prompts, news, answers } = await setup({ 'box-1': APART }, { 'box-1': onPr })
  let now = Date.now()
  let snapshot: Record<string, unknown> = {}
  const watches = new PullRequestWatches({
    now: () => now,
    read: async () => new Map([[7, { url: 'https://github.com/o/r/pull/7', snapshot: { state: 'open', head: 'h1', checks: [], comments: [], actor: 'me', ...snapshot } as never }]]),
    wake: (by, text, last) => wakeTaskForPullRequest(taskOfWatcher(by)!, text, last),
  })
  watches.restore(join(dir, 'pr-watches.json'), () => true)
  news.give = () => watches.lookSoon()
  watches.add({ root: '/r', number: 7, by: taskWatcher('box-1') })
  const look = async () => {
    now += 120_000
    await watches.look()
    await settled()
  }
  await look()
  snapshot = { checks: [{ name: 'lint', state: 'fail', link: 'https://github.com/o/r/actions/runs/1/job/1' }] }
  await look()
  snapshot = { head: 'h2', checks: [{ name: 'unit', state: 'fail', link: 'https://github.com/o/r/actions/runs/2/job/1' }] }
  await look()
  assert.equal(prompts.length, 0)
  answers['box-1'] = null
  scheduledMachineReached('ssh:box')
  for (let i = 0; i < 20 && !prompts.length; i++) await settled()
  assert.equal(prompts.length, 1)
  assert.match(prompts[0]!, /lint[\s\S]*unit/)
  await look()
  assert.equal(prompts.length, 1)
  watches.stop()
  stopScheduledTasks()
})

test('run by hand as its machine is back, the run that waited does not start beside it', async () => {
  const { started, answers, kept } = await setup({ 'box-1': APART })
  answers['box-1'] = null
  const byHand = runScheduledTaskNow('box-1')
  scheduledMachineReached('ssh:box')
  assert.equal((await byHand)?.status, 'started')
  scheduledMachineReached('ssh:box')
  await settled()
  await lookNow()
  await settled()
  assert.deepEqual([started, runs('box-1')], [['box-1'], ['started', 'skipped-running']])
  assert.equal(scheduledTasks().runs['box-1']![1]!.dueAt, due)
  assert.deepEqual([kept().waiting, kept().apart], [{}, {}])
  stopScheduledTasks()
})

test('news of a pull request does not start a run beside one that has just started', async () => {
  const { started, prompts, answers } = await setup({ 'box-1': APART }, { 'box-1': { pullRequest: { number: 7 } } })
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  answers['box-1'] = null
  // Both the run that was due and the news wait for the machine: the run that was due goes first.
  scheduledMachineReached('ssh:box')
  await settled()
  await settled()
  assert.deepEqual(started, ['box-1'])
  assert.equal(await wakeTaskForPullRequest('box-1', 'ONE'), false)
  assert.deepEqual(prompts, ['Look'])
  // The last word is not given again: it is not held.
  assert.equal(await wakeTaskForPullRequest('box-1', 'OVER', true), true)
  stopScheduledTasks()
})

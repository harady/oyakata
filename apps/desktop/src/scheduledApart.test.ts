import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ electron: 'export const powerMonitor = undefined' })
process.env.OYAKATA_SCHEDULED_APART_TRY_MS = '3600000'
const { lookNow, runScheduledTaskNow, saveScheduledTask, scheduledMachineReached, scheduledTasks, startScheduledTasks, stopScheduledTasks } = await import('./main/scheduledTasks.ts')

const HOUR = 3_600_000
/** The last full hour: an hourly task was due then. */
const due = Math.floor(Date.now() / HOUR) * HOUR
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
  const untrusted = new Set<string>()
  startScheduledTasks(dir, async (t) => (started.push(t.id), { ok: true, sessionId: `s-${t.id}` }), () => false, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, {
    reach: async (t) => (asked.push(t.id), answers[t.id]!),
    untrusted: (t) => (untrusted.has(t.id) ? NOT_TRUSTED : null),
    waits: (t, at) => told.push([t.id, at]),
    stopped: (t) => stopped.push(t.id),
  })
  await settled()
  return { asked, started, told, stopped, untrusted, answers, kept: () => JSON.parse(readFileSync(join(dir, 'scheduled-tasks.json'), 'utf8')) }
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
  const once = await setup({ 'box-1': APART }, { 'box-1': { catchUpMinutes: 5, schedule: { kind: 'cron', expression: '0 0 1 1 *' } } }, { waiting: { 'box-1': Date.now() - 10 * 60_000 }, apart: { 'box-1': { since: 1, triedAt: Date.now() } } })
  assert.deepEqual(runs('box-1'), ['skipped-apart'])
  assert.deepEqual([once.started.length, Object.keys(once.kept().waiting).length, Object.keys(once.kept().apart).length], [0, 0, 0])
  stopScheduledTasks()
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

test('a machine that was away for a run no longer waiting is forgotten as the app starts', async () => {
  const long = { since: due - HOUR, triedAt: due - HOUR }
  const { kept } = await setup({ 'box-1': APART, 'box-2': APART }, { 'box-1': { enabled: false } }, { waiting: { 'box-2': due }, apart: { 'box-1': long, 'box-2': long } })
  await lookNow()
  await settled()
  assert.deepEqual(Object.keys(kept().apart), ['box-2'])
  stopScheduledTasks()
})

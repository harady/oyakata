import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addRuns, apartTryAfterMs, cleanCatchUpMinutes, lastLine, cleanPrecheck, decideDue, dueBetween, lastRunGivenToBot, nextDue, parseCron, parseSchedule, parseTask, pastCatchUp, runsSkippedFor, runsUnseenCommand, SCHEDULED_RUNS_KEPT, whyUnreachedLine, type ScheduledRun, type Schedule } from './index.ts'
import { toldPermission } from './settings.ts'

// Local times, so the checks read the same in any time zone. 2026-12-07 is a Monday.
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime()
const show = (t: number | null) => (t === null ? null : new Date(t).toString().slice(0, 21))

test('the runs skipped while the last one is still going are counted for its session alone', () => {
  const run = (status: ScheduledRun['status'], sessionId?: string): ScheduledRun => ({ taskId: 't', dueAt: 1, at: 1, status, ...(sessionId ? { sessionId } : {}) })
  const skips = (list: ScheduledRun[], id: string, since = 1) => runsSkippedFor(list, id, since)
  const runs = [run('started', 's_1'), run('skipped-running'), run('started', 's_2'), run('skipped-running'), run('skipped-missed'), run('skipped-running')]
  assert.deepEqual(skips(runs, 's_2'), { count: 2, more: false }, 'not one missed while the app was closed')
  assert.equal(skips(runs, 's_1'), undefined, 'an earlier run’s session')
  assert.deepEqual(skips([...runs, run('started', 's_3')], 's_3'), { count: 0, more: false })
  assert.equal(skips([], 's_1'), undefined)
  assert.equal(skips([...runs, { ...run('skipped-running'), at: 5 }], 's_2', 5)!.count, 1, 'those before it asked are left out')
  const busy = Array.from({ length: 60 }, (_, i) => run('started', `d_${i}`)).concat(run('skipped-running'), run('skipped-running'), run('skipped-running')).reduce((all, r) => addRuns(all, [r]), [] as ScheduledRun[])
  assert.deepEqual(skips(busy, 'd_59'), { count: 3, more: false }, 'a full list with none of these gone')
  // However many are skipped, the one that started stays, and its session is still known to be going.
  const long = Array.from({ length: 200 }, () => run('skipped-running')).reduce((all, r) => addRuns(all, [r]), runs)
  assert.equal(long.length, SCHEDULED_RUNS_KEPT)
  assert.equal(long[0]!.sessionId, 's_2')
  assert.deepEqual(skips(long, 's_2'), { count: SCHEDULED_RUNS_KEPT - 1, more: true })
})

test('the usual schedules come due at their next minute, never at the one asked from', () => {
  assert.equal(show(nextDue({ kind: 'hourly', minute: 15 }, at(2026, 12, 7, 9, 10))), show(at(2026, 12, 7, 9, 15)))
  assert.equal(show(nextDue({ kind: 'hourly', minute: 15 }, at(2026, 12, 7, 9, 15))), show(at(2026, 12, 7, 10, 15)))
  assert.equal(show(nextDue({ kind: 'hourly', minute: 15 }, at(2026, 12, 7, 9, 15, 30))), show(at(2026, 12, 7, 10, 15)))
  assert.equal(show(nextDue({ kind: 'daily', hour: 8, minute: 0 }, at(2026, 12, 7, 9, 0))), show(at(2026, 12, 8, 8, 0)))
  // Friday evening: weekdays skip to Monday.
  assert.equal(show(nextDue({ kind: 'weekdays', hour: 9, minute: 30 }, at(2026, 12, 11, 18, 0))), show(at(2026, 12, 14, 9, 30)))
  // Tuesdays and Thursdays.
  assert.equal(show(nextDue({ kind: 'weekly', days: [2, 4], hour: 7, minute: 5 }, at(2026, 12, 8, 7, 5))), show(at(2026, 12, 10, 7, 5)))
  // Across a month and a year.
  assert.equal(show(nextDue({ kind: 'daily', hour: 0, minute: 0 }, at(2026, 12, 31, 12, 0))), show(at(2027, 1, 1, 0, 0)))
})

test('cron lines: lists, ranges, steps, either day, Sunday as 0 or 7, and the 29th of February', () => {
  const cron = (expression: string): Schedule => ({ kind: 'cron', expression })
  assert.equal(show(nextDue(cron('*/20 9-10 * * 1-5'), at(2026, 12, 7, 10, 41))), show(at(2026, 12, 8, 9, 0)))
  assert.equal(show(nextDue(cron('0 12 * * 7'), at(2026, 12, 7))), show(at(2026, 12, 13, 12, 0)))
  assert.equal(show(nextDue(cron('0 12 * * 0'), at(2026, 12, 7))), show(at(2026, 12, 13, 12, 0)))
  // Day of the month and of the week both given: either matches (the 10th, or a Saturday).
  assert.equal(show(nextDue(cron('0 6 10 * 6'), at(2026, 12, 7))), show(at(2026, 12, 10, 6, 0)))
  assert.equal(show(nextDue(cron('0 6 10 * 6'), at(2026, 12, 10, 6, 0))), show(at(2026, 12, 12, 6, 0)))
  const started = Date.now()
  assert.equal(show(nextDue(cron('0 0 29 2 *'), at(2026, 12, 7))), show(at(2028, 2, 29, 0, 0)))
  assert.ok(Date.now() - started < 500, 'a rare time is found without trying each minute')
  // Never (the 31st of February): none, and quickly.
  assert.equal(nextDue(cron('0 0 31 2 *'), at(2026, 12, 7)), null)
  for (const bad of ['', '* * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '*/0 * * * *', '5-1 * * * *', 'a * * * *']) {
    assert.equal(parseCron(bad), null, bad)
  }
})

test('schedules as saved are checked', () => {
  assert.deepEqual(parseSchedule({ kind: 'weekly', days: [4, 2], hour: 7, minute: 5 }), { kind: 'weekly', days: [2, 4], hour: 7, minute: 5 })
  assert.deepEqual(parseSchedule({ kind: 'cron', expression: ' 0 9 * * 1 ' }), { kind: 'cron', expression: '0 9 * * 1' })
  for (const bad of [null, {}, { kind: 'hourly', minute: 60 }, { kind: 'daily', hour: 24, minute: 0 }, { kind: 'weekly', days: [], hour: 1, minute: 0 }, { kind: 'weekly', days: [7], hour: 1, minute: 0 }, { kind: 'cron', expression: 'x' }, { kind: 'often' }]) {
    assert.equal(parseSchedule(bad), null, JSON.stringify(bad))
  }
})

test('a manual task has no time: never due, however long it is looked at', () => {
  assert.deepEqual(parseSchedule({ kind: 'manual' }), { kind: 'manual' })
  const task = { id: 't3', enabled: true, schedule: { kind: 'manual' } as Schedule }
  assert.equal(nextDue(task.schedule, at(2026, 12, 7, 9, 0)), null)
  assert.deepEqual(dueBetween(task.schedule, at(2026, 11, 1), at(2026, 12, 7, 9, 0)), [])
  assert.deepEqual(decideDue(task, at(2026, 11, 1), at(2026, 12, 7, 9, 0), false), { run: null, skipped: [] })
})

test('what a task does now: the latest due time runs, missed ones before it are only recorded', () => {
  const task = { id: 't1', enabled: true, schedule: { kind: 'hourly', minute: 0 } as Schedule }
  // Looked at each minute: nothing, then the hour.
  assert.deepEqual(decideDue(task, at(2026, 12, 7, 9, 58), at(2026, 12, 7, 9, 59), false), { run: null, skipped: [] })
  assert.deepEqual(decideDue(task, at(2026, 12, 7, 9, 59), at(2026, 12, 7, 10, 0, 20), false), { run: at(2026, 12, 7, 10, 0), skipped: [] })
  // Back after three hours asleep: the latest runs, the two before are skipped as missed.
  const back = decideDue(task, at(2026, 12, 7, 9, 30), at(2026, 12, 7, 12, 10), false)
  assert.equal(back.run, at(2026, 12, 7, 12, 0))
  assert.deepEqual(back.skipped.map((r) => [show(r.dueAt), r.status]), [[show(at(2026, 12, 7, 10, 0)), 'skipped-missed'], [show(at(2026, 12, 7, 11, 0)), 'skipped-missed']])
  // Its previous run still going: skipped, and said why.
  const busy = decideDue(task, at(2026, 12, 7, 9, 59), at(2026, 12, 7, 10, 0), true)
  assert.equal(busy.run, null)
  assert.deepEqual(busy.skipped.map((r) => r.status), ['skipped-running'])
  // Paused: nothing.
  assert.deepEqual(decideDue({ ...task, enabled: false }, at(2026, 12, 7, 9, 0), at(2026, 12, 7, 12, 0), false), { run: null, skipped: [] })
})

test('after a long time away, only the last week is looked at, and many missed times make few records', () => {
  const task = { id: 't1', enabled: true, schedule: { kind: 'hourly', minute: 0 } as Schedule }
  const back = decideDue(task, at(2026, 11, 1), at(2026, 12, 7, 12, 30), false)
  assert.equal(back.run, at(2026, 12, 7, 12, 0))
  assert.equal(back.skipped.length, 20)
  assert.match(back.skipped[0]!.detail ?? '', /^\d+ times missed up to this one$/)
  // A daily task last due more than a week ago runs nothing older than a week.
  const daily = { id: 't2', enabled: true, schedule: { kind: 'daily', hour: 3, minute: 0 } as Schedule }
  const old = decideDue(daily, at(2026, 11, 1), at(2026, 12, 7, 2, 0), false)
  assert.equal(old.run, at(2026, 12, 6, 3, 0))
  assert.ok(dueBetween(daily.schedule, at(2026, 11, 30, 2, 0), at(2026, 12, 7, 2, 0)).length === 7)
})

test('a shorter catch-up window skips the latest missed run only once it is too old', () => {
  const task = { id: 't1', enabled: true, schedule: { kind: 'hourly', minute: 0 } as Schedule, catchUpMinutes: 15 }
  const lastCheck = at(2026, 12, 7, 9, 30)
  const due = at(2026, 12, 7, 10)
  assert.deepEqual(decideDue(task, lastCheck, at(2026, 12, 7, 10, 15), false), { run: due, skipped: [] })
  const late = at(2026, 12, 7, 10, 15, 1)
  assert.deepEqual(decideDue(task, lastCheck, late, false), {
    run: null,
    skipped: [{ taskId: task.id, dueAt: due, at: late, status: 'skipped-missed' }],
  })
  assert.equal(decideDue({ ...task, catchUpMinutes: undefined }, lastCheck, late, false).run, due)
  assert.equal(cleanCatchUpMinutes(30), 30)
  for (const invalid of [undefined, 0, -1, 0.5, 10081, '30']) assert.equal(cleanCatchUpMinutes(invalid), undefined)
})

test('a task keeps its latest runs only', () => {
  const run = (i: number): ScheduledRun => ({ taskId: 't', dueAt: i, at: i, status: 'started' })
  const many = addRuns(Array.from({ length: SCHEDULED_RUNS_KEPT }, (_, i) => run(i)), [run(1000), run(1001)])
  assert.equal(many.length, SCHEDULED_RUNS_KEPT)
  assert.deepEqual(many.slice(-2).map((r) => r.dueAt), [1000, 1001])
  assert.equal(many[0]!.dueAt, 2)
})

test("a task's check is kept as one trimmed line, or dropped when empty", () => {
  assert.equal(cleanPrecheck('  git diff --quiet  '), 'git diff --quiet')
  assert.equal(cleanPrecheck('a' + String.fromCharCode(13, 10) + 'b'), 'a b')
  assert.equal(cleanPrecheck('   '), undefined)
  assert.equal(cleanPrecheck(5), undefined)
})

test('the last line a background run wrote is kept plain and short', () => {
  assert.equal(lastLine('start\r\n\x1b[32mdone 3 files\x1b[0m\r\n\r\n'), 'done 3 files')
  assert.equal(lastLine(''), '')
  assert.equal(lastLine('x'.repeat(300)).length, 201)
})

test('a task keeps its pull request trigger only when it is a number, with the signals it knows', () => {
  const base = { id: 't1', name: 'Fix', schedule: { kind: 'manual' }, vendor: 'claude', cwd: '/r', prompt: 'p' }
  assert.deepEqual(parseTask({ ...base, pullRequest: { number: 9, signals: ['checks', 'push', 3] } })?.pullRequest, { number: 9, signals: ['checks'] })
  assert.deepEqual(parseTask({ ...base, pullRequest: { number: 9 } })?.pullRequest, { number: 9 })
  for (const bad of [{ number: 0 }, { number: 1.5 }, { number: '4' }, 'x', null]) assert.equal(parseTask({ ...base, pullRequest: bad })?.pullRequest, undefined)
  assert.equal(parseTask({ ...base, vendor: 'shell', pullRequest: { number: 9 } })?.pullRequest, undefined)
})

test('a task keeps the account its runs use, where there can be one', () => {
  const second = { name: 'Second', folder: '/home/me/.claude-second' }
  const base = { id: 't1', name: 'Fix', schedule: { kind: 'manual' }, vendor: 'claude', cwd: '/r', prompt: 'p', account: second }
  assert.deepEqual(parseTask(base)?.account, second)
  assert.equal('account' in parseTask({ ...base, account: undefined })!, false)
  for (const other of [{ vendor: 'shell' }, { vendor: 'antigravity' }, { botId: 'b1' }, { cwd: 'wsl://Ubuntu/home/me/r' }, { chat: { sessionId: 's1' } }, { account: { name: 'Second', folder: 'not/full' } }]) assert.equal(parseTask({ ...base, ...other })?.account, undefined, JSON.stringify(other))
})

test('a task due every minute, back after more than a week, still runs for the latest minute', () => {
  const now = new Date(2027, 0, 20, 12, 0, 30).getTime()
  const every = { id: 't', enabled: true, schedule: { kind: 'cron' as const, expression: '* * * * *' }, catchUpMinutes: 5 }
  const decision = decideDue(every, now - 10 * 24 * 60 * 60_000, now, false)
  assert.equal(decision.run, new Date(2027, 0, 20, 12, 0).getTime())
})

test('a task runs a command unseen in the background, or as its check', () => {
  const task = { vendor: 'shell' as const, schedule: { kind: 'hourly' as const, minute: 0 } }
  assert.equal(runsUnseenCommand(task), false)
  assert.equal(runsUnseenCommand({ ...task, background: true }), true)
  assert.equal(runsUnseenCommand({ ...task, precheck: 'exit 0' }), true)
  assert.equal(runsUnseenCommand({ ...task, precheck: ' ' }), false)
  // The check of a task run by hand only is never run.
  assert.equal(runsUnseenCommand({ ...task, precheck: 'exit 0', schedule: { kind: 'manual' } }), false)
})

test('a machine that cannot be reached is tried every five minutes for an hour, then every half hour', () => {
  const min = 60_000
  assert.equal(apartTryAfterMs(0, 0), 5 * min)
  assert.equal(apartTryAfterMs(0, 59 * min), 5 * min)
  assert.equal(apartTryAfterMs(0, 60 * min), 30 * min)
  assert.equal(pastCatchUp({ catchUpMinutes: 90 }, 0, 90 * min), false)
  assert.equal(pastCatchUp({ catchUpMinutes: 90 }, 0, 91 * min), true)
  assert.equal(pastCatchUp({}, 0, 6 * 24 * 60 * min), false)
})

test('an agent on another machine is told its permission mode when nobody looks first', () => {
  assert.equal(toldPermission('claude', undefined)?.permission, 'manual')
  assert.deepEqual(toldPermission('codex', { model: 'x' }), { model: 'x', permission: 'workspace-write' })
  assert.deepEqual(toldPermission('claude', { permission: 'plan' }), { permission: 'plan' })
  assert.equal(toldPermission('shell', undefined), undefined)
})

test('the last run given to a bot is not one from before the task was the bot’s', () => {
  const run = (at: number, more: Partial<ScheduledRun>): ScheduledRun => ({ taskId: 't', dueAt: at, at, status: 'completed', ...more })
  const session = run(1, { sessionId: 's_1' })
  const command = run(2, { detail: 'exit code 0' })
  assert.equal(lastRunGivenToBot([command, session]), undefined)
  const given = run(3, { detail: 'Given to the bot' })
  const changed = run(4, { detail: 'Given to the bot: #12 was merged' })
  assert.equal(lastRunGivenToBot([given, command, session]), given)
  assert.equal(lastRunGivenToBot([run(5, { status: 'failed', detail: 'The bot is not there any more' }), changed, given]), changed)
})

test('why a machine could not be reached is one short line with no key in it', () => {
  assert.equal(whyUnreachedLine('debug1: identity file /home/me/.ssh/id\r\n\x1b[31mme@box: Permission denied (publickey).\x1b[0m\r\n'), 'me@box: Permission denied (publickey).')
  const key = `sk-ant-${'api03-'}${'aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0z'.repeat(3)}`
  const line = whyUnreachedLine(`banner\nproxy: refused token ${key}`)
  assert.ok(line.startsWith('proxy: refused token') && !line.includes('aB3dE5gH7jK9'), line)
  assert.ok(whyUnreachedLine('x'.repeat(5000)).length <= 201)
})

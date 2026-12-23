// What follows the computer's calendar, in time zones other than the one this happens to run in.
// Node reads TZ again when it is assigned, and each test file runs in a process of its own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memoryTidyHour } from './botMemoryTidy.ts'
import { nextLocalMidnight } from './botWakes.ts'
import { lookAroundDue } from './lookAround.ts'
import { decideDue, dueBetween, nextDue, type Schedule } from './scheduled.ts'
import { DEFAULT_LIST_VIEW, groupSessions, type Session } from './index.ts'

const LA = 'America/Los_Angeles'
const AUCKLAND = 'Pacific/Auckland'
const ZONES = ['UTC', LA, AUCKLAND, 'Australia/Lord_Howe', 'America/Santiago', 'Asia/Kolkata']

const daily = (hour: number, minute: number): Schedule => ({ kind: 'daily', hour, minute })
const cron = (expression: string): Schedule => ({ kind: 'cron', expression })
const iso = (t: number) => new Date(t).toISOString().slice(0, 16)
const times = (schedule: Schedule, from: string, to: string) => dueBetween(schedule, Date.parse(from), Date.parse(to)).map(iso)

function inZone(zone: string, run: () => void): void {
  process.env.TZ = zone
  run()
}

test('a daily time is the computer\'s time of day, whichever side of UTC it is', () => {
  const week: [string, string[]][] = [
    ['UTC', ['2026-12-10T09:00', '2026-12-11T09:00']],
    [LA, ['2026-12-10T17:00', '2026-12-11T17:00']],
    // 09:00 in Auckland is the day before in UTC.
    [AUCKLAND, ['2026-12-09T20:00', '2026-12-10T20:00']],
  ]
  for (const [zone, expected] of week) {
    inZone(zone, () => assert.deepEqual(times(daily(9, 0), '2026-12-09T18:00Z', '2026-12-11T18:00Z'), expected, zone))
  }
})

test('clocks set back: a named time runs once, one for every hour runs in both', () => {
  // Los Angeles, 1 November 2026: 01:00 to 02:00 happens twice (08:00Z and again 09:00Z).
  inZone(LA, () => {
    const from = '2026-11-01T07:00Z'
    const to = '2026-11-01T12:00Z'
    assert.deepEqual(times(daily(1, 30), from, to), ['2026-11-01T08:30'])
    assert.deepEqual(times(cron('30 1 * * *'), from, to), ['2026-11-01T08:30'])
    assert.deepEqual(times({ kind: 'hourly', minute: 30 }, from, to), ['2026-11-01T07:30', '2026-11-01T08:30', '2026-11-01T09:30', '2026-11-01T10:30', '2026-11-01T11:30'])
    assert.equal(times(cron('*/15 * * * *'), from, to).length, 20)
  })
})

test('clocks set forward: a time that is skipped that day still runs', () => {
  // Los Angeles, 8 March 2026: 02:00 jumps to 03:00 (10:00Z).
  inZone(LA, () => {
    assert.deepEqual(times(daily(2, 30), '2026-03-07T12:00Z', '2026-03-09T12:00Z'), ['2026-03-08T10:30', '2026-03-09T09:30'])
    assert.deepEqual(times({ kind: 'weekly', days: [0], hour: 2, minute: 30 }, '2026-03-07T12:00Z', '2026-03-09T12:00Z'), ['2026-03-08T10:30'])
  })
})

test('the next time is always later, from any minute around a clock change', () => {
  // A time at or before the one asked from would be run again at every look.
  const schedules: Schedule[] = [{ kind: 'hourly', minute: 30 }, daily(1, 30), daily(2, 30), daily(23, 30), cron('*/15 * * * *'), cron('0,30 0-3 * * *')]
  const changes: [string, string][] = [
    [LA, '2026-11-01T09:00Z'],
    [LA, '2026-03-08T10:00Z'],
    [AUCKLAND, '2027-04-03T14:00Z'],
    [AUCKLAND, '2026-09-26T14:00Z'],
    ['Australia/Lord_Howe', '2027-04-03T15:00Z'],
    ['America/Santiago', '2027-04-04T03:00Z'],
  ]
  for (const [zone, change] of changes) {
    inZone(zone, () => {
      for (let after = Date.parse(change) - 150 * 60_000; after <= Date.parse(change) + 150 * 60_000; after += 60_000) {
        for (const schedule of schedules) {
          const next = nextDue(schedule, after)
          assert.ok(next !== null && next > after, `${zone} ${JSON.stringify(schedule)} after ${iso(after)} gave ${next === null ? null : iso(next)}`)
        }
      }
    })
  }
})

test('after the computer moves to another zone, a schedule keeps to the new local time and runs once for what it missed', () => {
  const task = { id: 't', enabled: true, schedule: daily(9, 0) }
  const ran = Date.parse('2026-12-10T00:00Z') // 09:00 in Tokyo
  // Flown west to Kolkata: the next run is 09:00 there, and nothing is run again for the time already run.
  inZone('Asia/Kolkata', () => {
    assert.equal(decideDue(task, ran, Date.parse('2026-12-10T01:00Z'), false).run, null)
    assert.equal(iso(nextDue(task.schedule, ran)!), '2026-12-10T03:30')
  })
  // Flown east to Auckland: the 09:00 there of the 10th is before the last run; of the 11th it is one run.
  inZone(AUCKLAND, () => {
    assert.equal(decideDue(task, ran, Date.parse('2026-12-10T10:00Z'), false).run, null)
    const late = decideDue(task, ran, Date.parse('2026-12-11T12:00Z'), false)
    assert.equal(iso(late.run!), '2026-12-10T20:00')
    assert.equal(late.skipped.length, 0)
  })
})

test('a bot that looks around or tidies once an hour or a day does it once in a repeated hour', () => {
  inZone(LA, () => {
    // 1 November 2026: 01:30 comes twice (08:30Z, then 09:30Z).
    const first = Date.parse('2026-11-01T08:30Z')
    const second = Date.parse('2026-11-01T09:30Z')
    assert.equal(lookAroundDue({ hours: [1], weekdaysOnly: false, focus: '' }, undefined, first), true)
    assert.equal(lookAroundDue({ hours: [1], weekdaysOnly: false, focus: '' }, first, second), false)
    assert.equal(memoryTidyHour(second, first, [1]), false)
  })
})
test('Yesterday is the calendar day before, in every zone and across clock changes', () => {
  const session = (id: string, createdAt: Date): Session => ({ id, vendor: 'claude', cwd: '/work/api', title: id, createdAt: createdAt.getTime() })
  // The day after each change: the day before it is 23 or 25 hours long.
  const days: [number, number, number][] = [[2026, 3, 9], [2026, 11, 2], [2026, 9, 28], [2027, 4, 5], [2027, 1, 1]]
  for (const zone of ZONES) {
    inZone(zone, () => {
      for (const [year, month, day] of days) {
        const today = new Date(year, month - 1, day).getTime()
        const sessions = [
          session('today', new Date(year, month - 1, day, 0, 30)),
          session('yesterday-late', new Date(year, month - 1, day - 1, 23, 30)),
          session('yesterday-early', new Date(year, month - 1, day - 1, 0, 30)),
          session('before', new Date(year, month - 1, day - 2, 23, 30)),
        ]
        const groups = groupSessions(sessions, { ...DEFAULT_LIST_VIEW, groupBy: 'date' }, { platform: 'linux', statusOf: () => 'not-started', startOfToday: today })
        assert.deepEqual(
          groups.map((g) => [g.label, g.sessions.map((s) => s.id)]),
          [['Today', ['today']], ['Yesterday', ['yesterday-late', 'yesterday-early']], ['Previous 7 days', ['before']]],
          `${zone} ${year}-${month}-${day}`,
        )
      }
    })
  }
})

test('the next midnight is the start of the next day where the clocks skip midnight too', () => {
  // Santiago jumps from 00:00 to 01:00 on 6 September 2026 (04:00Z), Havana on 8 March 2026 (05:00Z).
  for (const [zone, during, next] of [['America/Santiago', '2026-09-06T12:00Z', '2026-09-07T03:00Z'], ['America/Havana', '2026-03-08T12:00Z', '2026-03-09T04:00Z']] as const) {
    inZone(zone, () => assert.equal(nextLocalMidnight(Date.parse(during)), Date.parse(next), zone))
  }
})

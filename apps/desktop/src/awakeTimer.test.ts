import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { awakeTimeout, sleptThrough, SLEPT_MS } from './shared/awakeTimer.ts'

const START = 1_000_000

/** The computer sleeps for `ms`: the wall clock goes on, no timer runs meanwhile. */
const sleep = (ms: number): void => mock.timers.setTime(Date.now() + ms)

test('a wait the computer stays awake through ends on time', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START })
  let done = 0
  awakeTimeout(() => done++, 15_000)
  mock.timers.tick(14_999)
  assert.equal(done, 0)
  mock.timers.tick(1)
  assert.equal(done, 1)
  mock.timers.reset()
})

test('a wait the computer slept through starts again, whole, from the wake', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START })
  let done = 0
  awakeTimeout(() => done++, 15_000)
  mock.timers.tick(2_000)
  sleep(60 * 60_000)
  // Past due on waking: not given up for the hour asleep.
  mock.timers.tick(13_000)
  assert.equal(done, 0)
  mock.timers.tick(14_999)
  assert.equal(done, 0)
  mock.timers.tick(1)
  assert.equal(done, 1)
  mock.timers.reset()
})

test('a wait stopped before its end never ends, asleep or not', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START })
  let done = 0
  const stop = awakeTimeout(() => done++, 1_000)
  mock.timers.tick(500)
  sleep(60_000)
  mock.timers.tick(500)
  stop()
  mock.timers.tick(5_000)
  assert.equal(done, 0)
  mock.timers.reset()
})

test('a gap between ticks is a sleep from SLEPT_MS on', () => {
  assert.equal(sleptThrough(300), false)
  assert.equal(sleptThrough(SLEPT_MS - 1), false)
  assert.equal(sleptThrough(SLEPT_MS), true)
  assert.equal(sleptThrough(8 * 60 * 60_000), true)
})

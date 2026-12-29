import assert from 'node:assert/strict'
import test from 'node:test'
import { MainThreadWatch, withRoom, lastInput } from './main/mainThreadWatch.ts'

/** Looks every 2 s from `from`, each with the given share of a core and how late it came. */
function looks(watch: MainThreadWatch, from: number, shares: number[], late = 0): number {
  let now = from
  for (const share of shares) watch.look((now += 2000), late, share)
  return now
}

test('a hold says how long nobody has touched the computer, and that it is locked', () => {
  assert.equal(lastInput('active', 3), '; no input for 3 s')
  assert.equal(lastInput('locked', 912.4), '; no input for 912 s, the screen locked')
})

test('busy for 10 s is told once, again only after a while, and when it ends', () => {
  const told: string[] = []
  const watch = new MainThreadWatch((line) => told.push(line))
  // Busy for 8 s: not yet.
  let now = looks(watch, 0, [1, 1, 1, 0.95])
  assert.deepEqual(told, [])
  now = looks(watch, now, [1])
  assert.deepEqual(told, ['The main process has been busy for 10 s (100% of a core lately); its windows answer slowly'])
  // Still busy: not told again for five minutes.
  now = looks(watch, now, Array(100).fill(1))
  assert.equal(told.length, 1)
  now = looks(watch, now, Array(50).fill(1))
  assert.equal(told.length, 2)
  assert.match(told[1]!, /busy for 310 s/)
  looks(watch, now, [0.1])
  assert.equal(told[2], 'The main process is no longer busy, after 312 s')
})

test('short bursts are not told, nor many in a row', () => {
  const told: string[] = []
  const watch = new MainThreadWatch((line) => told.push(line))
  // Busy for 8 s, a break, busy again: each too short.
  looks(watch, 0, [1, 1, 1, 1, 0.2, 1, 1, 1, 1, 0.5])
  assert.deepEqual(told, [])
  // Busy enough, ending, and soon again: the second is told only a minute after the first.
  let now = looks(watch, 100_000, [1, 1, 1, 1, 1, 0])
  assert.equal(told.length, 2)
  now = looks(watch, now, [1, 1, 1, 1, 1])
  assert.equal(told.length, 2)
  looks(watch, now, Array(25).fill(1))
  assert.equal(told.length, 3)
  assert.match(told[2]!, /^The main process has been busy for 58 s/)
})

test('held up for a second or more is told, at most once a minute, with how many since', () => {
  const told: string[] = []
  const watch = new MainThreadWatch((line) => told.push(line))
  watch.look(2000, 400, 0.1)
  assert.deepEqual(told, [])
  watch.look(5000, 1500, 0.6)
  assert.deepEqual(told, ['The main process was held up for 1.5 s; its own CPU meanwhile 60% of a core, waiting for its saved files 0 s, no timed call of note'])
  watch.look(9000, 2000, 0.6)
  watch.look(12_000, 1000, 0.6)
  assert.equal(told.length, 1)
  watch.look(70_000, 1200, 0.6, { ms: 1130, longest: 'state.json', longestMs: 980 }, { what: 'history:list', ms: 1400 }, 1100)
  assert.equal(told[1], 'The main process was held up for 1.2 s (3 times since the log was last told, the longest 2 s); its own CPU meanwhile 60% of a core, waiting for its saved files 1.1 s (state.json the longest, 1 s), the longest timed call 1.4 s (history:list), another thread of the app late by 1.1 s too')
})

test("a hold's line says the computer's room, or stays as it is without one", async () => {
  assert.equal(await withRoom('held', async () => ({ freeMB: 900, totalMB: 16000, busy: 0.974 })), 'held; the computer just after: 900 of 16000 MB free, processors 97% busy')
  assert.equal(await withRoom('held', async () => null), 'held')
  assert.equal(await withRoom('held', () => Promise.reject(new Error('unreadable'))), 'held')
})

import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { WindowActs } from './main/windowActs.ts'

const PAGE = 7
const TAKE_WITHIN = 20_000

/** The acts, their clock stood still (moved on with mock.timers.tick). */
function acts() {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  return new WindowActs<string, string>(TAKE_WITHIN)
}
/** What the promise came to by now, if anything. */
async function settled<T>(p: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([p, new Promise<'pending'>((r) => setImmediate(() => r('pending')))])
}

test('taken and answered: done, not done (with why), or unsure, as the page says', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  const one = a.ask(PAGE, 's_a', 'type hi', TAKE_WITHIN)
  const two = a.ask(PAGE, 's_a', 'type more', TAKE_WITHIN)
  const three = a.ask(PAGE, 's_b', 'into the turn', 11 * 60_000)
  const taken = a.take(PAGE)
  assert.deepEqual(
    taken.map((q) => [q.sessionId, q.act]),
    [
      ['s_a', 'type hi'],
      ['s_a', 'type more'],
      ['s_b', 'into the turn'],
    ],
  )
  // Taken once.
  assert.deepEqual(a.take(PAGE), [])
  a.answer(taken[0]!.n, true)
  a.answer(taken[1]!.n, false, 'drawing')
  a.answer(taken[2]!.n, 'unsure')
  assert.deepEqual(await one, { ok: true })
  assert.deepEqual(await two, { ok: false, why: 'drawing' })
  assert.deepEqual(await three, { ok: 'unsure' })
  assert.equal(a.size, 0)
})

test('not taken in time (its page still loading): not done, and never given to the page after', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  const late = a.ask(PAGE, 's_a', 'type hi', TAKE_WITHIN)
  // Into the turn may take minutes once taken; not taken at all, it is given up on as soon.
  const intoTurn = a.ask(PAGE, 's_a', 'into the turn', 11 * 60_000)
  mock.timers.tick(TAKE_WITHIN - 1)
  assert.equal(await settled(late), 'pending')
  mock.timers.tick(1)
  assert.deepEqual(await late, { ok: false })
  assert.deepEqual(await intoTurn, { ok: false })
  // The page ready now: it is given nothing to do (it would be done while it is asked again).
  assert.deepEqual(a.take(PAGE), [])
  assert.equal(a.size, 0)
})

test('one given up on, the next asked is still given', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  const late = a.ask(PAGE, 's_a', 'first', TAKE_WITHIN)
  mock.timers.tick(TAKE_WITHIN / 2)
  const next = a.ask(PAGE, 's_a', 'again', TAKE_WITHIN)
  mock.timers.tick(TAKE_WITHIN / 2)
  assert.deepEqual(await late, { ok: false })
  const taken = a.take(PAGE)
  assert.deepEqual(
    taken.map((q) => q.act),
    ['again'],
  )
  a.answer(taken[0]!.n, true)
  assert.deepEqual(await next, { ok: true })
})

test('taken and never answered: unsure once its time is up, never not done; an answer after that changes nothing', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  const atRest = a.ask(PAGE, 's_a', 'type hi', TAKE_WITHIN)
  const intoTurn = a.ask(PAGE, 's_b', 'into the turn', 11 * 60_000)
  mock.timers.tick(TAKE_WITHIN - 1)
  const [first, second] = a.take(PAGE)
  mock.timers.tick(1)
  assert.deepEqual(await atRest, { ok: 'unsure' })
  // Taken, one into the turn has its whole time, from when it was asked.
  mock.timers.tick(11 * 60_000 - TAKE_WITHIN - 1)
  assert.equal(await settled(intoTurn), 'pending')
  mock.timers.tick(1)
  assert.deepEqual(await intoTurn, { ok: 'unsure' })
  a.answer(first!.n, false, 'drawing')
  a.answer(second!.n, true)
  assert.equal(a.size, 0)
})

test('its page gone: what it had not taken is not done, what it took and never answered is unsure, at once', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  const other = a.ask(PAGE + 1, 's_c', 'elsewhere', TAKE_WITHIN)
  const took = a.ask(PAGE, 's_a', 'into the turn', 11 * 60_000)
  a.take(PAGE)
  const notTaken = a.ask(PAGE, 's_a', 'type hi', TAKE_WITHIN)
  a.pageGone(PAGE)
  assert.deepEqual(await took, { ok: 'unsure' })
  assert.deepEqual(await notTaken, { ok: false })
  assert.equal(await settled(other), 'pending')
  assert.deepEqual(a.take(PAGE), [])
  assert.equal(a.take(PAGE + 1).length, 1)
})

test('asked for one no longer to be served (a phone removed meanwhile): not taken, and not done', async (t) => {
  t.after(() => mock.timers.reset())
  const a = acts()
  let paired = true
  const removed = a.ask(PAGE, 's_a', 'type hi', TAKE_WITHIN, () => paired)
  const kept = a.ask(PAGE, 's_a', 'type more', TAKE_WITHIN, () => true)
  paired = false
  assert.deepEqual(a.take(PAGE).map((q) => q.act), ['type more'])
  assert.deepEqual(await settled(removed), { ok: false })
  assert.equal(await settled(kept), 'pending')
})

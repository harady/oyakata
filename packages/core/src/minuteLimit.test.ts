import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aboutSeconds, minuteRefusal, minuteTimes } from './index.ts'

const limits = { perSession: 2, overall: 3, withinMs: 60_000 }
const now = 1_000_000

test('each waiting goes as soon as both numbers allow it, one session’s in their order', () => {
  assert.deepEqual(minuteTimes([], ['a', 'a', 'b'], now, limits), [now, now, now])
  // a is at its number: b goes by it, and a's third goes once its first is a minute old.
  assert.deepEqual(minuteTimes([{ at: now - 50_000, by: 'a' }, { at: now - 10_000, by: 'a' }], ['a', 'b', 'a'], now, limits), [now + 10_000, now, now + 50_000])
  // All together are at theirs: the first waiting goes first.
  const recent = [{ at: now - 30_000, by: 'x' }, { at: now - 20_000, by: 'y' }, { at: now - 10_000, by: 'z' }]
  assert.deepEqual(minuteTimes(recent, ['b', 'a'], now, limits), [now + 30_000, now + 40_000])
})

test('the clock put back a little, what was done still counts; put back far, it holds nothing up', () => {
  assert.deepEqual(minuteTimes([{ at: now + 10_000, by: 'a' }, { at: now + 10_000, by: 'a' }], ['a'], now, limits), [now + 70_000])
  assert.deepEqual(minuteTimes([{ at: now + 3_600_000, by: 'a' }, { at: now + 3_600_000, by: 'a' }], ['a'], now, limits), [now])
})

test('a refusal says which number is reached, and when there is room', () => {
  const say = { own: 'this session has asked twice', all: '3 were asked' }
  assert.equal(minuteRefusal([{ at: now - 1000, by: 'a' }], 'a', now, limits, say), null)
  assert.equal(minuteRefusal([{ at: now - 42_000, by: 'a' }, { at: now - 1000, by: 'a' }], 'a', now, limits, say), 'oyakata: this session has asked twice in the last minute (at most 2 from one session and 3 from all together); try again in about 18 seconds')
  assert.match(minuteRefusal([{ at: now - 42_000, by: 'x' }, { at: now, by: 'y' }, { at: now, by: 'z' }], 'a', now, limits, say)!, /^oyakata: 3 were asked in the last minute .* about 18 seconds$/)
  assert.equal(aboutSeconds(300), 'about 1 second')
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error The checks' scripts are plain JavaScript.
import { HungStart, onceMoreIfHung } from '../e2e/perf-starts.mjs'

/** Work that hangs the first `times` times it is done, and what was noted of it. */
function hangs(times: number) {
  const noted: unknown[] = []
  let done = 0
  const work = async () => {
    if (done++ < times) throw new HungStart({ start: 'first', at: done })
    return done
  }
  return { noted, count: () => done, run: () => onceMoreIfHung(work, (seen: unknown) => noted.push(seen)) as Promise<number> }
}

test('a start that hung is noted and made again once', async () => {
  const none = hangs(0)
  assert.equal(await none.run(), 1)
  assert.equal(none.noted.length, 0)
  const once = hangs(1)
  assert.equal(await once.run(), 2)
  assert.deepEqual(once.noted, [{ start: 'first', at: 1 }])
})

test('one that hangs again is noted too, and fails', async () => {
  const twice = hangs(2)
  await assert.rejects(twice.run(), HungStart)
  assert.equal(twice.noted.length, 2)
  assert.equal(twice.count(), 2)
})

test('any other failure is not tried again', async () => {
  let done = 0
  const noted: unknown[] = []
  await assert.rejects(onceMoreIfHung(async () => { done++; throw new Error('no window') }, (seen: unknown) => noted.push(seen)), /no window/)
  assert.equal(done, 1)
  assert.equal(noted.length, 0)
})

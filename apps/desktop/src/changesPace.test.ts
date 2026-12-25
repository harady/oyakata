import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { changesRestMs, readingChanges } from './renderer/src/changesPace.ts'

/** A reading that is over once told, and the time with it. */
function reading(folder: string): (failed?: boolean) => Promise<void> {
  let settle: (failed: boolean) => void = () => {}
  const read = new Promise<void>((done, fail) => { settle = (failed) => (failed ? fail(new Error('not read')) : done()) })
  const counted = readingChanges(folder, read)
  return async (failed = false) => {
    settle(failed)
    await counted.catch(() => {})
  }
}

test('a folder is left alone longer the longer its list and its open diffs took, and one not read yet is not', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  assert.equal(changesRestMs('a'), 0)
  const list = reading('a')
  assert.equal(changesRestMs('a'), 250)
  mock.timers.tick(200)
  assert.equal(changesRestMs('a'), 800)
  await list()
  // The diffs left open are read next, two at once: one time with the list.
  mock.timers.tick(10)
  const [first, second] = [reading('a'), reading('a')]
  mock.timers.tick(90)
  await first()
  mock.timers.tick(100)
  await second(true)
  assert.equal(changesRestMs('a'), 1600)
  assert.equal(changesRestMs('b'), 0)
  mock.timers.tick(1600)
  assert.equal(changesRestMs('a'), 0)
  // What was slow once does not count against the next.
  const quick = reading('a')
  mock.timers.tick(20)
  await quick()
  assert.equal(changesRestMs('a'), 80)
  mock.timers.reset()
})

import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { changesRestMs, readBesideList, readingChanges } from './renderer/src/changesPace.ts'

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: 1_000_000 }))
afterEach(() => mock.timers.reset())
const pass = (ms: number) => mock.timers.tick(ms)

/** A reading, of the list or of a diff, that is over once told. */
function reading(folder: string, list = false): (failed?: boolean) => Promise<void> {
  let settle: (failed: boolean) => void = () => {}
  const read = new Promise<void>((done, fail) => { settle = (failed) => (failed ? fail(new Error('not read')) : done()) })
  const counted = readingChanges(folder, read, list)
  return async (failed = false) => {
    settle(failed)
    await counted.catch(() => {})
  }
}

test('a folder is left alone for four times what its list and its open diffs took', async () => {
  assert.equal(changesRestMs('a'), 0)
  const list = reading('a', true)
  pass(200)
  assert.equal(changesRestMs('a'), 250)
  await list()
  // The diffs left open are read next, two at once: one time with the list.
  pass(10)
  const [first, second] = [reading('a'), reading('a')]
  pass(90)
  await first()
  pass(100)
  assert.equal(changesRestMs('a'), 250)
  await second(true)
  assert.equal(changesRestMs('a'), 1600)
  assert.equal(changesRestMs('b'), 0)
  pass(1600)
  assert.equal(changesRestMs('a'), 0)
})

test('many readings in a row do not add up to a long rest', async () => {
  for (let i = 0; i < 50; i++) {
    const list = reading('c', true)
    pass(100)
    // The next begins before the diffs of this one are read.
    const diff = reading('c')
    await list()
    pass(20)
    await diff()
  }
  assert.equal(changesRestMs('c'), 480)
})

test('a diff opened a while after the list was read counts by itself', async () => {
  const list = reading('f', true)
  pass(100)
  await list()
  pass(60_000)
  const diff = reading('f')
  pass(50)
  await diff()
  assert.equal(changesRestMs('f'), 200)
})

test('a slow reading, or one that never ends, holds the next up for ten seconds at most', async () => {
  const slow = reading('d', true)
  pass(6000)
  await slow()
  assert.equal(changesRestMs('d'), 10_000)
  void reading('e', true)
  pass(9999)
  assert.equal(changesRestMs('e'), 250)
  pass(1)
  assert.equal(changesRestMs('e'), 0)
})

test('what is read beside the list counts as if it had been read after it', async () => {
  const list = reading('g', true)
  const staged = reading('g')
  readBesideList('g')
  pass(300)
  await staged()
  pass(100)
  await list()
  assert.equal(changesRestMs('g'), 3200)
})

test('the last writing is read without the rest, which the next one then makes up', async () => {
  const read = async () => {
    const list = reading('h', true)
    pass(1000)
    await list()
  }
  await read()
  assert.equal(changesRestMs('h'), 4000)
  pass(1000)
  assert.equal(changesRestMs('h', true), 0)
  await read()
  assert.equal(changesRestMs('h'), 7000)
  assert.equal(changesRestMs('h', true), 7000)
  pass(7000)
  await read()
  assert.equal(changesRestMs('h'), 4000)
  assert.equal(changesRestMs('h', true), 4000)
  pass(30_000)
  await read()
  assert.equal(changesRestMs('h', true), 0)
  // Left unread for long, it owes nothing any more.
  pass(12_000)
  await read()
  assert.equal(changesRestMs('h'), 4000)
})

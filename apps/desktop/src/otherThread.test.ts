import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lateness, watchFromAnotherThread } from './main/otherThread.ts'

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

test('a thread not yet woken after a stall is late by how long it is overdue', () => {
  assert.equal(lateness(0, 0n, 5_000_000_000n), null)
  assert.equal(lateness(30, 1_000_000_000n, 1_200_000_000n), 30)
  assert.equal(lateness(0, 1_000_000_000n, 3_000_000_000n), 1500)
})

test('the other thread keeps its time while this one is held up', async () => {
  const other = watchFromAnotherThread()
  try {
    await wait(1200)
    other.takeLate()
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
    const late = other.takeLate()
    assert.ok(late !== null && late < 1000, `late by ${late} ms`)
  } finally {
    await other.stop()
  }
  await wait(50)
  assert.equal(other.takeLate(), null)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchFromAnotherThread } from './main/otherThread.ts'

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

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

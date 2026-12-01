import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renameInTime, renameSyncInTime } from './main/fileInPlace.ts'

const busy = (): Error => Object.assign(new Error('busy'), { code: 'EPERM' })

/** A rename that fails as busy the first `times` times. */
function busyFor(times: number): { calls: () => number; once: () => void } {
  let calls = 0
  return {
    calls: () => calls,
    once: () => {
      calls++
      if (calls <= times) throw busy()
    },
  }
}

test('a file busy for a moment is put in place once it is free', async () => {
  const r = busyFor(2)
  await renameInTime('a', 'b', () => true, async () => r.once())
  assert.equal(r.calls(), 3)
  const s = busyFor(2)
  renameSyncInTime('a', 'b', () => s.once())
  assert.equal(s.calls(), 3)
})

test('a file that stays busy is given up on, and another failure at once', async (t) => {
  const stays = busyFor(Infinity)
  const wait = t.mock.method(Atomics, 'wait', () => 'timed-out' as const)
  assert.throws(() => renameSyncInTime('a', 'b', () => stays.once()), /busy/)
  assert.equal(stays.calls(), 6)
  // Check the requested backoff independently of how long the test runner gets suspended.
  assert.deepEqual(wait.mock.calls.map((call) => call.arguments[3]), [30, 60, 120, 240, 480])
  const missing = busyFor(0)
  await assert.rejects(
    renameInTime('a', 'b', () => true, async () => {
      missing.once()
      throw Object.assign(new Error('gone'), { code: 'ENOENT' })
    }),
    /gone/,
  )
  assert.equal(missing.calls(), 1)
})

test('a write overtaken by a newer one stops trying', async () => {
  const r = busyFor(Infinity)
  await renameInTime('a-file-not-there', 'b', () => false, async () => r.once())
  assert.equal(r.calls(), 1)
})

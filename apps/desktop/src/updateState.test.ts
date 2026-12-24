import { test } from 'node:test'
import assert from 'node:assert/strict'
import { downloadsOnMac, mayCheck, nextCheckAfter, onAvailable, onDownloaded, onFailed, onNothingNewer, onPreparing, onProgress, whileChecking } from './main/updateState.ts'
import type { UpdateStatus } from './shared/api.ts'

test('a newer version than the one downloaded replaces it, the one ready offered meanwhile', () => {
  let s: UpdateStatus = { kind: 'none' }
  // 0.0.50 comes, downloads, and is ready.
  s = whileChecking(s)
  assert.deepEqual(s, { kind: 'checking' })
  s = onAvailable(s, '0.0.50')
  s = onProgress(s, 41.6)
  assert.deepEqual(s, { kind: 'downloading', version: '0.0.50', percent: 42 })
  s = onDownloaded(s, '0.0.50')
  assert.deepEqual(s, { kind: 'ready', version: '0.0.50' })
  // Ready, it is still looked for a newer one, and 0.0.50 stays offered while it is.
  assert.equal(mayCheck(s), true)
  s = whileChecking(s)
  assert.deepEqual(s, { kind: 'ready', version: '0.0.50' })
  // 0.0.51 comes: it downloads quietly; the top bar still offers 0.0.50, with no progress shown.
  s = onAvailable(s, '0.0.51')
  s = onProgress(s, 70)
  assert.deepEqual(s, { kind: 'ready', version: '0.0.50' })
  s = onDownloaded(s, '0.0.51')
  assert.deepEqual(s, { kind: 'ready', version: '0.0.51' })
})

test('with one ready, nothing newer and a failed check leave it offered', () => {
  const ready: UpdateStatus = { kind: 'ready', version: '0.0.50' }
  assert.deepEqual(onNothingNewer(ready, 1), ready)
  assert.deepEqual(onFailed(ready, 'Could not reach the update server.'), ready)
  assert.deepEqual(onPreparing(ready, '0.0.51'), ready)
  // With none ready, they are said.
  assert.deepEqual(onPreparing({ kind: 'checking' }, '0.0.51'), { kind: 'preparing', version: '0.0.51' })
  assert.deepEqual(onNothingNewer({ kind: 'checking' }, 1), { kind: 'up-to-date', checkedAt: 1 })
  assert.deepEqual(onFailed({ kind: 'checking' }, 'x'), { kind: 'failed', message: 'x' })
})

test('no second check starts while one runs or a download is under way', () => {
  assert.equal(mayCheck({ kind: 'checking' }), false)
  assert.equal(mayCheck({ kind: 'downloading', version: '0.0.51', percent: 3 }), false)
  assert.equal(mayCheck({ kind: 'up-to-date', checkedAt: 1 }), true)
  assert.equal(mayCheck({ kind: 'failed', message: 'x' }), true)
  assert.equal(mayCheck({ kind: 'none' }), true)
})

test('a check that came to nothing is tried again soon, then by the hour', () => {
  const minutes = (failures: number, channel: 'stable' | 'latest'): number => nextCheckAfter(failures, channel) / 60_000
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => minutes(n, 'latest')), [60, 10, 30, 60, 60])
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => minutes(n, 'stable')), [240, 10, 30, 60, 60])
})

test('on a Mac, the version ready is not downloaded again; another one is', () => {
  const ready: UpdateStatus = { kind: 'ready', version: '0.0.50' }
  assert.equal(downloadsOnMac(ready, '0.0.50'), false)
  assert.equal(downloadsOnMac(ready, undefined), false)
  assert.equal(downloadsOnMac(ready, '0.0.51'), true)
  // With nothing ready, what is found is downloaded as before.
  assert.equal(downloadsOnMac({ kind: 'checking' }, '0.0.50'), true)
})

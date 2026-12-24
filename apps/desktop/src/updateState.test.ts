import { test } from 'node:test'
import assert from 'node:assert/strict'
import { downloadsOnMac, MAC_UNPACK_NONE, onMacUnpack, type MacUnpack, type MacUnpackEvent, mayCheck, nextCheckAfter, onAvailable, onDownloaded, onFailed, onNothingNewer, onPreparing, onProgress, whileChecking } from './main/updateState.ts'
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

/** Goes through the events in turn; says each time whether to restart then. */
const unpackWay = (events: MacUnpackEvent[]) => {
  let state: MacUnpack = MAC_UNPACK_NONE
  return events.map((event) => {
    const next = onMacUnpack(state, event)
    state = next.state
    return next.restartNow
  })
}

test('on a Mac, Restart while a newer version downloads installs the one ready at once', () => {
  assert.deepEqual(unpackWay(['download', 'restart']), [false, true])
})

test('on a Mac, Restart while Squirrel unpacks waits, and restarts once it is unpacked', () => {
  assert.deepEqual(unpackWay(['download', 'downloaded', 'restart', 'unpacked']), [false, false, false, true])
  // Not asked for, none comes when it is unpacked.
  assert.deepEqual(unpackWay(['download', 'downloaded', 'unpacked']), [false, false, false])
})

test('on a Mac, a restart asked for is forgotten when the way ends otherwise: none comes later unasked', () => {
  // Squirrel's error, or no word from it in time, while the restart waits.
  assert.deepEqual(unpackWay(['download', 'downloaded', 'restart', 'ended', 'download', 'downloaded', 'unpacked']), [false, false, false, false, false, false, false])
  // A download that fails, then a later one unpacked.
  assert.deepEqual(unpackWay(['download', 'restart', 'ended', 'download', 'downloaded', 'unpacked']), [false, true, false, false, false, false])
  // Not unpacked on download (updates do not install on quit): Restart has electron-updater wait for it.
  assert.deepEqual(unpackWay(['download', 'downloaded-unstaged', 'restart']), [false, false, true])
})

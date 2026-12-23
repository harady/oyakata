import assert from 'node:assert/strict'
import test from 'node:test'
import { AWAY_SECONDS, isAway } from './main/away.ts'

const long = AWAY_SECONDS * 1000

test('away with nothing touched for three minutes, and at once with the screen locked', () => {
  assert.equal(AWAY_SECONDS, 180)
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.equal(isAway({ state: 'idle', idleSeconds: 180, sinceInputMs: long }, platform), true)
    assert.equal(isAway({ state: 'locked', idleSeconds: 0, sinceInputMs: 0 }, platform), true)
    // Reading here, or at work in another program: something was touched.
    assert.equal(isAway({ state: 'active', idleSeconds: 90, sinceInputMs: long * 2 }, platform), false)
  }
  assert.equal(isAway({ state: 'active', idleSeconds: 0, sinceInputMs: long * 2 }, 'win32'), false)
})

test('where the system cannot tell, the app goes by its own windows', () => {
  for (const presence of [{ state: 'unknown', idleSeconds: 0 }, { state: 'active', idleSeconds: 0 }] as const) {
    assert.equal(isAway({ ...presence, sinceInputMs: long }, 'linux'), true)
    assert.equal(isAway({ ...presence, sinceInputMs: long - 1 }, 'linux'), false)
  }
})

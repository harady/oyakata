// The state's version number is part of the promise that a version can go back one step through
// 1.x and find its data (docs/development.md, Saved data): a version reads only the numbers it
// knows, so one that adds a number could not be gone back from. This test fails when a number is
// added; add one only with what that section says comes first.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseState, STATE_VERSIONS, stateVerdict } from './index.ts'

const saved = JSON.parse(readFileSync(new URL('./oldData/state-0.1.23.json', import.meta.url), 'utf8')) as Record<string, unknown>

test('the state versions read are 1 and 2, and no other', () => {
  assert.deepEqual(STATE_VERSIONS, [1, 2])
  assert.equal(stateVerdict(saved), 'usable')
  assert.ok(parseState(saved))
})

test('a state of a later version is one a newer version wrote, not damage', () => {
  for (const version of [3, 10]) {
    const later = { ...saved, version }
    assert.equal(parseState(later), null)
    assert.equal(stateVerdict(later), 'newer')
  }
})

test('a state of no shape this version reads is unusable', () => {
  for (const raw of [null, [], {}, { version: 2 }, { ...saved, workbenches: [] }, { ...saved, version: '3' }, { ...saved, version: 0 }]) {
    assert.equal(stateVerdict(raw), 'unusable', JSON.stringify(raw)?.slice(0, 40))
  }
})

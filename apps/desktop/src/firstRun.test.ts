import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isFirstRun, stateWasThere } from './main/firstRun.ts'

// The state is taken once per process, so this file holds a single story.
test('a state put aside as unreadable after it was seen is still a state that was there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-first-'))
  try {
    const state = join(dir, 'state.json')
    writeFileSync(state, '{"cut":')
    assert.equal(isFirstRun(dir, state), false)
    // Read, found not to be JSON, and put aside, as the app does.
    renameSync(state, `${state}.unreadable`)
    assert.equal(stateWasThere(state, dir), true)
    assert.equal(isFirstRun(dir, state), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

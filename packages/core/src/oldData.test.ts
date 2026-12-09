// The state files that earlier versions wrote (made by the real builds of 0.0.60, 0.0.70 and
// 0.0.81 in a throwaway data folder, with the folder paths made plain) still read in full with
// this version: the sessions, the workbenches with their layouts, the settings. A new version
// that cannot read what an old one wrote would look like data that was lost.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseState, type Session } from './index.ts'

const read = (version: string): Record<string, any> =>
  JSON.parse(readFileSync(new URL(`./oldData/state-${version}.json`, import.meta.url), 'utf8'))

for (const version of ['0.0.60', '0.0.70', '0.0.81']) {
  test(`the state of ${version} reads in full`, () => {
    const raw = read(version)
    const state = parseState(raw)
    assert.ok(state, 'the state is read')
    // A page still being set up (a draft) is not kept across a restart; everything else is.
    const kept = raw.sessions.filter((s: { draft?: true }) => !s.draft)
    assert.equal(kept.length, 3)
    assert.deepEqual(
      state.sessions.map((s) => s.id),
      kept.map((s: { id: string }) => s.id),
    )
    for (const s of kept) {
      const id: string = s.id
      const now: Session | undefined = state.sessions.find((x) => x.id === id)
      assert.equal(now?.title, s.title)
      assert.equal(now?.vendor, s.vendor)
      assert.equal(now?.cwd, s.cwd)
      assert.equal(now?.vendorSessionId, s.vendorSessionId)
      assert.deepEqual(now?.launch, s.launch)
      assert.equal(now?.chatOnly, s.chatOnly)
    }
    assert.deepEqual(
      state.workbenches.map((w) => [w.id, w.name]),
      raw.workbenches.map((w: { id: string; name: string }) => [w.id, w.name]),
    )
    const second = state.workbenches.find((w) => w.id === 'wb-second')
    assert.deepEqual(second?.layout, raw.workbenches.find((w: { id: string }) => w.id === 'wb-second').layout)
    assert.equal(state.activeWorkbenchId, raw.activeWorkbenchId)
    assert.equal(state.settings?.theme, 'dark')
    assert.equal(state.settings?.terminalFontSize, 17)
    assert.equal(state.settings?.terminalCursor, 'bar')
    assert.deepEqual(state.settings?.commands, { claude: 'claude' })
  })
}

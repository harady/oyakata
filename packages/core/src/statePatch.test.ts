import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type ChangeAtOnce, bothStand } from './bothOrders.ts'
import { type AppSettings, createInitialState, parseState, savedState, updateSettings } from './index.ts'
import { applyStatePatch, diffState, isStatePatch, patchWithoutSetting, StateFollower, type StatePatch } from './statePatch.ts'

interface S {
  version: 2
  sessions: { id: string; title: string; vendorSessionId?: string }[]
  workbenches: { id: string; name: string }[]
  activeWorkbenchId: string
  settings?: { theme?: string; language?: string }
}

const base: S = {
  version: 2,
  sessions: [
    { id: 's1', title: 'One' },
    { id: 's2', title: 'Two' },
  ],
  workbenches: [{ id: 'wb1', name: 'Main' }],
  activeWorkbenchId: 'wb1',
}

const rename = (s: S, id: string, title: string): S => ({ ...s, sessions: s.sessions.map((x) => (x.id === id ? { ...x, title } : x)) })

test('nothing changed, no patch', () => {
  assert.equal(diffState(base, base), null)
  assert.equal(diffState(base, JSON.parse(JSON.stringify(base))), null)
})

test('a changed field of one item is all a patch holds', () => {
  const patch = diffState(base, rename(base, 's2', 'Second'))
  assert.deepEqual(patch, { sessions: { change: [{ id: 's2', set: { title: 'Second' } }] } })
})

test('items added at the end, taken away, and a field taken away', () => {
  const next: S = { ...base, sessions: [{ id: 's1', title: 'One' }, { id: 's3', title: 'Three' }] }
  assert.deepEqual(diffState(base, next), { sessions: { remove: ['s2'], add: [{ id: 's3', title: 'Three' }] } })
  const withId: S = { ...base, sessions: [{ id: 's1', title: 'One', vendorSessionId: 'v' }, base.sessions[1]!] }
  assert.deepEqual(diffState(withId, base), { sessions: { change: [{ id: 's1', unset: ['vendorSessionId'] }] } })
})

test('a new order is told; adding at the end is not one', () => {
  const swapped: S = { ...base, sessions: [base.sessions[1]!, base.sessions[0]!] }
  assert.deepEqual(diffState(base, swapped), { sessions: { order: ['s2', 's1'] } })
  const first: S = { ...base, sessions: [{ id: 's0', title: 'Zero' }, ...base.sessions] }
  assert.deepEqual(diffState(base, first)?.sessions?.order, ['s0', 's1', 's2'])
})

test('fields of the state are set whole', () => {
  const next: S = { ...base, activeWorkbenchId: 'wb2', settings: { theme: 'dark' } }
  assert.deepEqual(diffState(base, next), { set: { activeWorkbenchId: 'wb2', settings: { theme: 'dark' } } })
  assert.deepEqual(diffState(next, base), { set: { activeWorkbenchId: 'wb1' }, unset: ['settings'] })
})

test('settings are set and taken away one by one', () => {
  const some: S = { ...base, settings: { theme: 'dark' } }
  const other: S = { ...base, settings: { language: 'ja' } }
  const patch = diffState(some, other)!
  assert.deepEqual(patch, { settings: { set: { language: 'ja' }, unset: ['theme'] } })
  assert.equal(isStatePatch(patch), true)
  assert.deepEqual(applyStatePatch(some, patch), other)
  assert.equal(diffState(some, { ...base, settings: { theme: 'dark' } }), null)
  assert.equal(isStatePatch({ settings: { unset: [1] } }), false)
  assert.equal(isStatePatch({ settings: [] }), false)
})

test('one setting can be left out of a patch', () => {
  const patch: StatePatch = { unset: ['a'], settings: { set: { theme: 'dark', language: 'ja' }, unset: ['b'] } }
  assert.deepEqual(patchWithoutSetting(patch, 'theme'), { unset: ['a'], settings: { set: { language: 'ja' }, unset: ['b'] } })
  assert.deepEqual(patchWithoutSetting(patch, 'b'), { unset: ['a'], settings: { set: { theme: 'dark', language: 'ja' } } })
  assert.equal(patchWithoutSetting(patch, 'c'), patch)
  assert.deepEqual(patchWithoutSetting({ settings: { set: { theme: 'dark' } } }, 'theme'), {})
  assert.deepEqual(patchWithoutSetting({ settings: { unset: ['theme'] } }, 'theme'), {})
})

test('two settings changed at once both stand, in either order', async () => {
  const settings = (saved: unknown): AppSettings => parseState(saved)!.settings!
  const change = (to: Parameters<typeof updateSettings>[1], stands: (s: AppSettings) => boolean): ChangeAtOnce<unknown, StatePatch> => ({
    make: (seen) => diffState(seen, savedState(updateSettings(parseState(seen)!, to)))!,
    stands: (saved) => stands(settings(saved)),
  })
  const start = () => savedState(updateSettings(createInitialState(), { accentColor: 'purple' }))
  const dark = change({ theme: 'dark' }, (s) => s.theme === 'dark')
  const noSpelling = change({ spellCheck: false }, (s) => s.spellCheck === false)
  // One put back to its default is taken away.
  const accent = change({ accentColor: undefined }, (s) => s.accentColor === undefined)
  await bothStand(start, applyStatePatch, dark, noSpelling)
  await bothStand(start, applyStatePatch, dark, accent)
})

test('applying a patch gives the state it was made from, and keeps what it does not change', () => {
  const cases: S[] = [
    rename(base, 's1', 'Renamed'),
    { ...base, sessions: [base.sessions[1]!, { id: 's9', title: 'Nine' }, base.sessions[0]!] },
    { ...base, sessions: [], workbenches: [...base.workbenches, { id: 'wb2', name: 'Docs' }], settings: { theme: 'light' } },
  ]
  for (const next of cases) {
    const applied = applyStatePatch(base, diffState(base, next)!)
    assert.deepEqual(applied, next)
  }
  const applied = applyStatePatch(base, diffState(base, rename(base, 's2', 'B'))!)
  assert.equal(applied.sessions[0], base.sessions[0])
  assert.equal(applied.workbenches, base.workbenches)
})

test('patches from two windows on different items both stand, in either order', () => {
  const a = diffState(base, rename(base, 's1', 'From A'))!
  const b = diffState(base, rename(base, 's2', 'From B'))!
  const ab = applyStatePatch(applyStatePatch(base, a), b)
  const ba = applyStatePatch(applyStatePatch(base, b), a)
  assert.deepEqual(ab, ba)
  assert.deepEqual(ab.sessions.map((s) => s.title), ['From A', 'From B'])
})

test('a change to an item another window took away does not bring it back', () => {
  const change = diffState(base, rename(base, 's2', 'Late'))!
  const without: S = { ...base, sessions: [base.sessions[0]!] }
  assert.deepEqual(applyStatePatch(without, change).sessions.map((s) => s.id), ['s1'])
})

test('a patch applied twice is as once', () => {
  const next: S = { ...base, sessions: [...base.sessions, { id: 's3', title: 'Three' }] }
  const patch = diffState(base, next)!
  assert.deepEqual(applyStatePatch(applyStatePatch(base, patch), patch), next)
})

test('patches are checked before they are applied', () => {
  assert.equal(isStatePatch(diffState(base, rename(base, 's1', 'x'))), true)
  assert.equal(isStatePatch({ sessions: { add: [{ title: 'no id' }] } }), false)
  assert.equal(isStatePatch({ set: [] }), false)
  assert.equal(isStatePatch({ sessions: { change: [{ id: 's1', unset: [1] }] } }), false)
  assert.equal(isStatePatch(null), false)
})

/** The main process: applies patches in the order they come, and tells each window. */
class Main {
  state: S
  windows: { follower: StateFollower<S>; shown: S; got: { n: number }; inbox: (() => void)[] }[] = []
  constructor(state: S) {
    this.state = state
  }
  open() {
    const w = { follower: new StateFollower(this.state), shown: this.state, got: { n: 0 }, inbox: [] as (() => void)[] }
    this.windows.push(w)
    return w
  }
  take(from: (typeof this.windows)[number], sent: { n: number; patch: StatePatch }) {
    this.state = applyStatePatch(this.state, sent.patch)
    from.got.n = sent.n
    for (const w of this.windows) {
      if (w === from) {
        const n = sent.n
        w.inbox.push(() => w.follower.applied(n))
      } else {
        const n = w.got.n
        w.inbox.push(() => {
          w.shown = w.follower.received(sent.patch, n, w.shown)
        })
      }
    }
  }
}

test('two windows changing at once end up showing the same state as the main process', () => {
  const main = new Main(base)
  const a = main.open()
  const b = main.open()
  // Both change before either hears of the other's change.
  a.shown = rename(a.shown, 's1', 'A was here')
  b.shown = rename(b.shown, 's2', 'B was here')
  const fromA = a.follower.sending(a.shown)!
  const fromB = b.follower.sending(b.shown)!
  main.take(b, fromB)
  main.take(a, fromA)
  // A changes again before what the main process sent reaches it.
  a.shown = { ...a.shown, settings: { theme: 'dark' } }
  for (const w of [a, b]) for (const deliver of w.inbox.splice(0)) deliver()
  const again = a.follower.sending(a.shown)!
  assert.deepEqual(again.patch, { set: { settings: { theme: 'dark' } } })
  main.take(a, again)
  for (const w of [a, b]) for (const deliver of w.inbox.splice(0)) deliver()
  assert.deepEqual(a.shown, main.state)
  assert.deepEqual(b.shown, main.state)
  assert.deepEqual(main.state.sessions.map((s) => s.title), ['A was here', 'B was here'])
})

test('a window that works a change out later still ends up as the main process, whatever it sent and heard meanwhile', () => {
  const main = new Main(base)
  const a = main.open()
  const b = main.open()
  const titled = (s: S, title: string) => rename(s, 's1', title)
  // B's change is applied first. A hears of it, and sends its own to the same title before working that out.
  b.shown = titled(b.shown, 'From B')
  const fromB = b.follower.sending(b.shown)!
  main.take(b, fromB)
  a.inbox.length = 0
  const change = a.follower.heard(fromB.patch, 0)
  a.shown = titled(a.shown, 'From A')
  const fromA = a.follower.sending(a.shown)!
  main.take(a, fromA)
  for (const heard of a.inbox.splice(0)) heard()
  a.shown = a.follower.workedOut(change, a.shown)
  for (const heard of b.inbox.splice(0)) heard()
  assert.equal(main.state.sessions[0]!.title, 'From A')
  assert.deepEqual(a.shown, main.state)
  assert.deepEqual(b.shown, main.state)
  assert.equal(a.follower.sending(a.shown), null)
  // What comes next is worked out from the same.
  b.shown = rename(b.shown, 's2', 'Next')
  main.take(b, b.follower.sending(b.shown)!)
  for (const w of [a, b]) for (const heard of w.inbox.splice(0)) heard()
  assert.deepEqual(a.shown, main.state)
})

test('a trusted folder and the place it leads to are sent together', () => {
  const at = (settings: Record<string, unknown>) => ({ ...base, settings })
  const before = at({ trustedFolders: ['/a'], trustedPlaces: { '/a': '/one' } })
  const placed = at({ trustedFolders: ['/a'], trustedPlaces: { '/a': '/two' } })
  const more = at({ trustedFolders: ['/a', '/b'], trustedPlaces: { '/a': '/one', '/b': '/three' } })
  assert.deepEqual(diffState(before, placed), { settings: { set: placed.settings } })
  assert.deepEqual(diffState(at({}), at({ trustedFolders: ['/a'] })), { settings: { set: { trustedFolders: ['/a'] }, unset: ['trustedPlaces'] } })
  assert.deepEqual(diffState(before, at({})), { settings: { unset: ['trustedFolders', 'trustedPlaces'] } })
  // Both changed at once: the folders and the places are of the same one.
  for (const [first, last] of [[placed, more], [more, placed]] as const) {
    assert.deepEqual(applyStatePatch(applyStatePatch(before, diffState(before, first)!), diffState(before, last)!).settings, last.settings)
  }
  assert.deepEqual(diffState(before, at({ ...before.settings, theme: 'dark' })), { settings: { set: { theme: 'dark' } } })
})

test('two windows that change other settings at once show both', () => {
  const main = new Main({ ...base, settings: { theme: 'light' } })
  const a = main.open()
  const b = main.open()
  a.shown = { ...a.shown, settings: { ...a.shown.settings, theme: 'dark' } }
  b.shown = { ...b.shown, settings: { ...b.shown.settings, language: 'ja' } }
  main.take(a, a.follower.sending(a.shown)!)
  // B hears of A's change before it has sent its own.
  for (const heard of b.inbox.splice(0)) heard()
  assert.deepEqual(b.shown.settings, { theme: 'dark', language: 'ja' })
  main.take(b, b.follower.sending(b.shown)!)
  for (const w of [a, b]) for (const heard of w.inbox.splice(0)) heard()
  for (const state of [main.state, a.shown, b.shown]) assert.deepEqual(state.settings, { theme: 'dark', language: 'ja' })
  assert.equal(a.follower.sending(a.shown), null)
  assert.equal(b.follower.sending(b.shown), null)
})

test('a list that goes with its last item keeps what another window added to it, in either order', () => {
  type Listed = S & Partial<Record<'diffNotes' | 'browserPages' | 'pageNotes' | 'farConversations' | 'archivedWorkbenches', { id: string }[]>>
  for (const list of ['diffNotes', 'browserPages', 'pageNotes', 'farConversations', 'archivedWorkbenches'] as const) {
    const before: Listed = { ...base, [list]: [{ id: 'x1' }] }
    const last = diffState(before, base)!
    const added = diffState(before, { ...before, [list]: [{ id: 'x1' }, { id: 'x2' }] })!
    assert.deepEqual(last, { [list]: { remove: ['x1'] } })
    assert.equal(isStatePatch(last), true)
    assert.deepEqual(applyStatePatch(applyStatePatch(before, added), last)[list], [{ id: 'x2' }], list)
    assert.deepEqual(applyStatePatch(applyStatePatch(before, last), added)[list], [{ id: 'x2' }], list)
  }
})

test('a list whose last item goes is not in the state any more; the sessions always are', () => {
  for (const list of ['diffNotes', 'browserPages', 'pageNotes', 'farConversations', 'archivedWorkbenches'] as const) {
    const before = { ...base, [list]: [{ id: 'x1' }] }
    assert.deepEqual(applyStatePatch(before, diffState(before, base)!), base, list)
  }
  const bare = { ...base, sessions: [] }
  assert.deepEqual(applyStatePatch(base, diffState(base, bare)!), bare)
})

test('two windows each take one of the last two workbenches away at once: one stays, the same everywhere', () => {
  const two = { ...base, workbenches: [{ id: 'wb1', name: 'Main' }, { id: 'wb2', name: 'Docs' }] }
  const main = new Main(two)
  const a = main.open()
  const b = main.open()
  a.shown = { ...a.shown, workbenches: a.shown.workbenches.filter((w) => w.id !== 'wb1') }
  b.shown = { ...b.shown, workbenches: b.shown.workbenches.filter((w) => w.id !== 'wb2') }
  const fromA = a.follower.sending(a.shown)!
  const fromB = b.follower.sending(b.shown)!
  main.take(a, fromA)
  main.take(b, fromB)
  for (const w of [a, b]) for (const heard of w.inbox.splice(0)) heard()
  assert.deepEqual(main.state.workbenches, [{ id: 'wb2', name: 'Docs' }])
  assert.deepEqual(a.shown.workbenches, main.state.workbenches)
  assert.deepEqual(b.shown.workbenches, main.state.workbenches)
  // The last one replaced by another in one change goes.
  const other = { ...base, workbenches: [{ id: 'wb3', name: 'New' }] }
  assert.deepEqual(applyStatePatch(base, diffState(base, other)!), other)
})

test('a list left empty and none at all are the same: nothing to send', () => {
  const none = { ...base }
  const empty = { ...base, browserPages: [] }
  assert.equal(diffState(empty, none), null)
  assert.equal(diffState(none, empty), null)
  // One that is no list is still taken away.
  assert.deepEqual(diffState({ ...base, browserPages: 5 }, none), { unset: ['browserPages'] })
})

test('the same field changed by two windows: both show what the main process applied last', () => {
  const main = new Main(base)
  const a = main.open()
  const b = main.open()
  a.shown = rename(a.shown, 's1', 'A')
  b.shown = rename(b.shown, 's1', 'B')
  const fromA = a.follower.sending(a.shown)!
  const fromB = b.follower.sending(b.shown)!
  main.take(a, fromA)
  main.take(b, fromB)
  for (const w of [a, b]) for (const deliver of w.inbox.splice(0)) deliver()
  assert.equal(main.state.sessions[0]!.title, 'B')
  assert.deepEqual(a.shown, main.state)
  assert.deepEqual(b.shown, main.state)
  // Nothing is left to send by either.
  assert.equal(a.follower.sending(a.shown), null)
  assert.equal(b.follower.sending(b.shown), null)
})

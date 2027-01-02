// One chat open in two windows, each page with its own drafts module and the storage they share. As in the
// windows, a box tells the other windows what it had before it was changed, and that comes a moment later.

import assert from 'node:assert/strict'
import { test } from 'node:test'

type Drafts = typeof import('./renderer/src/chatDraft.ts')
const kept = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
})
const windows: Drafts[] = []
for (const i of [0, 1]) windows.push((await import(`./renderer/src/chatDraft.ts?window=${i}`)) as Drafts)

/** What a window's box shows for a chat: its own words, else what is stored. */
const shown = (i: number, id: string) => windows[i]!.draftText(id)
/** The box of a window changed to `to` from what it showed, as each key does. */
const change = (i: number, id: string, to: string) => windows[i]!.saveDraftText(id, to, shown(i, id))
/** Typed a letter at a time at the end of what the box shows. */
const type = (i: number, id: string, more: string) => {
  const from = shown(i, id)
  for (let n = 1; n <= more.length; n++) change(i, id, from + more.slice(0, n))
}
/** The other windows are told a moment later. */
const told = () => new Promise((done) => setTimeout(done, 30))

test('emptying the box in one window leaves what the other wrote', async () => {
  type(0, 'a', 'first window')
  // The second window's box was empty: words typed anew there.
  windows[1]!.saveDraftText('a', 'second window', '')
  change(1, 'a', '')
  await told()
  // The first window's box shown again, after another tab.
  assert.equal(shown(0, 'a'), 'first window')
  change(0, 'a', '')
  assert.equal(shown(0, 'a'), '')
})

test('words one window wrote and the other sent do not come back in the first', async () => {
  type(0, 'b', 'written in the first')
  // The second window shows them, read from the storage, and sends them.
  assert.equal(shown(1, 'b'), 'written in the first')
  change(1, 'b', '')
  await told()
  assert.equal(shown(0, 'b'), '')
})

test('words the other window wrote on from the first window\'s are shown in the first as written on', async () => {
  // Also a tab moved to a new window and written on there: the first window's page is still there.
  type(0, 'c', 'mine')
  type(1, 'c', ' and more')
  await told()
  assert.equal(shown(0, 'c'), 'mine and more')
  // A word taken away at once, or the words typed over, go on from them too.
  for (const [id, to] of [['d', 'Fix the '], ['e', 'x']] as const) {
    type(0, id, 'Fix the login')
    change(1, id, to)
    await told()
    assert.equal(shown(0, id), to)
    change(1, id, '')
    await told()
    assert.equal(shown(0, id), '')
  }
})

test('words typed in the other window\'s empty box, or in another chat, leave the first window its own', async () => {
  type(0, 'f', 'mine')
  type(1, 'g', 'hello')
  windows[1]!.saveDraftText('f', 'm', '')
  windows[1]!.saveDraftText('f', 'mo', 'm')
  change(1, 'f', '')
  await told()
  assert.equal(shown(0, 'f'), 'mine')
})

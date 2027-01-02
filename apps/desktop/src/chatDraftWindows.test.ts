// One chat open in two windows, each page with its own drafts module and the storage they share. As in
// the windows, a change to the storage is told to the other pages, not to the one that made it.

import assert from 'node:assert/strict'
import { test } from 'node:test'

type Drafts = typeof import('./renderer/src/chatDraft.ts')
const kept = new Map<string, string>()
const pages = [new EventTarget(), new EventTarget()]
/** The page whose code runs now. */
let now = 0
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const oldValue = kept.get(k) ?? null
      kept.set(k, v)
      pages.forEach((page, i) => i !== now && page.dispatchEvent(Object.assign(new Event('storage'), { key: k, oldValue, newValue: v })))
    },
    removeItem: (k: string) => void kept.delete(k),
  },
})
const windows: Drafts[] = []
for (const i of [0, 1]) windows.push((await import(`./renderer/src/chatDraft.ts?window=${i}`)) as Drafts)
/** Runs as the code of one window's page. */
function inWindow<T>(i: number, run: (drafts: Drafts) => T): T {
  now = i
  Object.assign(globalThis, { addEventListener: pages[i]!.addEventListener.bind(pages[i]) })
  return run(windows[i]!)
}

test('emptying the box in one window leaves what the other wrote', () => {
  inWindow(0, (d) => d.saveDraftText('a', 'first window'))
  inWindow(1, (d) => d.saveDraftText('a', 'second window'))
  inWindow(1, (d) => d.saveDraftText('a', ''))
  // The first window's box shown again, after another tab.
  assert.equal(inWindow(0, (d) => d.draftText('a')), 'first window')
  assert.equal(inWindow(1, (d) => d.draftText('a')), '')
  inWindow(0, (d) => d.saveDraftText('a', ''))
  assert.equal(inWindow(0, (d) => d.draftText('a')), '')
})

test('words one window wrote and the other sent do not come back in the first', () => {
  inWindow(0, (d) => d.saveDraftText('b', 'written in the first'))
  // The second window shows them, read from the storage, and sends them.
  assert.equal(inWindow(1, (d) => d.draftText('b')), 'written in the first')
  inWindow(1, (d) => d.saveDraftText('b', ''))
  assert.equal(inWindow(0, (d) => d.draftText('b')), '')
})

test('words the other window wrote on from the first window\'s are shown in the first as written on', () => {
  inWindow(0, (d) => d.saveDraftText('c', 'mine'))
  // Read in the second and written on there, a letter at a time: also a tab moved to a new window and back, as the
  // first window's page is still there.
  for (const text of ['mine ', 'mine a', 'mine and more']) inWindow(1, (d) => d.saveDraftText('c', text))
  assert.equal(inWindow(0, (d) => d.draftText('c')), 'mine and more')
  // A letter taken away there is going on with them too.
  inWindow(0, (d) => d.saveDraftText('d', 'a typo'))
  inWindow(1, (d) => d.saveDraftText('d', 'a typ'))
  assert.equal(inWindow(0, (d) => d.draftText('d')), 'a typ')
})

test('words typed anew in the other window\'s empty box leave the first window its own', () => {
  inWindow(0, (d) => d.saveDraftText('e', 'mine'))
  for (const text of ['m', 'mo', 'more of mine']) inWindow(1, (d) => d.saveDraftText('e', text))
  assert.equal(inWindow(0, (d) => d.draftText('e')), 'mine')
  assert.equal(inWindow(1, (d) => d.draftText('e')), 'more of mine')
})

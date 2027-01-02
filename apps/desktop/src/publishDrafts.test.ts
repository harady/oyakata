// The words of the commit and pull request dialogs, kept for each checkout and branch (src/renderer/src/publishDrafts.ts).
// Two windows: each page with its own module and the storage they share.

import assert from 'node:assert/strict'
import { test } from 'node:test'

const kept = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
})
type Drafts = typeof import('./renderer/src/publishDrafts.ts')
const windowOf = (n: number) => `./renderer/src/publishDrafts.ts?window=${n}`
const one = (await import(windowOf(1))) as Drafts
const two = (await import(windowOf(2))) as Drafts
let reopened = 0
/** A window opened anew, after a restart. */
const restarted = async () => (await import(`./renderer/src/publishDrafts.ts?restart=${reopened++}`)) as Drafts

test('a commit message written is there again when the dialog is opened again, after a restart too, until it is committed', async () => {
  one.keepPublishDraft('commit', '/work/app', 'feature', { text: 'Fix the login\n\nIt timed out.' })
  assert.equal(one.openPublishDraft('commit', '/work/app', 'feature')?.text, 'Fix the login\n\nIt timed out.')
  const after = await restarted()
  assert.equal(after.openPublishDraft('commit', '/work/app', 'feature')?.text, 'Fix the login\n\nIt timed out.')
  // Another branch, or another checkout, has none of it.
  assert.equal(after.openPublishDraft('commit', '/work/app', 'main'), undefined)
  assert.equal(after.openPublishDraft('commit', '/work/other', 'feature'), undefined)
  after.letPublishDraftGo('commit', '/work/app', 'feature')
  assert.equal((await restarted()).openPublishDraft('commit', '/work/app', 'feature'), undefined)
})

test('what two windows wrote for the same branch is put together, never one over the other', () => {
  one.keepPublishDraft('commit', '/work/app', 'two', { text: 'Written in the first' })
  two.keepPublishDraft('commit', '/work/app', 'two', { text: 'Written in the second' })
  // The first window's words written on after the second wrote: the second's stay kept.
  one.keepPublishDraft('commit', '/work/app', 'two', { text: 'Written in the first, and more' })
  const opened = two.openPublishDraft('commit', '/work/app', 'two')?.text
  assert.equal(opened, 'Written in the second\n\nWritten in the first, and more')
  // Taken in there, it is that window's: emptied there, it is gone, and the other window's box keeps what it shows.
  two.keepPublishDraft('commit', '/work/app', 'two', { text: '' })
  assert.equal(one.openPublishDraft('commit', '/work/app', 'two'), undefined)
})

test('a pull request keeps its title and description; another title kept goes before its description', () => {
  one.keepPublishDraft('pr', '/work/app', 'feature', { title: 'Add sign-in', text: 'Why it is needed.' })
  assert.deepEqual(two.openPublishDraft('pr', '/work/app', 'feature'), { title: 'Add sign-in', text: 'Why it is needed.' })
  one.keepPublishDraft('pr', '/work/app', 'feature', { title: 'Add the sign-in page', text: 'More.' })
  assert.deepEqual(two.openPublishDraft('pr', '/work/app', 'feature'), { title: 'Add the sign-in page', text: 'Add sign-in\n\nWhy it is needed.\n\nMore.' })
  two.letPublishDraftGo('pr', '/work/app', 'feature')
  assert.equal(one.openPublishDraft('pr', '/work/app', 'feature'), undefined)
})

test('texts put together leave out one already in another', () => {
  assert.equal(one.joinDistinct(['Fix it', 'Fix it\n\nmore', '', undefined, 'other', 'other']), 'Fix it\n\nmore\n\nother')
})

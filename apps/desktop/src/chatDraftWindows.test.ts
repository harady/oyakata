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

/** A page opened anew (a window reloaded), with only what is stored. */
let pagesOpened = 0
const newPage = async () => (await import(`./renderer/src/chatDraft.ts?page=${pagesOpened++}`)) as Drafts

test('words queued in one window while off the chat leave in the storage what the other wrote since', async () => {
  type(0, 'h', 'queue this')
  // The second window's box was empty: words typed anew there, and kept there as the window is reloaded.
  windows[1]!.saveDraftText('h', 'mine only', '')
  await told()
  // The first window's words are taken into the queue with its chat off the page: what it wrote is let go.
  windows[0]!.saveDraftText('h', '', shown(0, 'h'))
  await told()
  assert.equal((await newPage()).draftText('h'), 'mine only')
  assert.equal(shown(1, 'h'), 'mine only')
})

test('the words of each window go with the quote that window chose, and are stored with it', async () => {
  type(0, 'i', 'keep it')
  windows[1]!.saveDraftReply('i', 'remove file B?')
  windows[1]!.saveDraftText('i', 'no', '')
  await told()
  assert.deepEqual([shown(0, 'i'), windows[0]!.draftReply('i')], ['keep it', ''])
  assert.deepEqual([shown(1, 'i'), windows[1]!.draftReply('i')], ['no', 'remove file B?'])
  const reloaded = await newPage()
  assert.deepEqual([reloaded.draftText('i'), reloaded.draftReply('i')], ['no', 'remove file B?'])
  // Written on in the first window, its words take the storage with no quote.
  type(0, 'i', '!')
  const again = await newPage()
  assert.deepEqual([again.draftText('i'), again.draftReply('i')], ['keep it!', ''])
  // The second window's quote taken away there, and its words sent: the first window's stay stored as they are.
  windows[1]!.saveDraftReply('i', '')
  change(1, 'i', '')
  await told()
  const last = await newPage()
  assert.deepEqual([last.draftText('i'), last.draftReply('i'), windows[0]!.draftReply('i')], ['keep it!', '', ''])
})

test('a quote chosen or taken off in the other window over this window\'s words is shown here too', async () => {
  type(0, 'k', 'half a thought')
  windows[1]!.saveDraftReply('k', 'that one', shown(1, 'k'))
  await told()
  assert.deepEqual([shown(0, 'k'), windows[0]!.draftReply('k')], ['half a thought', 'that one'])
  windows[1]!.saveDraftReply('k', '', shown(1, 'k'))
  await told()
  assert.deepEqual([shown(0, 'k'), windows[0]!.draftReply('k')], ['half a thought', ''])
  // Chosen over an empty box there: this window's words keep no quote.
  type(0, 'l', 'mine')
  windows[1]!.saveDraftReply('l', 'not for mine', '')
  await told()
  assert.equal(windows[0]!.draftReply('l'), '')
})

test('a quote chosen over an empty box is that window\'s, and the other window\'s words never go under it', async () => {
  windows[0]!.saveDraftReply('m', 'remove file B?', '')
  windows[1]!.saveDraftReply('m', '', '')
  windows[1]!.saveDraftText('m', 'hi', '')
  await told()
  assert.deepEqual([shown(0, 'm'), windows[0]!.draftReply('m')], ['', 'remove file B?'])
  const reloaded = await newPage()
  assert.deepEqual([reloaded.draftText('m'), reloaded.draftReply('m')], ['hi', ''])
})

test('a window that sent or queued its words shows its empty box, not what the other window wrote', async () => {
  windows[0]!.saveDraftReply('p', 'mine', '')
  type(0, 'p', 'queue A')
  windows[1]!.saveDraftReply('p', 'theirs', '')
  windows[1]!.saveDraftText('p', 'B only', '')
  await told()
  // Queued with the box still shown, or sent: emptied, then the quote taken off.
  windows[0]!.saveDraftText('p', '', 'queue A')
  windows[0]!.saveDraftReply('p', '', 'queue A')
  await told()
  assert.deepEqual([shown(0, 'p'), windows[0]!.draftReply('p')], ['', ''])
  // The next words written there go with no quote.
  type(0, 'p', 'next')
  assert.deepEqual([shown(0, 'p'), windows[0]!.draftReply('p')], ['next', ''])
  assert.deepEqual([shown(1, 'p'), windows[1]!.draftReply('p')], ['B only', 'theirs'])
})

test('words sent with their quote take it off', async () => {
  windows[0]!.saveDraftReply('o', 'that one', '')
  type(0, 'o', 'going on')
  windows[0]!.saveDraftText('o', '', 'going on')
  windows[0]!.saveDraftReply('o', '', 'going on')
  const reloaded = await newPage()
  assert.deepEqual([windows[0]!.draftReply('o'), reloaded.draftText('o'), reloaded.draftReply('o')], ['', '', ''])
})

test('words sent with their quote leave the other window\'s quote stored', async () => {
  windows[0]!.saveDraftReply('n', 'mine')
  type(0, 'n', 'keep it')
  windows[1]!.saveDraftReply('n', 'theirs', '')
  windows[1]!.saveDraftText('n', 'no', '')
  await told()
  // Sent as the box does: emptied, then its quote taken off, with the words it showed.
  windows[0]!.saveDraftText('n', '', 'keep it')
  windows[0]!.saveDraftReply('n', '', 'keep it')
  await told()
  const reloaded = await newPage()
  assert.deepEqual([reloaded.draftText('n'), reloaded.draftReply('n'), windows[1]!.draftReply('n')], ['no', 'theirs', 'theirs'])
})

test('a window written on from the other\'s words goes on under their quote', async () => {
  windows[0]!.saveDraftReply('j', 'which file?')
  type(0, 'j', 'the first')
  type(1, 'j', ' one')
  await told()
  assert.deepEqual([shown(1, 'j'), windows[1]!.draftReply('j')], ['the first one', 'which file?'])
  assert.deepEqual([shown(0, 'j'), windows[0]!.draftReply('j')], ['the first one', 'which file?'])
  // Sent there with its quote: nothing is left of either.
  change(1, 'j', '')
  windows[1]!.saveDraftReply('j', '')
  await told()
  const reloaded = await newPage()
  assert.deepEqual([shown(0, 'j'), windows[0]!.draftReply('j'), reloaded.draftText('j'), reloaded.draftReply('j')], ['', '', '', ''])
})

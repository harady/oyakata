import assert from 'node:assert/strict'
import { test } from 'node:test'

const storage = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
}

let windows = 0
/** A window just opened, with nothing in its memory. */
const openWindow = () => import(`./renderer/src/newSessionKept.ts?window=${++windows}`) as Promise<typeof import('./renderer/src/newSessionKept.ts')>
const link = { prompt: 'From a link', cleaned: false }
const pullRequest = { url: 'https://github.com/example/shop/pull/1', number: 1, title: 'A change', root: '/shop' }

test('what a page opens with stays when the sessions change before the page is in the state', async () => {
  storage.clear()
  const page = await openWindow()
  page.keepOnlyNewSessions(new Set(['old']))
  page.saveNewSessionText('new', 'First message')
  page.saveNewSessionLink('new', link)
  page.saveNewSessionItem('new', 7)
  page.saveNewSessionPullRequest('new', pullRequest)
  page.setNewSessionReference('new', true)
  page.saveNewSessionScratch('new', '/made')
  page.keepNewSession('new', { attachments: [], choice: {} as never, cwd: '/shop' })
  // The sessions as they were a moment before.
  page.keepOnlyNewSessions(new Set(['old']))
  page.keepOnlyNewSessions(new Set(['old', 'new']))
  const kept = () => [page.newSessionText('new'), page.newSessionLink('new')?.prompt, page.newSessionItem('new'), page.newSessionPullRequest('new')?.number, page.hasNewSessionReference('new'), page.newSessionScratch('new'), page.keptNewSession('new')?.cwd]
  assert.deepEqual(kept(), ['First message', 'From a link', 7, 1, true, '/made', '/shop'])
  // Started or closed: nothing of it is left.
  page.keepOnlyNewSessions(new Set(['old']))
  assert.deepEqual(kept(), [undefined, undefined, undefined, undefined, false, undefined, undefined])
  assert.ok([...storage.values()].every((value) => value === '{}'))
})

test('a page another window opens keeps its words before this window knows of it', async () => {
  storage.clear()
  const [one, two] = [await openWindow(), await openWindow()]
  for (const w of [one, two]) w.keepOnlyNewSessions(new Set())
  one.saveNewSessionText('new', 'Typed in the first window')
  two.keepOnlyNewSessions(new Set())
  assert.equal(one.newSessionText('new'), 'Typed in the first window')
  two.keepOnlyNewSessions(new Set(['new']))
  two.keepOnlyNewSessions(new Set())
  assert.equal(one.newSessionText('new'), undefined)
})

test('a window just loaded forgets what an earlier run left, and not the page a link opened as it loaded', async () => {
  storage.clear()
  const before = await openWindow()
  before.saveNewSessionText('left', 'Closed since')
  before.saveNewSessionText('open', 'Still open')
  const page = await openWindow()
  page.saveNewSessionText('linked', link.prompt)
  page.saveNewSessionLink('linked', link)
  page.keepOnlyNewSessions(new Set(['open']))
  assert.deepEqual(['left', 'open', 'linked'].map(page.newSessionText), [undefined, 'Still open', 'From a link'])
  assert.equal(page.newSessionLink('linked')?.prompt, 'From a link')
})

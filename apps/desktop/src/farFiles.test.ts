// The files of a session's folder on another machine: asked for there by the path it has there, and
// named here with the machine at the head. The machine is a stand-in.

import { strict as assert } from 'node:assert'
import { EventEmitter } from 'node:events'
import { beforeEach, test } from 'node:test'
import type { WebContents } from 'electron'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { farAll, farChanged, farEntries, farFindContents, farImage, farNamed, farReached, farSearch, farStatus, farText, isFar, setAskThere, showsFar, unwatchFar, watchFar } = await import('./main/farFiles.ts')
const { parsePlace } = await import('@oyakata/core')
type AskFar = typeof import('./main/farFolder.ts').askFar

const folder = 'ssh://dev-box/home/me/app'
const windows = 'ssh://pc/C:/Users/me/app'
const asked: unknown[][] = []
const answers = (answer: (call: string, ...args: unknown[]) => unknown): void =>
  setAskThere(((place, call, args = (path) => [path]) => {
    const at = parsePlace(place)
    if (!at?.machine) return Promise.resolve({ ok: false, why: 'failed', message: 'No place' })
    const given = args(at.path)
    asked.push([at.machine.name, call, ...given])
    return Promise.resolve({ ok: true, value: answer(call, ...given) })
  }) as AskFar)
beforeEach(() => void (asked.length = 0))

test('while a machine is not connected to, that is what is said', async () => {
  setAskThere(() => Promise.resolve({ ok: false, why: 'apart' }))
  assert.deepEqual(await farEntries(folder, ''), { apart: true })
  assert.deepEqual(await farText(`${folder}/a.ts`), { error: 'apart' })
  assert.equal(await farStatus(folder), null)
  assert.equal(await farNamed('a.ts', folder), null)
})

test('only a place on another machine is one', async () => {
  assert.deepEqual([folder, windows, 'C:\\work', '/home/me', '', null].map(isFar), [true, true, false, false, false, false])
  answers(() => 'never')
  assert.equal(await farEntries('ssh://-oProxyCommand=x/home', ''), null)
  assert.deepEqual(await farText(`${folder}/../other/a.ts`), { error: 'unreadable' })
  assert.deepEqual(asked, [])
})

test('a machine is asked by its own paths, and what it finds is named by its place', async () => {
  answers((call) => call === 'files:find-text' ? { matches: [{ path: 'C:\\Users\\me\\app\\src\\a.ts', relative: 'src/a.ts', line: 1, column: 1, preview: 'x' }], limited: false } : { entries: [] })
  assert.deepEqual(await farEntries(folder, 'src'), { entries: [] })
  assert.equal((await farSearch(windows, '', 'x'))?.matches[0]!.path, `${windows}/src/a.ts`)
  assert.deepEqual(asked, [['dev-box', 'files:list', '/home/me/app', 'src'], ['pc', 'files:find-text', 'C:/Users/me/app', '', 'x']])
})

test('every file of a folder there, and the words in them, are looked for there', async () => {
  const none = { matches: [], partial: false }
  answers((call) => call === 'files:all' ? ['src/a.ts'] : call === 'files:find-contents' ? none : null)
  assert.deepEqual(await farAll(windows), ['src/a.ts'])
  assert.deepEqual(await farFindContents(3, folder, 'x', { regex: true }), none)
  assert.deepEqual(asked, [['pc', 'files:all', 'C:/Users/me/app'], ['dev-box', 'files:find-contents', '/home/me/app', 'x', { regex: true }, 3]])
})

test('a folder of no session is not asked about', async (t) => {
  t.mock.method(console, 'warn', () => undefined)
  const { askFar } = await import('./main/farFolder.ts')
  setAskThere(askFar)
  assert.equal(await farEntries(folder, ''), null)
  assert.deepEqual(await farText(`${folder}/a.ts`), { error: 'unreadable' })
})

test('a file a session names opens by its place; its image is read there', async () => {
  answers((call, path) => call === 'files:named' ? (path === 'shot.png' ? '/home/me/app/shot.png' : null) : call === 'files:image' ? 'data:image/png;base64,AA==' : null)
  assert.equal(await farNamed('shot.png', folder), `${folder}/shot.png`)
  assert.equal(await farNamed('/etc/hosts', folder), null)
  assert.equal(await farImage('shot.png', folder), 'data:image/png;base64,AA==')
  assert.deepEqual(asked.at(-1), ['dev-box', 'files:image', '/home/me/app/shot.png'])
  assert.equal(await farImage('gone.png', folder), null)
  // By its place, as the list names it: asked whether it is there, and not read for that.
  answers((call, path) => (call === 'files:named' ? path : null))
  assert.equal(await farNamed(`${folder}/img/large.png`, undefined), `${folder}/img/large.png`)
  assert.deepEqual(asked.at(-1), ['dev-box', 'files:named', '/home/me/app/img/large.png', '/home/me/app/img'])
  // A link in a document there is taken from the document's own folder.
  answers((call) => (call === 'files:named' ? '/home/me/app/a.md' : null))
  assert.equal(await farNamed('../a.md', `${folder}/docs`), `${folder}/a.md`)
  assert.deepEqual(asked.at(-1), ['dev-box', 'files:named', '../a.md', '/home/me/app/docs'])
})

test('what failed there is not taken for a lost connection', async (t) => {
  t.mock.method(console, 'warn', () => undefined)
  setAskThere(() => Promise.resolve({ ok: false, why: 'failed', message: 'x' }))
  assert.equal(await farEntries(folder, ''), null)
  assert.deepEqual(await farText(`${folder}/a.ts`), { error: 'unreadable' })
})

test('a folder shown while its machine was away is watched once it answers', async () => {
  setAskThere(() => Promise.resolve({ ok: false, why: 'apart' }))
  const told: string[] = []
  const page = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: (_channel: string, at: string) => void told.push(at) }) as unknown as WebContents
  assert.equal(await watchFar(folder, page), false)
  answers((call) => call === 'files:watch' || { entries: [] })
  await farEntries(folder, '')
  await farEntries(folder, 'src')
  assert.deepEqual(asked.map(([, call]) => call), ['files:list', 'files:watch', 'files:list'])
  // Once: what else shows the folder looks again too.
  assert.deepEqual(told, [folder])
  unwatchFar(folder, page)
})

test('a page is told of changes there until it shows the folder no more, and watches again once the machine is back', async () => {
  answers(() => true)
  const told: string[] = []
  const page = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: (_channel: string, at: string) => void told.push(at) }) as unknown as WebContents
  assert.equal(await watchFar(folder, page), true)
  assert.deepEqual([showsFar({ kind: 'ssh', name: 'dev-box' }), showsFar({ kind: 'wsl', name: 'dev-box' })], [true, false])
  farChanged(folder)
  farChanged(windows)
  assert.deepEqual(told, [folder])
  await farReached({ kind: 'ssh', name: 'pc' })
  assert.equal(asked.length, 1)
  await farReached({ kind: 'ssh', name: 'dev-box' })
  assert.deepEqual(asked.at(-1), ['dev-box', 'files:watch', '/home/me/app'])
  assert.equal(told.length, 2)
  unwatchFar(folder, page)
  farChanged(folder)
  assert.equal(told.length, 2)
  assert.equal(asked.at(-1)![1], 'files:unwatch')
})

// What a phone is told of a session on another machine (main/phoneElsewhere.ts): asked for there
// only about a session as it is now, and never "no changes" for what could not be read. The machine is a stand-in.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Session } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

type Answer = { ok: true; value: unknown } | { ok: false; why: 'apart' } | { ok: false; why: 'failed'; message: string }
const far = globalThis as unknown as { asked: unknown[][]; answer: () => Answer | Promise<Answer>; current: boolean; system: string }
loadAsBuilt({
  './farFolder': 'export const askFar = async (place, call, args) => { globalThis.asked.push([place, call, ...args("/home/me/api")]); return globalThis.answer() }',
  './farConversations': 'export const machineName = (m) => m.name',
  './machineIdentity': 'export const farSessionCurrent = () => globalThis.current',
  './machineReady': 'export const machineSystem = () => globalThis.system',
})
const { changesElsewhere, fileElsewhere, folderElsewhere, isElsewhere } = await import('./main/phoneElsewhere.ts')

const place = 'ssh://dev-box/home/me/api'
let session: Session | undefined
const find = () => session
beforeEach(() => {
  session = { id: 's', vendor: 'claude', cwd: place, title: 'There', createdAt: 1 }
  Object.assign(far, { asked: [], answer: () => ({ ok: true, value: null }), current: true, system: 'linux' })
})

test('a session here is not one of these', () => {
  assert.equal(isElsewhere(session), true)
  assert.equal(isElsewhere({ ...session!, cwd: '/work' }), false)
  assert.equal(isElsewhere(undefined), false)
})

test('the changes are asked for there, and what could not be read says so', async () => {
  far.answer = () => ({ ok: true, value: { uncommitted: [{ path: 'a.txt', added: 2, removed: 1 }], committed: [], base: null } })
  const read = await changesElsewhere(find, 'p')
  assert.ok('changes' in read && read.changes.total.files === 1 && !read.changes.unread && read.changes.stamp === undefined)
  assert.deepEqual(far.asked, [[place, 'changes:list', '/home/me/api']])

  far.answer = () => ({ ok: false, why: 'apart' })
  const apart = await changesElsewhere(find, 'p')
  assert.ok('changes' in apart && apart.changes.unread && apart.changes.apart)
  far.answer = () => ({ ok: false, why: 'failed', message: 'EACCES /home/me/secret' })
  const failed = await changesElsewhere(find, 'p')
  assert.ok('changes' in failed && failed.changes.unread && !failed.changes.apart && !JSON.stringify(failed).includes('/home'))
  far.answer = () => ({ ok: true, value: 'nonsense' })
  const odd = await changesElsewhere(find, 'p')
  assert.ok('changes' in odd && odd.changes.unread)
})

test('nothing is asked about a secret, nor of a path that Windows reads otherwise there', async () => {
  assert.deepEqual(await changesElsewhere(find, 'p', { group: 'uncommitted', path: '.env' }), { diff: null })
  assert.deepEqual(await changesElsewhere(find, 'p', { group: 'uncommitted', path: 'a.txt', oldPath: 'a.pem' }), { diff: null })
  assert.equal(await folderElsewhere(find, 'p', '.ssh'), null)
  assert.deepEqual(await fileElsewhere(find, 'p', 'x/.ENV'), { kind: 'none', why: 'hidden' })
  far.system = 'win32'
  assert.deepEqual(await fileElsewhere(find, 'p', 'ENV~1'), { kind: 'none', why: 'unread' })
  assert.equal(far.asked.length, 0)
  far.system = 'linux'
  await fileElsewhere(find, 'p', 'ENV~1')
  assert.equal(far.asked.length, 1)
})

test('nothing is asked about a session put away, not started, or whose machine is another one now', async () => {
  const there = session!
  for (const now of [{ ...there, archived: true as const }, { ...there, draft: true as const }, undefined]) {
    session = now
    assert.equal(await folderElsewhere(find, 'p', ''), null)
  }
  session = there
  far.current = false
  assert.equal(await folderElsewhere(find, 'p', ''), null)
  assert.equal(far.asked.length, 0)
  // Put away while that machine reads: what it says is not passed on.
  far.current = true
  far.answer = () => {
    session = { ...there, archived: true }
    return { ok: true, value: { entries: [{ name: 'a.txt', folder: false }] } }
  }
  assert.equal(await folderElsewhere(find, 'p', ''), null)
})

test('a phone waits for at most four answers at a time, and another phone is not held up', async () => {
  const waiting: (() => void)[] = []
  far.answer = () => new Promise((done) => waiting.push(() => done({ ok: true, value: { entries: [] } })))
  const open = Array.from({ length: 4 }, () => folderElsewhere(find, 'p', ''))
  assert.equal(await folderElsewhere(find, 'p', ''), null)
  const other = folderElsewhere(find, 'q', '')
  assert.equal(far.asked.length, 5)
  for (const go of waiting) go()
  assert.deepEqual(await Promise.all([...open, other]), Array.from({ length: 5 }, () => ({ entries: [] })))
  far.answer = () => ({ ok: false, why: 'apart' })
  assert.equal(await folderElsewhere(find, 'p', ''), 'apart')
  assert.deepEqual(await fileElsewhere(find, 'p', 'a.txt'), { kind: 'none', why: 'apart' })
})

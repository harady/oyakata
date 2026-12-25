import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changesFromElsewhere, fileFromElsewhere, folderFromElsewhere, MOBILE_FILE_IMAGE_BYTES, MOBILE_FILE_TEXT_BYTES, MOBILE_FOLDER_MOST, patchFromElsewhere, windowsReadsOtherwise } from './index.ts'

test('of a folder on another machine, only plain names that a phone may see pass', () => {
  const names = ['src', 'a.txt', '.env', '.ENV', 'id_rsa', '..', '.', '', 'a/b', 'a\\b', 'x\0', 7]
  assert.deepEqual(folderFromElsewhere({ entries: [...names.map((name) => ({ name, folder: name === 'src', path: '/home/me' })), null, 'x'], more: 'yes' }),
    { entries: [{ name: 'src', folder: true }, { name: 'a.txt', folder: false }] })
  const many = folderFromElsewhere({ entries: Array.from({ length: MOBILE_FOLDER_MOST + 5 }, (_, i) => ({ name: `f${i}`, folder: false })) })
  assert.equal(many?.entries.length, MOBILE_FOLDER_MOST)
  assert.equal(many?.more, true)
  for (const raw of [null, 'x', [], {}, { entries: 'x' }]) assert.equal(folderFromElsewhere(raw), null)
})

test('a file from another machine is text or a picture by its name, of the sizes a phone is sent', () => {
  assert.deepEqual(fileFromElsewhere({ kind: 'text', text: 'hi', size: 2, path: '/x' }, 'a.txt'), { kind: 'text', text: 'hi', size: 2 })
  assert.deepEqual(fileFromElsewhere({ kind: 'text', text: 'hi', size: 'x', cut: true }, 'a.svg'), { kind: 'text', text: 'hi', size: 0, cut: true })
  assert.deepEqual(fileFromElsewhere({ kind: 'image', mime: 'text/html', data: 'aGk=' }, 'a.png'), { kind: 'image', mime: 'image/png', data: 'aGk=' })
  assert.equal(fileFromElsewhere({ kind: 'image', mime: 'image/svg+xml', data: 'aGk=' }, 'a.svg'), null)
  assert.equal(fileFromElsewhere({ kind: 'text', text: '<b>', size: 3 }, 'a.png'), null)
  assert.equal(fileFromElsewhere({ kind: 'image', data: '"><script>' }, 'a.png'), null)
  assert.equal(fileFromElsewhere({ kind: 'image', data: 'A'.repeat(MOBILE_FILE_IMAGE_BYTES * 2) }, 'a.png'), null)
  assert.equal(fileFromElsewhere({ kind: 'text', text: 'é'.repeat(MOBILE_FILE_TEXT_BYTES / 2 + 1), size: 1 }, 'a.txt'), null)
  assert.deepEqual(fileFromElsewhere({ kind: 'none', why: 'EACCES: /home/me/x' }, 'a.txt'), { kind: 'none', why: 'missing' })
  assert.equal(fileFromElsewhere(undefined, 'a.txt'), null)
})

test('the changes from another machine keep only paths inside the folder, and counts', () => {
  const file = (path: unknown, more = {}) => ({ path, added: 1, removed: 0, ...more })
  assert.deepEqual(changesFromElsewhere({ uncommitted: [file('a.txt', { note: 'x', binary: 1 }), file('/etc/passwd'), file('../x'), file('C:\\x'), file(3), file('b.txt', { oldPath: '/x' }), file('c.txt', { added: -4, removed: '9' })], committed: [], base: 'origin/main', unread: 1, message: '/home/me' }),
    { uncommitted: [{ path: 'a.txt', added: 1, removed: 0 }, { path: 'c.txt', added: 0, removed: 0 }], committed: [], base: 'origin/main' })
  assert.deepEqual(changesFromElsewhere({ uncommitted: [], committed: [], base: null, outside: true }), { uncommitted: [], committed: [], base: null, outside: true })
  assert.equal(changesFromElsewhere({ uncommitted: [] }), null)
  assert.equal(changesFromElsewhere(null), null)
})

test('of a diff from another machine, only its lines and counts pass', () => {
  assert.deepEqual(patchFromElsewhere({ lines: [{ kind: 'add', text: 'x', newNo: 2, html: '<b>' }, { kind: 'script', text: 'x' }, { kind: 'del', text: 5 }], added: 1, removed: Number.NaN, revision: 'r' }),
    { lines: [{ kind: 'add', text: 'x', newNo: 2 }], added: 1, removed: 0 })
  assert.equal(patchFromElsewhere(null), null)
})

test('a path that Windows reads as another one is told apart', () => {
  for (const path of ['a.txt:secret', '.env.', 'src/.env ', 'ENV~1', 'x/PROGRA~1/y']) assert.equal(windowsReadsOtherwise(path), true, path)
  for (const path of ['a.txt', 'src/.gitignore', 'a~b', 'a b/c.d']) assert.equal(windowsReadsOtherwise(path), false, path)
})

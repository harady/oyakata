import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { dragOutOf } from './renderer/src/dragOut.ts'

/** The path another program reads the file from. */
const readFrom = (words: string | null, windows: boolean) => fileURLToPath(words!.slice(words!.indexOf('file://')), { windows })

test('a file of this computer is named by its name and its address', () => {
  assert.equal(dragOutOf('C:\\work\\notes.txt'), 'application/octet-stream:notes.txt:file:///C:/work/notes.txt')
  assert.equal(dragOutOf('/home/me/notes.txt'), 'application/octet-stream:notes.txt:file:///home/me/notes.txt')
})

test('odd names lead back to the same file', () => {
  for (const path of ['C:\\a b\\100% #1?.txt', 'D:\\メモ\\下書き (2).md', "C:\\it's\\a&b;c.txt"]) assert.equal(readFrom(dragOutOf(path), true), path)
  for (const path of ['/a b/100% #1?.txt', '/メモ/下書き.md', '/x/back\\slash.txt']) assert.equal(readFrom(dragOutOf(path), false), path)
})

test('nothing is offered for a file with no path on this computer', () => {
  for (const path of ['ssh://box/home/me/a.txt', 'wsl://Ubuntu/home/me/a.txt', '\\\\server\\share\\a.txt', '\\\\wsl.localhost\\Ubuntu\\a.txt', '//server/share/a.txt', 'a.txt', '']) assert.equal(dragOutOf(path), null, path)
})

test('nothing is offered for a name the words cannot carry', () => {
  assert.equal(dragOutOf('/work/10:30.txt'), null)
  assert.equal(dragOutOf('/work/two\nlines.txt'), null)
})

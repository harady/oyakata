import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canDragOut } from './renderer/src/dragOut.ts'

test('a file on this computer can be dragged out', () => {
  for (const path of ['C:\\work\\notes.txt', 'D:\\メモ\\100% #1.md', '/home/me/notes.txt']) assert.equal(canDragOut(path), true, path)
})

test('a file with no path on this computer cannot', () => {
  for (const path of ['ssh://box/home/me/a.txt', 'wsl://Ubuntu/home/me/a.txt', '\\\\server\\share\\a.txt', '\\\\wsl.localhost\\Ubuntu\\a.txt', '//server/share/a.txt', 'a.txt', '']) assert.equal(canDragOut(path), false, path)
})

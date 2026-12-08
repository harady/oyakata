import assert from 'node:assert/strict'
import { test } from 'node:test'
import { updateFileAsked } from './main/updateFolderFiles.ts'

test('the update folder hands out the update’s own files, by name', () => {
  assert.equal(updateFileAsked('/latest.yml'), 'latest.yml')
  assert.equal(updateFileAsked('/Oyakata-Setup-1.2.3.exe'), 'Oyakata-Setup-1.2.3.exe')
  assert.equal(updateFileAsked('/Oyakata%20Setup.exe.blockmap'), 'Oyakata Setup.exe.blockmap')
  // A path into another folder still names only a file of this one.
  assert.equal(updateFileAsked('/a/..%2F..%2Fother.yml'), 'other.yml')
  assert.equal(updateFileAsked('/..%5C..%5Cother.exe'), 'other.exe')
})

test('anything else, a path that does not decode included, is refused without throwing', () => {
  for (const url of ['/', '/notes.txt', '/%', '/%E0%A4%A', '/latest.yml%3A%3A%24DATA', '/x.exe%00.yml', undefined]) {
    assert.equal(updateFileAsked(url), null, String(url))
  }
})

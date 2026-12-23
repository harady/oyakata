import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folderAbove, folderIn } from './renderer/src/farPath.ts'

test('the folder above one on another machine', () => {
  for (const [path, above] of [
    ['/home/me/app', '/home/me'],
    ['/home', '/'],
    ['/', null],
    ['C:/Users/me', 'C:/Users'],
    ['C:/Users', 'C:/'],
    // Windows's drives are listed there.
    ['C:/', '/'],
    ['//server/share/docs', '//server/share'],
    ['//server/share', null],
  ] as const) assert.equal(folderAbove(path), above, path)
})

test('a folder in one on another machine', () => {
  assert.equal(folderIn('/', 'home'), '/home')
  assert.equal(folderIn('/home/me', 'my app'), '/home/me/my app')
  assert.equal(folderIn('C:/', 'Users'), 'C:/Users')
  assert.equal(folderIn('/', 'D:', true), 'D:/')
  // On Linux a folder may be called so.
  assert.equal(folderIn('/', 'D:'), '/D:')
})

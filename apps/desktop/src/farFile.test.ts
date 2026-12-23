// How a file of a session on another machine is named: the machine at its head, the path there after it.

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { farFile } from './renderer/src/farFile.ts'

const linux = 'ssh://dev-box/home/me/app'
const windows = 'ssh://pc/C:/Users/me/app'

test('a file of this computer is none', () => {
  assert.equal(farFile('src/a.ts', 'C:\\work\\app'), null)
  assert.equal(farFile('/home/me/a.ts', '/home/me'), null)
  assert.equal(farFile('a.ts'), null)
})

test('a relative path is taken from the session’s folder there', () => {
  assert.deepEqual(farFile('src/a.ts', linux), { place: `${linux}/src/a.ts`, path: '/home/me/app/src/a.ts' })
  assert.deepEqual(farFile('src/a.ts', `${windows}/`), { place: `${windows}/src/a.ts`, path: 'C:/Users/me/app/src/a.ts' })
})

test('a whole path is one of that machine', () => {
  assert.deepEqual(farFile('/etc/hosts', linux), { place: 'ssh://dev-box/etc/hosts', path: '/etc/hosts' })
  assert.deepEqual(farFile('C:\\Users\\me\\app\\a.ts', windows), { place: `${windows}/a.ts`, path: 'C:/Users/me/app/a.ts' })
  assert.deepEqual(farFile(`${linux}/a.ts`), { place: `${linux}/a.ts`, path: '/home/me/app/a.ts' })
})

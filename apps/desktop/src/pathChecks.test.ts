// What the app takes as a path from a page or another process: never a relative one where a full
// one is asked for, and never one on another computer.

import { strict as assert } from 'node:assert'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const checks = (): Promise<typeof import('./main/pathChecks.ts')> => import('./main/pathChecks.ts')

const full = resolve('folder', 'file.txt')
const elsewhere = ['\\\\server\\share\\file.txt', '//server/share/file.txt']

test('a full path is asked for in full, and a local one stays on this computer', async () => {
  const { isFullPath, isLocalPath } = await checks()
  assert.equal(isFullPath(full), true)
  assert.equal(isLocalPath(full), true)
  for (const value of ['file.txt', './file.txt', '', undefined, null, 3, [full]]) {
    assert.equal(isFullPath(value), false, String(value))
    assert.equal(isLocalPath(value), false, String(value))
  }
  for (const path of elsewhere) assert.equal(isLocalPath(path), false, path)
})

test('a session on another machine names none of this computer\'s files', async () => {
  const { sessionPath } = await checks()
  for (const path of ['/etc/hosts', '~/.gitconfig', 'src/a.ts', 'C:\\Windows\\win.ini']) {
    assert.equal(sessionPath(path, 'wsl://Ubuntu/home/me/app'), null, path)
    assert.equal(sessionPath(path, 'ssh://box/home/me/app'), null, path)
  }
  // A folder of another computer's share stays as it was.
  assert.equal(sessionPath(full, '\\\\server\\share'), full)
})

test('a path a session names is made whole, or refused', async () => {
  const { sessionPath } = await checks()
  const cwd = resolve('folder')
  assert.equal(sessionPath(full, cwd), full)
  assert.equal(sessionPath('file.txt', cwd), join(cwd, 'file.txt'))
  assert.equal(sessionPath('~/notes.md', cwd), join(homedir(), 'notes.md'))
  for (const value of ['', 'a\nb', 'a\0b', 'x'.repeat(1025), undefined, 3, ...elsewhere]) assert.equal(sessionPath(value, cwd), null, String(value))
  // A relative name from a folder on another computer is that computer's file.
  assert.equal(sessionPath('file.txt', '\\\\server\\share'), null)
})

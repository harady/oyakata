// The app's own folders are deleted with all in them, and nothing outside them (see main/removeFolder.ts).

import { strict as assert } from 'node:assert'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import { removeFolderSync } from './main/removeFolder.ts'

const base = mkdtempSync(join(tmpdir(), 'oyakata-remove-'))
after(() => removeFolderSync(base, 5))

test('a folder goes with all in it, what its links lead to stays', () => {
  const elsewhere = join(base, 'elsewhere')
  mkdirSync(join(elsewhere, 'sub'), { recursive: true })
  writeFileSync(join(elsewhere, 'sub', 'keep.txt'), 'kept')
  const gone = join(base, 'gone')
  mkdirSync(gone)
  const folder = join(base, 'folder')
  mkdirSync(join(folder, 'a', 'b'), { recursive: true })
  writeFileSync(join(folder, 'a', 'b', 'file.txt'), 'x')
  writeFileSync(join(folder, 'a', 'read-only.txt'), 'x')
  chmodSync(join(folder, 'a', 'read-only.txt'), 0o444)
  symlinkSync(elsewhere, join(folder, 'linked'), 'junction')
  symlinkSync(elsewhere, join(folder, 'a', 'b', 'linked'), 'junction')
  symlinkSync(gone, join(folder, 'to-nothing'), 'junction')
  rmdirSync(gone)
  removeFolderSync(folder)
  assert.equal(existsSync(folder), false)
  assert.equal(readFileSync(join(elsewhere, 'sub', 'keep.txt'), 'utf8'), 'kept')
  // A link itself, a file, and nothing.
  symlinkSync(elsewhere, folder, 'junction')
  removeFolderSync(folder)
  assert.deepEqual(readdirSync(elsewhere), ['sub'])
  writeFileSync(folder, 'x')
  removeFolderSync(folder)
  assert.equal(existsSync(folder), false)
  removeFolderSync(folder)
})

test('a junction that leads nowhere at all goes too', { skip: process.platform === 'win32' ? false : 'for Windows' }, () => {
  const folder = join(base, 'nowhere')
  mkdirSync(folder)
  // Made without an error, though a junction cannot lead to another computer.
  symlinkSync('\\\\localhost\\nothing', join(folder, 'linked'), 'junction')
  removeFolderSync(folder)
  assert.equal(existsSync(folder), false)
})

test('nothing in the app deletes a folder with rmSync', () => {
  const at = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? at(path) : /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
  const src = import.meta.dirname
  const found = at(src).filter((file) => /\brm(dir)?Sync\([^\n]*recursive/.test(readFileSync(file, 'utf8')))
  assert.deepEqual(found.map((file) => relative(src, file)), [], 'in the app it deletes what a link leads to: removeFolderSync, or rm of node:fs/promises')
})

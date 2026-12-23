import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { folderLaunchArg, typedPath, whatIsAt } from './main/folderLaunch.ts'

const from = resolve('work')
const windows = process.platform === 'win32'

test('the folder the app is started with is its first word that is no option', () => {
  const folder = join(from, 'my web', '\u6ce8\u6587')
  assert.equal(folderLaunchArg(['oyakata', folder], from, false), folder)
  assert.equal(folderLaunchArg(['oyakata', '--no-sandbox', folder, '--other'], from, false), folder)
  assert.equal(folderLaunchArg(['oyakata', '.'], from, false), from)
  assert.equal(folderLaunchArg(['oyakata', 'api/'], from, false), join(from, 'api'))
  // From source, the first is the app's own folder.
  assert.equal(folderLaunchArg(['electron', '--remote-debugging-port=0', 'apps/desktop'], from, true), undefined)
  assert.equal(folderLaunchArg(['electron', 'apps/desktop', 'api'], from, true), join(from, 'api'))
})

test('no folder is read from a start without one', () => {
  for (const args of [[], ['--updated'], ['--opened-at-login'], ['--resume-claude', 'dca8ae18-6bf7-48d6-a9a8-38bf62fd076b'], ['']]) {
    assert.equal(folderLaunchArg(['oyakata', ...args], from, false), undefined, args.join(' '))
  }
})

test('a path is read as it was typed, from where it was typed', () => {
  assert.equal(typedPath('api', from), join(from, 'api'))
  assert.equal(typedPath('api', undefined), null)
  assert.equal(typedPath('a\0b', from), null)
  assert.equal(typedPath('', from), null)
})

test('a quoted Windows folder that ends with a backslash is found', { skip: !windows }, () => {
  assert.equal(typedPath('C:\\my work"', from), 'C:\\my work')
  assert.equal(typedPath('C:"', from), 'C:\\')
  assert.equal(typedPath('C:\\my work\\', from), 'C:\\my work')
})

test('a path on the network is refused by its text alone, and never looked for', async () => {
  const looked: string[] = []
  const look = async (path: string) => {
    looked.push(path)
    return { isDirectory: () => true, isFile: () => false }
  }
  for (const path of ['\\\\server\\share\\folder', '//server/share/folder']) assert.equal(await whatIsAt(path, look), 'network')
  // As each way in reads it: the argument of the program, and what `oyakata open` is given.
  if (windows) {
    assert.equal(await whatIsAt(folderLaunchArg(['oyakata', '\\\\server\\share\\folder\\'], from, false)!, look), 'network')
    assert.equal(await whatIsAt(typedPath('//server/share/folder', from)!, look), 'network')
  }
  assert.deepEqual(looked, [])
  assert.equal(await whatIsAt(from, look), 'folder')
  assert.deepEqual(looked, [from])
})

test('what is there is told apart', async () => {
  const here = import.meta.dirname
  assert.equal(await whatIsAt(here), 'folder')
  assert.equal(await whatIsAt(import.meta.filename), 'file')
  assert.equal(await whatIsAt(join(here, 'nothing here')), 'missing')
})

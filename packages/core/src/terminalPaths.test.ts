import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathForTerminal } from './terminalPaths.ts'

test('a plain path is written as it is, with a space after it', () => {
  assert.equal(pathForTerminal('C:\\work\\app\\src\\main.ts', 'win32'), 'C:\\work\\app\\src\\main.ts ')
  assert.equal(pathForTerminal('/work/app/src/main.ts', 'linux'), '/work/app/src/main.ts ')
})

test('a path with spaces or shell characters goes in double quotes', () => {
  assert.equal(pathForTerminal('/work/my app/notes (old).md', 'linux'), '"/work/my app/notes (old).md" ')
  assert.equal(pathForTerminal('C:\\work\\a&b.txt', 'win32'), '"C:\\work\\a&b.txt" ')
})

test('a path with a double quote is quoted for the platform’s shell', () => {
  assert.equal(pathForTerminal('/work/a"b', 'linux'), "'/work/a\"b' ")
  assert.equal(pathForTerminal('C:\\work\\a"b', 'win32'), "'C:\\work\\a\"b' ")
})

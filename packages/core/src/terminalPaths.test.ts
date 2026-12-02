import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathForTerminal } from './terminalPaths.ts'

test('a plain path is written as it is, with a space after it', () => {
  assert.equal(pathForTerminal('C:\\work\\app\\src\\main.ts', 'win32'), 'C:\\work\\app\\src\\main.ts ')
  assert.equal(pathForTerminal('/work/app/src/main.ts', 'linux'), '/work/app/src/main.ts ')
})

test('a path with spaces or shell characters goes in single quotes, which no shell expands', () => {
  assert.equal(pathForTerminal('/work/my app/notes (old).md', 'linux'), "'/work/my app/notes (old).md' ")
  assert.equal(pathForTerminal('C:\\work\\budget$month.txt', 'win32'), "'C:\\work\\budget$month.txt' ")
  assert.equal(pathForTerminal('C:\\work\\a&b.txt', 'win32'), "'C:\\work\\a&b.txt' ")
})

test('a quote in the path is doubled for PowerShell and closed and escaped for a POSIX shell', () => {
  assert.equal(pathForTerminal("C:\\work\\it's.txt", 'win32'), "'C:\\work\\it''s.txt' ")
  assert.equal(pathForTerminal("/work/it's.txt", 'linux'), "'/work/it'\\''s.txt' ")
  assert.equal(pathForTerminal('/work/a"b', 'linux'), "'/work/a\"b' ")
})

test('a backslash in a name is quoted for a POSIX shell, but is a folder separator on Windows', () => {
  assert.equal(pathForTerminal('/work/notes\\archive.txt', 'linux'), "'/work/notes\\archive.txt' ")
  assert.equal(pathForTerminal('/work/notes\\archive.txt', 'darwin'), "'/work/notes\\archive.txt' ")
  assert.equal(pathForTerminal('C:\\work\\notes.txt', 'win32'), 'C:\\work\\notes.txt ')
})

test('a path with a line break or a control character is refused: pasted, it would press Enter', () => {
  assert.equal(pathForTerminal('/work/a\nb', 'linux'), null)
  assert.equal(pathForTerminal('/work/a\rb', 'linux'), null)
  assert.equal(pathForTerminal('/work/a\u001bb', 'linux'), null)
})

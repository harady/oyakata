import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathForTerminal, windowsPathInWsl } from './terminalPaths.ts'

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
  // PowerShell takes a typographic quote as a quote too, so it is quoted and doubled as well.
  assert.equal(pathForTerminal('C:\\work\\it\u2019s.txt', 'win32'), "'C:\\work\\it\u2019\u2019s.txt' ")
  assert.equal(pathForTerminal('/work/it\u2019s.txt', 'linux'), '/work/it\u2019s.txt ')
  assert.equal(pathForTerminal("/work/it's.txt", 'linux'), "'/work/it'\\''s.txt' ")
  assert.equal(pathForTerminal('/work/a"b', 'linux'), "'/work/a\"b' ")
})

test('a backslash in a name is quoted for a POSIX shell, but is a folder separator on Windows', () => {
  assert.equal(pathForTerminal('/work/notes\\archive.txt', 'linux'), "'/work/notes\\archive.txt' ")
  assert.equal(pathForTerminal('/work/notes\\archive.txt', 'darwin'), "'/work/notes\\archive.txt' ")
  assert.equal(pathForTerminal('C:\\work\\notes.txt', 'win32'), 'C:\\work\\notes.txt ')
})

test('in Command Prompt a path with spaces is in double quotes, as single quotes protect nothing there', () => {
  assert.equal(pathForTerminal('C:\\work\\spaced name.txt', 'win32', 'cmd.exe'), '"C:\\work\\spaced name.txt" ')
  assert.equal(pathForTerminal('C:\\work\\plain.txt', 'win32', 'C:\\Windows\\System32\\cmd.exe'), 'C:\\work\\plain.txt ')
  assert.equal(pathForTerminal('C:\\work\\a&b.txt', 'win32', 'cmd.exe'), '"C:\\work\\a&b.txt" ')
})

test('in WSL or Bash the quoting is the POSIX one even on Windows', () => {
  assert.equal(pathForTerminal('/mnt/c/work/it\'s.txt', 'win32', 'wsl.exe'), "'/mnt/c/work/it'\\''s.txt' ")
  assert.equal(pathForTerminal('/work/a\\b.txt', 'win32', 'wsl.exe'), "'/work/a\\b.txt' ")
})

test('in WSL a Windows path is written as WSL reaches it', () => {
  assert.equal(pathForTerminal('C:\\work\\spaced name.txt', 'win32', 'wsl.exe'), "'/mnt/c/work/spaced name.txt' ")
  assert.equal(pathForTerminal('D:\\a\\b.txt', 'win32', 'wsl.exe'), '/mnt/d/a/b.txt ')
  assert.equal(windowsPathInWsl('\\\\wsl.localhost\\Ubuntu\\home\\me\\a b.txt'), null)
  assert.equal(windowsPathInWsl('\\\\server\\share\\a.txt'), null)
  assert.equal(pathForTerminal('\\\\server\\share\\a.txt', 'win32', 'wsl.exe'), null)
})

test('when the shell is not known, only a path that needs no quoting is written', () => {
  assert.equal(pathForTerminal('C:\\work\\plain.txt', 'win32', null), null)
  assert.equal(pathForTerminal('/work/plain.txt', 'linux', null), '/work/plain.txt ')
  assert.equal(pathForTerminal('C:\\work\\spaced name.txt', 'win32', null), null)
  assert.equal(pathForTerminal('/work/spaced name.txt', 'linux', null), null)
})

test('a path with a line break or a control character is refused: pasted, it would press Enter', () => {
  assert.equal(pathForTerminal('/work/a\nb', 'linux'), null)
  assert.equal(pathForTerminal('/work/a\rb', 'linux'), null)
  assert.equal(pathForTerminal('/work/a\u001bb', 'linux'), null)
})

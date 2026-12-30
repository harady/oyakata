import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wrappedCommand } from './codexWrappedCommand.ts'

test('the one command of a shell call is read, however the program is quoted', () => {
  assert.equal(wrappedCommand(`"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'Add-Content src/main.js "export const tax = 10"'`), 'Add-Content src/main.js "export const tax = 10"')
  assert.equal(wrappedCommand(`pwsh.exe -Command 'echo hi > c.txt'`), 'echo hi > c.txt')
  assert.equal(wrappedCommand(`powershell.exe -NoProfile -Command "Write-Output 'a b'"`), `Write-Output 'a b'`)
  assert.equal(wrappedCommand('/bin/zsh -lc "npm test -- \\"one two\\""'), 'npm test -- "one two"')
  assert.equal(wrappedCommand(`bash -lc 'ls -la'`), 'ls -la')
  assert.equal(wrappedCommand(['bash', '-lc', 'npm test']), 'npm test')
  for (const program of ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'C:/Program Files/Git/usr/bin/bash.exe', '/bin/sh', '/usr/bin/bash', '/usr/local/bin/zsh', '/opt/homebrew/bin/bash']) {
    assert.equal(wrappedCommand([program, '-c', 'ls']), 'ls', program)
  }
})

test('a call that may be more than one command, or is not known, is left as it came', () => {
  for (const script of ['-', ' - ', 'a; b', 'a && b', 'a || b', 'a | b', 'a & b', 'a\nb', 'a\rb', 'echo $(rm x)', 'echo (rm x)', 'echo `rm x`', 'x | % { rm $_ }', 'echo a‮b', '', '  ']) {
    assert.equal(wrappedCommand(['pwsh', '-Command', script]), null, JSON.stringify(script))
  }
  for (const call of [
    'npm test',
    `cmd /c 'del x'`,
    `python -c 'print(1)'`,
    `pwsh -File 'a.ps1'`,
    `pwsh -EncodedCommand ZQBjAGgAbwA=`,
    `pwsh -ExecutionPolicy Bypass -Command 'ls'`,
    `bash -c 'ls' extra`,
    `bash -c ls -la`,
    `bash -lc 'ls`,
    `./pwsh -Command 'ls'`,
    `tools/bash -c 'ls'`,
    `evilpwsh -Command 'ls'`,
    `/home/someone/project/bash -c 'ls'`,
    `'C:\\Windows\\System32\\spool\\drivers\\color\\bash.exe' -c 'ls'`,
    `'C:\\Windows\\System32\\Tasks\\bash.exe' -c 'ls'`,
    `'C:\\Program Files\\a\nb\\pwsh.exe' -Command 'ls'`,
    `/usr/bin/x/bash -c 'ls'`,
    `/tmp/bin/sh -c 'ls'`,
    `'C:\\work\\app\\bash.exe' -c 'ls'`,
    `'C:\\Program Files\\..\\work\\bash.exe' -c 'ls'`,
    `'D:\\Program Files\\PowerShell\\7\\pwsh.exe' -Command 'ls'`,
  ]) assert.equal(wrappedCommand(call), null, call)
})

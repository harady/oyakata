import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { anyShellAtWork, parseShellProcesses } = await import('./main/shellWork.ts')

test('a shell at its prompt has nothing running', () => {
  const listed = parseShellProcesses('  1 0\n 20 1\n 30 1\n 31 30\n')
  assert.equal(anyShellAtWork([20], listed), false)
  assert.equal(anyShellAtWork([20, 30], listed), true)
  assert.equal(anyShellAtWork([99], listed), null)
})

test('on Windows, the console of a program and an earlier process with the same number do not count', () => {
  const listed = parseShellProcesses([
    '20 1 5000 C:\\Windows\\System32\\cmd.exe', '21 20 5001 C:\\Windows\\System32\\conhost.exe', '22 20 4000 C:\\Tools\\old.exe', '23 20 0 ',
    '40 1 5000 C:\\Windows\\System32\\cmd.exe', '41 40 6000 C:\\Program Files\\nodejs\\node.exe',
  ].join('\r\n'))
  assert.equal(anyShellAtWork([20], listed), false)
  assert.equal(anyShellAtWork([40], listed), true)
})

test("Git Bash's own second process is its shell", () => {
  const git = ['50 1 5000 C:\\Program Files\\Git\\bin\\bash.exe', '51 50 5001 C:\\Program Files\\Git\\usr\\bin\\bash.exe']
  assert.equal(anyShellAtWork([50], parseShellProcesses(git.join('\n'))), false)
  assert.equal(anyShellAtWork([50], parseShellProcesses([...git, '52 51 5002 C:\\Program Files\\Git\\usr\\bin\\sleep.exe'].join('\n'))), true)
})

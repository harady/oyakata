import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInitialState, parseState, setupLaunch, setWorktreeSetup, worktreeSetup } from './index.ts'

test('a project’s setup command is kept with the settings, found by its folder', () => {
  let state = createInitialState()
  state = setWorktreeSetup(state, 'C:\\Work\\Docs', '  pnpm install  ', false, 'win32')
  state = setWorktreeSetup(state, 'C:\\work\\api', 'make deps', true, 'win32')
  assert.deepEqual(worktreeSetup(state.settings, ['c:/work/docs/'], 'win32'), { folder: 'C:\\Work\\Docs', command: 'pnpm install' })
  // The repository's first, then the folder chosen in it.
  assert.equal(worktreeSetup(state.settings, ['C:\\elsewhere', 'C:\\work\\api'], 'win32')?.wait, true)
  assert.equal(worktreeSetup(state.settings, ['C:\\work'], 'win32'), undefined)
  // It comes back from the saved state; one with no command is not kept.
  const saved = parseState(JSON.parse(JSON.stringify(state)))!
  assert.equal(worktreeSetup(saved.settings, ['C:\\Work\\Docs'], 'win32')?.command, 'pnpm install')
  state = setWorktreeSetup(state, 'c:\\work\\docs', '', false, 'win32')
  state = setWorktreeSetup(state, 'C:\\work\\api', '   ', true, 'win32')
  assert.equal(state.settings?.worktreeSetups, undefined)
})

test('a setup command runs in a shell that ends with its result', () => {
  assert.deepEqual(setupLaunch('pnpm install', 'win32'), { file: 'powershell.exe', args: ['-NoLogo', '-Command', 'pnpm install'] })
  assert.deepEqual(setupLaunch('make', 'linux'), { file: '/bin/sh', args: ['-l', '-c', 'make'] })
  assert.deepEqual(setupLaunch('make', 'win32', { file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['--login', '-i'] }).args, ['-l', '-c', 'make'])
  assert.deepEqual(setupLaunch('dir', 'win32', { file: 'cmd.exe', args: [] }).args, ['/d', '/s', '/c', 'dir'])
  // A shell not known to take a command: the system's.
  assert.equal(setupLaunch('ls', 'linux', { file: '/usr/bin/fish', args: [] }).file, '/bin/sh')
})

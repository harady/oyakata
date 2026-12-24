import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInitialState, parseState, setWorktreeArchive, setWorktreeSetup, worktreeArchive, worktreeSetup } from './index.ts'

test('a project’s archive command is kept with the settings, apart from its setup command', () => {
  let state = setWorktreeSetup(createInitialState(), 'C:\\Work\\Docs', 'pnpm install', false, 'win32')
  state = setWorktreeArchive(state, 'C:\\Work\\Docs', '  docker compose\ndown  ', 'win32')
  state = setWorktreeArchive(state, 'C:\\work\\api', 'make stop', 'win32')
  const saved = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(worktreeArchive(saved.settings, ['C:\\elsewhere', 'c:/work/docs/'], 'win32'), { folder: 'C:\\Work\\Docs', command: 'docker compose down' })
  assert.equal(worktreeArchive(saved.settings, ['C:\\work'], 'win32'), undefined)
  // An empty one removes it, and only it.
  state = setWorktreeArchive(state, 'c:\\work\\docs', ' ', 'win32')
  assert.equal(worktreeArchive(state.settings, ['C:\\Work\\Docs'], 'win32'), undefined)
  assert.equal(worktreeArchive(state.settings, ['C:\\work\\api'], 'win32')?.command, 'make stop')
  assert.equal(worktreeSetup(state.settings, ['C:\\Work\\Docs'], 'win32')?.command, 'pnpm install')
  state = setWorktreeArchive(state, 'C:\\work\\api', '', 'win32')
  assert.equal(state.settings?.worktreeArchives, undefined)
})

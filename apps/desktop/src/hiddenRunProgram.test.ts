// A command run out of sight is named in the log by its program alone, as the longest call of a hold:
// nothing else of its command line, which may hold what is private. See main/hiddenRun.ts.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { programOf } from './main/hiddenRun.ts'

test('a command line is named by its program, quoted or not, and nothing after it', () => {
  assert.equal(programOf('codex /status'), 'codex')
  assert.equal(programOf('"C:\\Program Files\\Tool\\tool.exe" --token secret'), 'tool.exe')
  assert.equal(programOf('  claude -p "a question"'), 'claude')
  assert.equal(programOf(''), 'a command')
})

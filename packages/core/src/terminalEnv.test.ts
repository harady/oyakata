import { test } from 'node:test'
import assert from 'node:assert/strict'
import { terminalEnv } from './index.ts'

test('a terminal names itself and its version, its colours, and that it shows marked links', () => {
  assert.deepEqual(terminalEnv('1.2.3'), { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Oyakata', TERM_PROGRAM_VERSION: '1.2.3', FORCE_HYPERLINK: '1' })
  // Over whatever the app was started from (another terminal's or editor's own names).
  assert.equal({ TERM_PROGRAM: 'vscode', ...terminalEnv('1.2.3') }.TERM_PROGRAM, 'Oyakata')
})

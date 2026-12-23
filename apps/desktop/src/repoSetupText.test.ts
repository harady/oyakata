import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repoSetupCommand } from './main/repoSetupText.ts'

test('reads scripts.setup, one or many lines', () => {
  assert.equal(repoSetupCommand('scripts:\n  setup: pnpm install\n'), 'pnpm install')
  assert.equal(repoSetupCommand('scripts:\n  setup: |\n    pnpm install\n    pnpm build\n'), 'pnpm install\npnpm build')
})

test('reads scripts.archive apart from it', () => {
  const both = 'scripts:\n  setup: pnpm install\n  archive: docker compose down\n'
  assert.equal(repoSetupCommand(both, 'archive'), 'docker compose down')
  assert.equal(repoSetupCommand(both), 'pnpm install')
  assert.equal(repoSetupCommand('scripts:\n  setup: pnpm install\n', 'archive'), undefined)
})

test('ignores a file without a usable command', () => {
  assert.equal(repoSetupCommand(''), undefined)
  assert.equal(repoSetupCommand('scripts: {}'), undefined)
  assert.equal(repoSetupCommand('scripts:\n  setup: 3'), undefined)
  assert.equal(repoSetupCommand('scripts:\n  setup: ""'), undefined)
  assert.equal(repoSetupCommand('scripts: [unclosed'), undefined)
  assert.equal(repoSetupCommand(`scripts:\n  setup: ${'x'.repeat(5000)}`), undefined)
})

test('does not accept a command with characters that hide what runs', () => {
  const yaml = (c: string) => `scripts:\n  setup: "${c}"\n`
  assert.equal(repoSetupCommand(yaml('echo \\u202Eevil')), undefined) // right-to-left override
  assert.equal(repoSetupCommand(yaml('echo \\u2066evil\\u2069')), undefined) // isolates
  assert.equal(repoSetupCommand(yaml('echo\\u200Bevil')), undefined) // zero width
  assert.equal(repoSetupCommand(yaml('echo \\u001b[2Jevil')), undefined) // escape
  assert.equal(repoSetupCommand(yaml('echo \\u0000evil')), undefined)
  assert.equal(repoSetupCommand(yaml('echo a\\tb')), 'echo a\tb') // a tab is fine
})

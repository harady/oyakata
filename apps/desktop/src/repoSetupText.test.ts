import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repoSetupCommand } from './main/repoSetupText.ts'

test('reads scripts.setup, one or many lines', () => {
  assert.equal(repoSetupCommand('scripts:\n  setup: pnpm install\n'), 'pnpm install')
  assert.equal(repoSetupCommand('scripts:\n  setup: |\n    pnpm install\n    pnpm build\n'), 'pnpm install\npnpm build')
})

test('ignores a file without a usable command', () => {
  assert.equal(repoSetupCommand(''), undefined)
  assert.equal(repoSetupCommand('scripts: {}'), undefined)
  assert.equal(repoSetupCommand('scripts:\n  setup: 3'), undefined)
  assert.equal(repoSetupCommand('scripts:\n  setup: ""'), undefined)
  assert.equal(repoSetupCommand('scripts: [unclosed'), undefined)
  assert.equal(repoSetupCommand(`scripts:\n  setup: ${'x'.repeat(5000)}`), undefined)
})

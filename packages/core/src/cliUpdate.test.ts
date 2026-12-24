import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newerVersion, npmTagFor, offersUpdate, setupLine, updateStep, versionIn } from './index.ts'

test('the version is the first three-part number a program prints', () => {
  assert.equal(versionIn('2.1.5 (Claude Code)'), '2.1.5')
  assert.equal(versionIn('codex-cli 0.166.0'), '0.166.0')
  assert.equal(versionIn('agy v1.2.10'), '1.2.10')
  assert.equal(versionIn('2.1.5-beta.1'), null)
  assert.equal(versionIn('not found'), null)
  assert.equal(versionIn(''), null)
})

test('a newer release is offered only when it is above the installed one', () => {
  assert.equal(newerVersion('2.1.5 (Claude Code)', '2.1.7'), '2.1.7')
  assert.equal(newerVersion('codex-cli 0.9.0', '0.10.0'), '0.10.0')
  assert.equal(newerVersion('2.1.7', '2.1.7'), null)
  assert.equal(newerVersion('2.1.8', '2.1.7'), null)
  assert.equal(newerVersion('1.9.9', '2.0.0'), '2.0.0')
  assert.equal(newerVersion(null, '2.1.7'), null)
  assert.equal(newerVersion('2.1.5', null), null)
  assert.equal(newerVersion('2.1.5', 'latest'), null)
})

test('the agents told of a newer release are those with an update command', () => {
  for (const vendor of ['claude', 'codex', 'antigravity'] as const) {
    assert.equal(offersUpdate(vendor), true)
    assert.equal(setupLine(vendor, 'update', 'linux', vendor), `${vendor} update`)
  }
  assert.equal(offersUpdate('grok'), false)
  assert.equal(setupLine('grok', 'update', 'linux', 'grok'), null)
})

test('a Codex with no update command is brought up to date by its installer', () => {
  assert.equal(updateStep('codex', 'codex-cli 0.125.0'), 'install')
  assert.equal(updateStep('codex', 'codex-cli 0.126.0'), 'update')
  assert.equal(updateStep('codex', 'codex-cli 0.180.0'), 'update')
  assert.equal(updateStep('claude', '2.0.76 (Claude Code)'), 'update')
})

test('npmTagFor follows Claude Code\'s stable channel only', () => {
  assert.equal(npmTagFor('claude', 'stable'), 'stable')
  assert.equal(npmTagFor('claude', 'latest'), 'latest')
  assert.equal(npmTagFor('claude', null), 'latest')
  assert.equal(npmTagFor('codex', 'stable'), 'latest')
})

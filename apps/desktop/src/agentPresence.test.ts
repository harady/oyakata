import assert from 'node:assert/strict'
import { test } from 'node:test'
import { vendorById } from '@oyakata/core'
import { agentInstalled } from './main/agentPresence.ts'

test('only a missing program blocks a start, including terminal-only agents', () => {
  for (const vendor of ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'gemini'] as const) {
    assert.equal(agentInstalled(vendor, 'oyakata-test-no-such-cli', true), false)
    assert.equal(agentInstalled(vendor, '"' + process.execPath + '" --version', true), true)
    assert.equal(agentInstalled(vendor, vendorById(vendor).command, true), null)
  }
})

test('a shell or an unknown command is not evidence of a missing agent', () => {
  assert.equal(agentInstalled('shell', 'oyakata-test-no-such-cli'), null)
  assert.equal(agentInstalled('codex', ''), null)
})

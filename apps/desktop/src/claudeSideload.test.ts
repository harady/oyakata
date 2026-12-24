import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saysSideloadRefused } from './main/claudeSideload.ts'

// As Claude Code 2.1.358 says it.
const SAID =
  "--plugin-dir is disabled by your organization's managed settings (disableSideloadFlags). Plugins, custom agents, and MCP servers can only be loaded from sources your administrator has approved. Ask your administrator to remove disableSideloadFlags from managed settings, or use an approved marketplace / settings file instead."

test('the refusal of the flags is known, in a pipe and as a narrow terminal shows it', () => {
  assert.equal(saysSideloadRefused(SAID), true)
  assert.equal(saysSideloadRefused(`\x1b[31;1m${SAID.replace(/.{20}/g, '$&\r\n')}\x1b[0m`), true)
})

test('and nothing else is taken for it', () => {
  assert.equal(saysSideloadRefused(''), false)
  assert.equal(saysSideloadRefused('Warning: MCP server blocked by enterprise policy: oyakata'), false)
  assert.equal(saysSideloadRefused('What does disableSideloadFlags do?'), false)
})

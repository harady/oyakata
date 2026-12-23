import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASK_AGENTS } from './ask.ts'
import { HISTORY_VENDORS } from './history.ts'
import { canResume } from './resume.ts'
import { SESSION_COMPACT_VENDORS } from './sessionCompact.ts'
import { SESSION_READ_VENDORS } from './sessionSend.ts'
import { VENDORS } from './vendors.ts'
import { vendorSupports, vendorAbilities, vendorsWith } from './vendorAbilities.ts'
import { hasChatView } from './index.ts'

test('the lists read from the table keep the answers the app already gave', () => {
  assert.deepEqual([...SESSION_COMPACT_VENDORS], ['claude', 'codex'])
  assert.deepEqual([...HISTORY_VENDORS], ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'kimi'])
  assert.deepEqual([...SESSION_READ_VENDORS], ['claude', 'codex', 'grok', 'antigravity'])
  assert.deepEqual([...ASK_AGENTS], ['codex', 'grok', 'antigravity'])
  assert.deepEqual([...vendorsWith('usage')], ['claude', 'codex', 'grok', 'antigravity'])
  assert.deepEqual([...vendorsWith('chat')], ['claude', 'codex'])
  assert.deepEqual([...vendorsWith('resume')], ['claude', 'codex', 'grok'])
})

test('chat view and resume are answered from the table for every agent', () => {
  for (const { id } of VENDORS) {
    assert.equal(hasChatView(id), id === 'claude' || id === 'codex', id)
    assert.equal(canResume(id), id === 'claude' || id === 'codex' || id === 'grok', id)
  }
})

test('an agent only started in a terminal, a shell and a custom agent can do none of it', () => {
  for (const id of ['gemini', 'shell', 'custom-mine'] as const) {
    assert.equal(vendorAbilities(id), undefined)
    assert.equal(vendorSupports(id, 'chat'), false)
  }
})

test('the agents added later are offered in a terminal once their command is found, before Shell', () => {
  const commands = { pi: 'pi', vibe: 'vibe', codebuddy: 'codebuddy', devin: 'devin', junie: 'junie', qoder: 'qoder', minimax: 'mcode', mimo: 'mimo' }
  const shell = VENDORS.findIndex((v) => v.id === 'shell')
  for (const [id, command] of Object.entries(commands)) {
    const vendor = VENDORS.find((v) => v.id === id)
    assert.ok(vendor && VENDORS.indexOf(vendor) < shell, id)
    assert.equal(vendor.command, command, id)
    assert.equal(vendor.extra, true, id)
    assert.equal(vendorAbilities(vendor.id), undefined, id)
  }
})

test('each known agent says where it keeps its files', () => {
  assert.deepEqual(vendorAbilities('codex')?.home, { env: 'CODEX_HOME', dir: ['.codex'] })
  assert.deepEqual(vendorAbilities('antigravity')?.home.dir, ['.gemini', 'antigravity-cli'])
})

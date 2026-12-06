import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeHookSettings, compactionNews, nextStatus, parseClaudeHookPayload } from './index.ts'

test('Claude Code says when it compacts, asked or by itself', () => {
  const hooks = claudeHookSettings('http://127.0.0.1:1/hook').hooks
  assert.ok(hooks.PreCompact && hooks.PostCompact)
  const hook = (body: object) => parseClaudeHookPayload(null, body)!
  const before = hook({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: null })
  assert.equal(before.trigger, 'auto')
  assert.equal(compactionNews(before), true)
  assert.equal(compactionNews(hook({ hook_event_name: 'PostCompact', trigger: 'auto' })), false)
  assert.equal(compactionNews(hook({ hook_event_name: 'Stop' })), false)
  // One given up has no PostCompact: the agent going on to a tool says it is over.
  assert.equal(compactionNews(hook({ hook_event_name: 'PreToolUse' })), false)
  assert.equal(compactionNews(hook({ hook_event_name: 'PostToolUse' })), null)
  assert.equal(compactionNews(hook({ hook_event_name: 'PreCompact', agent_id: 'a1' })), null)
})

test('a compaction asked for ends back at the input box; one by itself leaves the turn going on', () => {
  const after = (trigger: 'manual' | 'auto') => nextStatus('working', { kind: 'hook', hook: { name: 'PostCompact', trigger } })
  assert.equal(nextStatus('waiting', { kind: 'hook', hook: { name: 'PreCompact', trigger: 'manual' } }), 'working')
  assert.equal(after('manual'), 'waiting')
  assert.equal(after('auto'), 'working')
})

test('a compaction that begins by itself while the agent waits does not turn it to working', () => {
  const pre = (prev: Parameters<typeof nextStatus>[0]) => nextStatus(prev, { kind: 'hook', hook: { name: 'PreCompact', trigger: 'auto' } })
  assert.equal(pre('waiting'), 'waiting')
  assert.equal(pre('working'), 'working')
  assert.equal(nextStatus('waiting', { kind: 'hook', hook: { name: 'PostCompact', trigger: 'auto' } }), 'waiting')
})

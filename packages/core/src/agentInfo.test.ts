import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudePermissionFromHook, claudePermissionOnScreen, cleanLaunchOptions, loosensPermission, codexRolloutInfo, followAgentChange, mergeAgentInfo, parseClaudeStatusLineInfo, sameLaunchOptions } from './index.ts'

// Claude Code 2.1's status line input, trimmed.
const statusLine = {
  session_id: 'abc',
  effort: { level: 'medium' },
  model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
  context_window: {
    total_input_tokens: 0,
    context_window_size: 1000000,
    current_usage: { input_tokens: 12, output_tokens: 300, cache_creation_input_tokens: 2000, cache_read_input_tokens: 40000 },
    used_percentage: 4,
  },
  fast_mode: false,
}

test('the status line names the model, effort, fast mode and how full the context is', () => {
  assert.deepEqual(parseClaudeStatusLineInfo(statusLine), {
    model: 'claude-opus-5-5',
    modelName: 'Opus 5.5',
    effort: 'medium',
    fast: false,
    context: { used: 42012, size: 1000000, percent: 4 },
  })
  // Before the first reply there is no usage yet.
  const early = { ...statusLine, context_window: { context_window_size: 200000, current_usage: null, used_percentage: null } }
  assert.equal(parseClaudeStatusLineInfo(early)?.context, undefined)
  assert.equal(parseClaudeStatusLineInfo('nope'), null)
})

test('the permission mode is read off the line under Claude Code’s input box', () => {
  const rule = '─'.repeat(40)
  const screen = (bottom: string) => ['● Done.', '', rule, '❯ ', rule, '  [Opus 5.5]', bottom]
  assert.equal(claudePermissionOnScreen(screen('  ⏵⏵ accept edits on (shift+tab to cycle)')), 'acceptEdits')
  assert.equal(claudePermissionOnScreen(screen('  ⏸ plan mode on (shift+tab to cycle)')), 'plan')
  assert.equal(claudePermissionOnScreen(screen('  ⏵⏵ bypass permissions on (shift+tab to cycle)')), 'bypassPermissions')
  assert.equal(claudePermissionOnScreen(screen('  ⏵⏵ auto mode on (shift+tab to cycle)')), 'auto')
  assert.equal(claudePermissionOnScreen(screen('  ⏸ manual mode on')), 'manual')
  assert.equal(claudePermissionOnScreen(screen('  ? for shortcuts')), null)
  // Words in the conversation, above the input box, do not count; nor do they on a line that only holds them.
  assert.equal(claudePermissionOnScreen(['⏸ plan mode on', ...Array(10).fill('text'), '? for shortcuts']), null)
  assert.equal(claudePermissionOnScreen(['+ ⏵⏵ bypass permissions on', rule, '❯ ', rule, '  ⏸ manual mode on']), 'manual')
  assert.equal(claudePermissionOnScreen(['text', '  ⏵⏵ bypass permissions on']), null)
  assert.equal(claudePermissionOnScreen([rule, '❯ ', rule, '- ⏵⏵ bypass permissions on (a quoted line)']), null)
})

test('the screen may only tighten a permission mode; the hooks name the mode as it is', () => {
  assert.equal(loosensPermission('manual', 'acceptEdits'), true)
  assert.equal(loosensPermission('acceptEdits', 'bypassPermissions'), true)
  assert.equal(loosensPermission('bypassPermissions', 'plan'), false)
  assert.equal(loosensPermission('auto', 'manual'), false)
  assert.equal(claudePermissionFromHook('default'), 'manual')
  assert.equal(claudePermissionFromHook('acceptEdits'), 'acceptEdits')
  assert.equal(claudePermissionFromHook('something'), undefined)
})

test('a Codex conversation file gives the latest turn’s model, effort, preset and context', () => {
  const turn = (model: string, sandbox: string, approval: string) =>
    JSON.stringify({ type: 'turn_context', payload: { model, effort: 'high', approval_policy: approval, sandbox_policy: { type: sandbox } } })
  const tokens = (total: number) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: total }, model_context_window: 258400 } } })
  const lines = [turn('gpt-a', 'read-only', 'on-request'), tokens(1000), turn('gpt-b', 'workspace-write', 'on-request'), tokens(40670), '{"type":"event_msg","payload":{"type":"agent_message"}}']
  assert.deepEqual(codexRolloutInfo(lines), { model: 'gpt-b', effort: 'high', permission: 'workspace-write', context: { used: 40670, size: 258400, percent: 16 } })
  // Policies that match none of the presets name none.
  assert.equal(codexRolloutInfo([turn('gpt-c', 'workspace-write', 'never')])?.permission, undefined)
  assert.equal(codexRolloutInfo(['not json', '{}']), null)
})

test('a change the agent made itself becomes the session’s launch option; a first reading does not', () => {
  const first = { model: 'claude-opus-5-5', effort: 'medium', permission: 'bypassPermissions', fast: false }
  assert.equal(followAgentChange({ model: 'opus' }, undefined, first), null)
  assert.equal(followAgentChange({ model: 'opus' }, first, { ...first }), null)
  assert.deepEqual(followAgentChange({ model: 'opus' }, first, { ...first, permission: 'plan' }), { model: 'opus', permission: 'plan' })
  assert.deepEqual(followAgentChange(undefined, first, { ...first, model: 'claude-sonnet-5', fast: true }), { model: 'claude-sonnet-5', fast: true })
  // A value seen for the first time (the screen before the status line) is not a change.
  assert.equal(followAgentChange(undefined, { permission: 'auto' }, { permission: 'auto', model: 'x' }), null)
  assert.deepEqual(mergeAgentInfo({ model: 'a', effort: 'low' }, { effort: 'high', permission: undefined }), { model: 'a', effort: 'high' })
})

test('fast mode is a launch option of its own', () => {
  assert.deepEqual(cleanLaunchOptions({ fast: false }), { fast: false })
  assert.equal(cleanLaunchOptions({ fast: 'yes' }), undefined)
  assert.equal(sameLaunchOptions({ fast: true }, {}), false)
})

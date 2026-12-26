import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contextShown, withKnownLimit, claudePermissionFromHook, claudePermissionOnScreen, cleanLaunchOptions, codexRolloutInfo, followAgentChange, mergeAgentInfo, parseClaudeStatusLineInfo, sameLaunchOptions, claudeStatusLineUncounted, claudeTokensSinceCompaction, compactedContextUsage } from './index.ts'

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

test('the size a status line’s share is of is worked out from it, and shown with that share', () => {
  const read = (used: number, size: number, share: number) => parseClaudeStatusLineInfo({ context_window: { context_window_size: size, used_percentage: share, current_usage: { input_tokens: used } } })!.context!
  const shown = (used: number, size: number, share: number) => contextShown(read(used, size, share))
  // As Claude Code 2.1.358 reported it: its own screen and /context said 24%, of 400k.
  assert.deepEqual(shown(97_700, 1_000_000, 24), { used: 97_700, size: 400_000, percent: 24, about: true })
  assert.deepEqual(shown(312_000, 1_000_000, 78), { used: 312_000, size: 400_000, percent: 78, about: true })
  // Any share from 5% up, rounded, tells a size in whole 100k.
  for (let used = 20_000; used <= 420_000; used += 3_700) {
    assert.equal(read(used, 1_000_000, Math.round(used / 4000)).limit, 400_000, String(used))
  }
  assert.equal(read(175_000, 1_000_000, 50).limit, 350_000)
  // It does not compact on its own before the window is full: that window, exactly.
  assert.deepEqual(shown(312_000, 1_000_000, 31), { used: 312_000, size: 1_000_000, percent: 31 })
  assert.deepEqual(shown(100_000, 200_000, 50), { used: 100_000, size: 200_000, percent: 50 })
  // Too low a share to tell: the full window, and its share.
  assert.deepEqual(shown(8000, 1_000_000, 2), { used: 8000, size: 1_000_000, percent: 1 })
})

test('a reading that does not tell its size takes the one known from before', () => {
  const before = { used: 312_000, size: 1_000_000, percent: 78, limit: 400_000, limitAbout: true as const }
  const compacted = compactedContextUsage(20_000, 1_000_000)!
  assert.deepEqual(withKnownLimit(compacted, before), { used: 20_000, size: 1_000_000, percent: 5, compacted: true, limit: 400_000, limitAbout: true })
  assert.deepEqual(withKnownLimit(compacted, undefined), compacted)
  // One that tells its own keeps it, and one of another size (another model) does not take it.
  assert.equal(withKnownLimit({ used: 100_000, size: 1_000_000, percent: 20, limit: 500_000 }, before).limit, 500_000)
  assert.equal(withKnownLimit({ used: 8000, size: 1_000_000, percent: 2 }, before).limit, 400_000)
  assert.equal(withKnownLimit({ used: 40_000, size: 1_000_000, percent: 4 }, before).limit, undefined)
  assert.equal(withKnownLimit({ used: 8000, size: 200_000, percent: 4 }, before).limit, undefined)
})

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
  // Versions that name no mode in their default (Manual) show only the hint there.
  assert.equal(claudePermissionOnScreen(screen('  ? for shortcuts')), 'manual')
  // A notice in its place (just after starting) names none: the last mode read stands.
  assert.equal(claudePermissionOnScreen(screen('  • 14 new features · /changelog · ↓ to see all')), null)
  // Words in the conversation, above the input box, do not count; nor do they on a line that only holds them.
  assert.equal(claudePermissionOnScreen(['⏸ plan mode on', ...Array(10).fill('text'), '? for shortcuts']), null)
  assert.equal(claudePermissionOnScreen(['+ ⏵⏵ bypass permissions on', rule, '❯ ', rule, '  ⏸ manual mode on']), 'manual')
  assert.equal(claudePermissionOnScreen(['text', '  ⏵⏵ bypass permissions on']), null)
  assert.equal(claudePermissionOnScreen([rule, '❯ ', rule, '- ⏵⏵ bypass permissions on (a quoted line)']), null)
})

test('the hooks name the permission mode as it is', () => {
  assert.equal(claudePermissionFromHook('default'), 'manual')
  assert.equal(claudePermissionFromHook('acceptEdits'), 'acceptEdits')
  assert.equal(claudePermissionFromHook('something'), undefined)
})

test('a Codex conversation file gives the latest turn’s model, effort, preset and context', () => {
  const turn = (model: string, sandbox: string, approval: string) =>
    JSON.stringify({ type: 'turn_context', payload: { model, effort: 'high', approval_policy: approval, sandbox_policy: { type: sandbox } } })
  const tokens = (total: number) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: total }, model_context_window: 258400 } } })
  const lines = [turn('gpt-a', 'read-only', 'on-request'), tokens(1000), turn('gpt-b', 'workspace-write', 'on-request'), tokens(40670), '{"type":"event_msg","payload":{"type":"agent_message"}}']
  assert.deepEqual(codexRolloutInfo(lines), { model: 'gpt-b', effort: 'high', permission: 'workspace-write', codexNetwork: false, context: { used: 40670, size: 258400, percent: 16 } })
  // Policies that match none of the presets name none.
  assert.equal(codexRolloutInfo([turn('gpt-c', 'workspace-write', 'never')])?.permission, undefined)
  assert.equal(codexRolloutInfo(['not json', '{}']), null)
  // Whether the commands of its workspace reach the network, where Codex says so.
  for (const [policy, network] of [[{ type: 'workspace-write', network_access: true }, true], [{ type: 'workspace-write', network_access: false }, false], [{ type: 'read-only' }, false]] as const) {
    assert.equal(codexRolloutInfo([JSON.stringify({ type: 'turn_context', payload: { model: 'm', approval_policy: 'on-request', sandbox_policy: policy } })])?.codexNetwork, network)
  }
})

test('a change the agent made itself becomes the session’s launch option; a first reading does not', () => {
  const first = { model: 'claude-opus-5-5', effort: 'medium', permission: 'bypassPermissions', fast: false }
  assert.equal(followAgentChange({ model: 'opus' }, undefined, first), null)
  assert.equal(followAgentChange({ model: 'opus' }, first, { ...first }), null)
  // A model chosen in the app: the agent answers with the one it runs, and its replies name that one later.
  const set = mergeAgentInfo({ ...first, model: 'claude-sonnet-5' }, { modelSet: 'claude-opus-5-4' })
  assert.equal(followAgentChange({ model: 'opus' }, { ...first, model: 'claude-sonnet-5' }, set), null)
  assert.equal(followAgentChange({ model: 'opus' }, set, mergeAgentInfo(set, { model: 'claude-sonnet-5' })), null, 'the reply under way')
  assert.equal(mergeAgentInfo(set, { model: 'claude-sonnet-5' }).modelSet, 'claude-opus-5-4')
  const ran = mergeAgentInfo(set, { model: 'claude-opus-5-4' })
  assert.equal(followAgentChange({ model: 'opus' }, set, ran), null, 'an alias stays one')
  assert.equal(followAgentChange({}, set, ran), null, 'the default stays the default')
  assert.equal(ran.modelSet, undefined)
  // One it moves to by itself is followed, then and after.
  assert.deepEqual(followAgentChange({ model: 'opus' }, set, mergeAgentInfo(set, { model: 'claude-haiku-5' })), { model: 'claude-haiku-5' })
  assert.deepEqual(followAgentChange({ model: 'opus' }, ran, mergeAgentInfo(ran, { model: 'claude-haiku-5' })), { model: 'claude-haiku-5' })
  assert.deepEqual(followAgentChange({ model: 'opus' }, first, { ...first, permission: 'plan' }), { model: 'opus', permission: 'plan' })
  assert.deepEqual(followAgentChange(undefined, first, { ...first, model: 'claude-sonnet-5', fast: true }), { model: 'claude-sonnet-5', fast: true })
  // A value seen for the first time (the screen before the status line) is not a change.
  assert.equal(followAgentChange(undefined, { permission: 'auto' }, { permission: 'auto', model: 'x' }), null)
  // Default chosen: the agent saying its own default mode keeps it Default; another mode is followed.
  assert.equal(followAgentChange({ model: 'sonnet' }, { permission: 'acceptEdits' }, { permission: 'manual' }, 'manual'), null)
  assert.deepEqual(followAgentChange({ model: 'sonnet' }, { permission: 'manual' }, { permission: 'acceptEdits' }, 'manual'), { model: 'sonnet', permission: 'acceptEdits' })
  // Without the agent's default given, a mode it says is followed as before.
  assert.deepEqual(followAgentChange({}, { permission: 'acceptEdits' }, { permission: 'manual' }), { permission: 'manual' })
  // Options that already name the mode are left as they are.
  assert.equal(followAgentChange({ permission: 'plan' }, { permission: 'manual' }, { permission: 'plan' }, 'manual'), null)
  assert.deepEqual(mergeAgentInfo({ model: 'a', effort: 'low' }, { effort: 'high', permission: undefined }), { model: 'a', effort: 'high' })
})

test('fast mode is a launch option of its own', () => {
  assert.deepEqual(cleanLaunchOptions({ fast: false }), { fast: false })
  assert.equal(cleanLaunchOptions({ fast: 'yes' }), undefined)
  assert.equal(sameLaunchOptions({ fast: true }, {}), false)
})

test('after a compaction the status line counts nothing, and the record says what is left', () => {
  const uncounted = { session_id: 'c-1', context_window: { context_window_size: 200000, current_usage: null } }
  assert.deepEqual(claudeStatusLineUncounted(uncounted), { conversationId: 'c-1', size: 200000 })
  assert.equal(claudeStatusLineUncounted({ session_id: 'c-1', context_window: { context_window_size: 200000, current_usage: { input_tokens: 1 } } }), null)

  const line = (o: object) => JSON.stringify(o)
  const reply = line({ type: 'assistant', message: { model: 'claude-opus-5-5', usage: { input_tokens: 5 } } })
  const boundary = line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 107800, postTokens: 6000 } })
  const summary = line({ type: 'user', isCompactSummary: true, message: { content: 'what a "usage" was' } })
  assert.equal(claudeTokensSinceCompaction([reply, boundary, summary, '']), 6000)
  // A reply since: its own count is the one that holds. A failed request or a subagent's is no reply.
  assert.equal(claudeTokensSinceCompaction([boundary, reply]), null)
  const failed = line({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } })
  const side = line({ type: 'assistant', isSidechain: true, message: { model: 'claude-haiku-5-5', usage: { input_tokens: 5 } } })
  assert.equal(claudeTokensSinceCompaction([boundary, failed, side]), 6000)
  // Neither in what was read: earlier lines are to be read.
  assert.equal(claudeTokensSinceCompaction([summary]), undefined)
  // An older Claude Code says only what was there before.
  assert.equal(claudeTokensSinceCompaction([line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 1 } })]), null)

  assert.deepEqual(compactedContextUsage(6000, 200000), { used: 6000, size: 200000, percent: 3, compacted: true })
})

test('a Codex turn whose workspace requests Codex reviews itself names no permission mode', () => {
  const turn = (reviewer: string) => JSON.stringify({ type: 'turn_context', payload: { approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' }, approvals_reviewer: reviewer } })
  assert.equal(codexRolloutInfo([turn('user')])?.permission, 'workspace-write')
  assert.equal(codexRolloutInfo([turn('auto_review')])?.permission, 'custom')
  const full = codexRolloutInfo([JSON.stringify({ type: 'turn_context', payload: { approval_policy: 'never', sandbox_policy: { type: 'danger-full-access' }, approvals_reviewer: 'auto_review' } })])!
  const own = codexRolloutInfo([turn('auto_review')])!
  // A switch inside Codex, to full access and back to its own review.
  assert.deepEqual(followAgentChange(undefined, own, full, 'workspace-write'), { permission: 'full-access' })
  assert.deepEqual(followAgentChange({ permission: 'full-access' }, full, own, 'workspace-write'), { permission: 'workspace-write' })
  // Its own review is never made a start's option.
  assert.equal(followAgentChange(undefined, codexRolloutInfo([turn('user')])!, own, 'workspace-write'), null)
  assert.equal(mergeAgentInfo(codexRolloutInfo([turn('user')])!, own).permission, 'custom')
})

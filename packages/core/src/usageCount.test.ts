import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addTokens,
  AntigravityRecordCounter,
  ClaudeRecordCounter,
  CLAUDE_RECENT_REPLIES,
  CodexRecordCounter,
  noTokens,
  recordCwd,
  tokensInAll,
  usageBreakdown,
  usageFolderLabel,
  usageCostUsd,
  usageModelName,
  type UsageConversation,
  type UsageRequest,
} from './usageCount.ts'

const claudeLine = (id: string, usage: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: '2026-12-20T10:00:00.000Z', requestId: 'req_' + id, cwd: 'C:\\work\\api', message: { id, model: 'claude-opus-5-5', usage, content: [{ type: 'text', text: 'not kept' }] }, ...more })

const usage = { input_tokens: 2, cache_creation_input_tokens: 300, cache_read_input_tokens: 1000, output_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 200, ephemeral_5m_input_tokens: 100 } }

const all = (counter: { line(l: string): UsageRequest | undefined }, lines: string[]) => lines.map((l) => counter.line(l)).filter((r): r is UsageRequest => !!r)

test('a Claude Code reply is counted once, however many lines it is written on', () => {
  const c = new ClaudeRecordCounter()
  const got = all(c, [claudeLine('msg_1', usage), claudeLine('msg_1', usage), JSON.stringify({ type: 'user', message: { content: 'hi' } }), claudeLine('msg_2', usage), claudeLine('msg_1', usage)])
  assert.equal(got.length, 2)
  assert.deepEqual(got[0], {
    at: '2026-12-20T10:00:00.000Z',
    model: 'claude-opus-5-5',
    tokens: { input: 2, cacheWrite5m: 100, cacheWrite1h: 200, cacheRead: 1000, output: 50, webSearches: 0, calls: 1 },
  })
})

test('a later read of the same record goes on from the replies it remembered', () => {
  const first = new ClaudeRecordCounter()
  all(first, [claudeLine('msg_1', usage)])
  const again = new ClaudeRecordCounter(first.remembered())
  assert.equal(all(again, [claudeLine('msg_1', usage), claudeLine('msg_2', usage)]).length, 1)
})

test('it remembers the latest replies only', () => {
  const c = new ClaudeRecordCounter()
  for (let i = 0; i <= CLAUDE_RECENT_REPLIES; i++) c.line(claudeLine('msg_' + i, usage))
  assert.equal(c.remembered().length, CLAUDE_RECENT_REPLIES)
  assert.equal(c.remembered()[0], 'msg_1')
})

test('Claude Code: what is not a reply, a reply it made up, and an older cache count', () => {
  const c = new ClaudeRecordCounter()
  assert.equal(c.line('not json "usage" "assistant"'), undefined)
  assert.equal(c.line(JSON.stringify({ type: 'assistant', timestamp: 't', message: { id: 'm', model: '<synthetic>', usage } })), undefined)
  const old = c.line(claudeLine('msg_old', { input_tokens: 1, cache_creation_input_tokens: 70, output_tokens: 3 }))
  assert.deepEqual(old?.tokens, { input: 1, cacheWrite5m: 70, cacheWrite1h: 0, cacheRead: 0, output: 3, webSearches: 0, calls: 1 })
})

test('Claude Code: fast mode and a long Haiku prompt are priced so', () => {
  assert.equal(new ClaudeRecordCounter().line(claudeLine('a', { ...usage, speed: 'fast' }))?.model, 'claude-opus-5-5@fast')
  const haiku = JSON.stringify({ type: 'assistant', timestamp: 't', message: { id: 'h', model: 'claude-haiku-5-5', usage: { input_tokens: 100_001, output_tokens: 1 } } })
  assert.equal(new ClaudeRecordCounter().line(haiku)?.model, 'claude-haiku-5-5@long')
})

const codexLine = (total: number, last: Record<string, number> | null, at = '2026-12-20T10:00:00.000Z') =>
  JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'token_count', info: last && { total_token_usage: { input_tokens: total, output_tokens: 1 }, last_token_usage: last }, rate_limits: {} } })
const turn = (model: string) => JSON.stringify({ timestamp: 't', type: 'turn_context', payload: { cwd: 'C:\\work\\api', model } })

test('a Codex request is counted when the running total moves, not when the same count is written again', () => {
  const c = new CodexRecordCounter()
  const got = all(c, [
    turn('gpt-6.3-astra'),
    codexLine(100, { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 }),
    codexLine(100, { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 }),
    codexLine(0, null),
    codexLine(250, { input_tokens: 150, cached_input_tokens: 0, output_tokens: 2 }),
  ])
  assert.equal(got.length, 2)
  assert.deepEqual(got[0], { at: '2026-12-20T10:00:00.000Z', model: 'gpt-6.3-astra', tokens: { input: 40, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 60, output: 7, webSearches: 0, calls: 1 } })
  // A later read goes on from where it was.
  const again = new CodexRecordCounter(c.state())
  assert.equal(all(again, [codexLine(250, { input_tokens: 150, cached_input_tokens: 0, output_tokens: 2 })]).length, 0)
  assert.equal(all(again, [codexLine(300, { input_tokens: 50, cached_input_tokens: 0, output_tokens: 2 })])[0]?.model, 'gpt-6.3-astra')
})

test('a Codex request with a long input is priced so', () => {
  const c = new CodexRecordCounter()
  c.line(turn('gpt-6.2-sol'))
  assert.equal(c.line(codexLine(300_000, { input_tokens: 272_001, cached_input_tokens: 0, output_tokens: 1 }))?.model, 'gpt-6.2-sol@long')
})

test('the cost on the API: by the price table, fast mode doubled, and none for a model not in it', () => {
  const t = { ...noTokens(), input: 1_000_000, cacheWrite5m: 1_000_000, cacheWrite1h: 1_000_000, cacheRead: 1_000_000, output: 1_000_000, webSearches: 2, calls: 1 }
  assert.equal(usageCostUsd('claude-opus-5-5', t), 4 + 5 + 8 + 0.2 + 20 + 0.02)
  assert.equal(usageCostUsd('claude-opus-5-5@fast', t), 2 * (4 + 5 + 8 + 0.2 + 20) + 0.02)
  assert.equal(usageCostUsd('claude-haiku-4-5-20251001', { ...noTokens(), output: 1_000_000 }), 5, 'a dated ID is priced as its base')
  assert.equal(usageCostUsd('gpt-6.3-astra', { ...noTokens(), input: 1_000_000, cacheRead: 1_000_000, output: 1_000_000 }), 8 + 0.4 + 40)
  assert.equal(usageCostUsd('gpt-6.3-astra@long', { ...noTokens(), input: 1_000_000 }), 16)
  assert.equal(usageCostUsd('some-new-model', t), undefined)
  assert.equal(usageCostUsd('claude-opus-5-5[1m]', { ...noTokens(), output: 1_000_000 }), 20, 'with a tag')
  assert.equal(usageCostUsd('claude-opus-5-7', t), undefined, 'not a newer model that begins the same')
  assert.equal(usageCostUsd('claude-opus-5-5x', t), undefined)
  assert.equal(usageModelName('claude-opus-5-5@fast'), 'claude-opus-5-5')
})

test('tokens add up', () => {
  const t = addTokens(noTokens(), { input: 1, cacheWrite5m: 2, cacheWrite1h: 3, cacheRead: 4, output: 5, webSearches: 6, calls: 1 })
  addTokens(t, t)
  assert.equal(tokensInAll(t), 30)
  assert.equal(t.calls, 2)
})

test('the folder a record works in', () => {
  assert.equal(recordCwd(claudeLine('m', usage)), 'C:\\work\\api')
  assert.equal(recordCwd(turn('x')), 'C:\\work\\api')
  assert.equal(recordCwd('{"cwd":"/home/a \\"b\\""}'), '/home/a "b"')
  assert.equal(recordCwd('{"type":"user"}'), undefined)
})

const out = (n: number) => ({ ...noTokens(), output: n, calls: 1 })

test('the breakdown by session: a session is one row, the biggest cost first, a model with no price apart', () => {
  const { rows, totalUsd } = usageBreakdown(
    [
      { vendor: 'claude', id: 'c1', sessionId: 's1', title: 'Search', cwd: '/work/frontend', lastAt: 5, models: { 'claude-opus-5-5': out(1_000_000) } },
      { vendor: 'claude', id: 'c0', sessionId: 's1', title: 'Search', cwd: '/work/frontend', lastAt: 9, models: { 'claude-opus-5-5': out(1_000_000) } },
      { vendor: 'codex', id: 'x1', cwd: 'C:\\work\\api\\', models: { 'gpt-6.2-sol': out(1_000_000) } },
      { vendor: 'claude', id: 'c2', cwd: '/work/api', models: { 'new-model': out(5) } },
      { vendor: 'claude', id: 'c3', cwd: '/work/docs', models: { 'claude-opus-5-5': out(500_000), 'new-model': out(5) } },
    ],
    'session',
  )
  assert.equal(totalUsd, 40 + 10 + 10)
  assert.deepEqual(
    rows.map((r) => [r.label, r.detail, r.costUsd, r.share, r.partlyUnpriced, r.lastAt]),
    [
      ['Search', 'frontend', 40, 40 / 60, false, 9],
      ['api', undefined, 10, 10 / 60, false, undefined],
      ['docs', undefined, 10, 10 / 60, true, undefined],
      ['api', undefined, undefined, undefined, false, undefined],
    ],
  )
  assert.equal(rows[0]?.sessionId, 's1')
  assert.equal(rows[1]?.sessionId, undefined, 'a conversation with no session here')
})

test('the breakdown by project folder and by model', () => {
  const conversations: UsageConversation[] = [
    { vendor: 'claude', id: 'a', cwd: '/work/api', models: { 'claude-opus-5-5': out(1_000_000), 'claude-opus-5-5@fast': out(1_000_000) } },
    { vendor: 'codex', id: 'b', cwd: '/work/api', models: { 'gpt-6.2-sol': out(1_000_000) } },
  ]
  assert.deepEqual(usageBreakdown(conversations, 'project').rows.map((r) => [r.label, r.costUsd]), [['api', 20 + 40 + 10]])
  assert.deepEqual(usageBreakdown(conversations, 'model').rows.map((r) => [r.label, r.costUsd]), [['claude-opus-5-5', 60], ['gpt-6.2-sol', 10]])
  assert.equal(usageFolderLabel('/work/api/'), 'api')
  assert.equal(usageFolderLabel(undefined), '')
})

const agyStep = (step: number, model = 'gemini-4-hydrogen-high') =>
  JSON.stringify({ step_index: step, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-20T10:00:00Z', model, input_tokens: 10, cache_read_tokens: 90, output_tokens: 5 })

test('an Antigravity step is counted once, and never priced', () => {
  const c = new AntigravityRecordCounter()
  const got = all(c, [agyStep(1), JSON.stringify({ step_index: 2, type: 'USER_INPUT', created_at: 't' }), agyStep(3, 'claude-opus-5-5'), agyStep(1)])
  assert.equal(got.length, 2)
  assert.deepEqual(got[0]?.tokens, { input: 10, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 90, output: 5, webSearches: 0, calls: 1 })
  assert.equal(usageCostUsd(got[1]!.model, got[1]!.tokens), undefined, 'not even a model that has a price elsewhere')
  assert.equal(usageModelName(got[1]!.model), 'claude-opus-5-5')
  // A later read goes on after the last step.
  assert.equal(all(new AntigravityRecordCounter(c.lastStep()), [agyStep(3), agyStep(4)]).length, 1)
})

test('an Antigravity step that names no model is counted under no model', () => {
  const checkpoint = JSON.stringify({ step_index: 2, source: 'MODEL', type: 'CHECKPOINT', created_at: '2026-12-20T10:01:00Z', input_tokens: 40, cache_read_tokens: 0, output_tokens: 8 })
  const got = all(new AntigravityRecordCounter(), [agyStep(1), checkpoint])
  assert.equal(got.length, 2)
  assert.equal(usageModelName(got[1]!.model), '')
  const { rows } = usageBreakdown([{ vendor: 'antigravity', id: 'g', models: { [got[1]!.model]: got[1]!.tokens } }], 'model')
  assert.deepEqual(rows.map((r) => [r.label, r.tokens]), [['', 48]])
})

test('the breakdown says an Antigravity row has no published price, and keeps its models apart', () => {
  const conversations: UsageConversation[] = [
    { vendor: 'antigravity', id: 'g', cwd: '/work/api', models: { 'antigravity:claude-opus-5-5': out(1_000) } },
    { vendor: 'claude', id: 'c', cwd: '/work/api', models: { 'claude-opus-5-5': out(1_000_000), 'new-model': out(1) } },
  ]
  const bySession = usageBreakdown(conversations, 'session').rows
  assert.deepEqual(bySession.map((r) => [r.vendor, r.costUsd, r.unpublished, r.partlyUnpriced]), [['claude', 20, undefined, true], ['antigravity', undefined, true, false]])
  assert.deepEqual(usageBreakdown(conversations, 'model').rows.map((r) => [r.label, r.costUsd, r.unpublished]), [['claude-opus-5-5', 20, undefined], ['claude-opus-5-5', undefined, true], ['new-model', undefined, undefined]])
  // A folder with priced use as well: its cost, with a mark for the rest.
  assert.deepEqual(usageBreakdown(conversations, 'project').rows.map((r) => [r.costUsd, r.unpublished, r.partlyUnpriced]), [[20, undefined, true]])
})

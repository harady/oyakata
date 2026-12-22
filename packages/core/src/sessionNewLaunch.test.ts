import assert from 'node:assert/strict'
import test from 'node:test'
import { sessionNewLaunch } from './sessionNewLaunch.ts'
import type { ModelChoice } from './launch.ts'

const claude: ModelChoice[] = [
  { id: 'opus', label: 'Opus 5.6', model: 'claude-opus-5-6', efforts: ['low', 'medium', 'high', 'max'] },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', efforts: ['low', 'medium'], more: true },
]
const codex: ModelChoice[] = [
  { id: 'gpt-a', label: 'GPT A', efforts: ['low', 'high', 'persistent'], speeds: [{ id: 'priority', label: 'Fast' }] },
  { id: 'gpt-b', label: 'GPT B', efforts: ['low'] },
]
const error = (r: ReturnType<typeof sessionNewLaunch>) => ('error' in r ? r.error : `started with ${JSON.stringify(r.launch)}`)

test('with no model or effort asked for, a session starts with the app’s defaults', () => {
  const defaults = { model: 'opus', effort: 'max', permission: 'plan' }
  assert.deepEqual(sessionNewLaunch({ agent: 'claude' }, defaults), { launch: defaults })
  assert.deepEqual(sessionNewLaunch({ agent: 'shell' }, {}), { launch: {} })
})

test('a model of the agent’s list is taken by its alias, its ID or with the long-context tag', () => {
  for (const model of ['opus', 'claude-opus-5-6', 'opus[1m]', 'claude-sonnet-4-6']) {
    assert.deepEqual(sessionNewLaunch({ agent: 'claude', model }, {}, { models: claude }), { launch: { model } })
  }
})

test('a name the agent does not have is refused, with the names it has', () => {
  assert.match(error(sessionNewLaunch({ agent: 'claude', model: 'gpt-a' }, {}, { models: claude })), /no model "gpt-a"; --model is one of: opus, claude-sonnet-4-6$/)
  assert.match(error(sessionNewLaunch({ agent: 'codex', model: 'gpt-a[1m]' }, {}, { models: codex })), /no model/)
  assert.match(error(sessionNewLaunch({ agent: 'claude', model: 'claude-sonnet-4-6', effort: 'max' }, {}, { models: claude })), /Sonnet 4\.6 has no effort "max"; --effort is one of: low, medium$/)
  // Its list could not be read: not taken as it is, and said why.
  assert.match(error(sessionNewLaunch({ agent: 'grok', model: 'grok-9' }, {}, { models: [] })), /could not be read/)
  assert.match(error(sessionNewLaunch({ agent: 'shell', model: 'opus' }, {})), /a shell takes no --model/)
  assert.match(error(sessionNewLaunch({ agent: 'copilot', effort: 'high' }, {})), /copilot takes no --effort/)
})

test('an effort alone is one the model it starts with takes', () => {
  // The app's own default model, else the one the agent's settings name, else the first of Codex's list.
  assert.match(error(sessionNewLaunch({ agent: 'claude', effort: 'high' }, { model: 'claude-sonnet-4-6' }, { models: claude })), /no effort "high"/)
  assert.match(error(sessionNewLaunch({ agent: 'claude', effort: 'high' }, {}, { models: claude, defaults: { model: 'claude-sonnet-4-6' } })), /no effort "high"/)
  assert.deepEqual(sessionNewLaunch({ agent: 'codex', effort: 'persistent' }, { permission: 'read-only' }, { models: codex }), { launch: { permission: 'read-only', effort: 'persistent' } })
})

test('another model keeps the default effort and speed only when it takes them', () => {
  const defaults = { model: 'gpt-a', effort: 'high', speed: 'priority', permission: 'read-only' }
  assert.deepEqual(sessionNewLaunch({ agent: 'codex', model: 'gpt-b' }, defaults, { models: codex }), { launch: { model: 'gpt-b', permission: 'read-only' } })
  assert.deepEqual(sessionNewLaunch({ agent: 'codex', model: 'gpt-a' }, defaults, { models: codex }), { launch: defaults })
  assert.deepEqual(defaults, { model: 'gpt-a', effort: 'high', speed: 'priority', permission: 'read-only' })
})

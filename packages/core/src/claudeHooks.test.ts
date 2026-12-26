import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeSettingsArg, limitResetIn, parseClaudeHookPayload, withUserClaudeSettings, commandWords } from './index.ts'

test('the last --settings of a Claude Code command is the one found', () => {
  assert.equal(claudeSettingsArg(commandWords('claude --model opus')), undefined)
  assert.equal(claudeSettingsArg(commandWords('claude --settings a.json --settings "b c.json"')), 'b c.json')
  assert.equal(claudeSettingsArg(commandWords('claude --settings=a.json')), 'a.json')
  assert.equal(claudeSettingsArg(commandWords('claude --settings')), undefined)
})

test('a user’s own --settings is kept under the app’s, whose hooks and choices are added', () => {
  const user = {
    permissions: { defaultMode: 'acceptEdits', allow: ['Bash(ls)'] },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }], SessionStart: [{ hooks: [] }] },
    statusLine: { type: 'command', command: 'theirs' },
    env: { A: '1' },
    fastMode: true,
  }
  const ours = {
    hooks: { Stop: [{ hooks: [{ type: 'http', url: 'x' }] }], UserPromptSubmit: [{ hooks: [] }] },
    statusLine: { type: 'command', command: 'relay' },
    fastMode: false,
    permissions: { allow: ['mcp__oyakata__show_html', 'Bash(ls)'] },
  }
  assert.deepEqual(withUserClaudeSettings(user, ours), {
    permissions: { defaultMode: 'acceptEdits', allow: ['Bash(ls)', 'mcp__oyakata__show_html'] },
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }, { hooks: [{ type: 'http', url: 'x' }] }],
      SessionStart: [{ hooks: [] }],
      UserPromptSubmit: [{ hooks: [] }],
    },
    statusLine: { type: 'command', command: 'relay' },
    env: { A: '1' },
    fastMode: false,
  })
  // The app sets no permissions: the user's stand as they are.
  assert.deepEqual(withUserClaudeSettings({ permissions: { defaultMode: 'plan' } }, { hooks: {} }), { permissions: { defaultMode: 'plan' }, hooks: {} })
  // All hooks turned off: the user's own are left out, the app's run.
  assert.deepEqual(withUserClaudeSettings({ disableAllHooks: true, hooks: { Stop: [{ hooks: [] }] }, env: { A: '1' } }, { hooks: { Stop: [{ hooks: [{ type: 'http', url: 'x' }] }] } }),
    { env: { A: '1' }, hooks: { Stop: [{ hooks: [{ type: 'http', url: 'x' }] }] } })
  assert.deepEqual(withUserClaudeSettings({ disableAllHooks: true, hooks: { Stop: [] } }, { fastMode: true }), { fastMode: true })
  // Nothing readable: the app's alone.
  assert.deepEqual(withUserClaudeSettings(undefined, { fastMode: true }), { fastMode: true })
  assert.deepEqual(withUserClaudeSettings([1], { fastMode: true }), { fastMode: true })
})

test('only the plan\'s own limit counts as the usage limit: a passing rate limit does not', () => {
  const stopped = (error: string, last_assistant_message?: string) => parseClaudeHookPayload('StopFailure', { hook_event_name: 'StopFailure', error, last_assistant_message })
  for (const line of ["You've hit your session limit · resets 3pm (Asia/Tokyo)", 'You’ve hit your weekly limit · resets Nov 20 at 3pm', "You've hit your limit · resets 3pm", 'Claude AI usage limit reached|1790000000']) {
    assert.deepEqual(stopped('rate_limit', line), { name: 'StopFailure', error: 'rate_limit', usageLimit: true, ...(limitResetIn(line, Date.now()) ? { limitResetsAt: limitResetIn(line, Date.now()) } : {}) }, line)
  }
  assert.deepEqual(stopped('rate_limit', 'API Error: Rate limit reached'), { name: 'StopFailure', error: 'rate_limit' })
  assert.deepEqual(stopped('rate_limit'), { name: 'StopFailure', error: 'rate_limit' })
  assert.deepEqual(stopped('server_error', "You've hit your session limit"), { name: 'StopFailure', error: 'server_error' })
})

test('when a limit resets is read from its line, only when that is sure', () => {
  const now = new Date(2026, 11, 30, 14, 20).getTime()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const at = (...date: [number, number, number, number, number]) => new Date(...date).getTime()
  const hit = "You've hit your session limit · "
  assert.equal(limitResetIn(`${hit}resets 3pm (${zone})`, now), at(2026, 11, 30, 15, 0))
  assert.equal(limitResetIn(`${hit}resets 1:30am`, now), at(2026, 11, 31, 1, 30))
  assert.equal(limitResetIn(`${hit}resets 12am`, now), at(2026, 11, 31, 0, 0))
  assert.equal(limitResetIn(`${hit}resets Dec 31, 12pm`, now), at(2026, 11, 31, 12, 0))
  assert.equal(limitResetIn(`${hit}resets Jan 2 at 9am`, now), at(2027, 0, 2, 9, 0))
  assert.equal(limitResetIn(`${hit}resets Jan 2, 2027, 11am (${zone})`, now), at(2027, 0, 2, 11, 0))
  assert.equal(limitResetIn(`${hit}resets Jan 2, 2027 at 11am`, now), at(2027, 0, 2, 11, 0))
  assert.equal(limitResetIn(`Claude AI usage limit reached|${now / 1000 + 60}`, now), now + 60_000)
  for (const line of [hit, `${hit}resets 3pm (Nowhere/Else)`, `${hit}resets Nov 20 at 3pm`, `Claude AI usage limit reached|${now / 1000 - 60}`]) assert.equal(limitResetIn(line, now), undefined, line)
})

test('the end of a turn says whether the agent planned to go on later, when it lists that', () => {
  const planned = (session_crons: unknown, name = 'Stop') => parseClaudeHookPayload(name, { hook_event_name: name, session_crons })?.planned
  assert.equal(planned([{ id: 'c1', schedule: '3 9 * * *', recurring: false, prompt: 'Look again' }]), true)
  assert.equal(planned([]), false)
  assert.equal(planned(undefined), undefined)
  assert.equal(planned([{ id: 'c1' }], 'SubagentStop'), undefined)
})

test('the end of a turn lists what goes on in the background, and what only watches', () => {
  const stop = (background_tasks: unknown, name = 'Stop') => parseClaudeHookPayload(name, { hook_event_name: name, background_tasks })?.background
  assert.deepEqual(stop([
    { id: 'a1', type: 'subagent', status: 'running', description: 'Read the docs' },
    { id: 'm1', type: 'monitor', status: 'running', description: 'CI of the branch' },
    { id: 'b1', type: 'shell', status: 'running' },
    { id: 'b2', type: 'shell', status: 'completed' },
    { id: 't1', type: 'teammate', status: 'running' },
    { id: 'm2', type: 'monitor', status: 'running', description: 'live updates for artifact 12' },
    { type: 'shell' }, null, 'x',
  ]), [{ id: 'a1' }, { id: 'm1', watch: true }, { id: 'b1' }])
  assert.deepEqual(stop([]), [])
  assert.equal(stop(undefined), undefined)
  // A subagent's own end lists its session's, itself among them.
  assert.equal(stop([{ id: 'a1', type: 'subagent', status: 'running' }], 'SubagentStop'), undefined)
})

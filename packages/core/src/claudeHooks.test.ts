import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeSettingsArg, withUserClaudeSettings, commandWords } from './index.ts'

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
  // Nothing readable: the app's alone.
  assert.deepEqual(withUserClaudeSettings(undefined, { fastMode: true }), { fastMode: true })
  assert.deepEqual(withUserClaudeSettings([1], { fastMode: true }), { fastMode: true })
})

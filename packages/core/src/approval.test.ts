import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextStatus, parsePermissionRequest, permissionReply, suggestionLabel, suggestionWords } from './index.ts'

const write = {
  hook_event_name: 'PermissionRequest',
  session_id: 'abc',
  tool_name: 'Write',
  tool_input: { file_path: '/w/notes.txt', content: 'ok' },
  permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
}

test('a permission request reads as a question with Claude Code’s own suggestions', () => {
  const r = parsePermissionRequest('a1', 's1', write)!
  assert.equal(r.toolName, 'Write')
  assert.equal(r.summary, '/w/notes.txt')
  assert.equal(r.detail, 'ok')
  const edit = parsePermissionRequest('e', 's1', { tool_name: 'Edit', tool_input: { file_path: '/w/a.ts', old_string: 'let a = 1', new_string: 'const a = 1' } })!
  assert.equal(edit.detail, '- let a = 1\n+ const a = 1')
  assert.deepEqual(r.suggestions.map((s) => s.label), ['Yes, and auto-accept edits'])
  assert.equal(r.answerInTerminal, false)
  const bash = parsePermissionRequest('a2', 's1', { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run tests' } })!
  assert.equal(bash.detail, 'npm test')
  assert.equal(parsePermissionRequest('a3', 's1', { hook_event_name: 'Stop' }), null)
  assert.equal(parsePermissionRequest('a4', 's1', 'nope'), null)
})

test('the reply allows, allows with a suggestion, declines, or leaves the prompt alone', () => {
  const r = parsePermissionRequest('a1', 's1', write)!
  const decision = (s: string) => JSON.parse(s).hookSpecificOutput?.decision
  assert.deepEqual(decision(permissionReply(r, { behavior: 'allow' })), { behavior: 'allow' })
  assert.deepEqual(decision(permissionReply(r, { behavior: 'allow', suggestion: 0 })), {
    behavior: 'allow',
    updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
  })
  assert.equal(r.canExplainDenial, true)
  for (const reason of [undefined, '  \n ']) {
    assert.deepEqual(decision(permissionReply(r, { behavior: 'deny', reason })), {
      behavior: 'deny', message: 'The user declined this in Oyakata.',
    })
  }
  assert.deepEqual(decision(permissionReply(r, { behavior: 'deny', reason: '  Read first.\nUse "notes".  ' })), {
    behavior: 'deny', message: 'The user declined this in Oyakata and said: Read first.\nUse "notes".',
  })
  assert.equal(permissionReply(r, null), '{}')
})

test('questions and plans are answered in the terminal', () => {
  const q = parsePermissionRequest('q', 's1', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } })!
  assert.equal(q.answerInTerminal, true)
  assert.equal(q.canExplainDenial, undefined)
  assert.equal(permissionReply(q, { behavior: 'allow' }), '{}')
})

test('suggestion labels', () => {
  assert.equal(
    suggestionLabel({ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }),
    "Yes, and don't ask again for Bash(npm test:*)",
  )
  assert.equal(suggestionLabel({ type: 'addRules', behavior: 'deny', rules: [{ toolName: 'Bash' }] }), null)
  assert.equal(suggestionLabel({ type: 'somethingNew' }), null)
})

test('answering from the chat moves the session on', () => {
  assert.equal(nextStatus('needs-approval', { kind: 'approval-answered' }), 'working')
  assert.equal(nextStatus('waiting', { kind: 'approval-answered' }), 'waiting')
})

test('a suggestion’s words keep the names apart, for translating', () => {
  const rules = [{ toolName: 'Bash', ruleContent: 'npm test:*' }]
  assert.deepEqual(suggestionWords({ type: 'addRules', behavior: 'allow', destination: 'session', rules }), { text: "Yes, and don't ask again this session for {rules}", values: { rules: 'Bash(npm test:*)' } })
  assert.deepEqual(suggestionWords({ type: 'setMode', mode: 'acceptEdits' }), { text: 'Yes, and auto-accept edits' })
  assert.equal(suggestionLabel({ type: 'setMode', mode: 'dontAsk' }), 'Yes, and switch to dontAsk')
  assert.equal(suggestionLabel({ type: 'addDirectories', directories: ['docs', '$&'] }), 'Yes, and allow docs, $&')
  assert.equal(suggestionWords({ codexDecision: 'acceptForSession' }), null)
})

test('a shell command to run outside the sandbox says so', () => {
  const ask = (tool_name: string, tool_input: Record<string, unknown>) => parsePermissionRequest('o', 's1', { tool_name, tool_input })!
  assert.equal(ask('Bash', { command: 'npm test', dangerouslyDisableSandbox: true }).outsideSandbox, true)
  assert.equal(ask('PowerShell', { command: 'Get-Date', dangerouslyDisableSandbox: true }).outsideSandbox, true)
  assert.equal(ask('Bash', { command: 'npm test' }).outsideSandbox, undefined)
  assert.equal(ask('Bash', { command: 'npm test', dangerouslyDisableSandbox: 'true' }).outsideSandbox, undefined)
  assert.equal(ask('Write', { file_path: '/w/a', content: '', dangerouslyDisableSandbox: true }).outsideSandbox, undefined)
})

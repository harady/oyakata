import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserToolAsk, isBrowserToolName, parseBrowserCommand } from './browserCommand.ts'

const bad = (v: unknown) => (v as { ok?: boolean }).ok === false

test('open takes one http or https address and nothing else', () => {
  assert.deepEqual(parseBrowserCommand('open', ['https://example.com/a']), { kind: 'browser', verb: 'open', url: 'https://example.com/a' })
  assert.ok(bad(parseBrowserCommand('open', [])))
  assert.ok(bad(parseBrowserCommand('open', ['javascript:alert(1)'])))
  assert.ok(bad(parseBrowserCommand('open', ['file:///etc/passwd'])))
  assert.ok(bad(parseBrowserCommand('open', ['https://u:p@example.com/'])))
  assert.ok(bad(parseBrowserCommand('open', ['https://a.example', 'https://b.example'])))
})

test('click and type name a thing by its number', () => {
  assert.deepEqual(parseBrowserCommand('click', ['e12']), { kind: 'browser', verb: 'click', ref: 12 })
  assert.deepEqual(parseBrowserCommand('click', ['3']), { kind: 'browser', verb: 'click', ref: 3 })
  assert.ok(bad(parseBrowserCommand('click', ['#submit'])))
  assert.ok(bad(parseBrowserCommand('click', [])))
  assert.deepEqual(parseBrowserCommand('type', ['4', 'hello', 'world']), { kind: 'browser', verb: 'type', ref: 4, text: 'hello world' })
  assert.ok(bad(parseBrowserCommand('type', ['4'])))
  assert.ok(bad(parseBrowserCommand('type', ['4', 'x'.repeat(5001)])))
})

test('snapshot and screenshot take no words; anything else is unknown', () => {
  assert.deepEqual(parseBrowserCommand('snapshot', []), { kind: 'browser', verb: 'snapshot' })
  assert.ok(bad(parseBrowserCommand('snapshot', ['--tab', '2'])))
  assert.deepEqual(parseBrowserCommand('screenshot', []), { kind: 'browser', verb: 'screenshot' })
  assert.ok(bad(parseBrowserCommand('eval', ['1'])))
  assert.ok(bad(parseBrowserCommand(undefined, [])))
})

/** What Claude Code 2.1.358 sends when only its mode asks. */
const asks = (more: Record<string, unknown> = {}) => ({
  subtype: 'can_use_tool', tool_name: 'mcp__oyakata__browser_open', mcp_server: { name: 'oyakata', source: 'dynamic' }, display_name: 'Browser Open',
  input: { url: 'https://example.com/' }, permission_suggestions: [], server_policy_ask_only: false, tool_use_id: 'toolu_1', ...more,
})

test("the site's card answers for the app's own browser tools, asked for by the mode alone", () => {
  assert.deepEqual(browserToolAsk(asks()), { kind: 'browser', verb: 'open', url: 'https://example.com/' })
  assert.deepEqual(browserToolAsk(asks({ tool_name: 'mcp__oyakata__browser_click', input: { ref: 3 } })), { kind: 'browser', verb: 'click', ref: 3 })
  assert.deepEqual(browserToolAsk(asks({ tool_name: 'mcp__oyakata__browser_type', input: { ref: 3, text: 'a b' } })), { kind: 'browser', verb: 'type', ref: 3, text: 'a b' })
  for (const verb of ['snapshot', 'screenshot']) assert.deepEqual(browserToolAsk(asks({ tool_name: `mcp__oyakata__browser_${verb}`, input: {} })), { kind: 'browser', verb })
  assert.equal((browserToolAsk(asks({ input: { url: 'file:///C:/a' } })) as { ok: boolean }).ok, false)
})

test('and for nothing else: the person is asked as Claude Code asks', () => {
  for (const [why, more] of Object.entries({
    'a rule of the settings': { decision_reason_type: 'rule', decision_reason_rule_source: 'projectSettings' },
    'plan mode': { decision_reason_type: 'mode' },
    'a reason in words': { decision_reason: 'Asks each time' },
    'a policy of the server': { server_policy_ask_only: true },
    'a version that says nothing of the policy': { server_policy_ask_only: undefined },
    'a version that names no server': { mcp_server: undefined },
    'a server of a project': { mcp_server: { name: 'oyakata', source: 'project' } },
    'another server': { mcp_server: { name: 'oyakata2', source: 'dynamic' } },
    'another tool of the app': { tool_name: 'mcp__oyakata__request_secret' },
    'a longer name': { tool_name: 'mcp__oyakata__browser_open_all' },
    'a name in capitals': { tool_name: 'mcp__Oyakata__browser_open' },
    'a name every object has': { tool_name: 'mcp__oyakata__browser_constructor' },
    'a command': { tool_name: 'Bash', input: { command: 'rm x' } },
  })) assert.equal(browserToolAsk(asks(more)), undefined, why)
  assert.equal(isBrowserToolName('mcp__oyakata__browser_type'), true)
  assert.equal(isBrowserToolName('mcp__other__browser_type'), false)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GROK_ENDPOINT_PREFIX,
  grokEndpointFileName,
  grokEndpoint,
  grokHookFile,
  grokRelayFileName,
  grokRelayScript,
  nextStatus,
  parseClaudeHookPayload,
} from './index.ts'

test('the hook file starts the relay directly for each turn event and two notifications', () => {
  const file = grokHookFile('C:\\Users\\Jane Doe\\.grok\\hooks\\oyakata-status-relay.cmd')
  assert.deepEqual(Object.keys(file.hooks).sort(), [
    'Notification',
    'PostToolUse',
    'PostToolUseFailure',
    'PreToolUse',
    'Stop',
    'StopCancelled',
    'StopFailure',
    'UserPromptSubmit',
  ])
  assert.deepEqual(file.hooks.Stop, [
    {
      hooks: [{ type: 'command', command: 'C:\\Users\\Jane Doe\\.grok\\hooks\\oyakata-status-relay.cmd', args: [], timeout: 5 }],
    },
  ])
  assert.deepEqual(
    file.hooks.Notification!.map((g) => (g as { matcher: string; hooks: { args: string[] }[] }).matcher),
    ['permission_prompt', 'idle_prompt'],
  )
  assert.deepEqual((file.hooks.Notification![0] as { hooks: { args: string[] }[] }).hooks[0]!.args, ['permission_prompt'])
})

test('each Oyakata has its own endpoint file', () => {
  assert.equal(grokEndpointFileName('a1b2c3d4'), 'oyakata-endpoint-a1b2c3d4.txt')
  assert.equal(grokEndpointFileName('x/y z'), 'oyakata-endpoint-x_y_z.txt')
  assert.ok(grokEndpointFileName('a').startsWith(GROK_ENDPOINT_PREFIX))
})

test('the relay posts to every endpoint file beside it and always exits quietly', () => {
  const win = grokRelayScript('win32')
  assert.equal(grokRelayFileName('win32'), 'oyakata-status-relay.cmd')
  assert.ok(win.includes(`%~dp0${GROK_ENDPOINT_PREFIX}*.txt`))
  assert.ok(win.includes('if not defined OYAKATA_URLS exit /b 0'))
  assert.ok(win.trimEnd().endsWith('exit /b 0'))
  assert.ok(win.includes('\r\n'))
  const sh = grokRelayScript('linux')
  assert.equal(grokRelayFileName('linux'), 'oyakata-status-relay.sh')
  assert.ok(sh.startsWith('#!/bin/sh\n'))
  assert.ok(sh.trimEnd().endsWith('exit 0'))
})

test('the endpoint names the vendor but no session', () => {
  assert.equal(grokEndpoint('http://127.0.0.1:5/hook/abc'), 'http://127.0.0.1:5/hook/abc?vendor=grok')
})

test('Grok payloads give the session ID in camelCase, and StopCancelled means waiting', () => {
  const event = parseClaudeHookPayload(null, {
    hookEventName: 'stop_cancelled',
    hook_event_name: 'StopCancelled',
    sessionId: '7f3c9a52-0d1e-4b8a-9c3f-2e6d1a4b5c7e',
  })
  assert.deepEqual(event, { name: 'StopCancelled', vendorSessionId: '7f3c9a52-0d1e-4b8a-9c3f-2e6d1a4b5c7e' })
  assert.equal(nextStatus('working', { kind: 'hook', hook: { name: 'StopCancelled' } }), 'waiting')
  assert.equal(nextStatus('needs-approval', { kind: 'hook', hook: { name: 'StopCancelled' } }), 'waiting')
})

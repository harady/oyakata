import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  CODEX_STATUS_HOOKS,
  codexHookArgs,
  codexHookIdentity,
  codexHookRelay,
  nextStatus,
  parseClaudeHookPayload,
  type SessionStatus,
  type StatusEvent,
} from './index.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex')
const ENDPOINT = 'http://127.0.0.1:51234/hook/0123abcd?session=s_abc123'

test('the trust identity has the shape Codex hashes', () => {
  // Checked against hashes that Codex 0.172 wrote to its config after a user
  // trusted command hooks: sorted keys, no matcher, no unset fields.
  assert.equal(
    codexHookIdentity('stop', 'C:\\x\\codex-hook.cmd'),
    '{"event_name":"stop","hooks":[{"async":false,"command":"C:\\\\x\\\\codex-hook.cmd","timeout":3,"type":"command"}]}',
  )
})

test('hook args add one hook per event and trust each of them', () => {
  const args = codexHookArgs('C:\\data\\session-hooks\\s_1\\codex-hook.cmd', 'win32', sha256Hex)
  assert.ok(args)
  const events = Object.keys(CODEX_STATUS_HOOKS)
  assert.equal(args.length, (events.length + 1) * 2)
  assert.ok(args.filter((_, i) => i % 2 === 0).every((a) => a === '-c'))
  assert.equal(
    args[1],
    "hooks.UserPromptSubmit=[{hooks=[{type='command',command='C:\\data\\session-hooks\\s_1\\codex-hook.cmd',timeout=3}]}]",
  )
  const state = args[args.length - 1]!
  assert.ok(state.startsWith('hooks.state={'))
  const stopHash = sha256Hex(codexHookIdentity('stop', 'C:\\data\\session-hooks\\s_1\\codex-hook.cmd'))
  assert.ok(state.includes(`'C:\\<session-flags>\\config.toml:stop:0:0'={trusted_hash='sha256:${stopHash}'}`))
  assert.ok(codexHookArgs('/home/u/.config/Oyakata/session-hooks/s_1/codex-hook.sh', 'linux', sha256Hex)?.at(-1)?.includes("'/<session-flags>/config.toml:interrupt:0:0'"))
})

test('paths that would need quoting are refused', () => {
  assert.equal(codexHookArgs('C:\\Users\\Jane Doe\\hook.cmd', 'win32', sha256Hex), null)
  assert.equal(codexHookArgs("/tmp/it's/hook.sh", 'linux', sha256Hex), null)
})

test('the relay posts stdin to the endpoint, and refuses odd endpoints', () => {
  const win = codexHookRelay(ENDPOINT, 'win32')
  assert.equal(win?.fileName, 'codex-hook.cmd')
  assert.ok(win?.content.includes(`--data-binary @- "${ENDPOINT}"`))
  const sh = codexHookRelay(ENDPOINT, 'darwin')
  assert.ok(sh?.content.startsWith('#!/bin/sh\n'))
  assert.ok(sh?.content.includes(`'${ENDPOINT}'`))
  assert.equal(codexHookRelay('http://127.0.0.1:1/hook/x?session=a%22b', 'win32'), null)
  assert.equal(codexHookRelay('http://example.com/hook', 'win32'), null)
})

test('Codex payloads parse like Claude Code ones', () => {
  const event = parseClaudeHookPayload(null, {
    session_id: '01a210cb-68d2-75b1-8f64-5d491cb6bf56',
    hook_event_name: 'Interrupt',
    turn_id: 't',
  })
  assert.deepEqual(event, { name: 'Interrupt', vendorSessionId: '01a210cb-68d2-75b1-8f64-5d491cb6bf56' })
  assert.equal(nextStatus('working', { kind: 'hook', hook: { name: 'Interrupt' } }), 'waiting')
  assert.equal(nextStatus('needs-approval', { kind: 'hook', hook: { name: 'Interrupt' } }), 'waiting')
})

test('without hooks, terminal activity estimates working and quiet', () => {
  const prompt: StatusEvent = { kind: 'activity', activity: 'prompt' }
  const quiet: StatusEvent = { kind: 'activity', activity: 'quiet' }
  const run = (events: StatusEvent[], from: SessionStatus) => events.reduce(nextStatus, from)
  assert.equal(run([prompt], 'running'), 'working')
  assert.equal(run([prompt, quiet], 'running'), 'quiet')
  assert.equal(run([prompt, quiet, prompt], 'running'), 'working')
  // Output stopping before any prompt says nothing.
  assert.equal(run([quiet], 'running'), 'running')
  assert.equal(run([prompt], 'exited'), 'exited')
  // Hooks know better than activity.
  assert.equal(run([prompt], 'needs-approval'), 'needs-approval')
})

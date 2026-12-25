import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  withCodexProcessOfItsOwn,
  CODEX_PERMISSION_TIMEOUT_SEC,
  CODEX_STATUS_HOOKS,
  claudeHookSettings,
  codexHookArgs,
  codexHookIdentity,
  codexHookRelay,
  codexHooksReview,
  codexTrustHooksParams,
  codexPermissionRelay,
  nextStatus,
  parseClaudeHookPayload,
  type SessionStatus,
  type StatusEvent,
} from './index.ts'

const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex')
const ENDPOINT = 'http://127.0.0.1:51234/hook/0123abcd?session=s_abc123'

test('Codex without the hooks still runs in a process of its own', () => {
  assert.equal(withCodexProcessOfItsOwn('codex resume x', 'win32'), "codex resume x -c 'projects={}'")
  assert.equal(withCodexProcessOfItsOwn('codex', 'linux'), "codex -c 'projects={}'")
  // With them it does by theirs, the permission hook's alone too.
  for (const status of [true, false]) assert.ok(codexHookArgs('/data/status.sh', 'linux', sha256Hex, '/data/permission.sh', status)!.some((arg) => arg.startsWith('hooks.state=')))
})

test('turning status hooks off keeps the approval relay for both agents', () => {
  assert.deepEqual(Object.keys(claudeHookSettings(ENDPOINT, false).hooks), ['PermissionRequest'])
  const args = codexHookArgs('/data/status.sh', 'linux', sha256Hex, '/data/permission.sh', false)
  assert.ok(args)
  assert.equal(args.length, 4)
  assert.match(args[1]!, /^hooks\.PermissionRequest=.*\/data\/permission\.sh/)
  assert.match(args[3]!, /^hooks\.state=/)
})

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

test('PermissionRequest can go to a relay that waits for the chat, trusted with its own timeout', () => {
  const relay = 'C:\\data\\session-hooks\\s_1\\codex-hook.cmd'
  const waiting = 'C:\\data\\session-hooks\\s_1\\codex-permission.cmd'
  const args = codexHookArgs(relay, 'win32', sha256Hex, waiting)!
  assert.ok(args.includes(`hooks.PermissionRequest=[{hooks=[{type='command',command='${waiting}',timeout=${CODEX_PERMISSION_TIMEOUT_SEC}}]}]`))
  assert.ok(args.includes(`hooks.Stop=[{hooks=[{type='command',command='${relay}',timeout=3}]}]`))
  const hash = sha256Hex(codexHookIdentity('permission_request', waiting, CODEX_PERMISSION_TIMEOUT_SEC))
  assert.ok(args.at(-1)!.includes(`'C:\\<session-flags>\\config.toml:permission_request:0:0'={trusted_hash='sha256:${hash}'}`))
  assert.equal(codexHookArgs(relay, 'win32', sha256Hex, "C:\\a'b\\x.cmd"), null)
})

test('the permission relay hands the answer to Codex and waits for it', () => {
  const win = codexPermissionRelay(ENDPOINT, 'win32')!
  assert.equal(win.fileName, 'codex-permission.cmd')
  assert.ok(!win.content.includes('-o NUL'), 'the answer goes to standard output')
  assert.ok(win.content.includes(`-m ${CODEX_PERMISSION_TIMEOUT_SEC - 10} `))
  assert.ok(!codexPermissionRelay(ENDPOINT, 'linux')!.content.includes('/dev/null'))
  assert.equal(codexPermissionRelay('http://example.com/hook', 'win32'), null)
})

test('a space in the path is escaped, and the trust is for the escaped command', () => {
  const win = codexHookArgs('C:\\Users\\Jane Doe\\hook.cmd', 'win32', sha256Hex)!
  assert.equal(win[1], "hooks.UserPromptSubmit=[{hooks=[{type='command',command='C:\\Users\\Jane` Doe\\hook.cmd',timeout=3}]}]")
  const hash = sha256Hex(codexHookIdentity('stop', 'C:\\Users\\Jane` Doe\\hook.cmd'))
  assert.ok(win.at(-1)!.includes(`trusted_hash='sha256:${hash}'`))
  assert.ok(codexHookArgs('/home/jane doe/hook.sh', 'linux', sha256Hex)![1]!.includes("command='/home/jane\\ doe/hook.sh'"))
  const both = codexHookArgs('C:\\Users\\Jane Doe\\hook.cmd', 'win32', sha256Hex, 'C:\\Users\\Jane Doe\\permission.cmd')!
  assert.ok(both.some((a) => a.startsWith('hooks.PermissionRequest=') && a.includes("command='C:\\Users\\Jane` Doe\\permission.cmd'")))
})

test('paths that would need quoting are refused', () => {
  assert.equal(codexHookArgs("C:\\Users\\O'Neil\\hook.cmd", 'win32', sha256Hex), null)
  assert.equal(codexHookArgs("/tmp/it's/hook.sh", 'linux', sha256Hex), null)
  assert.equal(codexHookArgs('C:\\a "b"\\hook.cmd', 'win32', sha256Hex), null)
})

test('the relay posts stdin to the endpoint, and refuses odd endpoints', () => {
  const win = codexHookRelay(ENDPOINT, 'win32')
  assert.equal(win?.fileName, 'codex-hook.cmd')
  assert.ok(win?.content.includes(`--data-binary @- "${ENDPOINT}"`))
  const sh = codexHookRelay(ENDPOINT, 'darwin')
  assert.ok(sh?.content.startsWith('#!/bin/sh\n'))
  // The address is in a file beside the script, which curl reads.
  assert.ok(!sh?.content.includes(ENDPOINT))
  assert.deepEqual(sh?.config, { fileName: 'codex-hook.curl', content: `url = "${ENDPOINT}"\n` })
  assert.ok(sh?.content.includes('-K "$(dirname "$0")/codex-hook.curl"'))
  assert.equal(codexPermissionRelay(ENDPOINT, 'linux')?.config?.fileName, 'codex-hook.curl')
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

test('hooks waiting for a review are told from those reviewed, and the rest are left out', () => {
  const hook = (key: string, more: object = {}) => ({ key, eventName: 'preToolUse', command: 'node check.mjs', currentHash: 'sha256:1', trustStatus: 'untrusted', enabled: true, isManaged: false, source: 'project', ...more })
  const result = { data: [{ cwd: '/w', hooks: [
    hook('new'), hook('changed', { trustStatus: 'modified' }), hook('reviewed', { trustStatus: 'trusted' }),
    hook('off', { enabled: false }), hook('managed', { isManaged: true }), hook('of the app', { source: 'sessionFlags' }), hook('policy', { trustStatus: 'managed' }),
  ] }, { cwd: '/w', hooks: [hook('new')] }] }
  const { waiting, trusted } = codexHooksReview(result)
  assert.deepEqual(waiting.map((h) => [h.id, h.event, h.runs, h.changed]), [['new sha256:1', 'PreToolUse', 'node check.mjs', undefined], ['changed sha256:1', 'PreToolUse', 'node check.mjs', true]])
  assert.deepEqual(trusted, ['reviewed sha256:1'])
  assert.deepEqual(codexTrustHooksParams(waiting), {
    edits: [{ keyPath: 'hooks.state', value: { new: { trusted_hash: 'sha256:1' }, changed: { trusted_hash: 'sha256:1' } }, mergeStrategy: 'upsert' }],
    reloadUserConfig: true,
  })
  for (const none of [undefined, null, {}, { data: 1 }, { data: [null, { hooks: [null, {}] }] }]) assert.deepEqual(codexHooksReview(none), { waiting: [], trusted: [] })
})

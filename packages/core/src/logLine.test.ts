import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hideHome, LOG_LINE_MAX, logLine } from './index.ts'

test('values named as secrets are masked', () => {
  assert.equal(logLine('failed with token=abc123def'), 'failed with token=[hidden]')
  assert.equal(logLine('{"api_key": "k-1234"}'), '{"api_key": "[hidden]"}')
  assert.equal(logLine('ANTHROPIC_API_KEY=sk-ant-xyz OTHER=ok'), 'ANTHROPIC_API_KEY=[hidden] OTHER=ok')
  assert.equal(logLine('Authorization: Bearer eyJhbGciOi.payload.sig'), 'Authorization: [hidden] [hidden]')
  assert.equal(logLine('password: hunter2'), 'password: [hidden]')
})

test('keys and credentials are masked wherever they are', () => {
  assert.equal(logLine('used sk-ant-api03-abcdefghijklmnop here'), 'used [hidden] here')
  assert.equal(logLine('git said ghp_abcdefghijklmnopqrstuvwxyz0123456789'), 'git said [hidden]')
  assert.equal(logLine('sent Bearer abc.def'), 'sent Bearer [hidden]')
})

test('the secret part of an address is masked, the rest kept', () => {
  assert.equal(logLine('could not reach http://127.0.0.1:51234/hook/3f9a2b7c4d1e8f6a0b5c?event=Stop'), 'could not reach http://127.0.0.1:51234/hook/[hidden]?event=Stop')
})

test('a long unbroken run of letters and digits is masked; ordinary words and paths are not', () => {
  assert.equal(logLine(`hash ${'a1'.repeat(16)} seen`), 'hash [hidden] seen')
  assert.equal(logLine('Could not save usage: EPERM C:\\Users\\me\\AppData\\Roaming\\Oyakata\\usage.json'), 'Could not save usage: EPERM C:\\Users\\me\\AppData\\Roaming\\Oyakata\\usage.json')
  assert.equal(logLine('Update check failed: net::ERR_INTERNET_DISCONNECTED'), 'Update check failed: net::ERR_INTERNET_DISCONNECTED')
})

test('a long line is cut, and a line break kept within the entry', () => {
  const long = logLine('x '.repeat(LOG_LINE_MAX))
  assert.ok(long.length < LOG_LINE_MAX + 60)
  assert.match(long, /more characters not kept\)$/)
  assert.equal(logLine('Error: x\n    at one'), 'Error: x\n        at one')
})

test('the home folder is written as ~, in either slash style and as WSL names it', () => {
  const home = 'C:\\Users\\alice'
  assert.equal(hideHome('in C:\\Users\\alice\\code and c:/users/alice.', home), 'in ~\\code and ~.')
  assert.equal(hideHome('{"cwd":"C:\\\\Users\\\\alice\\\\a"} /mnt/c/Users/alice/b', home), '{"cwd":"~\\\\a"} ~/b')
  assert.equal(hideHome('C:\\Users\\alice2 and C:\\Users\\alice.old', home), 'C:\\Users\\alice2 and C:\\Users\\alice.old')
  assert.equal(hideHome('/home/al/x', '/home/al/'), '~/x')
  assert.equal(hideHome('/usr/bin', '/'), '/usr/bin')
})

test('what a report is traced by stays in part: which commit or session, and the number of a run', () => {
  const commit = '3f2b9c1e' + 'd4'.repeat(16)
  const session = '3f2b9c1e-8d4a-4f6b-9e21-7c5a1b0d9e33'
  assert.equal(logLine(`at commit ${commit}.`), 'at commit 3f2b9c1e[hidden].')
  assert.equal(logLine(`Session ID: ${session}`), 'Session ID: 3f2b9c1e[hidden]')
  for (const before of ['fatal: bad object ', 'commit: ', 'HEAD ', 'no rollout found for thread id ', 'claude --resume ', '--session-id ', '{"sessionId":"', '{\\"thread_id\\": \\"', 'for session ']) {
    assert.equal(logLine(before + session), `${before}3f2b9c1e[hidden]`)
    assert.equal(logLine(before + commit), `${before}3f2b9c1e[hidden]`)
  }
  const run = 'https://github.com/<repo>/actions/runs/51216756124/job/51216756999'
  assert.equal(logLine('see https://github.com/acme/plans/actions/runs/51216756124/job/51216756999 for it'), `see ${run} for it`)
  assert.equal(logLine('see https://github.com/acme/a-long-name-of-a-private-project/pull/12'), 'see https://github.com/<repo>/pull/12')
  // Read again for a report, nothing changes.
  assert.equal(logLine(`3f2b9c1e[hidden] ${run}`), `3f2b9c1e[hidden] ${run}`)
})

test('the same shapes stay hidden whole where nothing says they are an ID, or a secret may be meant', () => {
  const hex = '3f2b9c1e' + 'd4'.repeat(16)
  for (const value of [hex, 'd4'.repeat(12) + hex, '3f2b9c1e-8d4a-4f6b-9e21-7c5a1b0d9e33']) {
    const start = value.slice(0, 8)
    for (const [before, after] of [
      ['', ''], ['token=', ''], ['sent Bearer ', ''], ['Authorization: token ', ''], ['authorization: ApiKey ', ''],
      ['https://user:', '@host.example/x'], ['ssh://user:', '@host.example/x'], ['https://hooks.example.com/in/', ''], ['https://a.example/?session_id=', ''],
      ['--token ', ''], ['--api-key ', ''], ['["--token","', '"]'], ['{"token":"', '"}'], ['{\\"token\\":\\"', '\\"}'], ['{\\"password\\": \\"', '\\"}'], ['{"key":"', '"}'], ['{"id":"', '"}'],
      ['Invalid API key: ', ''], ['secret key: ', ''], ['private key: ', ''], ['token is ', ''],
      ['Cookie: a=b; session_id=', ''], ['Cookie: a=b; session=', ''], ['x-session: ', ''], ['Mcp-Session-Id: ', ''], ['{"mcp-session-id":"', '"}'], ['mcp_session_id: ', ''], ['x-commit: ', ''], ['session key ', ''], ['session token ', ''], ['session id:', '@host.example'],
      ['commit x', ''], ['commit ', '/more'], ['commit ', 'Z'], ['mysession ', ''],
    ] as const) {
      const out = logLine(before + value + after)
      assert.ok(!out.includes(start) && out.includes('[hidden]'), `${before}…${after}: ${out}`)
    }
  }
  // Mixed letters, base64 and the 32 digits many keys have.
  for (const value of ['Zz9'.repeat(14), 'ab/cd+ef'.repeat(5) + '=', 'a1'.repeat(16)]) assert.equal(logLine(value), '[hidden]')
  assert.equal(logLine('https://github.com/acme/plans/actions/runs/51216756124?token=abcdef'), 'https://github.com/<repo>/actions/runs/51216756124?token=[hidden]')
})

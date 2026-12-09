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
  assert.equal(logLine(`hash ${'a1'.repeat(20)} seen`), 'hash [hidden] seen')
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

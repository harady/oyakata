import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readHookPath, sessionHookPath, sharedHookPath } from './index.ts'

const SECRET = '0123456789abcdef0123456789abcdef'
const hmac = (id: string) => createHmac('sha256', SECRET).update(id).digest('hex')
const same = (a: string, b: string) => a === b
const read = (path: string) => {
  const url = new URL(path, 'http://127.0.0.1')
  return readHookPath(url.pathname, url.searchParams, SECRET, hmac, same)
}

test('a session speaks only with its own token', () => {
  for (const kind of ['hook', 'usage', 'cli'] as const) {
    assert.deepEqual(read(sessionHookPath(kind, hmac('s_a'), 's_a')), { kind, sessionId: 's_a' })
  }
  // One session's token, sent in the name of another.
  assert.equal(read(sessionHookPath('cli', hmac('s_a'), 's_b')), null)
  assert.equal(read(sessionHookPath('hook', hmac('s_a'), 's_b')), null)
  // The bare secret does not speak for a session.
  assert.equal(read(sessionHookPath('cli', SECRET, 's_a')), null)
})

test('the shared endpoint takes the secret and names no session', () => {
  assert.deepEqual(read(sharedHookPath(SECRET)), { kind: 'hook', sessionId: '' })
  assert.equal(read(`/usage/${SECRET}`), null)
  assert.equal(read(`/cli/${SECRET}`), null)
  assert.equal(read(`/hook/${hmac('s_a')}`), null)
})

test('anything else is refused', () => {
  assert.equal(read('/'), null)
  assert.equal(read(`/other/${SECRET}`), null)
  assert.equal(read(`/hook/${SECRET}/extra`), null)
  assert.equal(read(`/hook/not-hex?session=s_a`), null)
  assert.equal(sessionHookPath('hook', 'ab', 'a b&c'), '/hook/ab?session=a%20b%26c')
})

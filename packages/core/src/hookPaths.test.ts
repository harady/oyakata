import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { hookTokenInput, readHookPath, sessionHookPath, sharedHookPath, type HookKind } from './index.ts'

const SECRET = '0123456789abcdef0123456789abcdef'
const SHARED = 'fedcba9876543210fedcba9876543210'
const token = (kind: HookKind, id: string) => createHmac('sha256', SECRET).update(hookTokenInput(kind, id)).digest('hex')
const same = (a: string, b: string) => a === b
const read = (path: string) => {
  const url = new URL(path, 'http://127.0.0.1')
  return readHookPath(url.pathname, url.searchParams, SHARED, token, same)
}

test('a session speaks only with its own token, for one kind of endpoint', () => {
  for (const kind of ['hook', 'usage', 'cli'] as const) {
    assert.deepEqual(read(sessionHookPath(kind, token(kind, 's_a'), 's_a')), { kind, sessionId: 's_a' })
  }
  // One session's token, sent in the name of another.
  assert.equal(read(sessionHookPath('cli', token('cli', 's_a'), 's_b')), null)
  assert.equal(read(sessionHookPath('hook', token('hook', 's_a'), 's_b')), null)
  // The hook token, read from a session's settings file, does not run its command.
  assert.equal(read(sessionHookPath('cli', token('hook', 's_a'), 's_a')), null)
  assert.equal(read(sessionHookPath('usage', token('hook', 's_a'), 's_a')), null)
  // Neither key works as a session's token.
  assert.equal(read(sessionHookPath('cli', SHARED, 's_a')), null)
  assert.equal(read(sessionHookPath('cli', SECRET, 's_a')), null)
})

test('a token the session was given before the app started again works only for its command, and only as that session', () => {
  const FORMER = 'abcdef0123'
  const former = (sessionId: string, key: string) => sessionId === 's_a' && key === FORMER
  const readWith = (path: string) => {
    const url = new URL(path, 'http://127.0.0.1')
    return readHookPath(url.pathname, url.searchParams, SHARED, token, same, former)
  }
  assert.deepEqual(readWith(sessionHookPath('cli', FORMER, 's_a')), { kind: 'cli', sessionId: 's_a' })
  assert.equal(readWith(sessionHookPath('cli', FORMER, 's_b')), null)
  assert.equal(readWith(sessionHookPath('hook', FORMER, 's_a')), null)
  assert.equal(readWith(sessionHookPath('usage', FORMER, 's_a')), null)
  assert.equal(readWith(`/cli/${FORMER}`), null)
  // The token now still works beside it.
  assert.deepEqual(readWith(sessionHookPath('cli', token('cli', 's_a'), 's_a')), { kind: 'cli', sessionId: 's_a' })
})

test('the shared endpoint has its own key and names no session', () => {
  assert.deepEqual(read(sharedHookPath(SHARED)), { kind: 'hook', sessionId: '' })
  // The secret the tokens come from is not the shared key, so it never appears in the shared address.
  assert.equal(read(sharedHookPath(SECRET)), null)
  assert.equal(read(`/usage/${SHARED}`), null)
  assert.equal(read(`/cli/${SHARED}`), null)
  assert.equal(read(`/hook/${token('hook', 's_a')}`), null)
})

test('anything else is refused', () => {
  assert.equal(read('/'), null)
  assert.equal(read(`/other/${SHARED}`), null)
  assert.equal(read(`/hook/${SHARED}/extra`), null)
  assert.equal(read(`/hook/not-hex?session=s_a`), null)
  assert.equal(sessionHookPath('hook', 'ab', 'a b&c'), '/hook/ab?session=a%20b%26c')
})

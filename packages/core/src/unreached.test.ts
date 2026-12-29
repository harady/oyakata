import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codexUnreached, unreachedNews } from './unreached.ts'

test('a turn that got no reply is told from how Claude Code names the failure', () => {
  for (const error of ['server_error', 'overloaded', 'unknown']) assert.equal(unreachedNews({ name: 'StopFailure', error }), true, error)
  for (const error of ['authentication_failed', 'rate_limit', 'invalid_request', 'billing_error', undefined]) assert.equal(unreachedNews({ name: 'StopFailure', ...(error ? { error } : {}) }), null, String(error))
  assert.equal(unreachedNews({ name: 'StopFailure', error: 'unknown', usageLimit: true }), null)
  assert.equal(unreachedNews({ name: 'StopFailure', error: 'unknown', agentId: 'sub' }), null)
})

test('a new or finished turn leaves it behind', () => {
  for (const name of ['UserPromptSubmit', 'Stop', 'SessionStart']) assert.equal(unreachedNews({ name }), false, name)
  assert.equal(unreachedNews({ name: 'Stop', agentId: 'sub' }), null)
  assert.equal(unreachedNews({ name: 'PreToolUse' }), null)
})

test('a failed Codex turn that got no reply, by its error info', () => {
  assert.equal(codexUnreached('internalServerError'), true)
  assert.equal(codexUnreached('serverOverloaded'), true)
  assert.equal(codexUnreached({ responseTooManyFailedAttempts: { httpStatusCode: null } }), true)
  assert.equal(codexUnreached({ httpConnectionFailed: { httpStatusCode: 503 } }), true)
  assert.equal(codexUnreached({ httpConnectionFailed: { httpStatusCode: 403 } }), false)
  for (const info of ['usageLimitExceeded', 'unauthorized', 'other', undefined, null]) assert.equal(codexUnreached(info), false, String(info))
})

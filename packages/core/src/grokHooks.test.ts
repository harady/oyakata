import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOwnGrokHookFile } from './grokHooks.ts'

test('only the files the app once placed in Grok’s hooks folder are its own', () => {
  for (const name of ['oyakata-status.json', 'oyakata-status-relay.cmd', 'oyakata-status-relay.sh', 'oyakata-endpoint-a1b2c3d4.txt', 'oyakata-endpoint-x_y.txt']) {
    assert.equal(isOwnGrokHookFile(name), true, name)
  }
  // The user's own hooks, and anything else, are not.
  for (const name of ['my-hooks.json', 'oyakata-status.json.bak', 'oyakata-endpoint.json', 'status.json', 'relay.cmd']) {
    assert.equal(isOwnGrokHookFile(name), false, name)
  }
})

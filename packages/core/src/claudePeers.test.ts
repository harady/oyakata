import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseClaudePeer, peerNameFor } from './index.ts'

test('a Claude Code session file gives the conversation and the name messages use', () => {
  const file = JSON.stringify({ pid: 4242, sessionId: 'c0ffee', cwd: '/work/app', name: 'app-f4', nameSource: 'derived', updatedAt: 1700 })
  assert.deepEqual(parseClaudePeer(file), { sessionId: 'c0ffee', name: 'app-f4', updatedAt: 1700 })
  assert.equal(parseClaudePeer('not json'), null)
  assert.equal(parseClaudePeer(JSON.stringify({ sessionId: 'c0ffee' })), null)
  assert.equal(parseClaudePeer(JSON.stringify({ name: 'app-f4' })), null)
})

test('the most recently updated file for a conversation names it', () => {
  const peers = [
    { sessionId: 'a', name: 'app-old', updatedAt: 1 },
    { sessionId: 'a', name: 'app-new', updatedAt: 5 },
    { sessionId: 'b', name: 'docs-ca', updatedAt: 9 },
  ]
  assert.equal(peerNameFor(peers, 'a'), 'app-new')
  assert.equal(peerNameFor(peers, 'b'), 'docs-ca')
  assert.equal(peerNameFor(peers, 'z'), null)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChosenNames, chosenNames, createInitialState, parseClaudePeer, peerNameFor, type AppState } from './index.ts'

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

const file = (o: Record<string, unknown>) => JSON.stringify({ sessionId: 'a', updatedAt: 10, ...o })

test('chosenNames keeps only names given with /rename, from the newest file', () => {
  assert.deepEqual(chosenNames([file({ name: 'Login fix', nameSource: 'user', nameSince: 7 })]), [{ sessionId: 'a', name: 'Login fix', since: 7 }])
  assert.deepEqual(chosenNames([file({ name: 'api-3c', nameSource: 'derived', nameSince: 7 })]), [])
  assert.deepEqual(chosenNames([file({ name: 'api-3c' })]), [])
  // A conversation resumed later starts with the folder name again; the older chosen name is not current.
  const resumed = [
    file({ name: 'Login fix', nameSource: 'user', nameSince: 7, updatedAt: 5 }),
    file({ name: 'api-3c', nameSource: 'derived', updatedAt: 20 }),
  ]
  assert.deepEqual(chosenNames(resumed), [])
  assert.deepEqual(chosenNames(['not json', file({ name: 'Docs', nameSource: 'user', nameSince: 3 })]).map((n) => n.name), ['Docs'])
})

test('applyChosenNames shows the later of /rename and the oyakata command', () => {
  const state: AppState = {
    ...createInitialState(),
    sessions: [
      { id: 's1', vendor: 'claude', cwd: '/w', title: 'Claude Code - w', createdAt: 1, vendorSessionId: 'a' },
      { id: 's2', vendor: 'claude', cwd: '/w', title: 'Named by command', titleSince: 50, createdAt: 1, vendorSessionId: 'b' },
      { id: 's3', vendor: 'codex', cwd: '/w', title: 'Codex - w', createdAt: 1, vendorSessionId: 'a' },
    ],
  }
  const next = applyChosenNames(state, [
    { sessionId: 'a', name: 'Login fix', since: 40 },
    { sessionId: 'b', name: 'Older rename', since: 30 },
  ])
  assert.deepEqual(next.sessions.map((s) => s.title), ['Login fix', 'Named by command', 'Codex - w'])
  assert.equal(next.sessions[0]!.titleSince, 40)
  assert.equal(applyChosenNames(next, [{ sessionId: 'a', name: 'Login fix', since: 40 }]), next)
  assert.equal(applyChosenNames(next, [{ sessionId: 'b', name: 'Newer rename', since: 60 }]).sessions[1]!.title, 'Newer rename')
})

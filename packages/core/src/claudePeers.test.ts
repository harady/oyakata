import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyChosenNames,
  chosenNames,
  claudeNames,
  createInitialState,
  namesToSendToAgent,
  parseClaudePeer,
  parseState,
  peerNameFor,
  renameCommand,
  renameSession,
  type AppState,
} from './index.ts'

test('a name given in the app is sent to Claude Code until its own name agrees', () => {
  const state: AppState = {
    ...createInitialState(),
    sessions: [
      { id: 'a', vendor: 'claude', cwd: '/w', title: 'Login fix', titleSince: 5, createdAt: 1, vendorSessionId: 'c1' },
      { id: 'b', vendor: 'claude', cwd: '/w', title: 'Docs', titleSince: 5, createdAt: 1, vendorSessionId: 'c2' },
      { id: 'c', vendor: 'claude', cwd: '/w', title: 'Claude Code - w', createdAt: 1, vendorSessionId: 'c3' },
      { id: 'd', vendor: 'codex', cwd: '/w', title: 'Named', titleSince: 5, createdAt: 1, vendorSessionId: 'x1' },
      // Not started yet: no conversation to tell.
      { id: 'e', vendor: 'claude', cwd: '/w', title: 'Later', titleSince: 5, createdAt: 1 },
    ],
  }
  const current = [
    { sessionId: 'c1', name: 'w-f4' },
    { sessionId: 'c2', name: 'Docs' },
    { sessionId: 'c3', name: 'w-9a' },
    { sessionId: 'x1', name: 'w-11' },
  ]
  assert.deepEqual(namesToSendToAgent(state, current), [{ sessionId: 'a', name: 'Login fix' }])
  // Claude Code reports the name back after /rename: nothing is left to send.
  const agreed = applyChosenNames(state, [{ sessionId: 'c1', name: 'Login fix', since: 9 }])
  assert.deepEqual(namesToSendToAgent(agreed, [...current.slice(1), { sessionId: 'c1', name: 'Login fix' }]), [])
  assert.equal(agreed.sessions[0]!.title, 'Login fix')
  // A conversation without a file (it has ended) is not sent to.
  assert.deepEqual(namesToSendToAgent(state, current.slice(1)), [])
  assert.equal(renameCommand('Login fix'), '/rename Login fix')
})

test('after a restart the name is sent again, though it was given with /rename before', () => {
  // The tab's name came from /rename last run; the resumed conversation is back to a made-up name.
  const state: AppState = {
    ...createInitialState(),
    sessions: [{ id: 'a', vendor: 'claude', cwd: '/w', title: 'Lead', titleSince: 5, chosenName: 'Lead', createdAt: 1, vendorSessionId: 'c1' }],
  }
  const files = [
    JSON.stringify({ pid: 1, sessionId: 'c1', name: 'Lead', nameSource: 'user', nameSince: 5, updatedAt: 100 }),
    JSON.stringify({ pid: 2, sessionId: 'c1', name: 'w-ff', nameSource: 'derived', updatedAt: 200 }),
  ]
  const names = claudeNames(files)
  assert.deepEqual(names.current, [{ sessionId: 'c1', name: 'w-ff' }])
  assert.deepEqual(names.chosen, [])
  assert.deepEqual(namesToSendToAgent(applyChosenNames(state, names.chosen), names.current), [{ sessionId: 'a', name: 'Lead' }])
})

test("each conversation's name now comes from its own files, never another's in the same folder", () => {
  const files = [
    JSON.stringify({ pid: 1, sessionId: 'c1', cwd: '/w', name: 'w-aa', nameSource: 'derived', updatedAt: 300 }),
    JSON.stringify({ pid: 2, sessionId: 'c2', cwd: '/w', name: 'Docs', nameSource: 'user', nameSince: 4, updatedAt: 400 }),
    JSON.stringify({ pid: 3, sessionId: 'c1', cwd: '/w', name: 'old', nameSource: 'user', nameSince: 2, updatedAt: 100 }),
  ]
  const { current } = claudeNames(files)
  assert.deepEqual(
    current.sort((x, y) => x.sessionId.localeCompare(y.sessionId)),
    [
      { sessionId: 'c1', name: 'w-aa' },
      { sessionId: 'c2', name: 'Docs' },
    ],
  )
})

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

test('a /rename name stamped again on resume does not undo a later rename in the app', () => {
  const state: AppState = {
    ...createInitialState(),
    sessions: [{ id: 's1', vendor: 'claude', cwd: '/w', title: 'Claude Code - w', createdAt: 1, vendorSessionId: 'a' }],
  }
  // /rename A, then `oyakata session rename B`, then the conversation is resumed and A comes with a new time.
  const a = applyChosenNames(state, [{ sessionId: 'a', name: 'A', since: 10 }])
  const b = renameSession(a, 's1', 'B', 20)
  const resumed = applyChosenNames(b, [{ sessionId: 'a', name: 'A', since: 30 }])
  assert.equal(resumed.sessions[0]!.title, 'B')
  // After a restart too: what was seen is kept with the state.
  const reloaded = parseState(JSON.parse(JSON.stringify(b)))!
  assert.equal(applyChosenNames(reloaded, [{ sessionId: 'a', name: 'A', since: 30 }]).sessions[0]!.title, 'B')
  // A new /rename still wins.
  assert.equal(applyChosenNames(b, [{ sessionId: 'a', name: 'C', since: 40 }]).sessions[0]!.title, 'C')
})

test('names from /rename are cleaned like every other name', () => {
  const names = chosenNames([file({ name: 'a\nb\u0007' + 'x'.repeat(300), nameSource: 'user', nameSince: 3 })])
  assert.equal(names[0]!.name.startsWith('a b x'), true)
  assert.equal(names[0]!.name.length, 200)
  assert.deepEqual(chosenNames([file({ name: '\u0000', nameSource: 'user', nameSince: 3 })]), [])
})

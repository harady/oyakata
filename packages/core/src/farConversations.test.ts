import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAR_CONVERSATIONS_MAX, forgetFarConversation, isFarConversation, leavesFarConversation, parseFarConversations, pastConversationOn, withFarConversations } from './farConversations.ts'
import { pastConversationIn, pastHasRecord, resumePastConversation } from './history.ts'
import { createInitialState, parseState, removeSession, type AppState, type Session } from './index.ts'
import { putSessionBack, sessionBefore } from './sessionFlags.ts'
import { applyStatePatch, diffState } from './statePatch.ts'

const uuid = (n: number) => `5a1e0000-4444-4222-8333-${String(n).padStart(12, '0')}`
const far = (n: number, more: Partial<Session> = {}): Session => ({ id: `s_${n}`, vendor: 'claude', cwd: 'ssh://dev-box/work/app', title: `Task ${n}`, createdAt: n, lastActiveAt: 1000 + n, vendorSessionId: uuid(n), ...more })
const holding = (...sessions: Session[]): AppState => ({ ...createInitialState(), sessions })
const key = (n: number) => `far:claude:${uuid(n)}`

test('a session on another machine leaves its conversation for the history when it is removed', () => {
  const state = removeSession(holding(far(1)), 's_1')
  assert.deepEqual(state.sessions, [])
  assert.deepEqual(state.farConversations, [{ id: key(1), vendor: 'claude', conversation: uuid(1), cwd: 'ssh://dev-box/work/app', title: 'Task 1', createdAt: 1, updatedAt: 1001 }])
  const [listed] = withFarConversations([], state.farConversations)
  assert.equal(pastHasRecord(listed!), false)
  assert.equal(isFarConversation(listed!), true)
  assert.equal(pastConversationIn(listed!, ['ssh://dev-box/work']), true)
  assert.equal(pastConversationIn(listed!, ['ssh://other-box/work', '/work']), false)
})

test('nothing is kept of the others: here, a shell, a draft, one with no ID, one cleared, one nothing was said in, one whose folder was deleted', () => {
  const others = [far(1, { cwd: '/work/app' }), far(1, { vendor: 'shell' }), far(1, { draft: true }), far(1, { vendorSessionId: undefined }), far(1, { clearedAt: 5 }), far(1, { lastActiveAt: undefined })]
  for (const session of others) {
    assert.equal(leavesFarConversation(session), false)
    assert.equal('farConversations' in removeSession(holding(session), 's_1'), false)
  }
  assert.equal('farConversations' in removeSession(holding(far(1)), 's_1', { folderGone: true }), false)
})

test('resumed, or put back, it is the session’s again; removed again, it is there once', () => {
  const before = holding(far(1), far(2))
  const was = sessionBefore(before, 's_1')!
  const removed = removeSession(before, 's_1')
  assert.equal('farConversations' in putSessionBack(removed, was), false)
  const c = withFarConversations([], removed.farConversations)[0]!
  const resumed = resumePastConversation(removed, c, 's_new')!
  assert.deepEqual([resumed.session.cwd, resumed.session.vendorSessionId, 'farConversations' in resumed.state], ['ssh://dev-box/work/app', uuid(1), false])
  assert.equal(removeSession(resumed.state, 's_new').farConversations?.length, 1)
})

test('one carried there keeps the file it is in there', () => {
  const carried = `/home/me/.claude/projects/-work-app/${uuid(1)}.jsonl`
  const removed = parseState(JSON.parse(JSON.stringify(removeSession(holding(far(1, { carried, chatOnly: true, view: 'chat' })), 's_1'))))!
  assert.equal(resumePastConversation(removed, withFarConversations([], removed.farConversations)[0]!, 's_new')!.session.carried, carried)
})

test('one its machine lists as well is there once, by the name and the file its session had', () => {
  const carried = `/home/me/.claude/projects/-work-app/${uuid(1)}.jsonl`
  const { farConversations } = removeSession(holding(far(1, { carried, chatOnly: true, view: 'chat' })), 's_1')
  const there = [1, 2].map((n) => pastConversationOn({ kind: 'ssh', name: 'dev-box' }, { vendor: 'claude', id: uuid(n), cwd: '/work/app', branch: 'main', title: `Asked ${n}`, createdAt: n, updatedAt: 2000 + n })!)
  const all = withFarConversations(there, farConversations)
  assert.deepEqual(all.map((c) => [c.file, c.title, c.branch, c.carried]), [[key(2), 'Asked 2', 'main', undefined], [key(1), 'Task 1', 'main', carried]])
})

test('what a machine lists is taken only when a session could have it', () => {
  const on = (raw: unknown, name = 'dev-box') => pastConversationOn({ kind: 'ssh', name }, raw)
  const good = { vendor: 'claude', id: uuid(1), cwd: 'C:\\Users\\me\\app', title: 'Asked', createdAt: 1, updatedAt: 2, parent: uuid(2) }
  assert.deepEqual(on(good), { vendor: 'claude', id: uuid(1), file: key(1), cwd: 'ssh://dev-box/C:/Users/me/app', title: 'Asked', firstPrompt: '', createdAt: 1, updatedAt: 2, parent: uuid(2) })
  for (const bad of [null, 'x', { ...good, id: '--help' }, { ...good, vendor: 'shell' }, { ...good, cwd: '' }, { ...good, cwd: '/work/../etc' }, { ...good, title: 5 }]) assert.equal(on(bad), null, JSON.stringify(bad))
  assert.equal(on({ ...good, branch: 'x'.repeat(5000), parent: '--help' })!.branch, undefined)
  assert.equal(on({ ...good, parent: '--help' })!.parent, undefined)
})

test('one can be taken off the list, and the newest are kept', () => {
  let state = holding()
  for (let n = 1; n <= FAR_CONVERSATIONS_MAX + 5; n++) state = removeSession({ ...state, sessions: [far(n)] }, `s_${n}`)
  assert.equal(state.farConversations?.length, FAR_CONVERSATIONS_MAX)
  assert.equal(state.farConversations?.some((c) => c.id === key(5)), false)
  assert.equal(forgetFarConversation(state, key(6)).farConversations?.length, FAR_CONVERSATIONS_MAX - 1)
  assert.equal(forgetFarConversation(state, key(5)), state)
})

test('a state without the list reads as before, and one with it reads back the same', () => {
  const plain = JSON.parse(JSON.stringify(holding(far(1)))) as AppState
  assert.equal('farConversations' in parseState(plain)!, false)
  const saved = JSON.parse(JSON.stringify(removeSession(plain, 's_1'))) as AppState
  assert.deepEqual(parseState(saved)!.farConversations, saved.farConversations)
})

test('damaged entries are left out', () => {
  const good = { id: 'x', vendor: 'claude', conversation: uuid(1), cwd: 'wsl://Ubuntu/work', title: 'Fine', createdAt: 5 }
  const bad = [null, 7, {}, { ...good, vendor: 'shell' }, { ...good, conversation: 'x; ls' }, { ...good, cwd: '/work' }, { ...good, cwd: 'ssh://-oProxyCommand=x/work' }, { ...good, title: 1 }, { ...good, createdAt: 'now' }]
  assert.deepEqual(parseFarConversations([...bad, good, good]), [{ ...good, id: key(1), updatedAt: 5 }])
  assert.deepEqual(parseFarConversations({ length: 1 }), [])
})

test('two windows each removing a session both leave theirs', () => {
  const base = holding(far(1), far(2))
  const one = diffState(base, removeSession(base, 's_1'))!
  const two = diffState(base, removeSession(base, 's_2'))!
  const both = applyStatePatch(applyStatePatch(base, one), two)
  assert.deepEqual(both.farConversations?.map((c) => c.id).sort(), [key(1), key(2)])
})

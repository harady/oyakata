import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addStartedSession, archiveSession, createInitialState, parseCliArgs, parseState, resumePastConversation, savedState, sessionArchiveRefusal, type AppState, type Session } from './index.ts'

const lead: Session = { id: 'lead', title: 'Lead', vendor: 'codex', createdAt: 1, cwd: '/project' }
const initial: AppState = { version: 2, sessions: [lead], workbenches: [], activeWorkbenchId: '' }
const { state, session: child } = addStartedSession(initial, lead.id, {
  id: 'worker', title: 'Worker', vendor: 'codex', cwd: '/project/topic', now: 2,
  worktree: { root: '/project', path: '/project/topic', branch: 'topic' },
})

test('only the session that started it can archive it, by ID even after a rename', () => {
  assert.equal(sessionArchiveRefusal(lead.id, child, 'waiting'), null)
  assert.match(sessionArchiveRefusal(child.id, child, 'waiting')!, /itself/)
  assert.match(sessionArchiveRefusal('another', child, 'exited')!, /did not start/)
  for (const target of [lead, { ...child, startedById: undefined }, { ...child, startedById: 'other', nestedUnder: lead.id }]) {
    assert.ok(sessionArchiveRefusal(lead.id, target, 'waiting'))
  }
  assert.equal(sessionArchiveRefusal(lead.id, { ...child, startedBy: 'Former name' }, 'waiting'), null)
  assert.ok(sessionArchiveRefusal(lead.id, { ...child, archived: true }, 'waiting'))
  assert.ok(sessionArchiveRefusal(lead.id, { ...child, draft: true }, 'waiting'))
})

test('the starter survives a restart even when its conversation ID changes', () => {
  const restored = parseState(savedState({ ...createInitialState(), sessions: [lead, child] }))!
  const starter = { ...restored.sessions[0]!, vendorSessionId: '12345678-1234-4321-abcd-123456789abc' }
  const worker = restored.sessions[1]!
  assert.equal(worker.startedById, lead.id)
  assert.equal(sessionArchiveRefusal(starter.id, worker, 'waiting'), null)
  assert.ok(sessionArchiveRefusal(starter.vendorSessionId, worker, 'waiting'))
})

test('working, background, pending and uncertain sessions stay put', () => {
  for (const status of ['working', 'background', 'running', 'quiet', 'not-started', undefined] as const) {
    assert.ok(sessionArchiveRefusal(lead.id, child, status), String(status))
  }
  assert.match(sessionArchiveRefusal(lead.id, child, 'needs-approval')!, /waiting for an answer/)
  assert.ok(sessionArchiveRefusal(lead.id, child, 'waiting', true))
  assert.ok(sessionArchiveRefusal(lead.id, { ...child, personPending: true }, 'waiting'))
})

test('an unopened conversation needs confirmation that this exact conversation stopped', () => {
  const saved: Session = { ...child, vendorSessionId: 'thread' }
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'not-started', false, 'thread'), 'new children start unread')
  delete saved.unread
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'not-started'))
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'not-started', false, 'another'))
  assert.ok(sessionArchiveRefusal(lead.id, child, 'not-started', false, 'thread'))
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'running', false, 'thread'))
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'waiting', false, 'thread'))
  const reported: Session = { ...saved, unread: true, unreadForAgent: true }
  assert.equal(sessionArchiveRefusal(lead.id, reported, 'not-started', false, 'thread'), null)
  assert.ok(sessionArchiveRefusal(lead.id, reported, 'not-started'))
  assert.ok(sessionArchiveRefusal(lead.id, reported, 'not-started', true, 'thread'))
  assert.ok(sessionArchiveRefusal(lead.id, { ...reported, personReply: true }, 'not-started', false, 'thread'))
  assert.ok(sessionArchiveRefusal(lead.id, { ...saved, unread: true, personReply: true }, 'not-started', false, 'thread'))
  assert.ok(sessionArchiveRefusal(lead.id, saved, 'not-started', true, 'thread'))
  assert.equal(sessionArchiveRefusal(lead.id, saved, 'not-started', false, 'thread'), null)
})

test('archive keeps a scheduled continuation after a usage limit', () => {
  const limitWait = { stoppedAt: 100, resetsAt: 500 }
  assert.match(sessionArchiveRefusal(lead.id, { ...child, limitWait }, 'waiting')!, /has work pending/)
})

test('an unread reply for a person keeps the session visible, but a reply for an agent does not', () => {
  assert.match(sessionArchiveRefusal(lead.id, { ...child, unread: true, personReply: true }, 'waiting')!, /has work pending/)
  assert.equal(sessionArchiveRefusal(lead.id, { ...child, unread: true, unreadForAgent: true }, 'waiting'), null)
})

test('archiving a finished session keeps its conversation and worktree for restore', () => {
  const finished = { ...child, vendorSessionId: '12345678-1234-4321-abcd-123456789abc' }
  assert.equal(sessionArchiveRefusal(lead.id, finished, 'exited'), null)
  const away = archiveSession({ ...state, sessions: [lead, finished] }, child.id)
  assert.equal(away.sessions[1]?.archived, true)
  const resumed = resumePastConversation(away, { vendor: 'codex', id: finished.vendorSessionId, title: child.title, cwd: child.cwd })!
  assert.equal(resumed.existing, true)
  const back = resumed.session
  assert.equal(back.id, child.id)
  assert.equal(back.archived, undefined)
  assert.equal(back.vendorSessionId, finished.vendorSessionId)
  assert.equal(back.startedById, lead.id)
  assert.deepEqual(back.worktree, child.worktree)
})

test('archive takes just one target and has no force or delete option', () => {
  for (const args of [['My worker'], ['--to', 'My worker']]) {
    assert.deepEqual(parseCliArgs(['session', 'archive', ...args]), { kind: 'session-archive', name: 'My worker' })
  }
  for (const args of [[], ['  '], ['--all'], ['a', 'b'], ['a', '--force'], ['--to', 'a', 'b'], ['--delete', 'a']]) {
    const reply = parseCliArgs(['session', 'archive', ...args])
    assert.ok('ok' in reply && !reply.ok, args.join(' '))
  }
})

// A Claude Code chat moved to another machine goes on from the file it was carried in, until it has a record of its own there.
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { claudeCarriedStart, claudeStreamArgs, claudeStreamPlan, createInitialState, forgetTrustOn, forkClaudeChat, isCarriedRecord, noteConversationSent, parseState, rewindConversation, setVendorSessionId, type Session } from './index.ts'

const ID = '0a0b0c0d-1111-4111-8111-000000000001'
const NEXT = '0a0b0c0d-1111-4111-8111-000000000002'
const AT = '0a0b0c0d-1111-4111-8111-000000000003'
const carried = '/home/me/.oyakata/sessions/s_1/attached-1/conversation.jsonl'
const moved: Session = { id: 's_1', vendor: 'claude', cwd: 'ssh://dev-box/home/me/app', title: 'Moved', createdAt: 1, chatOnly: true, vendorSessionId: ID, carried }
const state = { ...createInitialState(), sessions: [moved] }
const started = (session: Session) => {
  const { start } = claudeStreamPlan(session, NEXT)
  return claudeStreamArgs(claudeCarriedStart({ ...start, carried: start.carried! })).join(' ')
}

test('it starts in a copy of the file, under the ID it has', () => {
  assert.deepEqual(claudeStreamPlan(moved, NEXT).start, { resume: ID, carried })
  assert.match(started(moved), new RegExp(`--resume ${carried} --fork-session --session-id ${ID}$`))
})

test('taken back to before a message, or forked to a tab, it starts from the file too', () => {
  const back = rewindConversation(state, 's_1', AT).sessions[0]!
  assert.match(started(back), new RegExp(`--resume ${carried} --resume-session-at ${AT} --fork-session --session-id ${NEXT}$`))
  assert.equal(forkClaudeChat(state, 's_1', 'Fork', 's_2')?.session.carried, carried)
})

test('it is let go of with the conversation it is of', () => {
  assert.equal(setVendorSessionId(state, 's_1', ID).sessions[0]!.carried, carried)
  assert.equal(setVendorSessionId(state, 's_1', NEXT).sessions[0]!.carried, undefined)
  assert.equal(setVendorSessionId(state, 's_1', null).sessions[0]!.carried, undefined)
})

test('it is kept, on another machine and back on this one, and only a whole path', () => {
  const kept = (session: object) => parseState(JSON.parse(JSON.stringify({ ...state, sessions: [{ ...moved, ...session }] })))!.sessions[0]!.carried
  assert.equal(kept({}), carried)
  assert.equal(kept({ cwd: '/home/me/app' }), carried)
  assert.equal(kept({ carried: 'conversation.jsonl' }), undefined)
  assert.ok(isCarriedRecord('C:/Users/me/.oyakata/sessions/s_1/conversation.jsonl'))
  for (const path of ['--help.jsonl', '/etc/passwd', '/a\n.jsonl', 1]) assert.equal(isCarriedRecord(path), false)
})

test('where it came from is kept while it is on another machine, whole or not at all', () => {
  const from = { cwd: 'C:\\work\\app', commit: 'a'.repeat(40), branch: 'fix-login', tree: 'b'.repeat(40), worktree: { root: 'C:\\work', path: 'C:\\work\\app', branch: 'fix-login' } }
  const kept = (session: object) => parseState(JSON.parse(JSON.stringify({ ...state, sessions: [{ ...moved, movedFrom: from, ...session }] })))!.sessions[0]!.movedFrom
  assert.deepEqual(kept({}), from)
  assert.deepEqual(kept({ movedFrom: { cwd: from.cwd, commit: from.commit } }), { cwd: from.cwd, commit: from.commit })
  assert.equal(kept({ cwd: 'C:\\work\\app' }), undefined)
  const work = { name: 'Work', folder: 'C:\\Users\\me\\.claude-work' }
  assert.deepEqual(kept({ movedFrom: { ...from, account: work } }), { ...from, account: work })
  assert.deepEqual(kept({ movedFrom: { ...from, account: null } }), { ...from, account: null })
  assert.deepEqual(kept({ movedFrom: { ...from, account: { name: 'Work' } } }), from, 'one that is not usable is as one not known')
  // One wrong word could make a changed folder pass for an unchanged one.
  for (const wrong of [{ cwd: 'ssh://dev-box/app' }, { commit: 'main' }, { tree: '--all' }, { tree: 1 }, { branch: '' }]) assert.equal(kept({ movedFrom: { ...from, ...wrong } }), undefined, JSON.stringify(wrong))
})

test('a machine a conversation was sent to is remembered until another answers to its name', () => {
  const sent = noteConversationSent(state, 'ssh:dev-box')
  assert.deepEqual(sent.settings?.conversationMachines, ['ssh:dev-box'])
  assert.equal(noteConversationSent(sent, 'ssh:dev-box'), sent)
  assert.equal(forgetTrustOn(sent, 'ssh:other'), sent)
  assert.equal(forgetTrustOn(sent, 'ssh:dev-box').settings?.conversationMachines, undefined)
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(sent)))!.settings?.conversationMachines, ['ssh:dev-box'])
})

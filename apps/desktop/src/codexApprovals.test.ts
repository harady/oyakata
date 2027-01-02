import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalAnswer, ApprovalRequest } from '@oyakata/core'
import { answerApproval, dropApproval, holdStreamApproval, onApprovals, pendingApprovals, releaseSession, setChatsShown } from './main/approvals.ts'

test('background Codex approvals wait for individual decisions until the server withdraws them', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const shown: string[][] = []
  const replies: Array<[string, ApprovalAnswer | null]> = []
  onApprovals({ request: (request) => shown.push([request.id, ...(request.followingApprovals ?? []).map((r) => r.id)]), cleared: () => {} })
  const ask = (id: string) => {
    const request: ApprovalRequest = { id, sessionId: 'chat', viaStream: true, answerInTerminal: false, toolName: 'Shell', summary: id, detail: '', suggestions: [] }
    holdStreamApproval(request, (answer) => replies.push([id, answer]))
  }
  ask('first')
  ask('withdrawn')
  ask('last')
  setChatsShown([])
  releaseSession('chat', { hooksOnly: true })
  mock.timers.tick(37 * 60_000)
  assert.deepEqual(replies, [])
  assert.deepEqual(shown.at(-1), ['first', 'withdrawn', 'last'])
  assert.deepEqual(pendingApprovals().map((r) => r.id), ['first'])
  assert.equal(answerApproval('last', { behavior: 'allow' }), false)
  dropApproval('withdrawn')
  assert.deepEqual(shown.at(-1), ['first', 'last'])
  assert.equal(answerApproval('first', { behavior: 'deny' }), true)
  assert.deepEqual(shown.at(-1), ['last'])
  assert.equal(answerApproval('last', { behavior: 'allow' }), true)
  assert.deepEqual(replies, [['first', { behavior: 'deny' }], ['last', { behavior: 'allow' }]])
  assert.deepEqual(pendingApprovals(), [])
})

test('a review stops at a question and never includes another chat or later arrivals', () => {
  const answered: string[] = []
  onApprovals({ request: () => {}, cleared: () => {} })
  const ask = (id: string, sessionId = 'review', question = false) => {
    const request: ApprovalRequest = {
      id, sessionId, viaStream: true, answerInTerminal: false, toolName: question ? 'Question' : 'Shell',
      summary: id, detail: id, suggestions: [], ...(question ? { questions: [] } : {}),
    }
    holdStreamApproval(request, () => answered.push(id))
  }
  ask('a')
  ask('other', 'another chat')
  ask('b')
  const first = pendingApprovals().find((r) => r.id === 'a')!
  const reviewed = [first, ...(first.followingApprovals ?? [])]
  ask('c')
  ask('question', 'review', true)
  ask('d')
  assert.deepEqual(reviewed.map((r) => r.id), ['a', 'b'])
  assert.deepEqual(pendingApprovals()[0]?.followingApprovals?.map((r) => r.id), ['b', 'c'])
  for (const item of reviewed) assert.equal(answerApproval(item.id, { behavior: 'allow' }), true)
  assert.deepEqual(answered, ['a', 'b'])
  assert.deepEqual(pendingApprovals().map((r) => [r.id, r.followingApprovals]), [['other', undefined], ['c', undefined]])
  releaseSession('another chat')
  releaseSession('review')
})

test('a command keeps the folder it runs in only where that is not the session\'s folder', () => {
  onApprovals({ request: () => {}, cleared: () => {}, folder: () => 'C:\\work\\app' })
  const ask = (id: string, runsIn: string) => {
    holdStreamApproval({ id, sessionId: 'where', viaStream: true, answerInTerminal: false, toolName: 'Shell', summary: 'pnpm build', detail: 'pnpm build', suggestions: [], runsIn }, () => {})
    const card = pendingApprovals().find((r) => r.id === id)!
    dropApproval(id)
    return card.runsIn
  }
  assert.equal(ask('same', 'C:\\work\\app'), undefined)
  assert.equal(ask('written otherwise', 'c:/Work/App/'), undefined)
  assert.equal(ask('elsewhere', 'C:\\work\\api'), 'C:\\work\\api')
  assert.equal(ask('inside', 'C:\\work\\app\\packages'), 'C:\\work\\app\\packages')
  // A path that is not whole is a folder not known, and stays as it was given.
  onApprovals({ request: () => {}, cleared: () => {}, folder: () => 'C:/' })
  assert.equal(ask('the top', 'c:\\'), undefined)
  for (const given of ['c:', 'C:app', 'app', '.', '..', '~', '\\work']) {
    assert.equal(ask(given, given), given)
    onApprovals({ request: () => {}, cleared: () => {}, folder: () => given })
    assert.equal(ask(`${given} twice`, given), given)
    onApprovals({ request: () => {}, cleared: () => {}, folder: () => 'C:/' })
  }
  onApprovals({ request: () => {}, cleared: () => {}, folder: () => 'ssh://box/home/me/app' })
  assert.equal(ask('on another machine', '/home/me/app'), undefined)
  onApprovals({ request: () => {}, cleared: () => {} })
  assert.equal(ask('folder not known', 'C:\\work\\app'), 'C:\\work\\app')
  releaseSession('where')
})

test('a plan and a Yes that lasts beyond this one time are answered on their own, never in a list of requests', () => {
  onApprovals({ request: () => {}, cleared: () => {} })
  const ask = (id: string, more: Partial<ApprovalRequest> = {}) => holdStreamApproval({ id, sessionId: 'own', viaStream: true, answerInTerminal: false, toolName: 'Shell', summary: id, detail: id, suggestions: [], ...more }, () => {})
  const following = (id: string) => pendingApprovals().find((r) => r.id === id)?.followingApprovals?.map((r) => r.id)
  ask('plan', { planText: 'Do it' })
  ask('a')
  assert.equal(following('plan'), undefined)
  dropApproval('plan')
  ask('lasting', { yesLabel: 'Yes, and use auto mode' })
  ask('b')
  assert.deepEqual(following('a'), undefined)
  ask('plan two', { planText: 'Then this' })
  ask('c')
  releaseSession('own')
  ask('d')
  ask('e')
  ask('lasting two', { yesLabel: 'Always' })
  ask('f')
  assert.deepEqual(following('d'), ['e'])
  releaseSession('own')
})

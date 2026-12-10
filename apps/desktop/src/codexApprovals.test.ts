import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalAnswer, ApprovalRequest } from '@oyakata/core'
import { HOLD_MS, answerApproval, dropApproval, holdStreamApproval, onApprovals, pendingApprovals, releaseSession, setChatsShown } from './main/approvals.ts'

test('background Codex approvals wait for individual decisions until the server withdraws them', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const shown: string[] = []
  const replies: Array<[string, ApprovalAnswer | null]> = []
  onApprovals({ request: (request) => shown.push(request.id), cleared: () => {} })
  const ask = (id: string) => {
    const request: ApprovalRequest = { id, sessionId: 'chat', viaStream: true, answerInTerminal: false, toolName: 'Shell', summary: id, detail: '', suggestions: [] }
    holdStreamApproval(request, (answer) => replies.push([id, answer]), { untilAnswered: true })
  }
  ask('first')
  ask('withdrawn')
  ask('last')
  setChatsShown([])
  releaseSession('chat', { hooksOnly: true })
  mock.timers.tick(2 * HOLD_MS)
  assert.deepEqual(replies, [])
  assert.deepEqual(shown, ['first'])
  assert.deepEqual(pendingApprovals().map((r) => r.id), ['first'])
  assert.equal(answerApproval('last', { behavior: 'allow' }), false)
  dropApproval('withdrawn')
  assert.equal(answerApproval('first', { behavior: 'deny' }), true)
  assert.deepEqual(shown, ['first', 'last'])
  assert.equal(answerApproval('last', { behavior: 'allow' }), true)
  assert.deepEqual(replies, [['first', { behavior: 'deny' }], ['last', { behavior: 'allow' }]])
  assert.deepEqual(pendingApprovals(), [])
})

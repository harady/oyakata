import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pane, parseState, shellBeside, type AppState } from './index.ts'

const work = { name: 'Work', folder: '/home/me/.codex-work' }
const state = {
  version: 2,
  sessions: [{ id: 'page', vendor: 'codex', cwd: '/w/web', title: 'New session', createdAt: 1, account: work }],
  workbenches: [{ id: 'wb', name: 'Main', layout: pane('page') }],
  activeWorkbenchId: 'wb',
} as unknown as AppState

test("a shell opened for an agent keeps that agent's account, also as saved and read again", () => {
  const made = shellBeside(state, 'page', { id: 'sh', asTab: true, ofAgent: true })!
  assert.deepEqual(made.session.agentAccount, { vendor: 'codex', account: work })
  const read = parseState(JSON.parse(JSON.stringify(made.state)), { drafts: true })!
  assert.deepEqual(read.sessions.find((s) => s.id === 'sh')?.agentAccount, { vendor: 'codex', account: work })
})

test('a shell of its own has no account', () => {
  assert.equal(shellBeside(state, 'page', { id: 'sh', asTab: true })!.session.agentAccount, undefined)
})

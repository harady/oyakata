import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeStreamPlan, continuesConversation, createInitialState, markCleared, parseState, planLaunch, setVendorSessionId, undoClear, type AppState, type Session } from './index.ts'

const OLD = '11111111-2222-4333-8444-555555555555'
const NEW = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const session = (extra: Partial<Session> = {}): Session => ({ id: 's', vendor: 'claude', cwd: '/w', title: 'Work', createdAt: 1, vendorSessionId: OLD, ...extra })
const stateOf = (s: Session): AppState => ({ ...createInitialState(), sessions: [s] })

test('a cleared conversation is not resumed, and undone it is', () => {
  const cleared = markCleared(stateOf(session()), 's', 5).sessions[0]!
  assert.deepEqual([cleared.clearedAt, cleared.vendorSessionId], [5, OLD])
  assert.deepEqual(planLaunch(cleared, NEW), { command: 'claude', resumed: false })
  assert.deepEqual(claudeStreamPlan({ ...cleared, chatOnly: true }, NEW), { start: {}, resumed: false })
  assert.equal(continuesConversation(cleared), false)
  const back = undoClear(stateOf(cleared), 's').sessions[0]!
  assert.deepEqual(back, session())
  assert.equal(planLaunch(back, NEW).command, `claude --resume ${OLD}`)
})

test('the next message, or going back with /resume, ends the cleared state', () => {
  const cleared = markCleared(stateOf(session()), 's', 5)
  const moved = setVendorSessionId(cleared, 's', NEW).sessions[0]!
  assert.deepEqual([moved.clearedAt, moved.vendorSessionId, moved.earlierVendorSessionIds], [undefined, NEW, [OLD]])
  assert.equal(setVendorSessionId(cleared, 's', OLD).sessions[0]!.clearedAt, undefined)
})

test('only a Claude Code session with a conversation is marked, once', () => {
  for (const s of [session({ vendor: 'codex' }), session({ vendorSessionId: undefined }), session({ clearedAt: 3 })]) {
    const state = stateOf(s)
    assert.equal(markCleared(state, 's', 5), state)
  }
  const state = stateOf(session())
  assert.equal(undoClear(state, 's'), state)
})

test('it is kept in the saved state, when it makes sense', () => {
  const kept = (s: Session) => parseState(JSON.parse(JSON.stringify(stateOf(s))))!.sessions[0]!.clearedAt
  assert.equal(kept(session({ clearedAt: 5 })), 5)
  assert.equal(kept(session({ clearedAt: 5, vendorSessionId: undefined })), undefined)
  assert.equal(kept(session({ clearedAt: 'x' as unknown as number })), undefined)
})

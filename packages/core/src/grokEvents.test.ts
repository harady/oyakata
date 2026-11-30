import { test } from 'node:test'
import assert from 'node:assert/strict'
import { grokEventHook } from './grokEvents.ts'
import { nextStatus, nextStatusState, type StatusState } from './status.ts'

test('the lines of Grok Build’s record of a conversation say its status, as its hooks did', () => {
  // Lines as Grok Build 1.0.92 writes them (their other fields left out).
  const lines = [
    '{"ts":1,"type":"mcp_config_resolved","servers":[]}',
    '{"ts":2,"type":"turn_started","session_id":"01a2","turn_number":0,"model_id":"grok-4.7"}',
    '{"ts":3,"type":"phase_changed","phase":"waiting_for_model"}',
    '{"ts":4,"type":"phase_changed","phase":"permission_prompt"}',
    '{"ts":5,"type":"phase_changed","phase":"tool_execution"}',
    '{"ts":6,"type":"first_token"}',
    '{"ts":7,"type":"phase_changed","phase":"streaming_text"}',
    '{"ts":8,"type":"turn_ended","outcome":"completed"}',
  ]
  let state: StatusState = { status: 'running' }
  const seen: string[] = []
  for (const line of lines) {
    const hook = grokEventHook(line)
    if (!hook) continue
    state = nextStatusState(state, { kind: 'hook', hook })
    seen.push(state.status)
  }
  assert.deepEqual(seen, ['working', 'working', 'needs-approval', 'working', 'working', 'waiting'])
})

test('a turn that did not complete ends too, and a line that cannot be read says nothing', () => {
  assert.deepEqual(grokEventHook('{"type":"turn_ended","outcome":"cancelled"}'), { name: 'StopCancelled' })
  assert.deepEqual(grokEventHook('{"type":"turn_ended","outcome":"error"}'), { name: 'StopFailure' })
  // Either way it is done, from working or from asking.
  for (const name of ['StopCancelled', 'StopFailure']) {
    assert.equal(nextStatus('working', { kind: 'hook', hook: { name } }), 'waiting')
    assert.equal(nextStatus('needs-approval', { kind: 'hook', hook: { name } }), 'waiting')
  }
  assert.equal(grokEventHook('{"type":"first_token"}'), null)
  assert.equal(grokEventHook('{"type":"turn_st'), null)
  assert.equal(grokEventHook(''), null)
})

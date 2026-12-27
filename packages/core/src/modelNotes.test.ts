import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseClaudeStreamLine } from './claudeStream.ts'
import { createInitialState, parseState, type AppState, type Session } from './index.ts'
import { noteModelFlagged } from './modelNotes.ts'

const line = (o: object) => parseClaudeStreamLine(JSON.stringify(o))
const flagged = { type: 'system', subtype: 'model_refusal_fallback', original_model: 'claude-opus-5-6', fallback_model: 'claude-opus-4-8', direction: 'retry' }

test('a switch for a flagged request is read, but not one that moved a subagent alone', () => {
  assert.deepEqual(line({ ...flagged, scope: 'session' }), [{ kind: 'model-switched', from: 'claude-opus-5-6', to: 'claude-opus-4-8' }])
  assert.deepEqual(line(flagged), [{ kind: 'model-switched', from: 'claude-opus-5-6', to: 'claude-opus-4-8' }])
  assert.deepEqual(line({ ...flagged, scope: 'local' }), [])
  assert.deepEqual(line({ type: 'system', subtype: 'model_refusal_no_fallback', original_model: 'claude-opus-5' }), [{ kind: 'model-unanswered', from: 'claude-opus-5' }])
})

test('a message of Claude Code’s own saying why a request failed is noticed', () => {
  const message = { model: '<synthetic>', content: [{ type: 'text', text: 'API Error: refused' }] }
  assert.deepEqual(line({ type: 'assistant', message, error: 'unknown' }), [{ kind: 'own-words' }])
  assert.deepEqual(line({ type: 'assistant', message }), [])
})

test('the note stays with its session over a save and load, and only that session changes model', () => {
  const start = parseState({ ...createInitialState(), sessions: ['a', 'b'].map((id) => ({ id, vendor: 'claude', title: id, cwd: 'C:/work', createdAt: 1, vendorSessionId: '11111111-1111-4111-8111-111111111111' })) } as unknown as AppState)!
  const [a, b] = parseState(JSON.parse(JSON.stringify(noteModelFlagged(start, 'a', 'claude-opus-5-6', 'claude-opus-4-8', 5))))!.sessions as [Session, Session]
  assert.equal(a.launch?.model, 'claude-opus-4-8')
  assert.deepEqual(a.modelNotes, [{ at: 5, conversation: '11111111-1111-4111-8111-111111111111', from: 'claude-opus-5-6', to: 'claude-opus-4-8' }])
  assert.equal(b.launch, undefined)
  assert.equal(b.modelNotes, undefined)
})

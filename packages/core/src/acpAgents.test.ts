import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acpOwnDefaults } from './acpAgents.ts'
import { acpSelectOptions } from './acp.ts'
import { splitAgyModel } from './launch.ts'

// The agent's own default is in the model's name: acpSelectOptions leaves its separate thought level out.
const listed = acpSelectOptions([
  { type: 'select', id: 'model', name: 'Model', currentValue: 'gemini-4-neon-high', options: [{ value: 'gemini-4-neon-high', name: 'Gemini Neon (High)' }] },
  { type: 'select', id: 'thought_level', name: 'Thought level', currentValue: 'medium', options: [{ value: 'medium', name: 'Medium' }] },
])

test('splitAgyModel takes the effort off the end of the name', () => {
  assert.deepEqual(splitAgyModel('gemini-4-neon-high'), { id: 'gemini-4-neon', effort: 'high' })
  assert.deepEqual(splitAgyModel('gemini-4-helium'), { id: 'gemini-4-helium' })
})

test('a new chat with nothing chosen tells the model and effort the agent runs', () => {
  assert.deepEqual(acpOwnDefaults('antigravity', listed), { model: 'gemini-4-neon', efforts: { '*': 'high' } })
})

test('a value chosen for the chat is not the agent default', () => {
  // The model chosen: its name says nothing of what the agent would run.
  assert.equal(acpOwnDefaults('antigravity', listed, [{ configId: 'model', value: 'gemini-4-helium' }]), undefined)
  // Only the effort chosen: the model stays the agent's own.
  assert.deepEqual(acpOwnDefaults('antigravity', listed, [{ configId: 'thought_level', value: 'low' }]), { model: 'gemini-4-neon' })
})

test('an agent that takes its model as a flag has no default to learn this way', () => {
  assert.equal(acpOwnDefaults('grok', listed), undefined)
})

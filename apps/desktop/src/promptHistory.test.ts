import assert from 'node:assert/strict'
import test from 'node:test'
import { walkPrompts, type PromptWalk } from './renderer/src/promptHistory.ts'

/** The box after each key, from an empty one. */
function press(prompts: string[], keys: ('up' | 'down' | { type: string })[]): string[] {
  let walk: PromptWalk | null = null
  let value = ''
  return keys.map((key) => {
    if (typeof key === 'object') return (value = key.type)
    const got = walkPrompts(walk, () => prompts, 's', value, key === 'up' ? -1 : 1)
    walk = got?.walk ?? null
    if (got) value = got.text
    return value
  })
}

test('↑ goes back one prompt at a time and stays at the oldest, ↓ comes forward to the empty box', () => {
  assert.deepEqual(press(['one', 'two', 'two', 'three'], ['up', 'up', 'up', 'up', 'down', 'down', 'down', 'down']), ['three', 'two', 'one', 'one', 'two', 'three', '', ''])
})

test('words being typed, or a recalled prompt changed, are not written over', () => {
  assert.deepEqual(press(['one', 'two'], [{ type: 'draft' }, 'up', 'down']), ['draft', 'draft', 'draft'])
  assert.deepEqual(press(['one', 'two'], ['up', { type: 'two, changed' }, 'up', 'down']), ['two', 'two, changed', 'two, changed', 'two, changed'])
})

test('a prompt with Windows line ends is walked as the box holds it', () => {
  assert.deepEqual(press(['one', 'a\r\nb'], ['up', 'up']), ['a\nb', 'one'])
})

test('a walk begun in another chat does not go on in this one', () => {
  const walk = { sessionId: 'other', list: ['theirs', 'mine'], at: 1 }
  assert.equal(walkPrompts(walk, () => ['x'], 's', 'mine', -1), null)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem } from '@oyakata/core'
import { latestTurnPrompt, promptAtRest, workingTurnStart } from './renderer/src/workingTurnStart.ts'

const previous: ChatItem[] = [
  { kind: 'user', id: 'one', text: 'First question', images: [], at: 5000 },
  { kind: 'text', id: 'answer', text: 'Done' },
]

test('work starting before the next prompt is recorded does not count the previous turn', () => {
  const prior = latestTurnPrompt(previous)?.id
  const shownAt = 60_000
  assert.equal(workingTurnStart(previous, prior, shownAt), shownAt)
  const next: ChatItem = { kind: 'user', id: 'two', text: 'Next question', images: [], at: 62_000 }
  assert.equal(workingTurnStart([...previous, next], prior, shownAt), shownAt)
})

test('opening a running turn keeps its recorded start, including a turn started by a notice', () => {
  assert.equal(workingTurnStart([], undefined, 60_000), 60_000)
  assert.equal(workingTurnStart(previous, undefined, 60_000), 5000)
  const notice: ChatItem = { kind: 'notice', id: 'task', text: 'A scheduled task ran', startsTurn: true, at: 45_000 }
  const items = [...previous, notice]
  assert.equal(workingTurnStart(items, 'one', 60_000), 45_000)
  assert.equal(workingTurnStart(items, 'task', 60_000), 60_000)
})

test('reconnecting to work in progress does not label a loaded prompt as a finished turn', () => {
  let prior: string | undefined
  for (const status of ['not-started', 'running', 'working'] as const) {
    prior = promptAtRest(previous, status, prior)
  }
  assert.equal(workingTurnStart(previous, prior, 305_000), 5000)
  for (const status of ['waiting', 'quiet', 'background'] as const) {
    const finished = promptAtRest(previous, status)
    assert.equal(finished, 'one')
    assert.equal(promptAtRest([], 'exited', finished), finished)
    assert.equal(promptAtRest([], 'running', finished), finished)
  }
})

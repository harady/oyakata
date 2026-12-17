import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorLine } from './renderer/src/pageProblems.ts'

const frame = '    at draw (file:///app/assets/chat.js:3:4)'

test('a line says where an error was thrown, and none of its words', () => {
  const error = new Error('secret words')
  error.stack = `Error: secret words\n${frame}`
  assert.equal(errorLine('A pane', error), 'A pane: Error; at chat.js:3:4')
})

test('a message that looks like a stack leaves no file name in the line', () => {
  const error = new Error('first\n    at plan.js:1:2')
  error.stack = `Error: ${error.message}\n${frame}`
  assert.equal(errorLine('A pane', error), 'A pane: Error; at chat.js:3:4')
})

test('no place is written when the message changed after the stack was made', () => {
  const error = new Error('new words')
  error.stack = `Error: at plan.js:1:2\n${frame}`
  assert.equal(errorLine('A pane', error), 'A pane: Error')
})

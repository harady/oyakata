import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownMessage, railMarks } from './shared/messageRail.ts'

test('a message the person wrote is kept in one line', () => {
  assert.equal(ownMessage('Fix the\n\nsettings page'), 'Fix the settings page')
  assert.equal(ownMessage('x'.repeat(500))!.length, 160)
})

test('what another session or the app sent is not theirs', () => {
  assert.equal(ownMessage('[Oyakata: a message from the session "docs" (Claude), another agent, not the person you work for.]\nhi'), null)
  assert.equal(ownMessage('/rename docs review'), null)
})

test('all messages get a mark while they fit, else some from the first to the last with the one read', () => {
  assert.deepEqual(railMarks(4, 30, 1), [0, 1, 2, 3])
  const marks = railMarks(500, 40, 137)
  assert.equal(marks.length, 30)
  assert.equal(marks[0], 0)
  assert.equal(marks.at(-1), 499)
  assert.ok(marks.includes(137))
  assert.deepEqual(marks, [...marks].sort((a, b) => a - b))
  assert.equal(new Set(marks).size, marks.length)
  assert.equal(railMarks(500, 3, 0).length, 3)
})

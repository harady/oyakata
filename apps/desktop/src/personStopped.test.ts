import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notePersonKeys, notePersonStopped, notePersonWrote, personStopped } from './main/personStopped.ts'

test('a stop the person made holds until they next write to the agent', () => {
  notePersonStopped('chat')
  assert.equal(personStopped('chat'), true)
  notePersonWrote('chat')
  assert.equal(personStopped('chat'), false)
  // In a terminal: Esc alone or Ctrl+C stops; arrow keys and typing do not end it, Enter does.
  notePersonKeys('term', '\x1b')
  assert.equal(personStopped('term'), true)
  notePersonKeys('term', '\x1b[A')
  notePersonKeys('term', 'fix it')
  assert.equal(personStopped('term'), true)
  notePersonKeys('term', '\r')
  assert.equal(personStopped('term'), false)
  notePersonKeys('term', '\x03')
  assert.equal(personStopped('term'), true)
})

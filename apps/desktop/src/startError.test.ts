import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notFoundThere, programNotThere } from './shared/startError.ts'

test('a start that found no program there names it and the machine', () => {
  assert.deepEqual(programNotThere(notFoundThere('my tool', 'me@dev-box.example')), { command: 'my tool', machine: 'me@dev-box.example' })
  assert.equal(programNotThere('my-tool was not found'), null)
  assert.equal(programNotThere('The folder is not there: /work'), null)
})

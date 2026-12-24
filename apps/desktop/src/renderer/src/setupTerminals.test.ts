import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doneSetups, noteSetup, settleSetup, setupOf } from './setupTerminals.ts'

const page = { id: 'p', vendor: 'codex' as const, cwd: '/w/web' }

test('a step has worked when the page finds its agent far enough along', () => {
  noteSetup('install', page, 'install')
  noteSetup('sign-in', page, 'sign-in')
  assert.deepEqual(doneSetups(page, 'needs-sign-in'), ['install'])
  assert.deepEqual(doneSetups(page, 'ready'), ['install', 'sign-in'])
  assert.equal(doneSetups(page, 'unknown').length, 0)
  assert.equal(doneSetups({ ...page, id: 'other' }, 'ready').length, 0)
  assert.equal(doneSetups({ ...page, vendor: 'claude' }, 'ready').length, 0)
})

test('an agent ready on another machine, or for another account, says nothing of the step', () => {
  const work = { name: 'Work', folder: '/home/me/.codex-work' }
  noteSetup('there', { ...page, id: 'q', cwd: 'ssh://dev-box/work/app' }, 'sign-in')
  noteSetup('for-work', { ...page, id: 'q', account: work }, 'sign-in')
  assert.equal(doneSetups({ ...page, id: 'q' }, 'ready').length, 0)
  // Another folder there, or none chosen here, is the same machine.
  assert.deepEqual(doneSetups({ ...page, id: 'q', cwd: 'ssh://dev-box/work/site' }, 'ready'), ['there'])
  assert.deepEqual(doneSetups({ ...page, id: 'q', cwd: '', account: work }, 'ready'), ['for-work'])
})

test('one archived already is not named again, and still has its line', () => {
  noteSetup('once', { ...page, id: 'r' }, 'sign-in')
  settleSetup('once')
  assert.equal(doneSetups({ ...page, id: 'r' }, 'ready').length, 0)
  assert.equal(setupOf('once')?.page, 'r')
})

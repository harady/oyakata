import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextStep, type NextInput } from './publishNext.ts'

const clean: NextInput = { inOperation: false, dirty: false, ahead: 0, behind: 0, published: true, github: true, isDefault: false }

test('changes come first, then what origin has, then what it lacks, then the pull request', () => {
  assert.equal(nextStep({ ...clean, dirty: true, behind: 2, ahead: 1 }, 'none'), 'commit')
  assert.equal(nextStep({ ...clean, behind: 2, ahead: 1 }, 'none'), 'pull')
  assert.equal(nextStep({ ...clean, ahead: 1 }, 'none'), 'push')
  assert.equal(nextStep(clean, 'none'), 'pr')
})

test('nothing is offered when there is nothing to do or the next step is not known', () => {
  assert.equal(nextStep(clean, 'exists'), null)
  assert.equal(nextStep(clean, 'unknown'), null)
  assert.equal(nextStep({ ...clean, isDefault: true }, 'none'), null)
  assert.equal(nextStep({ ...clean, inOperation: true, dirty: true }, 'none'), null)
  assert.equal(nextStep({ ...clean, github: false }, 'none'), null)
  assert.equal(nextStep({ ...clean, published: false, ahead: 3 }, 'none'), null)
})

test('a checkout with no origin can still commit', () => {
  assert.equal(nextStep({ ...clean, dirty: true, published: false }, 'unknown'), 'commit')
})

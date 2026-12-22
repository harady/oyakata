import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mobileChecks } from './mobile.ts'

const held = (checks: Parameters<typeof mobileChecks>[0]['checks']) => ({ number: 7, url: 'https://github.com/o/r/pull/7', at: 1, checks })

test('the phone is told how many checks stand how, and named those not passed', () => {
  const got = mobileChecks(held([
    { name: 'build', state: 'fail', link: 'https://github.com/o/r/actions/runs/1/job/2' },
    { name: 'lint', state: 'cancelled' },
    { name: 'e2e', state: 'pending' },
    { name: 'unit', state: 'pass' },
    { name: 'docs', state: 'skipped' },
  ]))
  assert.deepEqual([got.failed, got.running, got.passed, got.skipped], [2, 1, 1, 1])
  assert.deepEqual(got.listed.map((c) => c.name), ['build', 'lint', 'e2e'])
  assert.equal(got.listed[0]?.link, 'https://github.com/o/r/actions/runs/1/job/2')
  assert.equal('link' in got.listed[1]!, false)
})

test('a long list is cut, and counted whole', () => {
  const got = mobileChecks(held(Array.from({ length: 15 }, (_, i) => ({ name: `job ${i}`, state: 'fail' as const }))))
  assert.equal(got.failed, 15)
  assert.equal(got.listed.length, 10)
})

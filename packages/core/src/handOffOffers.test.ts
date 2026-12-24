import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentsFound, handOffOffers, handOffTargets, type VendorUsage } from './index.ts'

test('a conversation is offered to the other agents known well', () => {
  const ids = handOffTargets('claude').map((v) => v.id)
  assert.ok(ids.includes('codex'))
  assert.ok(!ids.includes('claude') && !ids.includes('shell'))
})

test('an agent is there when the program its command starts is', () => {
  assert.deepEqual(agentsFound([['codex', ' codex --fast'], ['grok', 'grok']], ['codex']), ['codex'])
  assert.deepEqual(agentsFound([['codex', '']], ['codex']), [])
})

test('each is offered with its usage, and one at its limit is not to be chosen', () => {
  const now = 1_000_000
  const read = (vendor: 'codex' | 'grok', usedPercent: number, account?: string): VendorUsage => ({ vendor, state: 'ok', readAt: now, windows: [{ label: 'Week', usedPercent, resetsAt: now + 1000 }], ...(account ? { account } : {}) })
  const usage = [read('codex', 5, '/home/me/work'), read('codex', 33.6), read('grok', 100)]
  assert.deepEqual(handOffOffers(['codex', 'grok', 'antigravity'], usage, true, now), [
    { vendor: 'codex', used: { label: 'Week', percent: 34 } },
    { vendor: 'grok', used: { label: 'Week', percent: 100 }, full: true },
    { vendor: 'antigravity' },
  ])
  assert.deepEqual(handOffOffers(['grok'], usage, false, now), [{ vendor: 'grok' }], 'the sign-in of another machine may be another')
})

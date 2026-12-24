// How a turn that failed is said to have ended, with the usage limit its chat's stream told of (src/main/sessionLimits.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClaudeStreamEvent } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({ './mobile': 'export const mobileChanged = () => {}' })
const { endWithLimit, limitEvent } = await import('./main/sessionLimits.ts')

const HOUR = 60 * 60_000
const reached = (resetsAt?: number) => ({ kind: 'rate-limit', status: 'rejected', window: 'five_hour', ...(resetsAt ? { resetsAt } : {}) }) as unknown as ClaudeStreamEvent

test('a turn that failed at a limit is said to have been stopped by it, until the limit resets', () => {
  const now = Date.now()
  limitEvent('s', reached(now + HOUR))
  assert.equal(endWithLimit('s', 'failed', now), 'limit')
  assert.equal(endWithLimit('s', 'failed', now + HOUR + 1), 'failed', 'another failure after the reset, before a reply began')
  assert.equal(endWithLimit('s', undefined, now), undefined, 'a turn that did not fail')
  assert.equal(endWithLimit('other', 'failed', now), 'failed')
  limitEvent('s', { kind: 'message-start' })
  assert.equal(endWithLimit('s', 'failed', now), 'failed', 'a reply began')
})

test('one whose reset was not told is taken to hold for some hours', () => {
  limitEvent('t', reached())
  assert.equal(endWithLimit('t', 'failed', Date.now() + 4 * HOUR), 'limit')
  assert.equal(endWithLimit('t', 'failed', Date.now() + 6 * HOUR), 'failed')
})

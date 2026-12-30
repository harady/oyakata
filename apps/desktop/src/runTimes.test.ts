import assert from 'node:assert/strict'
import test from 'node:test'
import type { Session } from '@oyakata/core'
import { runTimes } from './renderer/src/runTimes.ts'

const now = new Date(2026, 11, 26, 18).getTime()
const run = (id: string, at: number, extra: Partial<Session> = {}): Session => ({ id, vendor: 'claude', cwd: '/work', title: 'Morning look', createdAt: at, scheduledTask: 't', ...extra })
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const said = (...sessions: Session[]) => Object.fromEntries([...runTimes(sessions, () => 'en-US', now)].map(([id, text]) => [id, text.replace(/\s/g, ' ')]))

test('runs of one name say their day, and the time where two ran that day', () => {
  assert.deepEqual(said(run('a', at(2026, 12, 25, 9)), run('b', at(2026, 12, 26, 9)), run('c', at(2025, 12, 26, 9))), { a: '12/25', b: '12/26', c: '12/26/2025' })
  assert.deepEqual(said(run('a', at(2026, 12, 25, 9)), run('b', at(2026, 12, 26, 9)), run('c', at(2026, 12, 26, 15))), { a: '12/25', b: '9:00 AM', c: '3:00 PM' })
})

test('the locale is not asked for while there is no time to say', () => {
  const never = () => assert.fail('asked for')
  assert.equal(runTimes([run('a', at(2026, 12, 25, 9)), run('b', at(2026, 12, 26, 9), { title: 'Other' })], never, now).size, 0)
})

test('one with no other of its name, one put away and one that is no run say nothing', () => {
  assert.deepEqual(said(run('a', at(2026, 12, 25, 9)), run('b', at(2026, 12, 26, 9), { title: 'Other' })), {})
  assert.deepEqual(said(run('a', at(2026, 12, 25, 9)), run('b', at(2026, 12, 26, 9), { archived: true }), run('c', at(2026, 12, 26, 9), { scheduledTask: undefined })), {})
})

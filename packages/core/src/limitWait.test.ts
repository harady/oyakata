import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AFTER_RESET_MS, LIMIT_OVERDUE_MS, limitAfter, limitHasRoom, limitWaitNow, parseLimitWait, parseSessionLimit, setLimitWait, type LimitWait } from './limitWait.ts'
import { type ClaudeStreamEvent, createInitialState, markCleared, mobileLimit, parseState, savedState, setVendorSessionId, type AppState, type Session, type VendorUsage } from './index.ts'

const HOUR = 3600_000
const stoppedAt = 1_800_000_000_000
const wait: LimitWait = { resetsAt: stoppedAt + 3 * HOUR, stoppedAt, window: 'five_hour' }
const claude: Pick<Session, 'vendor' | 'account'> = { vendor: 'claude' }
const read = (five: number, week: number, more: Partial<VendorUsage> = {}): VendorUsage => ({
  vendor: 'claude', state: 'ok', readAt: stoppedAt + 60_000,
  windows: [{ label: '5h', usedPercent: five, resetsAt: null }, { label: 'Week', usedPercent: week, resetsAt: null }], ...more,
})

test('usage read since the stop shows room only when no window is used up', () => {
  assert.equal(limitHasRoom(wait, claude, [read(0, 40)]), true)
  assert.equal(limitHasRoom(wait, claude, [read(100, 40)]), false)
  assert.equal(limitHasRoom(wait, claude, [read(96, 40)]), false, 'close to the limit is not a reset')
  assert.equal(limitHasRoom(wait, claude, [read(0, 100)]), false, 'the other window is used up')
  assert.equal(limitHasRoom({ ...wait, window: 'seven_day' }, claude, [read(10, 0)]), true)
  assert.equal(limitHasRoom(wait, claude, []), false)
})

test('a reading from before the stop, a failed one, or one of another account says nothing', () => {
  assert.equal(limitHasRoom(wait, claude, [read(0, 40, { readAt: stoppedAt })]), false)
  assert.equal(limitHasRoom(wait, claude, [read(0, 40, { state: 'unavailable' })]), false)
  assert.equal(limitHasRoom(wait, claude, [read(0, 40, { vendor: 'codex' })]), false)
  assert.equal(limitHasRoom(wait, claude, [read(0, 40, { account: '/home/me/work' })]), false)
  const work = { vendor: 'claude' as const, account: { name: 'Work', folder: '/home/me/work' } }
  assert.equal(limitHasRoom(wait, work, [read(0, 40)]), false)
  assert.equal(limitHasRoom(wait, work, [read(100, 40), read(0, 40, { account: '/home/me/work' })]), true)
  const kept = read(0, 40)
  kept.windows[0]!.readAt = stoppedAt - 1
  assert.equal(limitHasRoom(wait, claude, [kept]), false, 'a window carried over from an older reading')
})

test('a limit no reading tells apart (of one model, or unnamed) waits for its time', () => {
  assert.equal(limitHasRoom({ ...wait, window: 'seven_day_opus' }, claude, [read(0, 0)]), false)
  assert.equal(limitHasRoom({ resetsAt: wait.resetsAt, stoppedAt }, claude, [read(0, 0)]), false)
})

test('it goes on at the reset, or sooner with room unless that was refused, and not a day late', () => {
  const at = wait.resetsAt
  assert.equal(limitWaitNow(wait, stoppedAt + 1, false), 'wait')
  assert.equal(limitWaitNow(wait, stoppedAt + 1, true), 'early')
  assert.equal(limitWaitNow({ ...wait, refusedEarly: true }, stoppedAt + 1, true), 'wait')
  assert.equal(limitWaitNow(wait, at + AFTER_RESET_MS - 1, false), 'wait')
  assert.equal(limitWaitNow({ ...wait, refusedEarly: true }, at + AFTER_RESET_MS, false), 'reset')
  assert.equal(limitWaitNow(wait, at + LIMIT_OVERDUE_MS + 1, true), 'overdue')
})

test('the choice is saved with the session, and goes with its conversation', () => {
  const base = createInitialState()
  const session: Session = { id: 's1', vendor: 'claude', cwd: '/tmp/a', title: 'A', createdAt: 1, chatOnly: true, vendorSessionId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' }
  const state: AppState = { ...base, sessions: [session] }
  assert.equal(setLimitWait(state, 's1', undefined), state)
  const waiting = setLimitWait(state, 's1', { ...wait, refusedEarly: true })
  const back = (s: AppState) => parseState(JSON.parse(JSON.stringify(savedState(s))))!.sessions[0]!.limitWait
  assert.deepEqual(back(waiting), { ...wait, refusedEarly: true })
  assert.equal(back(state), undefined)
  assert.equal(back({ ...waiting, sessions: [{ ...waiting.sessions[0]!, archived: true }] }), undefined)
  assert.equal(setLimitWait(waiting, 's1', undefined).sessions[0]!.limitWait, undefined)
  assert.equal(markCleared(waiting, 's1', 5).sessions[0]!.limitWait, undefined)
  assert.equal(setVendorSessionId(waiting, 's1', '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f').sessions[0]!.limitWait, undefined)
  assert.equal(parseLimitWait({ resetsAt: 'soon', stoppedAt }), undefined)
  assert.equal(parseLimitWait(null), undefined)
})

test('what a chat says of its limit is kept until the limit is lifted or a reply begins', () => {
  const hit: Extract<ClaudeStreamEvent, { kind: 'rate-limit' }> = { kind: 'rate-limit', status: 'rejected', window: 'five_hour', resetsAt: 9_000, windows: [] }
  const at = limitAfter(undefined, hit, 5_000)!
  assert.deepEqual(at, { stoppedAt: 5_000, window: 'five_hour', resetsAt: 9_000 })
  const handed = { ...at, handedTo: { id: 's2', vendor: 'codex' as const } }
  assert.equal(limitAfter(handed, hit, 6_000), handed, 'the same one said again')
  assert.deepEqual(limitAfter(handed, { ...hit, resetsAt: 20_000 }, 10_000), { stoppedAt: 10_000, window: 'five_hour', resetsAt: 20_000 })
  assert.equal(limitAfter(at, { ...hit, status: 'allowed' }, 6_000), undefined)
  assert.equal(limitAfter(at, { kind: 'message-start' } as Parameters<typeof limitAfter>[1], 6_000), undefined)
})

test('a window’s word of a limit is checked', () => {
  const whole = { stoppedAt: 5, window: 'seven_day', resetsAt: 9, overdue: true, handedTo: { id: 's2', vendor: 'codex' } }
  assert.deepEqual(parseSessionLimit(whole), whole)
  assert.deepEqual(parseSessionLimit({ stoppedAt: 5, window: 'A b', resetsAt: 'soon', handedTo: { id: 3 } }), { stoppedAt: 5 })
  assert.equal(parseSessionLimit({ resetsAt: 9 }), undefined)
  assert.equal(parseSessionLimit(null), undefined)
})

test('a phone is told of the limit seen, else of the one saved, and of who took over only while that one is there', () => {
  const session: Session = { id: 's1', vendor: 'claude', cwd: '/tmp/a', title: 'A', createdAt: 1, chatOnly: true, vendorSessionId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' }
  const none = () => false
  assert.equal(mobileLimit(session, undefined, none), undefined)
  assert.deepEqual(mobileLimit({ ...session, limitWait: wait }, undefined, none), { ...(wait.window ? { window: wait.window } : {}), resetsAt: wait.resetsAt, goesOn: true, canHandOff: true })
  const seen = { stoppedAt: 5, handedTo: { id: 's2', vendor: 'codex' as const } }
  assert.deepEqual(mobileLimit(session, seen, none), { canHandOff: true })
  assert.deepEqual(mobileLimit(session, seen, (id) => id === 's2'), { canHandOff: true, handedTo: seen.handedTo })
  assert.deepEqual(mobileLimit({ ...session, vendorSessionId: undefined }, seen, none), {}, 'with no conversation yet there is nothing to hand off')
})

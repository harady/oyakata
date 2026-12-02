import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpuBusy, GO_ON_GAP_MS, GO_ON_ROOM_WAIT_MS, hasRoom, mayGoOn } from './index.ts'

const times = (busy: number, idle: number) => ({ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } })

test('how busy the processors were is read from two readings', () => {
  // One processor busy 900 of 1000 ms, the other 100: half busy in all.
  assert.equal(cpuBusy([times(0, 0), times(0, 0)], [times(900, 100), times(100, 900)]), 0.5)
  assert.equal(cpuBusy([times(0, 0)], [times(0, 0)]), 0)
  // A processor not in the first reading is left out.
  assert.equal(cpuBusy([times(0, 0)], [times(500, 500), times(1000, 0)]), 0.5)
})

test('the computer has room with memory free and processors not busy', () => {
  assert.equal(hasRoom({ freeMB: 20_000, totalMB: 60_000, busy: 0.3 }), true)
  assert.equal(hasRoom({ freeMB: 4_000, totalMB: 60_000, busy: 0.3 }), false)
  assert.equal(hasRoom({ freeMB: 20_000, totalMB: 60_000, busy: 0.9 }), false)
  // A smaller computer needs a quarter of its memory free.
  assert.equal(hasRoom({ freeMB: 4_500, totalMB: 16_000, busy: 0.3 }), true)
  assert.equal(hasRoom({ freeMB: 3_000, totalMB: 16_000, busy: 0.3 }), false)
})

test('sessions are asked to go on one at a time, with room, one the person sees first', () => {
  const room = { freeMB: 20_000, totalMB: 60_000, busy: 0.2 }
  const now = 1_000_000
  const base = { now, lastAt: 0, waitingSince: now, room, shown: false, shownWaiting: false }
  assert.equal(mayGoOn(base), true)
  // Not until a while after the one before.
  assert.equal(mayGoOn({ ...base, lastAt: now - GO_ON_GAP_MS + 1 }), false)
  assert.equal(mayGoOn({ ...base, lastAt: now - GO_ON_GAP_MS }), true)
  // Not without room, nor before the room is known; unless it has waited long for it.
  assert.equal(mayGoOn({ ...base, room: { ...room, busy: 0.95 } }), false)
  assert.equal(mayGoOn({ ...base, room: null }), false)
  assert.equal(mayGoOn({ ...base, room: null, waitingSince: now - GO_ON_ROOM_WAIT_MS }), true)
  // One the person sees goes before one they do not.
  assert.equal(mayGoOn({ ...base, shownWaiting: true }), false)
  assert.equal(mayGoOn({ ...base, shown: true, shownWaiting: true }), true)
})

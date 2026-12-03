// Whose turn it is to be asked to go on, among the sessions cut off mid-turn when the app last went
// away (see mayGoOn in packages/core/src/goOn.ts): decided here, for every window together, so that
// windows restored together still ask one session at a time.

import { appendFileSync, readFileSync } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'
import { cpuBusy, mayGoOn, type SystemRoom } from '@oyakata/core'

/** The sessions ready and waiting for their turn, in every window: whether a window shows it, when last asked about. */
const waiting = new Map<string, { shown: boolean; askedAt: number }>()
/** When a session was last given its turn. */
let lastAt = 0
/** The computer's room as last read (null while not read yet), when that reading was begun, and when one was last asked for. */
let room: SystemRoom | null = null
let roomAt = 0
let roomAskedAt = 0
/** The room is read afresh at most this often, and only while a session waits. */
const ROOM_READ_MS = 2000
/** A session not asked about for this long waits no more (its window closed, its agent ended). */
const GONE_MS = 5000
/** The screen test supplies its own room and checks the times at which turns are granted. */
const testRoomFile = process.env.OYAKATA_TEST_SYSTEM_ROOM

/**
 * The computer's memory free and how busy its processors are, over half a second. A test run gives
 * it in a file (OYAKATA_TEST_SYSTEM_ROOM), changed as it goes.
 */
export async function readSystemRoom(): Promise<SystemRoom | null> {
  if (testRoomFile) {
    try {
      return JSON.parse(readFileSync(testRoomFile, 'utf8')) as SystemRoom
    } catch {
      return null
    }
  }
  const before = cpus()
  await new Promise((done) => setTimeout(done, 500))
  return { freeMB: Math.round(freemem() / 2 ** 20), totalMB: Math.round(totalmem() / 2 ** 20), busy: cpuBusy(before, cpus()) }
}

/**
 * Asked by a window, again and again, for a session of its ready to be asked to go on (`shown`: the
 * window shows it): true gives it its turn, and it is asked at once.
 */
export function goOnTurn(sessionId: string, shown: boolean, now = Date.now()): boolean {
  for (const [id, w] of waiting) if (now - w.askedAt > GONE_MS) waiting.delete(id)
  waiting.set(sessionId, { shown, askedAt: now })
  // Read afresh while sessions wait; one read long ago (none waiting since) counts for nothing till
  // this one comes (see mayGoOn).
  if (now - roomAskedAt >= ROOM_READ_MS) {
    roomAskedAt = now
    const from = now
    void readSystemRoom().then(
      (r) => {
        if (from < roomAt) return
        room = r
        roomAt = from
      },
      () => {},
    )
  }
  const shownWaiting = [...waiting].some(([id, w]) => id !== sessionId && w.shown)
  if (!mayGoOn({ now, lastAt, room, roomAt, shown, shownWaiting })) return false
  waiting.delete(sessionId)
  lastAt = now
  // Receiving the prompt in a terminal also includes the time to send its input and Enter.
  if (testRoomFile) appendFileSync(`${testRoomFile}.turns`, `${JSON.stringify({ sessionId, at: now })}\n`)
  return true
}

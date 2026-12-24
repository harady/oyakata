// Whose turn it is to be asked to go on, among the sessions cut off mid-turn when the app last went
// away (see mayGoOn in packages/core/src/goOn.ts): decided here, for every window together, so that
// windows restored together still ask one session at a time. Likewise whose turn it is to start,
// among the agents started in turn (see startTurn).

import { appendFileSync, readFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { cpuBusy, GO_ON_GAP_MS, mayGoOn, mayStart, type SystemRoom } from '@oyakata/core'
import { freeMemory } from './freeMemory.ts'

/** The sessions ready and waiting for their turn, in every window: whether a window shows it, when last asked about. */
const waiting = new Map<string, { shown: boolean; askedAt: number; since: number; toldAt: number }>()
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
/** A session left waiting is told in the log this often. */
const WAIT_TOLD_MS = 60_000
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
  return { freeMB: Math.round(freeMemory() / 2 ** 20), totalMB: Math.round(totalmem() / 2 ** 20), busy: cpuBusy(before, cpus()) }
}

/**
 * Reads the room afresh while sessions wait; one read long ago (none waiting since) counts for
 * nothing till this one comes (see mayGoOn and mayStart).
 */
function readRoomSoon(now: number): void {
  if (now - roomAskedAt < ROOM_READ_MS) return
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

/** When an agent last started in turn. */
let lastStartAt = 0
/** An agent that waited at least this long for room says so in the log when it starts. */
const START_WAIT_TOLD_MS = 5000

/**
 * Asked by a window, again and again, before it starts the next agent of those it starts in turn
 * (see startInTurn in the page): true lets it start now. Decided for every window together, so
 * that windows opened together, or all their sessions started again on a replaced session host,
 * still start one agent at a time, a while apart, with room on the computer (see mayStart).
 * `since`: when the window began to wait.
 */
export function startTurn(sessionId: string, now = Date.now(), since = now): boolean {
  readRoomSoon(now)
  const waitedMs = now - since
  if (!mayStart({ now, lastAt: lastStartAt, room, roomAt, waitedMs })) return false
  lastStartAt = now
  if (waitedMs >= START_WAIT_TOLD_MS) {
    console.warn(`[start] ${sessionId} starts after waiting ${Math.round(waitedMs / 1000)} s for room (busy ${room ? Math.round(room.busy * 100) : '?'}%, free ${room?.freeMB ?? '?'} MB)`)
  }
  if (testRoomFile) appendFileSync(`${testRoomFile}.starts`, `${JSON.stringify({ sessionId, at: now })}\n`)
  return true
}

/**
 * Asked by a window, again and again, for a session of its ready to be asked to go on (`shown`: the
 * window shows it): true gives it its turn, and it is asked at once. `since`: when the window began
 * to wait for it (it is not asked while it is not ready: this side keeps the time, for the longest
 * wait for room to count from there).
 */
export function goOnTurn(sessionId: string, shown: boolean, now = Date.now(), since?: number): boolean {
  for (const [id, w] of waiting) if (now - w.askedAt > GONE_MS) waiting.delete(id)
  const before = waiting.get(sessionId)
  const w = { shown, askedAt: now, since: Math.min(since ?? Infinity, before?.since ?? now), toldAt: before?.toldAt ?? 0 }
  waiting.set(sessionId, w)
  readRoomSoon(now)
  const shownWaiting = [...waiting].some(([id, w]) => id !== sessionId && w.shown)
  const waitedMs = now - w.since
  if (!mayGoOn({ now, lastAt, room, roomAt, shown, shownWaiting, waitedMs })) {
    // Said now and then, so that a session left waiting can be told why from the log.
    if (now - w.toldAt >= WAIT_TOLD_MS && waitedMs >= WAIT_TOLD_MS) {
      w.toldAt = now
      const why = now - lastAt < GO_ON_GAP_MS ? 'another was asked lately' : !shown && shownWaiting ? 'a shown one goes first' : 'no room on the computer'
      console.warn(`[go-on] ${sessionId} waits for its turn (${why}; free ${room?.freeMB ?? '?'} MB, busy ${room ? Math.round(room.busy * 100) : '?'}%, waited ${Math.round(waitedMs / 1000)} s)`)
    }
    return false
  }
  // Only for one whose wait was said: most are given their turn at once.
  if (w.toldAt) console.warn(`[go-on] ${sessionId} was given its turn (waited ${Math.round(waitedMs / 1000)} s; free ${room?.freeMB ?? '?'} MB)`)
  waiting.delete(sessionId)
  lastAt = now
  // Receiving the prompt in a terminal also includes the time to send its input and Enter.
  if (testRoomFile) appendFileSync(`${testRoomFile}.turns`, `${JSON.stringify({ sessionId, at: now })}\n`)
  return true
}

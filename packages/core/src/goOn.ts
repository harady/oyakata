// Asking sessions to go on, their turns cut short when the app last went away (a quit, an update,
// the computer restarted): one at a time, a while apart, and only while the computer has room, so
// that agents taking up their work all together (each running its builds and tests) do not freeze
// it. One the person sees goes first.

/** The time a processor has spent in each mode, as Node's os.cpus() reports it (milliseconds). */
export interface CpuTimes {
  user: number
  nice: number
  sys: number
  idle: number
  irq: number
}

/** How busy the processors were between two readings of os.cpus(): 0 idle, 1 fully busy. */
export function cpuBusy(before: readonly { times: CpuTimes }[], after: readonly { times: CpuTimes }[]): number {
  let idle = 0
  let total = 0
  after.forEach(({ times: t }, i) => {
    const b = before[i]?.times
    if (!b) return
    idle += t.idle - b.idle
    total += t.user - b.user + (t.nice - b.nice) + (t.sys - b.sys) + (t.idle - b.idle) + (t.irq - b.irq)
  })
  return total > 0 ? Math.min(1, Math.max(0, 1 - idle / total)) : 0
}

/** The computer's memory (free and in all, in MB) and how busy its processors are (0 to 1). */
export interface SystemRoom {
  freeMB: number
  totalMB: number
  busy: number
}

/** Memory to keep free before one more agent goes on: 8 GB, or a quarter of it all on a smaller computer. */
const ROOM_FREE_MB = 8192
/** Processors busier than this: no one more goes on yet. */
const ROOM_BUSY = 0.85

/** Whether the computer has room for one more agent to take up its work. */
export function hasRoom(room: SystemRoom): boolean {
  return room.freeMB >= Math.min(ROOM_FREE_MB, room.totalMB / 4) && room.busy < ROOM_BUSY
}

/** The least time between two sessions asked to go on, for the first to have got going. */
export const GO_ON_GAP_MS = 30_000
/** Asked to go on without waiting for room any longer: the computer may never have that much free. */
export const GO_ON_ROOM_WAIT_MS = 10 * 60_000

/**
 * Whether a session ready to be asked to go on may be asked now: GO_ON_GAP_MS after the one before,
 * and with room on the computer (`room`, null while not read yet), unless it has waited for room
 * GO_ON_ROOM_WAIT_MS already. One the person sees goes first: one they do not see waits while
 * another they see is waiting.
 */
export function mayGoOn(p: {
  now: number
  lastAt: number
  waitingSince: number
  room: SystemRoom | null
  shown: boolean
  shownWaiting: boolean
}): boolean {
  if (p.now - p.lastAt < GO_ON_GAP_MS) return false
  if (!p.shown && p.shownWaiting) return false
  if (p.now - p.waitingSince >= GO_ON_ROOM_WAIT_MS) return true
  return p.room !== null && hasRoom(p.room)
}

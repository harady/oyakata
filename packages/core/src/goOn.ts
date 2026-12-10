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
/** A reading of the computer's room older than this counts for nothing: it may be busier now. */
export const GO_ON_ROOM_FRESH_MS = 5000

/**
 * A session that has waited this long for room goes on without it (still one at a time, GO_ON_GAP_MS
 * apart): a computer kept busy by the agents' own builds would otherwise never have room, and no
 * session would ever be asked to go on.
 */
export const GO_ON_ROOM_WAIT_MAX_MS = 3 * 60_000

/**
 * Whether a session ready to be asked to go on may be asked now: GO_ON_GAP_MS after the one before,
 * and only with room on the computer, read lately (`room`, its reading begun at `roomAt`; null while
 * not read yet), however long it has waited. One a window shows goes first: one no window shows
 * waits while another a window shows is ready and waiting too (one not ready, such as one waiting on
 * a choice of its own, holds none back).
 */
export function mayGoOn(p: { now: number; lastAt: number; room: SystemRoom | null; roomAt: number; shown: boolean; shownWaiting: boolean; waitedMs?: number }): boolean {
  if (p.now - p.lastAt < GO_ON_GAP_MS) return false
  if (!p.shown && p.shownWaiting) return false
  if ((p.waitedMs ?? 0) >= GO_ON_ROOM_WAIT_MAX_MS) return true
  return p.room !== null && p.now - p.roomAt <= GO_ON_ROOM_FRESH_MS && hasRoom(p.room)
}

/**
 * The least time between two agents started in turn (the tabs of every workbench when the app
 * opens, or when the session host was replaced by an update's): each spends its first seconds
 * loading, and dozens loading together held the computer up.
 */
export const START_GAP_MS = 2000
/**
 * An agent that has waited this long for room starts without it (still START_GAP_MS apart): the
 * agents already running keep the processors busy, at a lower priority than the person's own work.
 */
export const START_ROOM_WAIT_MAX_MS = 20_000

/**
 * Whether the next agent to start in turn may start now: START_GAP_MS after the one before, and
 * only with room on the computer, read lately, or once it has waited START_ROOM_WAIT_MAX_MS.
 */
export function mayStart(p: { now: number; lastAt: number; room: SystemRoom | null; roomAt: number; waitedMs: number }): boolean {
  if (p.now - p.lastAt < START_GAP_MS) return false
  if (p.waitedMs >= START_ROOM_WAIT_MAX_MS) return true
  return p.room !== null && p.now - p.roomAt <= GO_ON_ROOM_FRESH_MS && hasRoom(p.room)
}

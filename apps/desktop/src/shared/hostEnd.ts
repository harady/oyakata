// Why a session host ended, told in the app's log. A host that ends by itself leaves a note in the app's
// data folder first (HOST_END_FILE), as the app may not be there to be told, and as what it sends last
// may not arrive. One that was ended from outside, or crashed, leaves none, and nor does one of an
// earlier version, however it ended: what the app saw of it says what there is to say then.
//
// Only what kind of end it was, and numbers: never what an error says, a path, or anything of a session.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { freemem } from 'node:os'
import { join } from 'node:path'

export const HOST_END_FILE = 'session-host-end.json'

const WHY = {
  error: 'an error nothing took',
  pipe: 'its pipe failed',
  unmet: 'no app came to it',
  left: 'its app went',
  waited: 'no app came back in time',
} as const
export type HostEndWhy = keyof typeof WHY

export interface HostEnd {
  pid: number
  why: HostEndWhy
  /** What kind of error, and where in the program (see errorMark). */
  error?: string
  seconds: number
  programs: number
  usedMB: number
  heapMB: number
  freeMB: number
}

const MB = 1024 * 1024
const mb = (bytes: number): number => Math.round(bytes / MB)

/** What a host uses now. */
export function hostLoad(): { usedMB: number; heapMB: number } {
  const { rss, heapUsed } = process.memoryUsage()
  return { usedMB: mb(rss), heapMB: mb(heapUsed) }
}

/** An error by its kind, its code and the places it came from, by the names of the program's own files: not what it says. */
export function errorMark(err: unknown): string {
  const { name, code, stack } = (err && typeof err === 'object' ? err : {}) as { name?: unknown; code?: unknown; stack?: unknown }
  const word = (value: unknown): string => (typeof value === 'string' && /^\w{1,40}$/.test(value) ? value : '')
  const places = typeof stack === 'string' ? [...stack.matchAll(/^\s+at .*?((?:node:[\w/]+|[\w.-]+\.[cm]?[jt]s):\d+:\d+)\)?$/gm)].slice(0, 4).map((m) => m[1]) : []
  return [word(name) || 'unknown', word(code), ...(places.length ? [`at ${places.join(' < ')}`] : [])].filter(Boolean).join(' ')
}

/** Written by a host that is about to end by itself, before it ends anything. It never throws. */
export function writeHostEnd(dataDir: string, why: HostEndWhy, programs: number, err?: unknown): void {
  try {
    const end: HostEnd = { pid: process.pid, why, ...(err === undefined ? {} : { error: errorMark(err) }), seconds: Math.round(process.uptime()), programs, ...hostLoad(), freeMB: mb(freemem()) }
    const tmp = join(dataDir, `${HOST_END_FILE}.${process.pid}.tmp`)
    writeFileSync(tmp, JSON.stringify(end), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, join(dataDir, HOST_END_FILE))
  } catch {
    // It ends all the same.
  }
}

/** The note a host left, taken away as it is read; null when there is none that can be read. */
export function takeHostEnd(dataDir: string): HostEnd | null {
  const file = join(dataDir, HOST_END_FILE)
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')) as Partial<HostEnd> | null
    rmSync(file, { force: true })
    if (!m || typeof m.why !== 'string' || !Object.hasOwn(WHY, m.why)) return null
    const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    return {
      pid: number(m.pid),
      why: m.why,
      ...(typeof m.error === 'string' && /^[\w.:/< -]{1,400}$/.test(m.error) ? { error: m.error } : {}),
      seconds: number(m.seconds),
      programs: number(m.programs),
      usedMB: number(m.usedMB),
      heapMB: number(m.heapMB),
      freeMB: number(m.freeMB),
    }
  } catch {
    return null
  }
}

/** What a host said of its end, for the log. */
export function hostEndSaid(end: HostEnd): string {
  return `${WHY[end.why]}${end.error ? ` (${end.error})` : ''}, after ${end.seconds} s, running ${end.programs} programs, using ${end.usedMB} MB (heap ${end.heapMB} MB), with ${end.freeMB} MB free on the computer`
}

/** What the app saw of a host that went. */
export interface HostSeen {
  /** How many programs it ran as it went. */
  programs: number
  /** How those that ended in the last seconds before it did, by their exit codes (a terminal can end with none on Windows). */
  endedBefore: readonly (number | undefined)[]
  /** What it used when it last said so, and how long ago that was. One that never did is of an earlier version, which leaves no note either. */
  load?: { usedMB: number; heapMB: number; secondsAgo: number }
  freeMB: number
  /** Its exit code, known only of one this app started; 'runs' when its process has not ended. */
  exit?: number | string | null
}

/** The line the app's log gets for a host that went by itself. */
export function hostLostLine(said: HostEnd | null, seen: HostSeen): string {
  const codes = [...new Set(seen.endedBefore)]
  return [
    `The session host stopped on its own: ${said ? hostEndSaid(said) : seen.load ? 'it left no reason (it may have been ended from outside, or have crashed)' : 'why is not known (a host of an earlier version does not say)'}`,
    `it ran ${seen.programs} programs${codes.length ? `, and ${seen.endedBefore.length} more had ended just before (code ${codes.map((code) => code ?? 'none').join(', ')})` : ''}`,
    ...(seen.exit === 'runs' ? ['its process runs on'] : seen.exit === undefined || seen.exit === null ? [] : [`its exit code ${seen.exit}`]),
    ...(seen.load ? [`it used ${seen.load.usedMB} MB (heap ${seen.load.heapMB} MB) ${seen.load.secondsAgo} s before`] : []),
    ...(said ? [] : [`${seen.freeMB} MB free on the computer`]),
  ].join('; ')
}

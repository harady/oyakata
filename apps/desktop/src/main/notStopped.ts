// Sessions that were asked to end and have not: told on the page once that takes longer than it
// should, so that an agent never runs on unseen (see notStopped.tsx). Each is known by its process
// and the machine that runs it: its session may be gone from the app, or have started again.

import type { HostEnding } from '../shared/hostProtocol'
import type { NotStopped } from '../shared/api'

/** The session host an ending program runs in (a HostConnection in sessionHost.ts). */
export interface EndingHost {
  /** `wsl:<name>` or `ssh:<name>`; null for this computer's. */
  readonly machine: string | null
  /** Whether it can be asked to end one again. One of an earlier version forgets a session as it is asked. */
  readonly endsAgain: boolean
  /** Whether what it runs ends as it does, as on Windows. */
  readonly takesAll: boolean
  endAgain(id: string, pid: number): void
}

interface Ending {
  key: string
  id: string
  pid: number
  title: string
  /** Null while its machine is not connected. */
  host: EndingHost | null
  machine: string | null
  /** It has had its time. */
  late: boolean
  timer: ReturnType<typeof setTimeout>
  done: (() => void)[]
}

/** A folder's name, here or on a machine that writes paths in another way. */
const nameOf = (cwd: unknown): string => (typeof cwd === 'string' ? (cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? '') : '')

/** How long one is given: Windows takes seconds to end a tree of programs on a busy computer. */
export const ENDING_MS = 10_000

const endings = new Map<string, Ending>()
const keyOf = (machine: string | null, pid: number): string => `${machine ?? ''}|${pid}`
let listener: ((list: NotStopped[]) => void) | null = null
let titleOf: (id: string) => string | undefined = () => undefined

/** Told of those that have not stopped, each time that changes. `title`: a session's title, from the app's state. */
export function onNotStopped(tell: (list: NotStopped[]) => void, title: (id: string) => string | undefined): void {
  listener = tell
  titleOf = title
}

export function notStopped(): NotStopped[] {
  return [...endings.values()].filter((e) => e.late).map((e) => ({
    key: e.key,
    title: e.title,
    ...(e.machine ? { machine: e.machine.slice(e.machine.indexOf(':') + 1) } : {}),
    pid: e.pid,
    state: !e.host ? 'apart' : e.host.endsAgain ? 'again' : e.host.takesAll ? 'quit' : 'alone',
  }))
}

const tell = (): void => listener?.(notStopped())

function add(host: EndingHost, id: string, pid: number, title: string): void {
  const key = keyOf(host.machine, pid)
  const known = endings.get(key)
  if (known) {
    known.host = host
    return
  }
  const timer = setTimeout(() => {
    ending.late = true
    tell()
  }, ENDING_MS)
  timer.unref?.()
  const ending: Ending = { key, id, pid, title, host, machine: host.machine, late: false, timer, done: [] }
  endings.set(key, ending)
}

function gone(ending: Ending): void {
  clearTimeout(ending.timer)
  endings.delete(ending.key)
  for (const done of ending.done) done()
  if (ending.late) tell()
}

/** The host was asked to end this session's program. */
export function endAsked(host: EndingHost, id: string, pid: number, cwd?: string): void {
  add(host, id, pid, titleOf(id) || nameOf(cwd))
}

/** What is known of a session as it is asked to end, for a host to tell the app that comes next. */
export const titleToKeep = (id: string): string | undefined => titleOf(id)

/** A program ended. */
export function endedNow(host: EndingHost, pid: number): void {
  const ending = endings.get(keyOf(host.machine, pid))
  if (ending) gone(ending)
}

/** The host went. This computer's took what it ran with it; of another machine's only the connection may have gone. */
export function endingHostGone(host: EndingHost): void {
  let changed = false
  for (const ending of [...endings.values()]) {
    if (ending.host !== host) continue
    if (!host.machine) gone(ending)
    else {
      ending.host = null
      changed ||= ending.late
    }
  }
  if (changed) tell()
}

/**
 * A host was reached, which says what it is ending (`list`; null for one of an earlier version, which
 * cannot). What the app waited for there and the host does not name has ended, as far as can be told.
 */
export function endingHostCame(host: EndingHost, list: readonly HostEnding[] | null): void {
  const there = (list ?? []).filter((e) => typeof e?.id === 'string' && Number.isInteger(e.pid))
  for (const ending of [...endings.values()]) {
    if (ending.machine !== host.machine || ending.host === host) continue
    if (there.some((e) => e.pid === ending.pid && e.id === ending.id)) ending.host = host
    else gone(ending)
  }
  for (const e of there) add(host, e.id, e.pid, (typeof e.title === 'string' && e.title) || titleOf(e.id) || nameOf(e.cwd))
  tell()
}

/** Asks for these to end again, and waits; whether they all have. */
export async function endThemAgain(keys: readonly string[]): Promise<boolean> {
  const asked = keys.map((key) => endings.get(key)).filter((e) => !!e?.host?.endsAgain) as Ending[]
  const all = Promise.all(asked.map((ending) => new Promise<void>((done) => ending.done.push(done))))
  for (const ending of asked) ending.host?.endAgain(ending.id, ending.pid)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((done) => {
    timer = setTimeout(() => done(false), ENDING_MS)
  })
  const ended = await Promise.race([all.then(() => true as const), late])
  clearTimeout(timer)
  return ended && !keys.some((key) => endings.has(key))
}

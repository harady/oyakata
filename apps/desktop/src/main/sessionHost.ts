// What the sessions run, run by the session host (src/host/index.ts) when it can be started:
// their terminals for now, else in this process as before.
//
// The host runs on the app's own Electron, run as Node, from a copy of its files outside the app's
// installation folder (see hostFiles.ts), so an update can be installed while it runs on; when
// the copy cannot be made, or does not start, from the app's own files. It is started on a pipe
// (a socket outside Windows) of a random name with a token of its own, and connected to once it
// says it listens. Each terminal is handed out as a `Terminal`, which works the same either way.
// If the host goes away, every terminal it ran is reported ended (its session shows so, as when
// its process ends), and the next terminal starts a new host.
//
// A host left running when the app went (it was asked to stay: see `leaveSessionHost`) is found
// again when the app starts, from the note it keeps in the app's data folder, and its terminals
// are taken up (`adoptTerminal`) rather than started again.
//
// The host also runs the endpoint the agents' hooks post to (src/host/hookServer.ts): the app
// gives each session its addresses from the keys the host gives it (`hostHookKeys`), and what
// comes there reaches the app's handlers (`setHostHookHandlers`) as if its own endpoint had it.

import type { ChildProcess } from 'node:child_process'
import { spawnHidden } from '../shared/hiddenChild'
import { hostEndSaid, hostLostLine, takeHostEnd, type HostSeen } from '../shared/hostEnd'
import { awakeTimeout } from '../shared/awakeTimer'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { freemem } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { IPty, IWindowsPtyForkOptions } from 'node-pty'
import { AGENT_ENDED_MARK, type CliReply } from '@oyakata/core'
import { HOST_NOT_KNOWN, HOST_NOT_STARTED, MACHINE_CONNECTION_LOST, type AgentEvent, type StatusSource, type TerminalSize } from '../shared/api'
import type { PermissionHolder } from '../host/hookServer'
import { hostFingerprint, ptyVersion, runtimeLabel } from '../shared/hostFingerprint'
import { HOST_RENEWAL, whyReplaced } from '../shared/hostRenewal'
import { openMachineHost, type Replacing } from './machineHost'
import type { Machine, startOn } from './machineStart'
import { holdOpen } from './wslHold'
import { copyHostFiles, copyOf, hostMayListen, hostPipePath, pruneHostFiles, pruneHostSockets, runtimeFolder, type HostRuntime } from './hostFiles'
import { hideInLog } from './appLog'
import { readWhenFree } from './fileInPlace'
import { endAsked, endedNow, endingHostCame, endingHostGone, titleToKeep } from './notStopped'
import { StatusTracker, type TrackedStatus } from '../shared/statusTracker'
import { startAsSession } from '../shared/sessionPriority'
import { cpuShare, cpuShareOn, onCpuShare } from './sessionCpu'
import {
  CURSOR_ANSWER,
  CURSOR_ANSWER_MS,
  CURSOR_AT_TOP,
  CURSOR_QUESTION,
  HOST_INFO_FILE,
  HOST_PIPE_VAR,
  HOST_PROTOCOL,
  OutputTail,
  HOST_TOKEN_VAR,
  MAX_LINE,
  messageLine,
  MessageReader,
  type FromHost,
  type HostEnding,
  type HostHooks,
  type HostInfo,
  type HostProcessKind,
  type HostSpawn,
  type HostTerminal,
  type ToHost,
} from '../shared/hostProtocol'
import { writePieces } from '../shared/pipeMessages'

/** A running terminal, wherever it runs. */
export interface Terminal {
  /** Its process, on the machine it runs on. */
  readonly pid: number
  /**
   * The machine it runs on, as `wsl:<name>` or `ssh:<name>`, when it is not this computer: its
   * process is that machine's, and no process here.
   */
  readonly machine?: string
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  /** What it prints; `again`: what it printed lately, given again for a page that draws it anew (see replay). */
  onData(listener: (data: string, again: boolean, size?: TerminalSize) => void): void
  /** `error`: why a pipe failed. `tail`: the last terminal output, for a released view. */
  onExit(listener: (e: TerminalExit) => void): void
  /** Its session's status as it changes (see statusTracker.ts), the current one first. */
  onStatus(listener: (status: TrackedStatus) => void): void
  /**
   * What an agent reported for this session that its status may not have had yet: one that came
   * to the app's own endpoint, or a shared hook the app matched to the session.
   */
  statusHook(event: AgentEvent): void
  /** A permission prompt was answered from the app. */
  approvalAnswered(): void
  /**
   * What it printed lately comes again (as `again` output), for a page that draws it anew (one
   * loaded again, a window opened again after it was folded, or another window). False when it
   * will not come because the terminal has ended.
   */
  replay(viewOnly?: boolean): boolean
  /** What it printed lately, for the app itself (see readTerminal); null when it cannot be had. */
  recent(): Promise<RecentOutput | null>
}

/** What a terminal printed lately, and the size it draws at. */
export interface RecentOutput {
  data: string
  size: TerminalSize
}

interface TerminalExit {
  exitCode: number
  error?: string
  tail?: string
}

/** What the app does with what comes to the hooks' endpoint (as hookServer.ts takes them). */
export interface HookHandlers {
  /** `machine`: the one it came from, when not this computer (see HostConnection.machine). */
  event: (event: AgentEvent, machine?: string) => void
  permission: PermissionHolder
  statusLine: (payload: unknown, sessionId: string, machine?: string) => void
  /** `machine`: the one (as machineKey in @oyakata/core names it) the session runs on, when not this computer. */
  cli: (payload: unknown, sessionId: string, machine?: string) => Promise<CliReply>
}

let hookHandlers: HookHandlers | null = null

/**
 * Told the status of a terminal the host runs that the app has not taken up yet (one a host left
 * running ran before the app came): when the app finds it, and as it changes. 'exited' when it
 * ends (`stopped`: the app ended it). Taken up, its status comes from its terminal instead.
 */
let foundStatusListener: ((id: string, status: TrackedStatus, stopped?: boolean) => void) | null = null

/** Where the statuses of the terminals not taken up yet go (see foundStatusListener). */
export function onFoundStatus(listener: (id: string, status: TrackedStatus, stopped?: boolean) => void): void {
  foundStatusListener = listener
}

let mayEndWithHost: ((id: string, ms: number) => void) | undefined
let hostStoppedListener: ((sessions: readonly string[]) => void) | null = null

/** Told when this computer's host goes by itself, with the sessions it ran, before they are said to have ended (see hostStopped.ts). */
export function onHostStopped(listener: (sessions: readonly string[]) => void, ending?: (id: string, ms: number) => void): void {
  hostStoppedListener = listener
  mayEndWithHost = ending
}

/** Told of an agent's program on this computer as it runs from now on (started, or found running), and as it ends. */
let agentRunsListener: ((pid: number, runs: boolean) => void) | null = null

/** Where the programs of agents on this computer are told (see agentPace.ts). */
export function onAgentRuns(listener: (pid: number, runs: boolean) => void): void {
  agentRunsListener = listener
}

/** An agent has ended with its shell left open in the terminal: its process ID may be another program's soon. */
export function agentInTerminalEnded(terminal: Terminal): void {
  if (!terminal.machine) agentRunsListener?.(terminal.pid, false)
}

/** Where what comes to the host's hooks' endpoint goes. */
export function setHostHookHandlers(handlers: HookHandlers): void {
  hookHandlers = handlers
}

/**
 * How long the host has to say that it listens, while its process runs (one that ended is not waited
 * for): then it is taken to have stuck, and is started from the app's own files, which have the
 * second time. After that the terminals run in this process instead, and the chats, which run only in
 * the host, cannot start till the app starts again. The first start after an install can take several
 * seconds alone, while virus protection reads the new copy; on a computer that has just been turned
 * on, much longer, and starting it over would only take longer still. Awake time (see awakeTimer.ts).
 * Tests give shorter ones, with HOST_SLOW_MS before them.
 */
const [HOST_SLOW_MS = 30_000, HOST_START_MS = 120_000, HOST_START_AGAIN_MS = 30_000] = (process.env.OYAKATA_TEST_HOST_WAITS_MS?.split(',') ?? []).map(Number)
/** How long it has to answer once it listens. */
const HOST_ANSWER_MS = 30_000
/** How long a host left running has to answer when the app comes back. */
const HOST_FIND_MS = 3_000
/**
 * A terminal the host was asked for and never answered about: awake time (see awakeTimer.ts), as the
 * host answers only once the computer that slept meanwhile has woken.
 */
const SPAWN_MS = 15_000
/** How long the host is given to say what a terminal printed. */
const READ_MS = 5_000

class Listeners<T> {
  private list: ((value: T) => void)[] = []
  add(listener: (value: T) => void): void {
    this.list.push(listener)
  }
  emit(value: T): void {
    for (const l of [...this.list]) l(value)
  }
}

/**
 * A terminal the host runs. Its status is kept by the host, and told here as it changes; for a
 * host of an earlier version, which keeps none, it is kept here (`local`), from what passes
 * through: its output, what is written to it, and the hooks' events the host passes on.
 */
class HostedTerminal implements Terminal {
  readonly data = new Listeners<{ data: string; again: boolean; size?: TerminalSize }>()
  readonly exit = new Listeners<TerminalExit>()
  private readonly statuses = new Listeners<TrackedStatus>()
  get machine(): string | undefined {
    return this.host.machine ?? undefined
  }
  private readonly local: StatusTracker | null
  /**
   * What it printed, and its end, until somebody listens: with the app busy, they can come in the
   * same piece as the word that it runs, before whoever asked for it has heard of it.
   */
  private early: (() => void)[] | null = []
  private listened = false
  ended = false
  constructor(
    private readonly host: HostConnection,
    readonly id: string,
    readonly pid: number,
    private status: TrackedStatus | null,
    source: StatusSource,
  ) {
    this.local = host.keepsStatus ? null : new StatusTracker(source, (s) => this.setStatus(s))
    this.local?.started()
  }
  /** What it printed (`again`: what it printed lately, when taken up or drawn anew). */
  received(data: string, again: boolean, size?: TerminalSize): void {
    if (!again) this.local?.output(data)
    this.tell(() => this.data.emit({ data, again, size }))
  }
  private tell(what: () => void): void {
    if (this.early) this.early.push(what)
    else what()
  }
  /** Somebody listens: what came early is told, in its order, once all of theirs are on. */
  private heard(): void {
    if (this.listened) return
    this.listened = true
    setImmediate(() => {
      const early = this.early ?? []
      this.early = null
      for (const what of early) what()
    })
  }
  replay(viewOnly = false): boolean {
    if (this.ended) return false
    this.host.send({ t: 'attach', id: this.id, pid: this.pid, viewOnly })
    return true
  }
  recent(): Promise<RecentOutput | null> {
    return this.ended ? Promise.resolve(null) : this.host.read(this.id)
  }
  onStatus(listener: (status: TrackedStatus) => void): void {
    this.statuses.add(listener)
    if (this.status) listener(this.status)
  }
  setStatus(status: TrackedStatus): void {
    this.status = status
    this.statuses.emit(status)
  }
  statusHook(event: AgentEvent): void {
    if (this.local) this.local.hook(event)
    // One naming its session reached the host first, which took it.
    else if (!this.ended && !event.sessionId) this.host.send({ t: 'status-hook', id: this.id, event })
  }
  approvalAnswered(): void {
    if (this.local) this.local.approvalAnswered()
    else if (!this.ended) this.host.send({ t: 'approval-answered', id: this.id })
  }
  write(data: string): void {
    if (this.ended) return
    this.host.write(this.id, data)
    this.local?.input(data)
  }
  resize(cols: number, rows: number): void {
    if (!this.ended) this.host.send({ t: 'resize', id: this.id, cols, rows })
  }
  kill(): void {
    if (!this.ended) this.host.endOne(this.id, this.pid)
  }
  onData(listener: (data: string, again: boolean, size?: TerminalSize) => void): void {
    this.data.add(({ data, again, size }) => listener(data, again, size))
    this.heard()
  }
  onExit(listener: (e: TerminalExit) => void): void {
    this.exit.add(listener)
    this.heard()
  }
  end(exitCode: number, error?: string, tail?: string): void {
    if (this.ended) return
    this.ended = true
    this.local?.exited()
    this.local?.dispose()
    // Ended with the host, which can no longer say so.
    if (this.status?.status !== 'exited') this.setStatus({ status: 'exited', source: this.status?.source ?? 'none' })
    this.tell(() => this.exit.emit({ exitCode, error, tail }))
  }
}

/** The host's process: one this app started, or one it found running. */
interface HostProcess {
  readonly pid: number
  running(): boolean
  kill(): void
  /** Resolves once it has ended, or after `ms`. */
  ended(ms: number): Promise<void>
  /** Its exit code, or what ended it; only of one this app started. */
  code?(): number | string | null
}

function startedProcess(child: ChildProcess): HostProcess {
  return {
    pid: child.pid ?? 0,
    running: () => child.exitCode === null && child.signalCode === null,
    kill: () => void child.kill(),
    code: () => child.exitCode ?? child.signalCode,
    ended: (ms) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise((done) => {
            const timer = setTimeout(done, ms)
            child.once('exit', () => {
              clearTimeout(timer)
              done()
            })
          }),
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function foundProcess(pid: number): HostProcess {
  return {
    pid,
    running: () => alive(pid),
    kill: () => {
      try {
        process.kill(pid)
      } catch {
        // Ended already.
      }
    },
    ended: async (ms) => {
      const until = Date.now() + ms
      while (alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
    },
  }
}

/** What ended this long before a host went is told with it (see hostLostLine). */
const JUST_BEFORE_MS = 5_000
/**
 * One that failed this shortly before it ended with it: what ends the host may end what it runs first.
 * A terminal whose console went first (Windows) ends with no code at all.
 */
const WITH_IT_MS = 1_000

class HostConnection {
  private readonly reader = new MessageReader()
  private nextRid = 1
  private readonly asked = new Map<number, { id: string; source: StatusSource; done: (t: HostedTerminal | Error) => void; stopWaiting: () => void }>()
  /** Starts given up on (see SPAWN_MS): which session each was for, and when, to end it if the host answers after all. */
  private readonly givenUp = new Map<number, { id: string; at: number }>()
  /** Each terminal by its session and process. */
  private readonly running = new Map<string, HostedTerminal>()
  /** The terminals the host ran before this app came, until each is taken up. */
  readonly found = new Map<string, HostTerminal>()
  /** Permission prompts the host holds for the app, and what to do if the agent hangs up. */
  private readonly prompts = new Map<number, () => void>()
  readonly endsAgain: boolean
  readonly takesAll: boolean
  closed = false
  private justEnded: { at: number; code: number | undefined; id: string; asked: boolean }[] = []
  /** Those the app asked to end: they did not end with the host. */
  private readonly askedToEnd = new Set<number>()
  private load: { usedMB: number; heapMB: number; at: number } | null = null
  private closedDone: () => void = () => {}
  /** Resolves once it has closed, and every terminal it ran has been reported ended. */
  readonly whenClosed = new Promise<void>((done) => {
    this.closedDone = done
  })

  constructor(
    private readonly socket: Duplex,
    found: HostTerminal[],
    /** The host's hooks' endpoint, if it runs one. */
    readonly hooks: HostHooks | null,
    /** Whether it keeps its terminals' statuses (one of an earlier version does not). */
    readonly keepsStatus: boolean,
    /** Whether it starts a shell after a terminal's first process (see HostSpawn.then); one of an earlier version does not. */
    readonly shellAfter: boolean,
    readonly reads: boolean,
    /** Told once it has closed, with the sessions whose terminals were not taken up yet. */
    private readonly onClose: (untaken: string[], seen: HostSeen) => void,
    /** The machine it runs on, as `wsl:<name>` or `ssh:<name>`; null for this computer's. */
    readonly machine: string | null = null,
    /** What it was asked to end and has not; null for one of an earlier version, which does not say. */
    ending: readonly HostEnding[] | null = null,
    /** Its program, by which it is known whether it runs on Windows. */
    execPath: unknown = null,
    /** The number it says of itself (see hostRenewal.ts); null for one that says none. */
    readonly renewal: number | null = null,
  ) {
    this.endsAgain = !!ending
    this.takesAll = typeof execPath === 'string' && /\.exe$/i.test(execPath)
    endingHostCame(this, ending)
    for (const t of found) if (typeof t?.id === 'string' && typeof t.pid === 'number') this.found.set(t.id, t)
    // Told once the app has its listener on (it connects before it asks for anything).
    queueMicrotask(() => {
      for (const t of this.found.values()) if (t.status && t.source) this.reportFound(t.id, { status: t.status, source: t.source, ...(t.end ? { end: t.end } : {}), ...(t.resetsAt ? { resetsAt: t.resetsAt } : {}) })
    })
    // Read as text since the greeting (see greet): said again here, the start of a character cut off
    // at the end of that piece would be lost.
    socket.on('data', (piece: string) => {
      const messages = this.reader.read(piece)
      if (this.reader.pending > MAX_LINE) socket.destroy()
      for (const m of messages) this.handle(m as FromHost)
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => this.close())
    // Held since the host's greeting (see greet).
    socket.resume()
  }

  /** Whether a terminal runs in it. */
  runsAny(): boolean {
    return this.running.size > 0 || this.found.size > 0
  }

  /** A stop requested during connection is applied just after the greeting. Until then,
   * neither the greeting nor a following status should put that work back on the resume list. */
  private reportFound(id: string, status: TrackedStatus): void {
    if (this.machine ? sessionsThere.get(id) === 'removed' : endOnceFound.has(id)) return
    foundStatusListener?.(id, status)
  }

  /** Writes to a session, however much it is. */
  write(id: string, data: string): void {
    for (const piece of writePieces(data)) this.send({ t: 'write', id, data: piece })
  }

  send(message: ToHost): void {
    if (!this.closed) this.socket.write(messageLine(message))
  }

  /** Has a program end, with all it started, and looks to it that it does (see notStopped.ts). */
  endOne(id: string, pid: number, cwd?: string): void {
    if (this.closed) return
    const title = titleToKeep(id)
    this.askedToEnd.add(pid)
    this.send({ t: 'kill', id, ...(title ? { title } : {}) })
    endAsked(this, id, pid, cwd)
  }

  endAgain(id: string, pid: number): void {
    this.send({ t: 'end-again', id, pid })
  }

  /**
   * Whether what it passes on about a session may be taken: any, from this computer's host; from
   * another machine's, only about a session whose terminal it runs (a hook there, or anything else
   * there, may not speak for one of this computer's).
   */
  private runs(sessionId: unknown): boolean {
    return !this.machine || (typeof sessionId === 'string' && this.sessions().includes(sessionId))
  }

  askedOrRunning(id: string): boolean {
    return [...this.asked.values()].some((asked) => asked.id === id) || this.sessions().includes(id)
  }

  /** The sessions whose terminals it runs, taken up or not. */
  sessions(): string[] {
    return [...new Set([...[...this.running.values()].filter((t) => !t.ended).map((t) => t.id), ...this.found.keys()])]
  }

  private readonly reading = new Map<number, (output: RecentOutput | null) => void>()

  /** What a terminal printed lately; null for one that ended, or a host of an earlier version. */
  read(id: string): Promise<RecentOutput | null> {
    if (this.closed || !this.reads) return Promise.resolve(null)
    const rid = this.nextRid++
    return new Promise((resolve) => {
      const done = (output: RecentOutput | null) => {
        clearTimeout(timer)
        this.reading.delete(rid)
        resolve(output)
      }
      const timer = setTimeout(() => done(null), READ_MS)
      this.reading.set(rid, done)
      this.send({ t: 'read', rid, id })
    })
  }

  spawn(id: string, spawn: HostSpawn, kind: HostProcessKind = 'terminal'): Promise<HostedTerminal> {
    if (this.closed) return Promise.reject(new Error('The session host is not running'))
    const rid = this.nextRid++
    return new Promise((resolve, reject) => {
      const stopWaiting = awakeTimeout(() => {
        this.asked.delete(rid)
        if (this.givenUp.size >= 100) this.givenUp.clear()
        this.givenUp.set(rid, { id, at: Date.now() })
        console.warn(`The session host did not start ${id} within ${SPAWN_MS / 1000} s`)
        reject(new Error('The session host did not start the terminal'))
      }, SPAWN_MS)
      this.asked.set(rid, { id, source: spawn.statusSource ?? 'none', done: (t) => (t instanceof Error ? reject(t) : resolve(t)), stopWaiting })
      this.send({ t: 'spawn', rid, id, kind, spawn })
    })
  }

  /** Tells of an agent's program that runs here: only a plain shell has no status to read. */
  private agentRuns(pid: number, source: StatusSource): void {
    if (this.machine === null && source !== 'none') agentRunsListener?.(pid, true)
  }

  /**
   * Takes up a terminal the host ran before this app came; what it printed lately comes first.
   * `source`: what its status is read from, if this is to keep it (a host that keeps none).
   */
  adopt(id: string, source: StatusSource): { terminal: HostedTerminal; agentEnded: boolean; cwd?: string; source: StatusSource } | null {
    const t = this.found.get(id)
    if (!t || this.closed) return null
    this.found.delete(id)
    const terminal = new HostedTerminal(this, id, t.pid, t.status && t.source ? { status: t.status, source: t.source, ...(t.end ? { end: t.end } : {}), ...(t.resetsAt ? { resetsAt: t.resetsAt } : {}) } : null, source)
    this.running.set(`${id}\n${t.pid}`, terminal)
    // Of one that has ended with its shell left open the host still gives the process ID, which may be
    // another program's by now: only one the host says still runs.
    if (!t.agentEnded && t.status && t.status !== 'exited') this.agentRuns(t.pid, t.source ?? source)
    // Before anything is written to it: the host keeps what it prints till this comes, and tells it then as
    // output of before, the answer to what was written among it. The reply comes no sooner than the next turn.
    this.send({ t: 'attach', id, pid: t.pid })
    return { terminal, agentEnded: t.agentEnded === true, cwd: t.cwd, source: t.source ?? source }
  }

  private handle(m: FromHost): void {
    if (!m || typeof m !== 'object') return
    switch (m.t) {
      case 'spawned': {
        const asked = this.asked.get(m.rid)
        if (!asked) {
          const late = this.givenUp.get(m.rid)
          this.givenUp.delete(m.rid)
          if (late) console.warn(`The session host answered about ${late.id} ${Math.round((Date.now() - late.at) / 1000)} s after the app stopped waiting: ${m.ok ? `started, process ${m.pid}` : 'not started'}`)
          // Its session was told it did not start: it does not run on unseen. One asked for again since
          // has ended it in the host already, and is not ended in its place.
          if (late && m.ok && !this.askedOrRunning(late.id)) this.endOne(late.id, m.pid)
          return
        }
        this.asked.delete(m.rid)
        asked.stopWaiting()
        if (!m.ok) {
          asked.done(new Error(m.error))
          return
        }
        const terminal = new HostedTerminal(this, asked.id, m.pid, null, asked.source)
        this.running.set(`${asked.id}\n${m.pid}`, terminal)
        this.agentRuns(m.pid, asked.source)
        asked.done(terminal)
        return
      }
      case 'load':
        if (Number.isFinite(m.usedMB) && Number.isFinite(m.heapMB)) this.load = { usedMB: m.usedMB, heapMB: m.heapMB, at: Date.now() }
        return
      case 'data':
      case 'replay':
        this.running.get(`${m.id}\n${m.pid}`)?.received(m.data, m.t === 'replay', m.t === 'replay' ? m.size : undefined)
        return
      case 'read':
        this.reading.get(m.rid)?.(typeof m.data === 'string' && m.size ? { data: m.data, size: m.size } : null)
        return
      case 'exit': {
        const key = `${m.id}\n${m.pid}`
        const terminal = this.running.get(key)
        const untaken = this.found.get(m.id)?.pid === m.pid
        if ((terminal || untaken) && !this.machine && connection === this && !this.askedToEnd.has(m.pid)) {
          mayEndWithHost?.(m.id, m.exitCode === 0 ? 0 : WITH_IT_MS)
        }
        this.running.delete(key)
        this.justEnded = [...this.justEnded.filter((e) => Date.now() - e.at < JUST_BEFORE_MS), { at: Date.now(), code: m.exitCode, id: m.id, asked: this.askedToEnd.delete(m.pid) }]
        endedNow(this, m.pid)
        if (this.machine === null) agentRunsListener?.(m.pid, false)
        if (untaken) this.found.delete(m.id)
        if (untaken && !terminal) foundStatusListener?.(m.id, { status: 'exited', source: 'none' })
        terminal?.end(m.exitCode, typeof m.error === 'string' ? m.error.slice(0, 4096) : undefined, typeof m.tail === 'string' ? m.tail : undefined)
        return
      }
      case 'status': {
        if (typeof m.status !== 'string' || typeof m.source !== 'string') return
        const status: TrackedStatus = { status: m.status, source: m.source, ...(m.turnFailed ? { turnFailed: true } : {}), ...(m.end ? { end: m.end } : {}), ...(typeof m.resetsAt === 'number' ? { resetsAt: m.resetsAt } : {}) }
        const terminal = this.running.get(`${m.id}\n${m.pid}`)
        // The final status can precede the exit code, which tells us whether it
        // counts with the host if the connection goes next.
        if (status.status === 'exited' && (terminal || this.found.get(m.id)?.pid === m.pid) && !this.machine && connection === this && !this.askedToEnd.has(m.pid)) {
          mayEndWithHost?.(m.id, WITH_IT_MS)
        }
        if (terminal) return terminal.setStatus(status)
        // Not taken up yet: kept with it, for when it is, and told on.
        const t = this.found.get(m.id)
        if (t?.pid !== m.pid) return
        t.status = status.status
        t.source = status.source
        t.end = status.end
        t.resetsAt = status.resetsAt
        this.reportFound(m.id, status)
        return
      }
      case 'hook-event':
        if (m.event && typeof m.event === 'object' && this.runs(m.event.sessionId)) hookHandlers?.event(m.event, this.machine ?? undefined)
        return
      case 'status-line':
        if (this.runs(m.sessionId)) hookHandlers?.statusLine(m.payload, typeof m.sessionId === 'string' ? m.sessionId : '', this.machine ?? undefined)
        return
      case 'hook-permission': {
        const rid = m.rid
        const answer = (reply: string | null) => {
          if (this.prompts.delete(rid)) this.send({ t: 'hook-answer', rid, reply })
        }
        this.prompts.set(rid, () => {})
        const held =
          typeof m.sessionId === 'string' &&
          this.runs(m.sessionId) &&
          !!hookHandlers?.permission(m.sessionId, m.body, answer, (gone) => {
            if (this.prompts.has(rid)) this.prompts.set(rid, gone)
          })
        if (!held) answer(null)
        return
      }
      case 'hook-gone': {
        const gone = this.prompts.get(m.rid)
        this.prompts.delete(m.rid)
        gone?.()
        return
      }
      case 'cli': {
        const rid = m.rid
        // From another machine, only for a session this connection runs: answered as from there (see farCli.ts in @oyakata/core).
        if (this.machine && !(typeof m.sessionId === 'string' && this.runs(m.sessionId))) {
          this.send({ t: 'cli-answer', rid, reply: { ok: false, message: 'oyakata: this session is not running in the app' } })
          return
        }
        const asked = hookHandlers && typeof m.sessionId === 'string' ? hookHandlers.cli(m.payload, m.sessionId, this.machine ?? undefined) : Promise.resolve<CliReply>({ ok: false, message: 'oyakata: the app cannot take this request' })
        void asked
          .catch((err: unknown): CliReply => ({ ok: false, message: `oyakata: ${err instanceof Error ? err.message : String(err)}` }))
          .then((reply) => this.send({ t: 'cli-answer', rid, reply }))
        return
      }
      default:
      // A kind of message this app does not know: left alone.
    }
  }

  /** What there is to say of it as it goes, for the log. */
  seen(): HostSeen {
    const now = Date.now()
    return {
      programs: this.sessions().length,
      endedBefore: this.justEnded.filter((e) => now - e.at < JUST_BEFORE_MS).map((e) => e.code),
      ...(this.load ? { load: { usedMB: this.load.usedMB, heapMB: this.load.heapMB, secondsAgo: Math.round((now - this.load.at) / 1000) } } : {}),
      freeMB: Math.round(freemem() / 1024 / 1024),
    }
  }

  /** Whether the app let go of the host, to run on with its terminals. */
  private left = false

  /** The host went: whatever it ran has ended, and whatever was asked of it will not come. */
  private close(): void {
    if (this.closed) return
    const seen = this.seen()
    this.closed = true
    for (const asked of this.asked.values()) {
      asked.stopWaiting()
      asked.done(new Error('The session host stopped'))
    }
    this.asked.clear()
    for (const done of [...this.reading.values()]) done(null)
    // Left to run on (see leave), its terminals have not ended: ending them here would clear away
    // what their running agents still use (their settings files, say). Those of another machine may
    // run on there too: only the connection went, and they are told so.
    if (this.machine && !this.left && !machinesLeft) machineLost?.(this.machine, this.sessions())
    // One the app ends or leaves is let go of first (see onClose where it is made): this one went by itself.
    if (!this.machine && !this.left && connection === this) {
      // A stop counts as soon as it is requested, even when the host never
      // acknowledges it. A replacement with the same session ID has its own PID.
      const stopped = new Set<string>()
      for (const t of this.running.values()) if (!t.ended && !this.askedToEnd.has(t.pid)) stopped.add(t.id)
      for (const t of this.found.values()) if (!this.askedToEnd.has(t.pid)) stopped.add(t.id)
      for (const e of this.justEnded) if (e.code !== 0 && !e.asked && Date.now() - e.at < WITH_IT_MS) stopped.add(e.id)
      hostStoppedListener?.([...stopped])
    }
    // No `exit` comes for these any more, and Windows gives their process IDs to other programs later.
    if (!this.machine) for (const terminal of this.running.values()) agentRunsListener?.(terminal.pid, false)
    if (!this.left) for (const terminal of this.running.values()) terminal.end(-1, this.machine ? MACHINE_CONNECTION_LOST : undefined)
    this.running.clear()
    const untaken = [...this.found.keys()]
    this.found.clear()
    // The prompts it held are let go with it: the agents ask in their own screens.
    for (const gone of this.prompts.values()) gone()
    this.prompts.clear()
    endingHostGone(this)
    this.onClose(untaken, seen)
    this.closedDone()
  }

  stop(): void {
    this.socket.destroy()
  }

  /**
   * Sends a last message and closes the pipe once it has gone out (or after `ms`). Ended politely: closed
   * at once, a host in the middle of passing on output finds the pipe gone and never reads the message.
   */
  leave(message: ToHost, ms: number): Promise<void> {
    if (this.closed) return Promise.resolve()
    this.left = true
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.socket.destroy()
        done()
      }, ms)
      this.socket.end(messageLine(message), () => {
        clearTimeout(timer)
        done()
      })
    })
  }
}

/**
 * Sends a last message to a host that has not answered yet, and closes the socket once it is written (or
 * after `ms`): it stays there for the host, which passes nothing on before it has read it. Not ended
 * politely, as in HostConnection.leave: on Windows that waits for the host to read it all, and an app that
 * goes would not be gone before a host held up is there again.
 */
function leaveUnanswered(socket: Duplex, message: ToHost, ms: number): Promise<void> {
  return new Promise((done) => {
    const close = () => {
      clearTimeout(timer)
      socket.destroy()
      done()
    }
    const timer = setTimeout(close, ms)
    socket.write(messageLine(message), close)
  })
}

/**
 * A terminal run in this process, when the host cannot be. Below normal priority unless turned
 * off, as the host's are (see sessionPriority.ts), but on all of the app's processors: only the
 * host keeps to fewer. A change of the setting applies to those started next.
 */
function inProcess(spawn: HostSpawn): Terminal {
  // Loaded here: with a host running the app needs none of it, and its built part takes several ms to load.
  const pty = require('node-pty') as typeof import('node-pty')
  let p = startAsSession(() => pty.spawn(spawn.file, spawn.args, { name: 'xterm-256color', cols: spawn.cols, rows: spawn.rows, cwd: spawn.cwd, env: spawn.env }))
  const pid = p.pid
  let size = { cols: spawn.cols, rows: spawn.rows }
  let killed = false
  let cursorAsked = false
  let ended = false
  const kept = new OutputTail()
  const output = new Listeners<{ data: string; again: boolean; size?: TerminalSize }>()
  const exit = new Listeners<TerminalExit>()
  // Its status is kept here, as the host would keep it.
  const statuses = new Listeners<TrackedStatus>()
  const tracker = new StatusTracker(spawn.statusSource ?? 'none', (s) => statuses.emit(s))
  const printed = (d: string) => {
    kept.add(cursorAsked ? d.split(CURSOR_QUESTION).join('') : d)
    tracker.output(d)
    output.emit({ data: d, again: false })
  }
  // As in the host: a shell started after an agent that ended by itself (see HostSpawn.then).
  const watch = (q: IPty, first: boolean) => {
    q.onData(printed)
    q.onExit(({ exitCode }) => {
      if (first && spawn.then && !killed) {
        printed(AGENT_ENDED_MARK)
        try {
          // Going on from where the agent left the cursor (see spawnTerminal in the host).
          const then = spawn.then
          const shell = startAsSession(() => pty.spawn(then.file, then.args, { name: 'xterm-256color', cols: size.cols, rows: size.rows, cwd: spawn.cwd, env: spawn.env, conptyInheritCursor: true } as IWindowsPtyForkOptions))
          p = shell
          cursorAsked = true
          setTimeout(() => {
            if (!cursorAsked || p !== shell) return
            cursorAsked = false
            shell.write(CURSOR_AT_TOP)
          }, CURSOR_ANSWER_MS)
          watch(p, false)
          return
        } catch {
          // It cannot be started: the terminal ends.
        }
      }
      ended = true
      tracker.exited()
      tracker.dispose()
      exit.emit({ exitCode, tail: kept.text() })
    })
  }
  watch(p, true)
  tracker.started()
  return {
    pid,
    write: (d) => {
      if (cursorAsked && CURSOR_ANSWER.test(d)) cursorAsked = false
      p.write(d)
      tracker.input(d)
    },
    resize: (cols, rows) => {
      size = { cols, rows }
      p.resize(cols, rows)
    },
    kill: () => {
      killed = true
      p.kill()
    },
    onData: (listener) => output.add(({ data, again, size }) => listener(data, again, size)),
    onExit: (listener) => exit.add(listener),
    onStatus: (listener) => {
      statuses.add(listener)
      listener(tracker.current())
    },
    statusHook: (event) => tracker.hook(event),
    approvalAnswered: () => tracker.approvalAnswered(),
    recent: async () => (ended ? null : { data: kept.text(), size }),
    replay: () => {
      if (ended) return false
      queueMicrotask(() => {
        if (!ended) output.emit({ data: kept.again(), again: true, size })
      })
      return true
    },
  }
}

let dataDir = ''
let hostScript = ''
/** The Electron the host's copy is made of, where the host's copies go, and the terminal library's folder. */
let runtime: HostRuntime | null = null
let hostHome = ''
let ptyDir = ''
let linkRuntime = false
/** The program the host the app talks to runs on (see sessionHostOutlivesUpdate). */
let hostExe = ''
/** The mark of the host found running when the app started, and the copy of the runtime it runs on: both are kept. */
let foundFingerprint = ''
let foundRuntime = ''
let connecting: Promise<HostConnection | null> | null = null
let connection: HostConnection | null = null
/** The host's process, from the moment it is started (or found). */
let hostProcess: HostProcess | null = null
/** The host's process last started or found, kept after it is stopped, to wait for it to end. */
let lastHost: HostProcess | null = null
/** After the host could not be started, the terminals run in this process. */
let hostUnavailable = false
/** An installed app, not a development build: it goes on with a host of an earlier version where it can (see hostRenewal.ts). */
let installed = false
/** Why the host found running, an earlier version's, is replaced; null when the app goes on with it. */
let replacedBecause: string | null = null
let ownFingerprint: string | null = null
/** The mark of the host this app would start. Tests may give one, which the host they start is then told to say as well. */
function fingerprint(): string {
  ownFingerprint ??= process.env.OYAKATA_HOST_FINGERPRINT || hostFingerprint(hostScript, ptyVersion(), runtimeLabel(process.versions))
  return ownFingerprint
}

/**
 * Where the host's script is and where it writes what it is (the app's data folder); the Electron
 * its copy is made of (or null, to run it from the app's own files), the folder its copies go in (`home`), and the terminal library's
 * folder; and whether this is an installed app (see hostRenewal.ts). With `OYAKATA_SESSION_HOST=0`,
 * every terminal runs in this process.
 */
export function initSessionHost(options: { dataDir: string; script: string; runtime: HostRuntime | null; home: string; ptyDir: string; linkRuntime: boolean; installed: boolean }): void {
  dataDir = options.dataDir
  hostScript = options.script
  runtime = options.runtime
  hostHome = options.home
  ptyDir = options.ptyDir
  linkRuntime = options.linkRuntime
  installed = options.installed
  if (process.env.OYAKATA_SESSION_HOST === '0') hostUnavailable = true
}

/** How the host is started: on what, and from where. */
interface HostLaunch {
  exe: string
  script: string
  cwd?: string
}
let launching: Promise<HostLaunch> | null = null

/** The host's copy, made once; or, when the copy cannot be made, the app's own files. */
function hostLaunch(): Promise<HostLaunch> {
  launching ??= (async () => {
    if (runtime && fingerprint()) {
      try {
        const files = await copyHostFiles({ home: hostHome, runtime, script: hostScript, ptyDir, fingerprint: fingerprint(), linkRuntime })
        return { exe: files.exe, script: files.script, cwd: files.dir }
      } catch (err) {
        console.warn('The session host runs from the app\'s own files: its copy could not be made:', err)
      }
    }
    return { exe: process.execPath, script: hostScript }
  })()
  return launching
}

/** Once the host is found or started: the copies no host uses any more go, and the sockets of hosts gone. */
let pruned = false
function pruneOnce(): void {
  if (pruned) return
  pruned = true
  void pruneHostSockets(dataDir, notedPipe())
  if (!runtime || !hostHome) return
  const keep = [runtimeFolder(runtime), fingerprint(), foundFingerprint, foundRuntime].filter(Boolean)
  void pruneHostFiles(hostHome, keep)
}

const infoFile = (): string => join(dataDir, HOST_INFO_FILE)

/** Where the host the note names listens, or ''. */
function notedPipe(): string {
  try {
    const { pipe } = JSON.parse(readFileSync(infoFile(), 'utf8')) as Partial<HostInfo>
    return typeof pipe === 'string' ? pipe : ''
  } catch {
    return ''
  }
}

/** Removes the host's note, if it is the one of the host with this process ID. */
function removeNote(pid: number): void {
  try {
    const info = JSON.parse(readFileSync(infoFile(), 'utf8')) as Partial<HostInfo>
    if (info.pid === pid) rmSync(infoFile(), { force: true })
  } catch {
    // Not there, or not readable: nothing of its to remove.
  }
}

/**
 * Says hello on a socket to the host and resolves with its answer, or null. What the host says after
 * it (a status that changed, a prompt an agent holds) can come in the same piece: it is put back,
 * and the socket waits for whoever goes on with it (see HostConnection). `ms` null: for as long as it is connected.
 */
function greet(socket: Socket, token: string, ms: number | null): Promise<Extract<FromHost, { t: 'hello' }> | null> {
  return new Promise((resolve) => {
    let got = ''
    const stopWaiting = ms === null ? () => {} : awakeTimeout(() => finish(null), ms)
    const finish = (answer: Extract<FromHost, { t: 'hello' }> | null) => {
      stopWaiting()
      socket.off('data', onData)
      resolve(answer)
    }
    const onData = (piece: string) => {
      got += piece
      for (let end = got.indexOf('\n'); end >= 0; end = got.indexOf('\n')) {
        const answer = new MessageReader().read(got.slice(0, end + 1))[0] as FromHost | undefined
        got = got.slice(end + 1)
        if (!answer) continue
        socket.pause()
        if (got) socket.unshift(got, 'utf8')
        finish(answer.t === 'hello' ? answer : null)
        return
      }
    }
    socket.setEncoding('utf8')
    socket.on('data', onData)
    socket.on('error', () => finish(null))
    socket.on('close', () => finish(null))
    socket.on('connect', () => socket.write(messageLine({ t: 'hello', token, protocol: HOST_PROTOCOL })))
  })
}

/** The keys of the hooks' endpoint a host's hello gives, if it runs one. */
function hooksOf(hello: Extract<FromHost, { t: 'hello' }>): HostHooks | null {
  const hooks = hello.hooks && typeof hello.hooks.port === 'number' && typeof hello.hooks.secret === 'string' && typeof hello.hooks.sharedKey === 'string' ? hello.hooks : null
  // The hooks' addresses are made from these: never in the log.
  hideInLog(hooks?.secret)
  hideInLog(hooks?.sharedKey)
  return hooks
}

const endingOf = (hello: Extract<FromHost, { t: 'hello' }>): readonly HostEnding[] | null => (Array.isArray(hello.ending) ? hello.ending : null)

/** Says in the log that the host went by itself, and why, as far as that can be told. */
async function tellLost(seen: HostSeen): Promise<void> {
  // Read at once: the next host is started, or looked for, meanwhile.
  const said = takeHostEnd(dataDir)
  const proc = hostProcess
  await proc?.ended(1000)
  const exit = proc?.running() ? 'runs' : proc?.code?.()
  console.warn(hostLostLine(said, { ...seen, exit }))
}

function connectionOn(socket: Socket, hello: Extract<FromHost, { t: 'hello' }>): HostConnection {
  const hooks = hooksOf(hello)
  const c = new HostConnection(socket, hello.terminals ?? [], hooks, hello.keepsStatus === true, hello.shellAfter === true, hello.reads === true, (untaken, seen) => {
    // A host the app ends or leaves is let go of first (see endHost and leaveSessionHost): this
    // one went by itself, and took its terminals with it.
    if (connection !== c) return
    connection = null
    void tellLost(seen)
    // Those no window took up ended with it too: nothing else says so.
    for (const id of untaken) foundStatusListener?.(id, { status: 'exited', source: 'none' })
  }, null, endingOf(hello), hello.execPath, typeof hello.renewal === 'number' ? hello.renewal : null)
  // How its sessions share the computer, as the settings say now (see sessionCpu.ts).
  c.send({ t: 'cpu', ...cpuShare() })
  return c
}

/** The session hosts of other machines (see machineHost.ts), by machine. */
const machineHosts = new Map<string, HostConnection>()
/** How long a host reached as the app quits has to end, when asked to stop. */
const LATE_HOST_STOP_MS = 3_000
let machineLost: ((machine: string, sessions: readonly string[]) => void) | null = null

/** Told when the connection to another machine's host goes by itself, before its sessions are said to have ended. */
export function onMachineLost(listener: (machine: string, sessions: readonly string[]) => void): void {
  machineLost = listener
}

/** Set as the app quits: its hosts there were asked to stop, or are left running for an update. */
let machinesLeft: 'stop' | 'stay' | null = null
/** Those being reached: one at a time for each machine, however many ask. */
const reachingMachines = new Map<string, Promise<MachineReached>>()

interface MachineOwn {
  fingerprint: string
  replace?: boolean
  taken(terminals: HostTerminal[]): HostTerminal[]
  /** How its connect is started, and how long it has to answer, when not as usual (see reachQuietly). */
  start?: typeof startOn
  ms?: number
}

/** Whether another machine's host was reached; or why not, and, when its sessions would end, why and how many. */
export type MachineReached = { ok: true } | { ok: false; error: string; said?: string; replacing?: Replacing }

/**
 * The session host on another machine, reached through its connect (`command`, started there; see
 * machineHost.ts). One for each machine, kept till it closes; asked again while it is being reached,
 * the same answer. What it says it runs is told as this computer's host's is. It is given no hooks'
 * address here (its sessions' hooks are its own), and the priority its sessions run at there (see
 * cpuShareOn). One there that must be replaced while sessions run in it is replaced only when
 * `own.replace`.
 * `own.taken`: of the terminals it says it runs, those taken up (see terminalsOn).
 */
export function connectToMachine(machine: Machine, command: readonly string[], own: MachineOwn): Promise<MachineReached> {
  if (machinesLeft) return Promise.resolve({ ok: false, error: 'Oyakata is quitting' })
  const key = `${machine.kind}:${machine.name}`
  const now = machineHosts.get(key)
  if (now && !now.closed) return Promise.resolve({ ok: true })
  const reaching = reachingMachines.get(key)
  if (reaching) return reaching
  const asked = reachMachine(key, machine, command, own).finally(() => reachingMachines.delete(key))
  reachingMachines.set(key, asked)
  return asked
}

async function reachMachine(key: string, machine: Machine, command: readonly string[], own: MachineOwn): Promise<MachineReached> {
  const opened = await openMachineHost(machine, command, own, own.start, own.ms)
  if ('error' in opened) return { ok: false, error: opened.error, ...(opened.said ? { said: opened.said } : {}), ...(opened.replacing ? { replacing: opened.replacing } : {}) }
  const { stream, hello, run } = opened
  // Reached as the app quits: it is not used. Asked to stop, it stops as the others did; left for
  // an update, it runs on with what it ran.
  if (machinesLeft) {
    if (machinesLeft === 'stop') {
      // Its connection stays till the host has ended it, or a little: stopped at once, it may cut
      // the stop off before it gets there.
      stream.end(messageLine({ t: 'stop' }))
      await Promise.race([run.ended, new Promise((done) => setTimeout(done, LATE_HOST_STOP_MS))])
    } else stream.destroy()
    run.stop()
    return { ok: false, error: 'Oyakata is quitting' }
  }
  const c = new HostConnection(stream, own.taken(hello.terminals ?? []), hooksOf(hello), hello.keepsStatus === true, hello.shellAfter === true, hello.reads === true, (untaken) => {
    if (machineHosts.get(key) === c) machineHosts.delete(key)
    run.stop()
    console.warn(`The session host on ${key} went`)
    for (const id of untaken) foundStatusListener?.(id, { status: 'exited', source: 'none' })
  }, key, endingOf(hello), hello.execPath, typeof hello.renewal === 'number' ? hello.renewal : null)
  machineHosts.set(key, c)
  // Before any session of this app starts there: until told, a host starts them below normal.
  c.send({ t: 'cpu', ...cpuShareOn(machine.kind) })
  holdOpen(machine, hello.pid)
  // Its connect ended (the machine shut down, the network went): so did the connection.
  void run.ended.then(() => stream.destroy())
  return { ok: true }
}

/**
 * The app quits: the hosts it reached on other machines stop, and with them every session they
 * run there, as this computer's host does. Each is this app's own there (its folder is named by the
 * app's id, see connect.ts): another app's, a development build's say, is not asked. Waits for each
 * to close, at most `ms`; quitting goes on whether or not they did. One not reached now, or not
 * told in time, runs on there with what it ran.
 */
export function stopMachineHostsAndWait(ms: number): Promise<void> {
  machinesLeft = 'stop'
  const open = [...machineHosts].filter(([, c]) => !c.closed)
  machineHosts.clear()
  for (const [, c] of open) c.send({ t: 'stop' })
  // One still being reached is asked to stop once it is (see reachMachine): waited for too.
  const reaching = [...reachingMachines.values()]
  if ((!open.length && !reaching.length) || ms <= 0) return Promise.resolve()
  return new Promise<void>((done) => {
    const timer = setTimeout(() => {
      const left = open.filter(([, c]) => !c.closed).map(([key]) => key)
      if (left.length) console.warn(`Not told in time that the session host stopped on ${left.join(', ')}`)
      done()
    }, ms)
    void Promise.all([...open.map(([, c]) => c.whenClosed), ...reaching]).then(() => {
      clearTimeout(timer)
      done()
    })
  })
}

/** An update: the hosts of other machines are left running, and none is reached or used after this. */
export function leaveMachineHosts(): void {
  machinesLeft ??= 'stay'
}

/** The restart an update left them for did not begin, and the app goes on: they are reached again. */
export function rejoinMachineHosts(): void {
  if (machinesLeft === 'stay') machinesLeft = null
}

// The settings changed: the host changes its sessions at once, and those of the WSL distributions do.
onCpuShare((share) => {
  if (connection && !connection.closed) connection.send({ t: 'cpu', ...share })
  for (const [key, c] of machineHosts) if (key.startsWith('wsl:') && !c.closed) c.send({ t: 'cpu', ...cpuShareOn('wsl') })
})

/** Connect only when the note names a live process that answers with the same PID. `reached`: told once something listens where the note says. */
async function connectToNotedHost(info: Partial<HostInfo>, ms: number | null = HOST_FIND_MS, reached?: (pid: number, socket: Socket) => void) {
  const { pid, pipe, token } = info
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || !alive(pid) || typeof pipe !== 'string' || typeof token !== 'string') return null
  hideInLog(token)
  for (;;) {
    let listens = false
    const socket = connect(pipe)
    // Closed again without an answer: a host held up as it was greeted cuts off whoever it has not read in time.
    socket.once('connect', () => {
      listens = true
      reached?.(pid, socket)
    })
    // Neither gone nor refused: it has more waiting to connect than it takes.
    socket.once('error', (err: NodeJS.ErrnoException) => (listens ||= err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED'))
    const hello = await greet(socket, token, ms)
    if (hello?.pid === pid) return { socket, hello }
    socket.destroy()
    if (ms !== null || hello || !listens || !alive(pid) || hostUnavailable) return null
    await new Promise((done) => setTimeout(done, 1000))
    // The app quit meanwhile, or left the host running.
    if (hostUnavailable) return null
  }
}

/** A normal uninstall asks the host to end its sessions before removing the runtime it uses. */
export async function stopSessionHostForUninstall(folder: string, copies: string): Promise<boolean> {
  let info: Partial<HostInfo> | null
  try {
    info = JSON.parse(readFileSync(join(folder, HOST_INFO_FILE), 'utf8')) as Partial<HostInfo> | null
  } catch {
    // The installer separately checks the runtime for a file lock.
    return true
  }
  const answer = info && await connectToNotedHost(info)
  if (!answer) return true
  const { socket, hello } = answer
  try {
    if (typeof hello.execPath !== 'string' || !/^runtime-electron-[^/\\]+[\\/]oyakata-host\.exe$/i.test(relative(copies, hello.execPath))) return true
    const host = foundProcess(hello.pid)
    socket.write(messageLine({ t: 'stop' }))
    // The host can spend up to 30 seconds waiting for its terminal process trees to end.
    await host.ended(35_000)
    return !host.running()
  } finally {
    socket.destroy()
  }
}

/**
 * The host found by its note that has not answered yet: it listens where only it does, so its process
 * is its own. It is waited for however long that takes (a computer with much to do), as another one
 * would run its sessions a second time; one that has stuck is ended by the person (see restartSessionHost).
 */
let notAnswering: (HostProcess & { socket: Socket }) | null = null
/** The sessions ended while a host left running had not answered yet: ended there as soon as it does. */
const endOnceFound = new Set<string>()

/**
 * The host's note, waited for as long as another program holds it: taken for gone, a host would run
 * its sessions on with nobody to see them, and they would be started a second time. Whatever is to be
 * started waits meanwhile, and the windows say so (see noteSlow). It ends when the app quits.
 * One that cannot be read for another reason (no right to) is not waited for: nothing is started, and
 * the sessions say why. Null when there is no host: no note, or none that listens.
 */
async function noteOnceFree(): Promise<string | null> {
  for (let said = false; ; said = true) {
    try {
      return await readWhenFree(infoFile())
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException
      if (code === 'ENOENT' || hostUnavailable) return null
      if (code !== 'EBUSY') {
        if (!(await hostMayListen(dataDir))) return null
        console.warn(`${HOST_INFO_FILE} could not be read (${code}): no session is started, as some may still run`)
        throw new Error(HOST_NOT_KNOWN)
      }
      if (!said) console.warn(`${HOST_INFO_FILE} is held by another program: no session is started until it can be read`)
    }
  }
}

/**
 * A host left running when the app last went, if there is one that answers. Only a host that
 * proves itself (it knows the token, and gives its process ID) is ever ended: one of another
 * version is asked to stop, with all its terminals, and its sessions start again, resuming their
 * conversations. A note nothing answers for is only removed: its process ID may be another
 * program's by now (the computer restarted, say).
 */
async function findHost(): Promise<HostConnection | null> {
  const end = takeHostEnd(dataDir)
  if (end) console.warn(`The session host ended with no app: ${hostEndSaid(end)}`)
  const text = await noteOnceFree()
  if (text === null) return null
  let info: Partial<HostInfo>
  try {
    info = (JSON.parse(text) as Partial<HostInfo> | null) ?? {}
  } catch {
    return null
  }
  const pid = typeof info.pid === 'number' ? info.pid : 0
  const answer = await connectToNotedHost(info, null, (_, socket) => {
    if (!hostUnavailable) notAnswering = { ...foundProcess(pid), socket }
  })
  notAnswering = null
  // The app goes: the host was ended, or told to stay for the next one, which finds it by its note.
  if (hostUnavailable) return null
  if (!answer) {
    removeNote(pid)
    return null
  }
  const found = foundProcess(pid)
  if (answer.hello.protocol === HOST_PROTOCOL) {
    hostProcess = found
    lastHost = found
    hostExe = typeof answer.hello.execPath === 'string' ? answer.hello.execPath : ''
    foundRuntime = copyOf(hostHome, hostExe)
    foundFingerprint = typeof answer.hello.fingerprint === 'string' && /^[0-9a-f]{16}$/.test(answer.hello.fingerprint) ? answer.hello.fingerprint : ''
    // Another version's host speaks these messages too: the app goes on with it, or replaces it at once (see host()).
    replacedBecause = whyReplaced(answer.hello, { fingerprint: fingerprint(), installed })
    if (!replacedBecause && answer.hello.fingerprint !== fingerprint())
      console.info(`A session host of an earlier version runs on, with ${answer.hello.terminals?.length ?? 0} terminals (its code ${foundFingerprint}, this version's ${fingerprint()})`)
    return connectionOn(answer.socket, answer.hello)
  }
  answer.socket.write(messageLine({ t: 'stop' }))
  await found.ended(HOST_FIND_MS)
  answer.socket.destroy()
  removeNote(pid)
  return null
}

async function startHost(): Promise<HostConnection | null> {
  const how = await hostLaunch()
  // The app began to quit meanwhile.
  if (hostUnavailable) return null
  let c = await startHostOn(how, HOST_START_MS)
  // Its copy does not start (the system lacks something it needs, say): it runs from the app's own
  // files, as where no copy is made.
  if (!c && !hostUnavailable && how.exe !== process.execPath) {
    console.warn('The session host could not be started from its copy; it runs from the app\'s own files.')
    c = await startHostOn({ exe: process.execPath, script: hostScript }, HOST_START_AGAIN_MS)
  }
  if (!c && !hostUnavailable) {
    console.warn('The session host could not be started; terminals run in the app.')
    hostUnavailable = true
  }
  return c
}

/**
 * Starts a program, or null when the file is not one the system can start at all (a copy left
 * empty or broken, say): Node throws for that rather than telling of it afterwards.
 */
function spawnOrNull(...args: Parameters<typeof spawnHidden>): ChildProcess | null {
  try {
    return spawnHidden(...args)
  } catch {
    return null
  }
}

function startHostOn(how: HostLaunch, ms: number): Promise<HostConnection | null> {
  const token = randomBytes(32).toString('hex')
  hideInLog(token)
  const pipe = hostPipePath(`oyakata-host-${randomBytes(8).toString('hex')}`, dataDir)
  return new Promise((resolve) => {
    // Its output is read only until it says it listens; nothing of it is held open after that, so
    // the app never waits on it. Started detached: on Windows, a child started otherwise is ended
    // by the system when the app's process ends (Node puts it in a job made to), which would end
    // a host the app asked to stay. It ends itself when the app goes without asking (see
    // src/host/index.ts), and the app stops it when it quits.
    // In its own folder, so it holds none of the app's open (not even as its working folder).
    const env: NodeJS.ProcessEnv = { ...process.env, [HOST_TOKEN_VAR]: token, [HOST_PIPE_VAR]: pipe }
    env.ELECTRON_RUN_AS_NODE = '1'
    const child = spawnOrNull(how.exe, [how.script, dataDir], {
      env,
      ...(how.cwd ? { cwd: how.cwd } : {}),
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true,
    })
    if (!child) {
      console.warn('The session host did not start: the system could not start its program')
      resolve(null)
      return
    }
    const asked = Date.now()
    let listened = 0
    hostExe = how.exe
    // Held at once, so an app that quits while the host starts stops it too.
    const started = startedProcess(child)
    hostProcess = started
    lastHost = started
    let settled = false
    const done = (c: HostConnection | null, why = '') => {
      if (settled) return
      settled = true
      stopWaiting()
      if (!c) {
        // How far it came: the host ends by itself when no app comes to it in time, so its end alone does not tell.
        // Nothing to tell when the app, quitting, ended it as it started.
        const after = (at: number) => `${((at - asked) / 1000).toFixed(1)} s`
        if (!hostUnavailable) console.warn(`The session host did not start: ${why} after ${after(Date.now())}; ${listened ? `it said it listens after ${after(listened)}` : 'it never said it listens'}`)
        child.kill()
        if (hostProcess === started) hostProcess = null
      }
      resolve(c)
    }
    const stopWaiting = awakeTimeout(() => done(null, 'no answer'), ms)
    child.on('error', (err: NodeJS.ErrnoException) => done(null, `could not be started (${err.code ?? 'error'})`))
    child.on('exit', (code, signal) => done(null, `it ended (${signal ?? code})`))
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      if (!text.includes('ready')) return
      listened = Date.now()
      stopWaiting()
      const socket = connect(pipe)
      void greet(socket, token, HOST_ANSWER_MS).then((answer) => {
        if (!answer || answer.protocol !== HOST_PROTOCOL) {
          socket.destroy()
          done(null, answer ? 'it speaks another protocol' : 'it did not answer')
          return
        }
        child.stdout?.destroy()
        child.unref()
        done(connectionOn(socket, answer))
      })
    })
  })
}

/** Whether the host is being started, and has been for HOST_SLOW_MS: told to the windows, whose sessions wait for it. */
let slowToStart = false
let slowListener: (slow: boolean) => void = () => {}
export const hostIsSlow = (): boolean => slowToStart
export function onHostSlow(listener: (slow: boolean) => void): void {
  slowListener = listener
}
function noteSlow(slow: boolean): void {
  if (slow === slowToStart) return
  slowToStart = slow
  slowListener(slow)
}

async function host(): Promise<HostConnection | null> {
  if (hostUnavailable) return null
  if (connection && !connection.closed) return connection
  if (connecting) return connecting
  const stopLooking = awakeTimeout(() => noteSlow(true), HOST_SLOW_MS)
  connecting = (async () => {
    const found = await findHost()
    if (found && replacedBecause) {
      // An earlier version's host that cannot run on with this one (see hostRenewal.ts): replaced at
      // once, before any session is taken up. Its sessions start again on the new one, continuing
      // their conversations, and those cut off mid-turn are asked to go on (as after any restart:
      // see working-sessions.json in index.ts). Meanwhile the host is not marked unavailable: a
      // session started then (a chat-only one, which waits for nothing else) waits for the new one,
      // rather than being told there is none.
      connection = found
      const ending = Date.now()
      const sessions = found.found.size
      await endHost(5000)
      console.warn(`Replaced a session host of other code, as ${replacedBecause}: it ran ${sessions} terminals and took ${((Date.now() - ending) / 1000).toFixed(1)} s to end`)
      // Tests: an old host slow to end, as one with many agents' processes to end is.
      const slow = Number(process.env.OYAKATA_TEST_HOST_STOP_MS)
      if (slow > 0) await new Promise((done) => setTimeout(done, slow))
      replacedBecause = null
      return startHost()
    }
    return found ?? (await startHost())
  })().then((c) => {
    // Before whatever waits for it goes on, so that a terminal's own words come after.
    stopLooking()
    noteSlow(false)
    connection = c
    connecting = null
    // Before whatever waits for the host takes up or starts a session.
    if (c) for (const id of endOnceFound) endFoundOn(c, id)
    endOnceFound.clear()
    if (c) pruneOnce()
    return c
  }, (err: unknown) => {
    // Looked for again with the next start.
    stopLooking()
    noteSlow(false)
    connecting = null
    throw err
  })
  return connecting
}

/**
 * Finds a host left running, or starts one, now, so the first terminal need not wait for it.
 * Resolves with the sessions whose terminals a host left running has; fails when that cannot be told.
 */
export async function prepareSessionHost(): Promise<string[]> {
  const c = await host()
  return c ? [...c.found.keys()] : []
}

/** Starts a terminal: in the host, or in this process when the host cannot be started. */
export async function spawnTerminal(id: string, spawn: HostSpawn): Promise<Terminal> {
  const c = await host()
  return c ? c.spawn(id, spawn) : inProcess(spawn)
}

/**
 * The keys of the hooks' endpoint the host on another machine runs there, if it is reached and runs
 * one: its sessions' hooks post there (see hookEndpoints), and it passes what comes on.
 */
export function machineHookKeys(machine: Machine): HostHooks | null {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  return c && !c.closed ? c.hooks : null
}

/** The connection `machine` is reached by now, the same one as long as it lasts; null without one. */
export function machineConnection(machine: Machine): object | null {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  return c && !c.closed ? c : null
}

/**
 * Takes up a terminal another machine's host ran for session `id` before this app came (closed and
 * started again meanwhile); null when it runs none for it. What it printed lately comes first.
 */
export function adoptOnMachine(machine: Machine, id: string, source: StatusSource): Terminal | null {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  const terminal = c && !c.closed ? (c.adopt(id, source)?.terminal ?? null) : null
  if (terminal) sessionsThere.set(id, 'running')
  return terminal
}

/** Whether the host on `machine`, reached, runs a terminal for session `id` that this app has not taken up. */
export function runsOnMachine(machine: Machine, id: string): boolean {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  return !!c && !c.closed && c.found.has(id)
}

/** Whether the agent of a terminal the host on `machine` runs, not taken up yet, has ended, its shell left open. */
export const agentEndedOnMachine = (machine: Machine, id: string): boolean => machineHosts.get(`${machine.kind}:${machine.name}`)?.found.get(id)?.agentEnded === true

/**
 * Starts a terminal, or a process spoken to in JSON lines (`pipe`), in the session host of another
 * machine, reached already (see connectToMachine). `spawn` is as that machine runs it: its paths,
 * its programs. Never here instead: a session of that machine runs there or not at all.
 */
export function spawnOnMachine(machine: Machine, id: string, spawn: HostSpawn, kind: HostProcessKind = 'terminal'): Promise<Terminal> {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  if (machinesLeft) return Promise.reject(new Error('Oyakata is quitting'))
  if (!c || c.closed) return Promise.reject(new Error(`The session host on ${machine.name} is not reached`))
  sessionsThere.set(id, 'running')
  return c.spawn(id, spawn, kind)
}

/**
 * Whether a terminal started now can be given a shell to start after its first process (see
 * HostSpawn.then): by the host the app talks to, or by the app itself when there is none.
 */
export async function startsShellAfter(): Promise<boolean> {
  const c = await host()
  return c ? c.shellAfter : true
}

/**
 * Starts a process spoken to in JSON lines (see spawnPipe in the host). Only in the host: what it
 * prints comes as a terminal's output does, a chunk at a time; writing sends it lines.
 */
export async function spawnPipe(id: string, spawn: HostSpawn): Promise<Terminal> {
  const c = await host()
  if (!c) throw new Error(HOST_NOT_STARTED)
  return c.spawn(id, spawn, 'pipe')
}

/**
 * The host's hooks' endpoint, if the app is connected to a host that runs one: the sessions'
 * addresses are made from it (see hookEndpoints in hookServer.ts).
 */
export function hostHookKeys(): HostHooks | null {
  return connection && !connection.closed ? connection.hooks : null
}

/** What the terminal a host left running printed lately, while it is not taken up yet (see foundTerminal). */
export async function foundTerminalOutput(id: string): Promise<RecentOutput | null> {
  return foundTerminal(id) && connection ? connection.read(id) : null
}

/** Type into a terminal still running in the host without opening a window or starting a session. */
export function writeFoundTerminal(id: string, data: string): boolean {
  if (!connection || !foundTerminal(id)) return false
  connection.write(id, data)
  return true
}

/** Whether the host can say what its terminals printed: one left running by an earlier version cannot. */
export const hostReads = (): boolean => !connection || connection.closed || connection.reads

/**
 * The terminal a host left running runs for this session, not taken up yet (a tab behind another,
 * a workbench not shown): whether its agent had ended when the app found it. Undefined when there
 * is none (not found yet, too).
 */
export function foundTerminal(id: string): { agentEnded: boolean } | undefined {
  const t = connection && !connection.closed ? connection.found.get(id) : undefined
  return t && { agentEnded: t.agentEnded === true }
}

/** Absence is conclusive only after the local host has reported its terminals. */
export function hostConfirmsStopped(id: string): boolean {
  return !connecting && !!connection && !connection.closed && !connection.askedOrRunning(id)
}

/** Processes still running in the host that this app has not taken up yet. */
export function foundTerminalPids(): { id: string; pid: number; agentEnded: boolean }[] {
  return connection && !connection.closed
    ? [...connection.found.values()].map(({ id, pid, agentEnded }) => ({ id, pid, agentEnded: agentEnded === true }))
    : []
}

/** Whether a host left running runs this session's terminal still, to be taken up. */
export async function adoptable(id: string): Promise<boolean> {
  const c = await host().catch(() => null)
  return !!c?.found.has(id)
}

/**
 * Takes up the session's terminal a session host left running runs, if it does. `source`: what its
 * status is read from, kept here when the host keeps none (one of an earlier version).
 */
export async function adoptTerminal(id: string, source: StatusSource): Promise<{ terminal: Terminal; agentEnded: boolean; cwd?: string; source: StatusSource } | null> {
  const c = await host()
  return c?.adopt(id, source) ?? null
}

/**
 * Ends a session's terminal a host left running runs, not taken up yet (a tab no window has
 * drawn): one of a workbench put to sleep, say. Nothing when there is none. One on another machine
 * is left when the session is only to start `again`: it is taken up then (see adoptOnMachine).
 */
export function endFound(id: string, again = false): void {
  if (connection && !connection.closed) endFoundOn(connection, id)
  // Whether a host left running runs it is not known yet: ended once it is.
  else if (connecting) endOnceFound.add(id)
  if (again) return
  sessionsThere.set(id, 'removed')
  for (const c of machineHosts.values()) endFoundOn(c, id)
}

/** Resolves once the host is found or started; null when that is not being waited for. */
export const hostAwaited = (): Promise<void> | null => connecting?.then(() => {}, () => {}) ?? null

/** What this run of the app did last with a session: had it run on another machine, or ended it. */
const sessionsThere = new Map<string, 'running' | 'removed'>()

/**
 * Of the terminals the host on `machine`, reached, ran before it was reached, ends those whose session
 * was removed meanwhile: ended in this run of the app, or not among `ids`, the sessions the app has
 * (none given says nothing). One this run had running there is kept though it is not among them yet:
 * the connection may have gone before it was. The host there runs this app's sessions only (see farId).
 */
export function keepOnlyOnMachine(machine: Machine, ids: readonly string[]): void {
  const c = machineHosts.get(`${machine.kind}:${machine.name}`)
  const removed = (id: string): boolean => {
    const last = sessionsThere.get(id)
    return last ? last === 'removed' : ids.length > 0 && !ids.includes(id)
  }
  if (!c || c.closed) return
  const gone = [...c.found.keys()].filter(removed)
  for (const id of gone) endFoundOn(c, id)
  if (gone.length) console.warn(`Ended ${gone.length} terminal(s) on ${machine.kind}:${machine.name} whose sessions were removed`)
}

function endFoundOn(c: HostConnection, id: string): void {
  const found = c.found.get(id)
  if (c.closed || !found) return
  c.found.delete(id)
  c.endOne(id, found.pid, found.cwd)
  // Its exit, which comes later, is no longer matched to it: said here.
  foundStatusListener?.(id, { status: 'exited', source: 'none' }, true)
}

/** Told once: a page loaded again (or another window) does not end anything more. */
let keptOnly = false

/**
 * The sessions the app has, from the state it read: of the terminals a host left running, those
 * of any other session end. Only once, and only those the host had when the app found it, never
 * one started since.
 */
export async function keepOnlySessions(ids: string[]): Promise<void> {
  if (keptOnly) return
  keptOnly = true
  const c = await host().catch(() => null)
  if (!c) return
  const wanted = new Set(ids)
  const gone = [...c.found.values()].filter(({ id }) => !wanted.has(id))
  for (const { id } of gone) c.found.delete(id)
  c.send({ t: 'keep-only', ids })
  for (const { id, pid, cwd } of gone) endAsked(c, id, pid, cwd)
}

/**
 * Whether an update can be installed while the host runs on, with its sessions: it runs on a
 * program apart from the app's files (its copy of the runtime the app ships). True too with no
 * host yet (no session would be cut off); false when the terminals run in this process.
 */
export function sessionHostOutlivesUpdate(): boolean {
  if (hostUnavailable) return false
  if (!connection || connection.closed) return !hostProcess
  return outsideApp(hostExe)
}

/**
 * Whether the sessions go on through an update to a version that goes on with hosts from the number
 * `renewal` on (see hostRenewal.ts); null: that version does not say. On other machines too: a host there
 * with a lower one runs on, but its sessions cannot be opened until the person agrees to have it replaced.
 * `machines`: those the sessions are on (as machineKey names them). What runs on one that is not
 * connected is not known: then only a version that raises no number will do.
 */
export function sessionsGoOnWith(renewal: number | null, machines: Iterable<string>): boolean {
  if (!sessionHostOutlivesUpdate()) return false
  const goesOn = (c: HostConnection): boolean => !c.runsAny() || (renewal !== null && c.renewal !== null && c.renewal >= renewal)
  const connected = (c: HostConnection | null | undefined): c is HostConnection => !!c && !c.closed
  if (![connection, ...machineHosts.values()].filter(connected).every(goesOn)) return false
  return (renewal !== null && renewal <= HOST_RENEWAL) || [...machines].every((key) => connected(machineHosts.get(key)))
}

/** Whether a program is apart from the app's files (the folder its own program is in, or on macOS its app bundle). */
function outsideApp(exe: string): boolean {
  if (!exe || exe === process.execPath) return false
  const appFolder = (runtime?.dir ?? dirname(process.execPath)) + sep
  const a = process.platform === 'win32' ? exe.toLowerCase() : exe
  const b = process.platform === 'win32' ? appFolder.toLowerCase() : appFolder
  return !a.startsWith(b)
}

/**
 * Whether a host's process is there, to be ended or left running as the app goes: also one that has not
 * answered yet, and one asked to stop until it has ended. None once it is left (see leaveSessionHost).
 */
export function sessionHostRunning(): boolean {
  return !!lastHost?.running() || !!notAnswering?.running()
}

/**
 * The app goes and leaves the host running, its terminals with it, for `forMs` (null: while any
 * runs), to be found again when the app starts. Resolves once the host has been told. One that has not
 * answered yet reads it behind the hello: with nothing said, it would end as it finds the app gone.
 */
export function leaveSessionHost(forMs: number | null): Promise<void> {
  const c = connection && !connection.closed ? connection : null
  const waited = notAnswering?.socket
  connection = null
  hostProcess = null
  lastHost = null
  notAnswering = null
  hostUnavailable = true
  if (c) return c.leave({ t: 'keep', forMs }, 2000)
  return waited && !waited.destroyed ? leaveUnanswered(waited, { t: 'keep', forMs }, 2000) : Promise.resolve()
}

/**
 * Stops the host, and with it every terminal it runs and all they started (the app is quitting),
 * and waits for it to end: an update's installer must not find the app's files held by it. The
 * host is asked to stop, as it ends the terminals' whole process trees; one that does not answer,
 * or has not connected yet, is ended outright after `ms` (or at once). Its note goes too.
 */
export function stopSessionHostAndWait(ms: number): Promise<void> {
  // Whatever was still starting is not used after this.
  hostUnavailable = true
  return endHost(ms)
}

/**
 * Ends the host, and with it every terminal it runs, and starts a new one, the app going on: for a
 * host that has stuck. `beforeEnd` is told the sessions it runs (taken up or not) just before they
 * end. Resolves with them, to be started again, their conversations continued; null when the
 * terminals run in this process, with no host to restart. Not to be asked again while it goes.
 */
export async function restartSessionHost(ms: number, beforeEnd: (ids: string[]) => void): Promise<string[] | null> {
  // One found that does not answer is ended; what waited for it goes on by itself, on a new one.
  if (notAnswering) {
    console.warn('The session host did not answer, and was ended from the app')
    notAnswering.kill()
    await connecting?.catch(() => null)
    beforeEnd([])
    return []
  }
  // One starting is let finish first: it is the one ended.
  await connecting?.catch(() => null)
  if (hostUnavailable) return null
  const c = connection && !connection.closed ? connection : null
  const ids = c ? c.sessions() : []
  const untaken = c ? [...c.found.keys()] : []
  beforeEnd(ids)
  // Whatever asks for the host meanwhile (a session started) waits for the new one, rather than
  // finding the one ending by its note and taking it for running.
  let handOver: (next: Promise<HostConnection | null>) => void = () => {}
  const waiting = new Promise<HostConnection | null>((done) => {
    handOver = done
  })
  connecting = waiting
  try {
    await endHost(ms)
    // Its terminals are reported ended once its pipe has closed, which can come a moment after its
    // process has: ended outright, it closes at once.
    if (c) await Promise.race([c.whenClosed, new Promise((done) => setTimeout(done, 2000))])
    // Those no window took up end with it too, said here: closing forgets them unsaid.
    for (const id of untaken) foundStatusListener?.(id, { status: 'exited', source: 'none' })
  } finally {
    // The next one now, so the sessions starting again need not wait for it.
    connecting = null
    handOver(host())
    // The restart itself must hear a failure even if no session asked for the host meanwhile.
    await waiting
  }
  console.warn(`The session host was restarted from the app: it ran ${ids.length} sessions`)
  return ids
}

/** Stops the host and waits for it to end (see stopSessionHostAndWait), leaving the app free to start another. */
function endHost(ms: number): Promise<void> {
  // One lost before may have ended already, while another is waited for.
  const proc = [hostProcess, notAnswering, lastHost].find((p) => p?.running())
  const asked = connection && !connection.closed ? connection : null
  connection = null
  hostProcess = null
  if (!proc) {
    asked?.stop()
    return Promise.resolve()
  }
  if (asked) asked.send({ t: 'stop' })
  else proc.kill()
  return proc.ended(asked ? ms : Math.min(ms, 2000)).then(() => {
    if (proc.running()) proc.kill()
    asked?.stop()
    removeNote(proc.pid)
  })
}

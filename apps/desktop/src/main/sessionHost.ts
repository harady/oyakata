// What the sessions run, run by the session host (src/host/index.ts) when it can be started:
// their terminals for now, else in this process as before.
//
// The host is started with Electron's own runtime as plain Node, on a pipe of a random name
// with a token of its own, and connected to once it says it listens. Each terminal is handed
// out as a `Terminal`, which works the same either way. If the host goes away, every terminal
// it ran is reported ended (its session shows so, as when its process ends), and the next
// terminal starts a new host.

import { spawn as spawnProcess, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pty from 'node-pty'
import {
  HOST_INFO_FILE,
  HOST_PIPE_VAR,
  HOST_PROTOCOL,
  HOST_TOKEN_VAR,
  MAX_LINE,
  messageLine,
  readMessages,
  type FromHost,
  type HostInfo,
  type HostSpawn,
  type ToHost,
} from '../shared/hostProtocol'

/** A running terminal, wherever it runs. */
export interface Terminal {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  onData(listener: (data: string) => void): void
  onExit(listener: (e: { exitCode: number }) => void): void
}

/** How long the host has to start and answer before the terminals run in this process instead. */
const HOST_START_MS = 10_000
/** A terminal the host was asked for and never answered about. */
const SPAWN_MS = 15_000

class Listeners<T> {
  private list: ((value: T) => void)[] = []
  add(listener: (value: T) => void): void {
    this.list.push(listener)
  }
  emit(value: T): void {
    for (const l of [...this.list]) l(value)
  }
}

/** A terminal the host runs. */
class HostedTerminal implements Terminal {
  readonly data = new Listeners<string>()
  readonly exit = new Listeners<{ exitCode: number }>()
  ended = false
  constructor(
    private readonly host: HostConnection,
    readonly id: string,
    readonly pid: number,
  ) {}
  write(data: string): void {
    if (!this.ended) this.host.send({ t: 'write', id: this.id, data })
  }
  resize(cols: number, rows: number): void {
    if (!this.ended) this.host.send({ t: 'resize', id: this.id, cols, rows })
  }
  kill(): void {
    if (!this.ended) this.host.send({ t: 'kill', id: this.id })
  }
  onData(listener: (data: string) => void): void {
    this.data.add(listener)
  }
  onExit(listener: (e: { exitCode: number }) => void): void {
    this.exit.add(listener)
  }
  end(exitCode: number): void {
    if (this.ended) return
    this.ended = true
    this.exit.emit({ exitCode })
  }
}

class HostConnection {
  private rest = ''
  private nextRid = 1
  private readonly asked = new Map<number, { id: string; done: (t: HostedTerminal | Error) => void; timer: ReturnType<typeof setTimeout> }>()
  /** Each terminal by its session and process. */
  private readonly running = new Map<string, HostedTerminal>()
  closed = false

  constructor(
    private readonly socket: Socket,
    private readonly onClose: () => void,
  ) {
    socket.setEncoding('utf8')
    socket.on('data', (piece: string) => {
      const read = readMessages(this.rest, piece)
      this.rest = read.rest
      if (this.rest.length > MAX_LINE) socket.destroy()
      for (const m of read.messages) this.handle(m as FromHost)
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => this.close())
  }

  send(message: ToHost): void {
    if (!this.closed) this.socket.write(messageLine(message))
  }

  spawn(id: string, spawn: HostSpawn): Promise<HostedTerminal> {
    if (this.closed) return Promise.reject(new Error('The session host is not running'))
    const rid = this.nextRid++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.asked.delete(rid)
        reject(new Error('The session host did not start the terminal'))
      }, SPAWN_MS)
      this.asked.set(rid, { id, done: (t) => (t instanceof Error ? reject(t) : resolve(t)), timer })
      this.send({ t: 'spawn', rid, id, kind: 'terminal', spawn })
    })
  }

  private handle(m: FromHost): void {
    if (!m || typeof m !== 'object') return
    switch (m.t) {
      case 'spawned': {
        const asked = this.asked.get(m.rid)
        if (!asked) return
        this.asked.delete(m.rid)
        clearTimeout(asked.timer)
        if (!m.ok) {
          asked.done(new Error(m.error))
          return
        }
        const terminal = new HostedTerminal(this, asked.id, m.pid)
        this.running.set(`${asked.id}\n${m.pid}`, terminal)
        asked.done(terminal)
        return
      }
      case 'data':
        this.running.get(`${m.id}\n${m.pid}`)?.data.emit(m.data)
        return
      case 'exit': {
        const key = `${m.id}\n${m.pid}`
        const terminal = this.running.get(key)
        this.running.delete(key)
        terminal?.end(m.exitCode)
        return
      }
      default:
      // A kind of message this app does not know: left alone.
    }
  }

  /** The host went: whatever it ran has ended, and whatever was asked of it will not come. */
  private close(): void {
    if (this.closed) return
    this.closed = true
    for (const asked of this.asked.values()) {
      clearTimeout(asked.timer)
      asked.done(new Error('The session host stopped'))
    }
    this.asked.clear()
    for (const terminal of this.running.values()) terminal.end(-1)
    this.running.clear()
    this.onClose()
  }

  stop(): void {
    this.socket.destroy()
  }
}

/** A terminal run in this process, when the host cannot be. */
function inProcess(spawn: HostSpawn): Terminal {
  const p = pty.spawn(spawn.file, spawn.args, { name: 'xterm-256color', cols: spawn.cols, rows: spawn.rows, cwd: spawn.cwd, env: spawn.env })
  return {
    pid: p.pid,
    write: (data) => p.write(data),
    resize: (cols, rows) => p.resize(cols, rows),
    kill: () => p.kill(),
    onData: (listener) => void p.onData(listener),
    onExit: (listener) => void p.onExit(({ exitCode }) => listener({ exitCode })),
  }
}

let dataDir = ''
let hostScript = ''
let connecting: Promise<HostConnection | null> | null = null
let connection: HostConnection | null = null
/** The host's process, from the moment it is started. */
let hostProcess: ChildProcess | null = null
/** The host's process last started, kept after it is stopped, to wait for it to end. */
let lastHost: ChildProcess | null = null
/** After the host could not be started, the terminals run in this process. */
let hostUnavailable = false

/**
 * Where the host's script is and where it writes what it is (the app's data folder). With
 * `OYAKATA_SESSION_HOST=0`, every terminal runs in this process.
 */
export function initSessionHost(options: { dataDir: string; script: string }): void {
  dataDir = options.dataDir
  hostScript = options.script
  if (process.env.OYAKATA_SESSION_HOST === '0') hostUnavailable = true
}

function startHost(): Promise<HostConnection | null> {
  const token = randomBytes(32).toString('hex')
  const name = `oyakata-host-${randomBytes(8).toString('hex')}`
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`)
  return new Promise((resolve) => {
    let settled = false
    const done = (c: HostConnection | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!c) {
        console.warn('The session host could not be started; terminals run in the app.')
        hostUnavailable = true
        child.kill()
        if (hostProcess === child) hostProcess = null
      }
      resolve(c)
    }
    const timer = setTimeout(() => done(null), HOST_START_MS)
    // Its output is read only until it says it listens; nothing of it is held open after that, so
    // the app never waits on it.
    const child = spawnProcess(process.execPath, [hostScript, dataDir], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', [HOST_TOKEN_VAR]: token, [HOST_PIPE_VAR]: pipe },
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    // Held at once, so an app that quits while the host starts stops it too.
    hostProcess = child
    lastHost = child
    child.on('error', () => done(null))
    child.on('exit', () => done(null))
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      if (!text.includes('ready')) return
      const socket = connect(pipe)
      socket.on('error', () => done(null))
      let rest = ''
      const hello = (piece: string) => {
        const read = readMessages(rest, piece)
        rest = read.rest
        const answer = read.messages[0] as FromHost | undefined
        if (!answer) return
        socket.off('data', hello)
        if (answer.t !== 'hello' || answer.protocol !== HOST_PROTOCOL) {
          socket.destroy()
          done(null)
          return
        }
        // The host says nothing more until it is asked, so nothing came after its answer.
        const c = new HostConnection(socket, () => {
          if (connection === c) connection = null
        })
        child.stdout?.destroy()
        child.unref()
        done(c)
      }
      socket.setEncoding('utf8')
      socket.on('data', hello)
      socket.on('connect', () => socket.write(messageLine({ t: 'hello', token, protocol: HOST_PROTOCOL })))
    })
  })
}

async function host(): Promise<HostConnection | null> {
  if (hostUnavailable) return null
  if (connection && !connection.closed) return connection
  connecting ??= startHost().then((c) => {
    connection = c
    connecting = null
    return c
  })
  return connecting
}

/** Starts the host now, so the first terminal need not wait for it. */
export function prepareSessionHost(): void {
  void host()
}

/** Starts a terminal: in the host, or in this process when the host cannot be started. */
export async function spawnTerminal(id: string, spawn: HostSpawn): Promise<Terminal> {
  const c = await host()
  return c ? c.spawn(id, spawn) : inProcess(spawn)
}

/** Whether the host's process is still there (asked to stop, it takes a moment to end). */
export function sessionHostRunning(): boolean {
  return !!lastHost && lastHost.exitCode === null && lastHost.signalCode === null
}

/**
 * Stops the host, and with it every terminal it runs and all they started (the app is quitting),
 * and waits for it to end: an update's installer must not find the app's files held by it. The
 * host is asked to stop, as it ends the terminals' whole process trees; one that does not answer,
 * or has not connected yet, is ended outright after `ms` (or at once). Its note goes too.
 */
export function stopSessionHostAndWait(ms: number): Promise<void> {
  const child = hostProcess ?? lastHost
  const asked = connection && !connection.closed ? connection : null
  connection = null
  hostProcess = null
  // Whatever was still starting is not used after this.
  hostUnavailable = true
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    asked?.stop()
    return Promise.resolve()
  }
  const removeNote = () => {
    try {
      const file = join(dataDir, HOST_INFO_FILE)
      const info = JSON.parse(readFileSync(file, 'utf8')) as Partial<HostInfo>
      if (info.pid === child.pid) rmSync(file, { force: true })
    } catch {
      // Not there, or not readable: nothing of its to remove.
    }
  }
  if (asked) asked.send({ t: 'stop' })
  else child.kill()
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill()
      asked?.stop()
      removeNote()
      done()
    }, asked ? ms : Math.min(ms, 2000))
    child.once('exit', () => {
      clearTimeout(timer)
      asked?.stop()
      removeNote()
      done()
    })
  })
}

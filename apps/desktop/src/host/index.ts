// The session host: runs what the sessions run for the app, in a process of its own. For now,
// their terminals.
//
// Started by the app's main process (see src/main/sessionHost.ts), with Electron's own
// runtime as plain Node. It listens on a pipe only this user can open, answers only a client
// that gives its token, and runs a terminal for each `spawn` it is asked for, passing on what
// each prints and when it ends. For now it lives as long as the app: when the app goes (or
// never comes), or asks it to stop, it ends every terminal it runs, with all they started, and
// ends.

import { spawnSync } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import type { IPty } from 'node-pty'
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
  type ToHost,
} from '../shared/hostProtocol'

const token = process.env[HOST_TOKEN_VAR] ?? ''
const pipe = process.env[HOST_PIPE_VAR] ?? ''
const dataDir = process.argv[2] ?? ''
// The terminals get the environment the app gives each of them; the token is not in it.
delete process.env[HOST_TOKEN_VAR]
if (!token || !pipe || !dataDir) process.exit(2)

/** The app has this long to come, and to say who it is once it has. */
const FIRST_CLIENT_MS = 15_000
const HELLO_MS = 5_000

const infoFile = join(dataDir, HOST_INFO_FILE)
const terminals = new Map<string, IPty>()
let client: Socket | null = null

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function send(message: FromHost): void {
  if (client && !client.destroyed) client.write(messageLine(message))
}

/**
 * Ends terminals' processes and everything they started (an agent, the servers it runs): the
 * whole tree, which ending the terminal alone does not reach.
 */
function endTrees(pids: number[]): void {
  if (!pids.length) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', ...pids.flatMap((pid) => ['/PID', String(pid)])], { stdio: 'ignore', windowsHide: true, timeout: 10_000 })
    return
  }
  for (const pid of pids) {
    // A terminal's process leads a group of its own.
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, 'SIGKILL')
      } catch {
        // Ended already.
      }
    }
  }
}

/** Stops every terminal with all it started, removes the info file if it is still this host's, and ends. */
function end(code: number): void {
  endTrees([...terminals.values()].map((p) => p.pid))
  terminals.clear()
  try {
    const info = JSON.parse(readFileSync(infoFile, 'utf8')) as Partial<HostInfo>
    if (info.pid === process.pid) rmSync(infoFile, { force: true })
  } catch {
    // Not there, or not readable: nothing of ours to remove.
  }
  process.exit(code)
}

function spawnTerminal(id: string, rid: number, spawn: Extract<ToHost, { t: 'spawn' }>['spawn']): void {
  let p: IPty
  try {
    p = pty.spawn(spawn.file, spawn.args, {
      name: 'xterm-256color',
      cols: Math.max(spawn.cols, 2),
      rows: Math.max(spawn.rows, 2),
      cwd: spawn.cwd,
      env: spawn.env,
    })
  } catch (err) {
    send({ t: 'spawned', rid, ok: false, error: err instanceof Error ? err.message : String(err) })
    return
  }
  terminals.set(id, p)
  const pid = p.pid
  p.onData((data) => send({ t: 'data', id, pid, data }))
  p.onExit(({ exitCode }) => {
    if (terminals.get(id) === p) terminals.delete(id)
    send({ t: 'exit', id, pid, exitCode })
  })
  send({ t: 'spawned', rid, ok: true, pid })
}

function handle(socket: Socket, raw: unknown): void {
  const m = raw as ToHost
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return
  if (socket !== client) {
    // Only the app, which knows the token, is answered; anyone else is cut off.
    if (m.t !== 'hello' || typeof m.token !== 'string' || !same(m.token, token)) {
      socket.destroy()
      return
    }
    client?.destroy()
    client = socket
    clearTimeout(firstClient)
    send({ t: 'hello', protocol: HOST_PROTOCOL, pid: process.pid })
    return
  }
  switch (m.t) {
    case 'spawn':
      if (typeof m.id !== 'string' || typeof m.rid !== 'number' || !m.spawn) return
      // Only terminals so far; any other kind is said to be one this host cannot start.
      if (m.kind !== 'terminal') send({ t: 'spawned', rid: m.rid, ok: false, error: `This host cannot start a process of the kind "${String(m.kind)}"` })
      else spawnTerminal(m.id, m.rid, m.spawn)
      return
    case 'write':
      if (typeof m.data === 'string') terminals.get(m.id)?.write(m.data)
      return
    case 'resize':
      try {
        terminals.get(m.id)?.resize(Math.max(m.cols, 2), Math.max(m.rows, 2))
      } catch {
        // It may have ended between the resize and this call.
      }
      return
    case 'kill': {
      const p = terminals.get(m.id)
      // Forgotten at once, so a terminal started again under the same ID is the one asked for.
      terminals.delete(m.id)
      try {
        p?.kill()
      } catch {
        // Ended already.
      }
      return
    }
    case 'stop':
      end(0)
      return
    default:
    // A kind of message this host does not know: left alone.
  }
}

const server = createServer((socket) => {
  socket.setEncoding('utf8')
  let rest = ''
  const hello = setTimeout(() => {
    if (socket !== client) socket.destroy()
  }, HELLO_MS)
  socket.on('data', (piece: string) => {
    const read = readMessages(rest, piece)
    rest = read.rest
    if (rest.length > MAX_LINE) {
      socket.destroy()
      return
    }
    for (const m of read.messages) handle(socket, m)
  })
  socket.on('error', () => socket.destroy())
  socket.on('close', () => {
    clearTimeout(hello)
    // The app went: so does everything it ran here.
    if (socket === client) end(0)
  })
})

const firstClient = setTimeout(() => end(0), FIRST_CLIENT_MS)
// A host that went wrong does not stay on, holding terminals no one can reach.
process.on('uncaughtException', () => end(1))

server.on('error', () => end(1))
server.listen(pipe, () => {
  if (process.platform !== 'win32') chmodSync(pipe, 0o600)
  const info: HostInfo = { pid: process.pid, pipe, protocol: HOST_PROTOCOL }
  const tmp = `${infoFile}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(info), 'utf8')
  renameSync(tmp, infoFile)
  process.stdout.write('ready\n')
})

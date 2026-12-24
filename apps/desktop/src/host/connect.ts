// Runs on another machine, at the far end of a connection the app made to it (`ssh`, or `wsl.exe`
// for a Linux on this computer): joins that connection's standard streams to the session host
// there, which it starts when none answers.
//
//   node connect.js <this app's id>
//
// The host listens on a socket only its user can open, in a folder of its own for each app that
// comes (`~/.oyakata/data/<id>`), as a host has one client at a time. This program says who it is
// for the app, so the host's token never leaves that machine; the first the app reads is the
// host's answer. In the same write it asks the host to stay when the connection goes (`keep`): the
// host forgets that with each client, and a connection lost before it was asked would end every
// session there.
//
// Whatever goes wrong before that is told in one line on the error output, and it ends with 1.

import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { powershell, psString } from '../main/farWindows'
import { readInTime } from '../main/fileInPlace'
import { hostPipePath } from '../main/hostFiles'
import { COPIES_FILE, type CopiesUsed } from '../shared/farJobs'
import { spawnHidden } from '../shared/hiddenChild'
import { HOST_INFO_FILE, HOST_PIPE_VAR, HOST_PROTOCOL, HOST_TOKEN_VAR, messageLine, type HostInfo } from '../shared/hostProtocol'

/** How long a host has to take a connection: one that runs but does not is not replaced, as its sessions would be lost. */
const REACH_MS = 10_000
/** How long one that takes connections and closes them without an answer is tried again. */
const AGAIN_MS = 30_000
/** How long a host has to start (its files may be read from a slow disk for the first time). */
const START_MS = 30_000

function fail(why: string): never {
  process.stderr.write(`oyakata: ${why}\n`)
  process.exit(1)
}

const id = process.argv[2] ?? ''
if (!/^[0-9a-f]{16}$/.test(id)) fail('connect.js is given the id of the app it is for')
const dataDir = join(homedir(), '.oyakata', 'data', id)

type Where = Pick<HostInfo, 'pipe' | 'token'>
type Noted = Where & Pick<HostInfo, 'pid'>

/** Where the host that runs here noted that it is; null when none did. A note that is there and cannot be read says nothing of that: nothing is started beside it. */
function noted(): Noted | null {
  let text: string
  try {
    text = readInTime(join(dataDir, HOST_INFO_FILE))
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT') return null
    fail(`where the session host there runs could not be read (${code})`)
  }
  try {
    const info = JSON.parse(text) as Partial<HostInfo>
    return typeof info.pid === 'number' && typeof info.pipe === 'string' && typeof info.token === 'string' ? { pid: info.pid, pipe: info.pipe, token: info.token } : null
  } catch {
    return null
  }
}

/**
 * Whether the host noted is this user's and there still: by its process on Windows, elsewhere by its
 * socket (its process may be out of sight, in a container).
 */
function isOwn({ pid, pipe }: Noted): boolean {
  try {
    return process.platform === 'win32' ? runs(pid) : lstatSync(pipe).uid === process.getuid?.()
  } catch {
    return false
  }
}

/** A connection to a host; null when nothing listens there any more. */
function reach(pipe: string): Promise<Socket | null> {
  return new Promise((done) => {
    const socket = connect(pipe)
    const timer = setTimeout(() => fail('the session host there does not answer'), REACH_MS)
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.removeAllListeners('error')
      done(socket)
    })
    socket.once('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') done(null)
      else fail(`the session host there cannot be reached (${err.code ?? err.message})`)
    })
  })
}

/**
 * Says who this is for the app, and resolves with the start of the host's answer; null when the
 * connection closed without one (see answered).
 */
function greet(host: Socket, token: string): Promise<Buffer | null> {
  return new Promise((done) => {
    host.once('data', (piece: Buffer) => {
      host.pause()
      done(piece)
    })
    host.on('error', () => done(null))
    host.on('close', () => done(null))
    host.write(messageLine({ t: 'hello', token, protocol: HOST_PROTOCOL }) + messageLine({ t: 'keep', forMs: null }))
  })
}

/**
 * The host that listens there, with the start of its answer; null when none does. One that closes the
 * connection without an answer was ending (told to stop, it takes connections until all it ran has
 * ended, and an app opened again at once comes in between), and does not listen a moment later; or it
 * was held up, and cuts off whoever it has not read in time (see HELLO_MS in index.ts). That one runs
 * on with its sessions, and is tried again: another beside it would run them a second time.
 */
async function answered({ pipe, token }: Where): Promise<{ socket: Socket; answer: Buffer } | null> {
  for (const end = Date.now() + AGAIN_MS; ; await wait(500)) {
    const socket = await reach(pipe)
    if (!socket) return null
    const answer = await greet(socket, token)
    if (answer) return { socket, answer }
    if (Date.now() > end) fail('the session host there does not answer')
  }
}

/**
 * The environment the host runs in: not what is this connection's own, which would be of no use, and
 * misleading, once it is gone. That goes for an SSH agent passed on from the app's side too.
 */
function hostEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  if (env.SSH_CONNECTION) delete env.SSH_AUTH_SOCK
  for (const name of ['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'SSH_ORIGINAL_COMMAND']) delete env[name]
  return env
}

/** What a host that ended at once most likely ended for: the terminal library does not load on this system. */
function whyNoTerminals(): string {
  try {
    require(join(__dirname, 'node_modules', 'node-pty'))
    return ''
  } catch (err) {
    return `: ${(err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 500)}`
  }
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Starts a program on Windows outside the job this one is in, with its environment and none of its streams: CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW. */
const START_AWAY = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Away {
  [StructLayout(LayoutKind.Sequential)] struct Startup {
    public int Size;
    public IntPtr Reserved, Desktop, Title;
    public int X, Y, Width, Height, Columns, Rows, Fill, Flags;
    public short Show, Reserved2;
    public IntPtr Reserved3, Input, Output, Error;
  }
  [StructLayout(LayoutKind.Sequential)] struct Started { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string program, StringBuilder line, IntPtr process, IntPtr thread, bool inherit, uint flags, IntPtr environment, string folder, ref Startup startup, out Started started);
  public static int Start(string program, string line, string folder) {
    var startup = new Startup();
    startup.Size = Marshal.SizeOf(startup);
    Started started;
    if (!CreateProcessW(program, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 0x09000000, IntPtr.Zero, folder, ref startup, out started)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    return started.ProcessId;
  }
}
'@
`

/**
 * The same on Windows, whose SSH server ends all that a connection started when that closes, detached or
 * not: it keeps them in a job, which it lets a program leave, though Node has no way to ask for that. The
 * host has no stream to say it is ready on, so it is asked for until it can be reached.
 */
async function startAway(where: Where): Promise<Socket> {
  const line = `"${process.execPath}" "${join(__dirname, 'host.js')}" "${dataDir}" away`
  const [program, ...args] = powershell(`${START_AWAY}"oyakata started: $([Away]::Start(${[process.execPath, line, homedir()].map(psString).join(', ')}))"`)
  const asked = spawnHidden(program!, args, { env: { ...hostEnv(), [HOST_TOKEN_VAR]: where.token, [HOST_PIPE_VAR]: where.pipe }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  let wrong = ''
  asked.stdout!.setEncoding('utf8').on('data', (text: string) => (said += text))
  asked.stderr!.setEncoding('utf8').on('data', (text: string) => (wrong += text))
  await new Promise<void>((done) => {
    asked.on('error', (err) => ((wrong = err.message), done()))
    asked.on('close', () => done())
  })
  const pid = Number(/oyakata started: (\d+)/.exec(said)?.[1])
  if (!pid) fail(`the session host could not be started (${wrong.replace(/\s+/g, ' ').trim().slice(0, 500)})`)
  for (const end = Date.now() + START_MS; Date.now() < end; await wait(50)) {
    const socket = await reach(where.pipe)
    if (socket) {
      // What it runs from, for the helper that removes old copies (see running in far.ts).
      writeFileSync(join(dataDir, COPIES_FILE), JSON.stringify({ pid, copies: [dirname(process.execPath), __dirname].map((folder) => basename(folder)) } satisfies CopiesUsed))
      return socket
    }
    if (!runs(pid)) fail(`the session host ended as it started${whyNoTerminals()}`)
  }
  process.kill(pid)
  fail('the session host did not start in time')
}

/** Starts the host beside this script, apart from this connection, and waits until it listens. */
function startHost(where: Where): Promise<Where> {
  return new Promise((done) => {
    // Detached: in a session of its own, so it is not ended with this connection's.
    const child = spawnHidden(process.execPath, [join(__dirname, 'host.js'), dataDir], {
      cwd: homedir(),
      env: { ...hostEnv(), [HOST_TOKEN_VAR]: where.token, [HOST_PIPE_VAR]: where.pipe },
      // Its error output is not read: closed later, a warning written there would end the host.
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true,
    })
    const timer = setTimeout(() => {
      child.kill()
      fail('the session host did not start in time')
    }, START_MS)
    child.on('error', (err) => fail(`the session host could not be started (${err.message})`))
    child.on('exit', (code, signal) => fail(`the session host ended as it started (${signal ?? code})${whyNoTerminals()}`))
    let out = ''
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      out += text
      if (!out.includes('ready')) return
      clearTimeout(timer)
      child.removeAllListeners('exit')
      child.stdout?.destroy()
      child.unref()
      done(where)
    })
  })
}

async function main(): Promise<void> {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const left = noted()
  const found = left && isOwn(left) ? await answered(left) : null
  let socket = found?.socket ?? null
  let answer = found?.answer ?? null
  if (!socket || !answer) {
    // Left by a host that was ended from outside, or by the machine going down.
    if (left && dirname(left.pipe) === dataDir) rmSync(left.pipe, { force: true })
    const where: Where = { pipe: hostPipePath(`oyakata-host-${randomBytes(8).toString('hex')}`, dataDir), token: randomBytes(32).toString('hex') }
    socket = process.platform === 'win32' ? await startAway(where) : await startHost(where).then((w) => reach(w.pipe))
    answer = socket && (await greet(socket, where.token))
    if (!socket || !answer) fail('the session host ended as it started')
  }
  const host = socket
  const over = (): void => {
    process.stdout.write('', () => process.exit(0))
  }
  host.on('error', over)
  host.on('close', over)
  // The connection went: nobody reads any more.
  process.stdout.on('error', () => process.exit(0))
  process.stdout.write(answer)
  process.stdin.pipe(host)
  host.pipe(process.stdout, { end: false })
}

void main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)))

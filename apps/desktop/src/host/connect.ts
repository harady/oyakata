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
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { hostPipePath } from '../main/hostFiles'
import { spawnHidden } from '../shared/hiddenChild'
import { HOST_INFO_FILE, HOST_PIPE_VAR, HOST_PROTOCOL, HOST_TOKEN_VAR, messageLine, type HostInfo } from '../shared/hostProtocol'

/** How long a host has to take a connection: one that runs but does not is not replaced, as its sessions would be lost. */
const REACH_MS = 10_000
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

/** Where the host that runs here noted that it is; null when none did. */
function noted(): Where | null {
  try {
    const info = JSON.parse(readFileSync(join(dataDir, HOST_INFO_FILE), 'utf8')) as Partial<HostInfo>
    return typeof info.pipe === 'string' && typeof info.token === 'string' ? { pipe: info.pipe, token: info.token } : null
  } catch {
    return null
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

/** Starts the host beside this script, apart from this connection, and waits until it listens. */
function startHost(): Promise<Where> {
  const where: Where = { pipe: hostPipePath(`oyakata-host-${randomBytes(8).toString('hex')}`, dataDir), token: randomBytes(32).toString('hex') }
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
  let where = noted()
  let socket = where && (await reach(where.pipe))
  if (!where || !socket) {
    // Left by a host that was ended from outside, or by the machine going down.
    if (where && dirname(where.pipe) === dataDir) rmSync(where.pipe, { force: true })
    where = await startHost()
    socket = await reach(where.pipe)
    if (!socket) fail('the session host ended as it started')
  }
  const host = socket
  const over = (): void => {
    process.stdout.write('', () => process.exit(0))
  }
  host.on('error', over)
  host.on('close', over)
  // The connection went: nobody reads any more.
  process.stdout.on('error', () => process.exit(0))
  host.write(messageLine({ t: 'hello', token: where.token, protocol: HOST_PROTOCOL }) + messageLine({ t: 'keep', forMs: null }))
  process.stdin.pipe(host)
  host.pipe(process.stdout, { end: false })
}

void main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)))

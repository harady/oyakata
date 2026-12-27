// The session host: runs what the sessions run for the app, in a process of its own: their
// terminals, and agents spoken to in JSON lines with no screen (`pipe`, see spawnPipe).
//
// Started by the app's main process (see src/main/sessionHost.ts), with Electron's own
// runtime as plain Node. It listens on a pipe only this user can open, answers only a client
// that gives its token, and runs a terminal for each `spawn` it is asked for, passing on what
// each prints and when it ends, and keeping the end of it to send again.
//
// It ends with its client (the app going, or never coming), or when asked to stop, ending every
// terminal it runs with all they started; unless the client asked it to stay (`keep`): then its
// terminals run on, and an app started again finds it (HOST_INFO_FILE), comes back and takes them
// up, drawn again from what they printed lately.
//
// It also runs the endpoint the agents' status hooks, status lines and `oyakata` commands post to
// (hookServer.ts), so their addresses hold while the app is away, and passes on to the app what
// comes. With no app, a permission prompt is left to the agent's own screen and a command is told
// the app is not open; the last status of each session is kept, for the app when it comes back.

import { timingSafeEqual } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { IPty, IWindowsPtyForkOptions } from 'node-pty'
import * as pty from 'node-pty'
import {
  JsonLineSplitter,
  parseCliArgs,
  claudeStreamStatusReader,
  codexServerStatusEvent,
  parseClaudeStreamLine,
  parseCodexServerLine,
  readAgentEndedMark,
  AGENT_ENDED_MARK,
  CLI_TOKENS_DIR,
  type AgentHookEvent,
  type CliReply,
} from '@oyakata/core'
import type { AgentEvent } from '../shared/api'
import { startHookServer, type HookKeys } from './hookServer'
import { hostFingerprint, ptyVersion, runtimeLabel } from '../shared/hostFingerprint'
import { HOST_RENEWAL } from '../shared/hostRenewal'
import { StatusTracker } from '../shared/statusTracker'
import { askWhetherTaskkillIsRefused, killSessionMembersSync, killTreesSync } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { changeTrees, coresForSessions, everyCore, keepToCores, setSessionsBelowNormal, startAsSession } from '../shared/sessionPriority'
import {
  CURSOR_ANSWER,
  CURSOR_ANSWER_MS,
  CURSOR_AT_TOP,
  CURSOR_QUESTION,
  HOST_INFO_FILE,
  HOST_PIPE_VAR,
  HOST_PROTOCOL,
  HOST_TOKEN_VAR,
  MAX_LINE,
  OutputTail,
  messageLine,
  MessageReader,
  type FromHost,
  type HostInfo,
  type HostSpawn,
  type HostTerminal,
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
/** How much of a pipe's error output is kept, to tell why it ended. */
const PIPE_ERROR_CHARS = 4096
/** How long a session's `oyakata` command waits for the app's answer (its own wait is shorter). */
const CLI_ANSWER_MS = 170_000

/** What the host needs of a session's process, a terminal or a pipe. */
interface Proc {
  pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  /**
   * Ends it again, when it was asked to end and has not: on Windows, a terminal's pseudoconsole is
   * closed only the first time (closed again before its program has ended, it would end the host).
   */
  endAgain?(): void
}

interface Running {
  /** The terminal's ID for the client: its first process's, kept when a shell starts after it (see HostSpawn.then). */
  pid: number
  /** The process running in it now. */
  p: Proc
  kind: 'terminal' | 'pipe'
  cwd?: string
  cols: number
  rows: number
  /** The end of what it printed, to send again to a client that takes it up. */
  kept: OutputTail
  agent: boolean
  agentEnded: boolean
  /** The end of its last output, where the mark that its agent ended may have been cut in two. */
  markTail: string
  /** The shell started after its agent waits to be told where the cursor is (see spawnTerminal). */
  cursorAsked?: boolean
  /** Its session's status, from what its agent reports, what it prints and what is sent to it. */
  status: StatusTracker
}

const infoFile = join(dataDir, HOST_INFO_FILE)
/** The mark of the code this host runs; tests may give one (an earlier version's, say). */
const fingerprint = process.env.OYAKATA_HOST_FINGERPRINT || hostFingerprint(__filename, ptyVersion(), runtimeLabel(process.versions))
delete process.env.OYAKATA_HOST_FINGERPRINT
/** The number that says whether a later version of the app goes on with this host (see hostRenewal.ts); tests may give another. */
const renewal = Number(process.env.OYAKATA_HOST_RENEWAL ?? HOST_RENEWAL)
delete process.env.OYAKATA_HOST_RENEWAL
/** Tests: a host that keeps no statuses, as one of an earlier version (see `keepsStatus` in hello). */
const keepsStatus = process.env.OYAKATA_HOST_NO_STATUS !== '1'
delete process.env.OYAKATA_HOST_NO_STATUS
const terminals = new Map<string, Running>()
let client: Socket | null = null
/**
 * The terminals the client was told of when it came, running before it did: their output goes to
 * it once it takes them up (from what they printed lately, so nothing comes twice), and only they
 * may be ended as not the client's (`keep-only`), never one it started since.
 */
let toldOf = new Set<string>()
let notTakenUp = new Set<string>()
/** What the client that went asked for (see `keep`), and the end of the wait it set. */
let keep: { forMs: number | null } | null = null
let keepTimer: ReturnType<typeof setTimeout> | null = null

// --- The processors the sessions run on (Windows) ------------------------------------------------

/**
 * Where the setting is on, the host keeps to the processors sessions may use, and every program it
 * starts copies them (see sessionPriority.ts). They are set once the app has said whether to (its
 * first `cpu`, sent as it connects, before it asks for any session), not as the host starts: the
 * PowerShell that sets them would hold up the host's start on a busy computer, and would be wasted
 * where the setting is off. A program started before they are set is set the same way just after.
 * The host's own work is light: three quarters of the processors are plenty for it.
 */
const processors = availableParallelism()
const sessionCores = process.platform === 'win32' ? coresForSessions(processors) : null
const allCores = process.platform === 'win32' ? everyCore(processors) : null
/** 'untold' until the app's first `cpu`; 'waiting' while PowerShell sets them. */
let coresSet: 'untold' | 'waiting' | 'done' | 'not' = sessionCores === null ? 'not' : 'untold'
const startedEarly: number[] = []
/** Changes to the processors and priority, one after another (each its own PowerShell). */
let cpuChanges: Promise<unknown> = Promise.resolve()

/** A session's program, just started: kept to the sessions' processors, if the host is not yet. */
function keptToCores(pid: number | undefined): void {
  if ((coresSet === 'untold' || coresSet === 'waiting') && pid) startedEarly.push(pid)
}

/** How sessions share the computer, as the app last told it (null: not yet; see `cpu`). */
let cpu: { belowNormal: boolean; keepProcessorsFree: boolean } | null = null

/**
 * The app's choice, for the programs started from now on and, changed, at once for the host and all
 * under it (changeTrees): the sessions running, and what they have started. Its first sets the
 * processors, if they are to be kept to (programs started below normal until then, as by default).
 */
function shareCpu(next: { belowNormal: boolean; keepProcessorsFree: boolean }): void {
  const was = cpu
  cpu = next
  setSessionsBelowNormal(next.belowNormal)
  if (was === null) {
    if (sessionCores === null) return
    if (!next.keepProcessorsFree) {
      coresSet = 'not'
      startedEarly.length = 0
      return
    }
    coresSet = 'waiting'
    cpuChanges = keepToCores([process.pid, ...startedEarly.splice(0)], sessionCores).then((ok) => {
      coresSet = ok ? 'done' : 'not'
      const early = startedEarly.splice(0)
      if (ok) return keepToCores(early, sessionCores)
    })
    return
  }
  const mask = next.keepProcessorsFree !== was.keepProcessorsFree ? (next.keepProcessorsFree ? sessionCores : allCores) : null
  const change = {
    ...(mask !== null ? { mask } : {}),
    ...(next.belowNormal !== was.belowNormal ? { belowNormal: next.belowNormal } : {}),
  }
  if (!('mask' in change) && !('belowNormal' in change)) return
  // After the processors first set, and after any change before this one.
  cpuChanges = cpuChanges.then(() => changeTrees(process.pid, change))
}

// --- The agents' status hooks -----------------------------------------------------------------

let hooks: HookKeys | null = null
/** The last each session reported, passed on again to a client that takes its terminal up. */
const lastEvents = new Map<string, AgentEvent>()
const lastStatusLines = new Map<string, unknown>()

/** What was asked to end and runs still, by its terminal's ID for the client: it can be asked again, and told of. */
const ending = new Map<number, { id: string; r: Running; title?: string }>()

/** Ends a terminal that is listed no more. */
function endForgotten(id: string, r: Running | undefined, title?: string): void {
  if (!r) return
  ending.set(r.pid, { id, r, ...(title ? { title } : {}) })
  try {
    r.p.kill()
  } catch {
    // Ended already: its exit, which comes yet, says so.
  }
}

/**
 * A terminal let go of, with what its agent last reported. Its exit, which comes after, finds
 * another (or none) under its ID and leaves those alone, so they go here; else every session
 * closed while the host runs leaves its last reports behind.
 */
function forget(id: string): void {
  startingPipes.delete(id)
  terminals.delete(id)
  lastEvents.delete(id)
  lastStatusLines.delete(id)
}

/**
 * The start of a pipe asked for last under each ID, until its program has started: it is listed only
 * then, and another start may be asked for meanwhile. One no longer here has been overtaken.
 */
const startingPipes = new Map<string, number>()

/**
 * A new process starts under this ID: what the last one reported is not its, nor is it one the
 * client has still to take up, as the last one may have been. The client asked for it, so its
 * output goes there from the start.
 *
 * One still running under the ID ends: a start answered so late that the app had given it up, say,
 * and asked again. Left, it would run on unseen beside the new one, in the same conversation.
 */
function startsAnew(id: string): void {
  startingPipes.delete(id)
  const last = terminals.get(id)
  terminals.delete(id)
  endForgotten(id, last)
  lastEvents.delete(id)
  lastStatusLines.delete(id)
  notTakenUp.delete(id)
}

/** Asked of the app, waiting for its answer. */
let nextRid = 1
const heldPrompts = new Map<number, (reply: string | null) => void>()
const askedCommands = new Map<number, { answer: (reply: CliReply) => void; timer: ReturnType<typeof setTimeout> }>()

/** With no app to answer, what was held for it is let go: a prompt to the agent's screen. */
function letGo(): void {
  for (const reply of heldPrompts.values()) reply(null)
  heldPrompts.clear()
  for (const asked of askedCommands.values()) {
    clearTimeout(asked.timer)
    asked.answer({ ok: false, message: 'oyakata: the app went away before it answered' })
  }
  askedCommands.clear()
}

async function startHooks(): Promise<void> {
  try {
    const server = await startHookServer(
      (event) => {
        // Kept only for a terminal this host runs: nothing else is taken up again (see attach).
        if (event.sessionId && terminals.has(event.sessionId)) lastEvents.set(event.sessionId, event)
        send({ t: 'hook-event', event })
        if (event.sessionId) terminals.get(event.sessionId)?.status.hook(event)
      },
      (sessionId, body, reply, gone) => {
        if (!client) return false
        const rid = nextRid++
        heldPrompts.set(rid, reply)
        gone(() => {
          if (heldPrompts.delete(rid)) send({ t: 'hook-gone', rid })
        })
        send({ t: 'hook-permission', rid, sessionId, body })
        return true
      },
      (payload, sessionId) => {
        if (sessionId && terminals.has(sessionId)) lastStatusLines.set(sessionId, payload)
        send({ t: 'status-line', sessionId, payload })
      },
      (payload, sessionId) =>
        new Promise<CliReply>((answer) => {
          if (!client) {
            answer({ ok: false, message: 'oyakata: Oyakata is not open' })
            return
          }
          const args = (payload as { args?: unknown } | null)?.args
          const request = Array.isArray(args) && args[0] === 'session' && args[1] === 'send' ? parseCliArgs(args) : null
          const wait = request && 'kind' in request && request.kind === 'session-send' ? request.waitSeconds : undefined
          const rid = nextRid++
          const timer = setTimeout(() => {
            askedCommands.delete(rid)
            answer({ ok: false, message: 'oyakata: the app did not answer' })
          }, wait ? Math.max(CLI_ANSWER_MS, wait * 1000 + 30_000) : CLI_ANSWER_MS)
          askedCommands.set(rid, { answer, timer })
          send({ t: 'cli', rid, sessionId, payload })
        }),
      join(dataDir, CLI_TOKENS_DIR),
    )
    hooks = server.keys
  } catch {
    // Sessions still run; they just report no status beyond running and exited.
    hooks = null
  }
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function send(message: FromHost): void {
  if (client && !client.destroyed) client.write(messageLine(message))
}

/**
 * Stops every terminal with all it started, removes the info file if it is still this host's and
 * the socket it listens on (on Windows a pipe, which goes by itself), and ends.
 */
function end(code: number): void {
  killTreesSync([...terminals.values(), ...[...ending.values()].map(({ r }) => r)].map((r) => r.p.pid))
  terminals.clear()
  try {
    const info = JSON.parse(readFileSync(infoFile, 'utf8')) as Partial<HostInfo>
    if (info.pid === process.pid) rmSync(infoFile, { force: true })
  } catch {
    // Not there, or not readable: nothing of ours to remove.
  }
  if (process.platform !== 'win32' && server.listening) rmSync(pipe, { force: true })
  process.exit(code)
}

/** With no client, the host stays only while it was asked to and something runs, if only what has not ended as asked. */
function endIfAlone(): void {
  if (!client && (!keep || terminals.size + ending.size === 0)) end(0)
}

function spawnTerminal(id: string, rid: number, spawn: HostSpawn): void {
  let p: IPty
  const cols = Math.max(spawn.cols, 2)
  const rows = Math.max(spawn.rows, 2)
  try {
    p = startAsSession(() => pty.spawn(spawn.file, spawn.args, { name: 'xterm-256color', cols, rows, cwd: spawn.cwd, env: spawn.env }))
    keptToCores(p.pid)
  } catch (err) {
    send({ t: 'spawned', rid, ok: false, error: err instanceof Error ? err.message : String(err) })
    return
  }
  const pid = p.pid
  // Told to the client, unless it has not taken the terminal up yet: it is told then (see attach).
  const status = new StatusTracker(spawn.statusSource ?? 'none', (s) => keepsStatus && send({ t: 'status', id, pid, ...s }))
  const proc = (q: IPty): Proc => ({
    pid: q.pid,
    write: (d) => q.write(d),
    resize: (c, w) => q.resize(c, w),
    kill: () => {
      // What the shell ran in the background is in groups of its own: ended with it.
      killSessionMembersSync(q.pid)
      q.kill()
    },
    ...(process.platform === 'win32'
      ? {
          endAgain: () => {
            // Ended as a tree, as when the host ends, but not waited for: the host goes on with the
            // others meanwhile, and one that still does not end is told of as before. Not once its
            // program has ended (the library has been told): its number may be another's by now.
            if ((q as unknown as { _agent?: { exitCode?: number } })._agent?.exitCode !== undefined) return
            spawnHidden('taskkill', ['/F', '/T', '/PID', String(q.pid)], { stdio: 'ignore' }).on('error', () => {})
          },
        }
      : {}),
  })
  const r: Running = { pid, p: proc(p), kind: 'terminal', cols, rows, kept: new OutputTail(), agent: spawn.agent === true, agentEnded: false, markTail: '', status }
  startsAnew(id)
  terminals.set(id, r)
  const printed = (data: string) => {
    // The shell started after an agent asks where the cursor is (see below): a terminal that draws
    // what is kept later must not answer it again, into the shell's prompt.
    r.kept.add(r.cursorAsked ? data.split(CURSOR_QUESTION).join('') : data)
    status.output(data)
    if (r.agent && !r.agentEnded) {
      const read = readAgentEndedMark(r.markTail, data)
      r.agentEnded = read.seen
      r.markTail = read.seen ? '' : read.tail
    }
    if (!notTakenUp.has(id)) send({ t: 'data', id, pid, data })
  }
  const watch = (q: IPty, first: boolean) => {
    q.onData(printed)
    q.onExit(({ exitCode }) => {
      // An agent started without a shell ended by itself (one ended on purpose is no longer
      // listed): said as its shell would say it, and a shell started in its place, in the same
      // terminal, so one is left open as before (see HostSpawn.then).
      if (first && spawn.then && terminals.get(id) === r) {
        printed(AGENT_ENDED_MARK)
        try {
          // Its pseudo-console goes on from where the agent left the cursor, not from a cleared
          // screen (which would wipe the agent's last words): it asks the terminal where that is,
          // and waits for the answer. The window's terminal answers; one nobody draws gets the
          // top left from here.
          const then = spawn.then
          const shell = startAsSession(() => pty.spawn(then.file, then.args, { name: 'xterm-256color', cols: r.cols, rows: r.rows, cwd: spawn.cwd, env: spawn.env, conptyInheritCursor: true } as IWindowsPtyForkOptions))
          keptToCores(shell.pid)
          r.p = proc(shell)
          r.cursorAsked = true
          setTimeout(() => {
            if (!r.cursorAsked || r.p.pid !== shell.pid) return
            r.cursorAsked = false
            r.p.write(CURSOR_AT_TOP)
          }, CURSOR_ANSWER_MS)
          watch(shell, false)
          return
        } catch {
          // It cannot be started: the terminal ends, as it would have without one.
        }
      }
      status.exited()
      status.dispose()
      if (ending.get(pid)?.r === r) ending.delete(pid)
      if (terminals.get(id) === r) {
        terminals.delete(id)
        lastEvents.delete(id)
        lastStatusLines.delete(id)
      }
      send({ t: 'exit', id, pid, exitCode, tail: r.kept.text() })
      endIfAlone()
    })
  }
  watch(p, true)
  send({ t: 'spawned', rid, ok: true, pid })
  status.started()
}

/**
 * A process spoken to in JSON lines over its standard input and output (an agent's stream mode,
 * such as `claude -p --input-format stream-json`). What it prints goes to the client as a
 * terminal's does, and is kept the same way. Its status comes from its agent's hooks, and from
 * the stream what the hooks leave out (the end of a turn, an interruption, a question).
 * What it writes to its error output is not passed on as it comes (it would cut into its lines):
 * the end of it is kept, and told with its end when it fails, to say why.
 */
function spawnPipe(id: string, rid: number, spawn: HostSpawn): void {
  startingPipes.set(id, rid)
  let child: ReturnType<typeof spawnHidden>
  try {
    child = startAsSession(() =>
      spawnHidden(spawn.file, spawn.args, {
        cwd: spawn.cwd,
        env: spawn.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        // Elsewhere it leads a group of its own, so that ending it ends what it started (killTreesSync).
        detached: process.platform !== 'win32',
      }),
    )
    keptToCores(child.pid)
  } catch (err) {
    startingPipes.delete(id)
    send({ t: 'spawned', rid, ok: false, error: err instanceof Error ? err.message : String(err) })
    return
  }
  const started = new Promise<number | null>((resolve) => {
    child.once('spawn', () => resolve(child.pid ?? null))
    child.once('error', () => resolve(null))
  })
  void started.then((pid) => {
    const overtaken = startingPipes.get(id) !== rid
    if (!overtaken) startingPipes.delete(id)
    // Asked for again, or to end, before it had started: the one asked for last is the session's.
    if (overtaken && pid !== null) {
      killTreesSync([pid])
      send({ t: 'spawned', rid, ok: false, error: 'Started again before it had started' })
      return
    }
    if (pid === null) {
      send({ t: 'spawned', rid, ok: false, error: `Could not start ${spawn.file}` })
      return
    }
    const status = new StatusTracker(spawn.statusSource ?? 'hooks', (s) => keepsStatus && send({ t: 'status', id, pid, ...s }))
    const proc: Proc = {
      pid,
      write: (d) => {
        if (child.stdin && !child.stdin.destroyed) child.stdin.write(d)
      },
      resize: () => {},
      // Refused, what it started stays, but the program itself ends: by its handle, not its number.
      kill: () => void (killTreesSync([pid]) || child.kill()),
    }
    const r: Running = { pid: proc.pid, p: proc, kind: 'pipe', cwd: spawn.cwd, cols: 0, rows: 0, kept: new OutputTail(), agent: false, agentEnded: false, markTail: '', status }
    startsAnew(id)
    terminals.set(id, r)
    const lines = new JsonLineSplitter()
    const claudeStatus = claudeStreamStatusReader()
    // What in its output tells its status, as its protocol says it.
    const statusOf: (line: string) => AgentHookEvent[] =
      spawn.protocol === 'acp'
        ? () => []
        : spawn.protocol === 'codex-app-server'
          ? (line) => parseCodexServerLine(line).flatMap((e) => codexServerStatusEvent(e) ?? [])
          : (line) => parseClaudeStreamLine(line).flatMap((e) => claudeStatus(e) ?? [])
    let errors = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => {
      errors = (errors + d).slice(-PIPE_ERROR_CHARS)
    })
    child.stdin?.on('error', () => {})
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (data: string) => {
      r.kept.add(data)
      for (const line of lines.push(data)) {
        for (const hook of statusOf(line)) status.hook({ ...hook, sessionId: id })
      }
      if (!notTakenUp.has(id)) send({ t: 'data', id, pid, data })
    })
    child.once('exit', (code) => {
      status.exited()
      status.dispose()
      if (ending.get(pid)?.r === r) ending.delete(pid)
      if (terminals.get(id) === r) {
        terminals.delete(id)
        lastEvents.delete(id)
        lastStatusLines.delete(id)
      }
      const exitCode = code ?? 1
      send({ t: 'exit', id, pid, exitCode, ...(exitCode !== 0 && errors.trim() ? { error: errors.trim() } : {}) })
      endIfAlone()
    })
    send({ t: 'spawned', rid, ok: true, pid })
    status.started()
  })
}

/** A client takes a terminal up: what it printed lately, then a repaint of its screen as it is. */
function attach(id: string, pid: number, viewOnly = false): void {
  const r = terminals.get(id)
  if (!r || r.pid !== pid) return
  notTakenUp.delete(id)
  send({ t: 'replay', id, pid, data: r.kept.again(), ...(r.kind === 'terminal' ? { size: { cols: r.cols, rows: r.rows } } : {}) })
  // A pipe has no screen to draw again; it is told of as it was (status and what it reported).
  if (r.kind === 'pipe') {
    if (keepsStatus) send({ t: 'status', id, pid, ...r.status.current() })
    return
  }
  // A page that already followed the session's status has these reports.
  if (!viewOnly) {
    if (keepsStatus) send({ t: 'status', id, pid, ...r.status.current() })
    const event = lastEvents.get(id)
    if (event) send({ t: 'hook-event', event })
    const statusLine = lastStatusLines.get(id)
    if (statusLine !== undefined) send({ t: 'status-line', sessionId: id, payload: statusLine })
  }
  // A size changed and back makes the terminal draw its whole screen again.
  try {
    r.p.resize(r.cols, Math.max(r.rows - 1, 2))
    setTimeout(() => {
      try {
        if (terminals.get(id) === r) r.p.resize(r.cols, r.rows)
      } catch {
        // It ended meanwhile.
      }
    }, 50)
  } catch {
    // It ended meanwhile.
  }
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
    // A client replaced: what was held for it is let go now, as its close is no longer the
    // client's going (see the socket's close).
    if (client) {
      letGo()
      client.destroy()
    }
    client = socket
    clearTimeout(firstClient)
    // Each client asks again whether the host is to stay when it goes.
    keep = null
    if (keepTimer) clearTimeout(keepTimer)
    keepTimer = null
    const running: HostTerminal[] = [...terminals].map(([id, r]) => ({ id, pid: r.pid, cwd: r.cwd, agentEnded: r.agentEnded, ...(keepsStatus ? r.status.current() : {}) }))
    toldOf = new Set(terminals.keys())
    notTakenUp = new Set(terminals.keys())
    send({ t: 'hello', protocol: HOST_PROTOCOL, pid: process.pid, terminals: running, fingerprint, renewal, execPath: process.execPath, keepsStatus, shellAfter: true, reads: true, ending: [...ending].map(([pid, { id, r, title }]) => ({ id, pid, ...(r.cwd ? { cwd: r.cwd } : {}), ...(title ? { title } : {}) })), ...(hooks ? { hooks: { ...hooks, byHeader: true } } : {}) })
    return
  }
  switch (m.t) {
    case 'spawn':
      if (typeof m.id !== 'string' || typeof m.rid !== 'number' || !m.spawn) return
      // A kind this host does not know is said to be one it cannot start.
      if (m.kind === 'terminal') spawnTerminal(m.id, m.rid, m.spawn)
      else if (m.kind === 'pipe') spawnPipe(m.id, m.rid, m.spawn)
      else send({ t: 'spawned', rid: m.rid, ok: false, error: `This host cannot start a process of the kind "${String(m.kind)}"` })
      return
    case 'write': {
      const r = typeof m.data === 'string' ? terminals.get(m.id) : undefined
      if (!r) return
      // The terminal told the shell started after an agent where its cursor is (see spawnTerminal).
      if (r.cursorAsked && CURSOR_ANSWER.test(m.data as string)) r.cursorAsked = false
      r.p.write(m.data)
      // Keys typed into a terminal say something of its status; JSON written to a pipe does not.
      if (r.kind === 'terminal') r.status.input(m.data)
      return
    }
    case 'resize': {
      const r = terminals.get(m.id)
      if (!r) return
      r.cols = Math.max(m.cols, 2)
      r.rows = Math.max(m.rows, 2)
      try {
        r.p.resize(r.cols, r.rows)
      } catch {
        // It may have ended between the resize and this call.
      }
      return
    }
    case 'kill': {
      const r = terminals.get(m.id)
      // Forgotten at once, so a terminal started again under the same ID is the one asked for.
      forget(m.id)
      endForgotten(m.id, r, typeof m.title === 'string' ? m.title : undefined)
      return
    }
    case 'end-again': {
      const late = ending.get(m.pid)
      if (late?.id !== m.id) return
      if (late.r.p.endAgain) late.r.p.endAgain()
      else endForgotten(late.id, late.r, late.title)
      return
    }
    case 'attach':
      if (typeof m.id === 'string' && typeof m.pid === 'number') attach(m.id, m.pid, m.viewOnly === true)
      return
    case 'read': {
      const r = terminals.get(m.id)
      send({ t: 'read', rid: m.rid, ...(r?.kind === 'terminal' ? { data: r.kept.text(), size: { cols: r.cols, rows: r.rows } } : {}) })
      return
    }
    case 'keep':
      keep = { forMs: typeof m.forMs === 'number' && m.forMs > 0 ? m.forMs : null }
      return
    case 'cpu':
      shareCpu({ belowNormal: m.belowNormal !== false, keepProcessorsFree: m.keepProcessorsFree !== false })
      return
    case 'keep-only': {
      if (!Array.isArray(m.ids)) return
      const wanted = new Set(m.ids.filter((x): x is string => typeof x === 'string'))
      const gone = [...terminals].filter(([id]) => toldOf.has(id) && !wanted.has(id))
      for (const [id, r] of gone) {
        forget(id)
        ending.set(r.pid, { id, r })
      }
      killTreesSync(gone.map(([, r]) => r.p.pid))
      return
    }
    case 'stop':
      end(0)
      return
    case 'hook-answer': {
      const reply = heldPrompts.get(m.rid)
      heldPrompts.delete(m.rid)
      reply?.(typeof m.reply === 'string' ? m.reply : null)
      return
    }
    case 'status-hook':
      if (m.event && typeof m.event === 'object' && typeof m.event.name === 'string') terminals.get(m.id)?.status.hook(m.event)
      return
    case 'approval-answered':
      terminals.get(m.id)?.status.approvalAnswered()
      return
    case 'cli-answer': {
      const asked = askedCommands.get(m.rid)
      askedCommands.delete(m.rid)
      if (!asked) return
      clearTimeout(asked.timer)
      asked.answer(m.reply && typeof m.reply === 'object' ? m.reply : { ok: false, message: 'oyakata: no answer' })
      return
    }
    default:
    // A kind of message this host does not know: left alone.
  }
}

const server = createServer((socket) => {
  socket.setEncoding('utf8')
  const reader = new MessageReader()
  const hello = setTimeout(() => {
    if (socket !== client) socket.destroy()
  }, HELLO_MS)
  socket.on('data', (piece: string) => {
    const messages = reader.read(piece)
    if (reader.pending > MAX_LINE) {
      socket.destroy()
      return
    }
    for (const m of messages) handle(socket, m)
  })
  socket.on('error', () => socket.destroy())
  socket.on('close', () => {
    clearTimeout(hello)
    if (socket !== client) return
    client = null
    letGo()
    // The app went. Unless it asked the host to stay, so does everything it ran here.
    if (keep?.forMs) keepTimer = setTimeout(() => end(0), keep.forMs)
    endIfAlone()
  })
})

const firstClient = setTimeout(() => end(0), FIRST_CLIENT_MS)
// A host that went wrong does not stay on, holding terminals no one can reach.
process.on('uncaughtException', () => end(1))

server.on('error', () => end(1))
// The hooks' endpoint first: the app learns its address from the hello.
void startHooks().then(() =>
  server.listen(pipe, () => {
    if (process.platform !== 'win32') chmodSync(pipe, 0o600)
    // How to reach it again, token included: in the app's data folder, which only this user can read.
    const info: HostInfo = { pid: process.pid, pipe, protocol: HOST_PROTOCOL, token }
    const tmp = `${infoFile}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(info), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, infoFile)
    process.stdout.write('ready\n')
    // Started over SSH (see startAway in connect.ts), where it can be.
    if (process.argv[3] === 'away') askWhetherTaskkillIsRefused()
  }),
)

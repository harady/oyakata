// The `oyakata` command inside sessions (see cli.ts in @oyakata/core).
//
// The launchers are written to the data folder on every start. They hold no
// paths: the app's executable reaches them through the session's environment
// (see `withCliEnv`). A request is checked here, then handed to the window,
// which owns the app state, and its answer goes back to the command.

import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { CLI_SCRIPT, CLI_SCRIPT_NAME, cliLauncherFiles, isNetworkPath, parseCliArgs, type AskRequest, type CliReply, type CliRequest } from '@oyakata/core'
import { runAsk } from './ask'

/** Writes the launchers and the script. Returns the folder to put on PATH, or null if it cannot be written. */
export function installCli(userData: string, platform: string): string | null {
  const dir = join(userData, 'cli')
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, CLI_SCRIPT_NAME), CLI_SCRIPT, 'utf8')
    for (const file of cliLauncherFiles(platform)) {
      const path = join(dir, file.name)
      writeFileSync(path, file.content, 'utf8')
      if (platform !== 'win32') chmodSync(path, 0o755)
    }
    return dir
  } catch {
    return null
  }
}

const ANSWER_MS = 5000
/** Starting a session may make a worktree first, which fetches the default branch. */
const SESSION_NEW_ANSWER_MS = 140_000
const waiting = new Map<string, (reply: CliReply) => void>()

/**
 * Answers one command. `isSession` says whether the session is running here;
 * `ask` hands a request to the window, which answers through `cliAnswered`.
 */
export function handleCli(
  payload: unknown,
  /** The session the request's token belongs to (see hookServer.ts); the body cannot name another. */
  sessionId: string,
  isSession: (sessionId: string) => boolean,
  ask: (id: string, sessionId: string, request: Exclude<CliRequest, AskRequest>) => boolean,
  /** Whether the session's agent has ended, its shell left open (see AGENT_ENDED_MARK). */
  agentEnded: (sessionId: string) => boolean = () => false,
): Promise<CliReply> {
  const body = (payload ?? {}) as { session?: unknown; args?: unknown; cwd?: unknown }
  if (!sessionId || !isSession(sessionId)) return Promise.resolve({ ok: false, message: 'oyakata: this session is not running in the app' })
  if (body.session !== undefined && body.session !== sessionId) return Promise.resolve({ ok: false, message: 'oyakata: a session can only change itself' })
  const read = parseCliArgs(Array.isArray(body.args) ? body.args : [])
  if ('ok' in read) return Promise.resolve(read)
  if (read.kind === 'ask') {
    // Answered here, in the folder the command runs in (or --cwd from there); the window is not asked.
    const from = typeof body.cwd === 'string' && isAbsolute(body.cwd) ? body.cwd : undefined
    if (read.cwd === undefined && !from) return Promise.resolve({ ok: false, message: 'oyakata: give --cwd as a full path' })
    if (read.cwd !== undefined && !isAbsolute(read.cwd) && !from) return Promise.resolve({ ok: false, message: 'oyakata: give --cwd as a full path' })
    const folder = read.cwd === undefined ? resolve(from!) : isAbsolute(read.cwd) ? resolve(read.cwd) : resolve(from!, read.cwd)
    if (isNetworkPath(folder)) return Promise.resolve({ ok: false, message: 'oyakata: the folder cannot be on the network' })
    return isFolder(folder).then((there) => (there ? runAsk({ ...read, cwd: folder }, sessionId) : { ok: false, message: `oyakata: the folder is not there: ${folder}` }))
  }
  // Run in the shell an agent left (see AGENT_ENDED_MARK): only ever lowers what it may.
  const parsed: Exclude<CliRequest, AskRequest> = read.kind === 'session-new' && agentEnded(sessionId) ? { ...read, callerEnded: true } : read
  if (parsed.kind === 'session-new' && parsed.cwd !== undefined) {
    // A folder given as it is typed in a shell: from where the command runs. It must be there.
    const from = typeof body.cwd === 'string' && isAbsolute(body.cwd) ? body.cwd : undefined
    if (!isAbsolute(parsed.cwd) && !from) return Promise.resolve({ ok: false, message: 'oyakata: give --cwd as a full path' })
    const folder = isAbsolute(parsed.cwd) ? resolve(parsed.cwd) : resolve(from!, parsed.cwd)
    // Never looked for across the network (a share that does not answer would hold the command).
    if (isNetworkPath(folder)) return Promise.resolve({ ok: false, message: 'oyakata: --cwd cannot be a folder on the network' })
    return isFolder(folder).then((there) =>
      there ? askWindow({ ...parsed, cwd: folder }, sessionId, ask) : { ok: false, message: `oyakata: the folder is not there: ${folder}` },
    )
  }
  return askWindow(parsed, sessionId, ask)
}

/** Whether a path is a folder that is there. */
async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Hands a request to the window and waits for its answer, for a while. */
function askWindow(request: Exclude<CliRequest, AskRequest>, sessionId: string, ask: (id: string, sessionId: string, request: Exclude<CliRequest, AskRequest>) => boolean): Promise<CliReply> {
  const id = randomBytes(8).toString('hex')
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ ok: false, message: 'oyakata: the app did not answer' }), request.kind === 'session-new' ? SESSION_NEW_ANSWER_MS : ANSWER_MS)
    const finish = (reply: CliReply) => {
      clearTimeout(timer)
      waiting.delete(id)
      resolve(reply)
    }
    waiting.set(id, finish)
    if (!ask(id, sessionId, request)) finish({ ok: false, message: 'oyakata: the app window is not open' })
  })
}

/** The window's answer to a request from `handleCli`. */
export function cliAnswered(id: unknown, reply: unknown): void {
  const finish = typeof id === 'string' ? waiting.get(id) : undefined
  const r = reply as Partial<CliReply> | null
  if (finish) finish({ ok: r?.ok === true, message: typeof r?.message === 'string' ? r.message : 'oyakata: no answer' })
}

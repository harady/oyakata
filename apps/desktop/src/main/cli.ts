// The `oyakata` command inside sessions (see cli.ts in @oyakata/core).
//
// The launchers are written to the data folder on every start. They hold no
// paths: the app's executable reaches them through the session's environment
// (see `withCliEnv`). A request is checked here, then handed to the window,
// which owns the app state, and its answer goes back to the command.

import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { CLI_SCRIPT, CLI_SCRIPT_NAME, cliLauncherFiles, parseCliArgs, type CliReply, type CliRequest } from '@oyakata/core'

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
  ask: (id: string, sessionId: string, request: CliRequest) => boolean,
): Promise<CliReply> {
  const body = (payload ?? {}) as { session?: unknown; args?: unknown }
  if (!sessionId || !isSession(sessionId)) return Promise.resolve({ ok: false, message: 'oyakata: this session is not running in the app' })
  if (body.session !== undefined && body.session !== sessionId) return Promise.resolve({ ok: false, message: 'oyakata: a session can only change itself' })
  const parsed = parseCliArgs(Array.isArray(body.args) ? body.args : [])
  if ('ok' in parsed) return Promise.resolve(parsed)
  const id = randomBytes(8).toString('hex')
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ ok: false, message: 'oyakata: the app did not answer' }), ANSWER_MS)
    const finish = (reply: CliReply) => {
      clearTimeout(timer)
      waiting.delete(id)
      resolve(reply)
    }
    waiting.set(id, finish)
    if (!ask(id, sessionId, parsed)) finish({ ok: false, message: 'oyakata: the app window is not open' })
  })
}

/** The window's answer to a request from `handleCli`. */
export function cliAnswered(id: unknown, reply: unknown): void {
  const finish = typeof id === 'string' ? waiting.get(id) : undefined
  const r = reply as Partial<CliReply> | null
  if (finish) finish({ ok: r?.ok === true, message: typeof r?.message === 'string' ? r.message : 'oyakata: no answer' })
}

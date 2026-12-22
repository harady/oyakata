// What a session on another machine needs besides the host that runs it: the environment its person
// has there, and files of its own, such as the settings that give an agent the addresses of that
// host's hooks. Done there by a helper sent with the host (src/host/far.ts).

import { FAR_ANSWER, type FarEnvironments, type FarFile, type FarFolders, type FilesJob } from '../shared/farJobs'
import { QUIET_MS, runFar, told, type FarReady, type StartFar } from './farParts'

/** Has the helper there do one of its jobs, and gives its answer. */
async function ask(start: StartFar, far: Pick<FarReady, 'helper'>, job: string[], body: unknown, quietMs: number): Promise<unknown> {
  const r = await runFar(start, [...far.helper, ...job], body === undefined ? null : [JSON.stringify(body)], quietMs)
  const line = r.said.split('\n').findLast((l) => l.startsWith(FAR_ANSWER))
  if (r.code !== 0 || !line) throw new Error(told(r))
  return JSON.parse(line.slice(FAR_ANSWER.length))
}

/** Of the terminal there is none of, and of the connection it was asked through, which is gone by the time a session runs. */
const LEAVE = ['TERM', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'SSH_ORIGINAL_COMMAND', 'WSL_INTEROP', 'WSL_UTF8']

/** What of the environments there is a session's: the person's shell's, or the plain one when that could not be had. */
export function sessionEnvOf({ plain, shell }: FarEnvironments): Record<string, string> {
  const env = { ...(shell ?? plain) }
  // An SSH agent passed on with the connection goes with it; one the startup files set stays.
  if (plain.SSH_CONNECTION && env.SSH_AUTH_SOCK === plain.SSH_AUTH_SOCK) delete env.SSH_AUTH_SOCK
  for (const name of LEAVE) delete env[name]
  return env
}

/** How long the shell's startup files may take. */
const SHELL_MS = 20_000

/**
 * The environment the person's programs have on a machine, for a session's program started there
 * without a shell. Startup files can take seconds: asked for once for each connection.
 */
export async function farEnv(start: StartFar, far: Pick<FarReady, 'helper'>, shellMs = SHELL_MS): Promise<Record<string, string>> {
  return sessionEnvOf((await ask(start, far, ['env', String(shellMs)], undefined, shellMs + QUIET_MS)) as FarEnvironments)
}

/** A folder on a machine and those in it, to choose one to work in; the person's home folder without `path`. */
export async function farFolders(start: StartFar, far: Pick<FarReady, 'helper'>, path = '', quietMs = QUIET_MS): Promise<FarFolders> {
  return (await ask(start, far, path ? ['folders', path] : ['folders'], undefined, quietMs)) as FarFolders
}

type FarHome = Pick<FarReady, 'helper' | 'data'>
const PLAIN_NAME = /^\w[\w.-]*$/

/** Writes a session's files on a machine, open to their user only, and gives the folder they are in there. */
export async function putFarFiles(start: StartFar, far: FarHome, sessionId: string, files: Record<string, FarFile>, quietMs = QUIET_MS): Promise<string> {
  for (const name of [sessionId, ...Object.keys(files)]) if (!PLAIN_NAME.test(name)) throw new Error(`Not a file's name: ${name}`)
  const folder = `${far.data}/sessions`
  await ask(start, far, ['files', folder], { put: { id: sessionId, files } } satisfies FilesJob, quietMs)
  return `${folder}/${sessionId}`
}

/** Removes the files there of every session but these: those that ended while the app was away too. */
export async function keepFarFilesOf(start: StartFar, far: FarHome, sessionIds: readonly string[], quietMs = QUIET_MS): Promise<void> {
  for (const id of sessionIds) if (!PLAIN_NAME.test(id)) throw new Error(`Not a file's name: ${id}`)
  await ask(start, far, ['files', `${far.data}/sessions`], { only: sessionIds } satisfies FilesJob, quietMs)
}

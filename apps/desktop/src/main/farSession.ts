// What a session on another machine needs besides the host that runs it: the environment its person
// has there, and files of its own, such as the settings that give an agent the addresses of that
// host's hooks. Done there by a helper sent with the host (src/host/far.ts).

import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { posix, win32 } from 'node:path'
import { Readable } from 'node:stream'
import { agentReadiness, parseSignIn, signInCheckArgs, vendorById, type AgentReadiness, type VendorId } from '@oyakata/core'
import { FAR_ANSWER, type FarChecked, type FarCheckJob, type FarEnvironments, type FarFile, type FarFolders, type FarProgram, type FarProgramJob, type FilesJob } from '../shared/farJobs'
import { isWindowsProgram, windowsWord } from './farWindows'
import { QUIET_MS, runFar, told, type FarReady, type StartFar } from './farParts'

/** Has the helper there do one of its jobs, and gives its answer. */
async function ask(start: StartFar, far: Pick<FarReady, 'helper'>, job: string[], body: unknown, quietMs: number, input: Readable | null = null): Promise<unknown> {
  const words = isWindowsProgram(far.helper[0]!) ? job.map(windowsWord) : job
  const r = await runFar(start, [...far.helper, ...words], input ?? (body === undefined ? null : [JSON.stringify(body)]), quietMs)
  const line = r.said.split('\n').findLast((l) => l.startsWith(FAR_ANSWER))
  if (r.code !== 0 || !line) throw new Error(told(r))
  return JSON.parse(line.slice(FAR_ANSWER.length))
}

/** Of the terminal there is none of, and of the connection it was asked through, which is gone by the time a session runs. */
const LEAVE = ['TERM', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'SSH_ORIGINAL_COMMAND', 'WSL_INTEROP', 'WSL_UTF8']

/** What of the environments there is a session's: the person's shell's, or the plain one when that could not be had. */
export function sessionEnvOf({ plain, shell }: Pick<FarEnvironments, 'plain' | 'shell'>): Record<string, string> {
  const env = { ...(shell ?? plain) }
  // An SSH agent passed on with the connection goes with it; one the startup files set stays.
  if (plain.SSH_CONNECTION && env.SSH_AUTH_SOCK === plain.SSH_AUTH_SOCK) delete env.SSH_AUTH_SOCK
  for (const name of LEAVE) delete env[name]
  return env
}

/** How long the shell's startup files may take. */
const SHELL_MS = 20_000

/** How long they may take when the machine is connected to again: what they said before can do. */
const SHELL_AGAIN_MS = 5_000

/** What a machine says of itself: the environment there, and its own word (see machineIdentity.ts). */
export interface FarSaid {
  env: Record<string, string>
  word: string | null
}

/**
 * The environment the person's programs have on a machine, for a session's program started there
 * without a shell. Startup files can take seconds: asked for once for each connection. With it comes
 * the machine's own word. `before`: what it said at an earlier connection. That environment stays
 * when the shell does not say in time and the machine is the same.
 */
export async function farEnv(start: StartFar, far: Pick<FarReady, 'helper' | 'data'>, before: FarSaid | null = null, shellMs = before ? SHELL_AGAIN_MS : SHELL_MS): Promise<FarSaid> {
  const said = (await ask(start, far, ['env', String(shellMs), far.data], undefined, shellMs + QUIET_MS)) as FarEnvironments
  // Windows has no such shell: what it says is all there is.
  const kept = said.shell || isWindowsProgram(far.helper[0]!) || !said.word || said.word !== before?.word ? null : before.env
  return { env: kept ?? sessionEnvOf(said), word: said.word }
}

/** An agent's own check has this long there, as here (see agentCheck.ts). */
const CHECK_MS = 20_000

/**
 * Whether agents are on a machine and signed in there, as their own commands say (`claude auth
 * status`, say). By their usual names: a command set in the settings is of this computer.
 */
export async function farAgents(start: StartFar, far: Pick<FarReady, 'helper'>, env: Record<string, string>, vendors: readonly VendorId[], ms = CHECK_MS): Promise<Partial<Record<VendorId, AgentReadiness>>> {
  const commands = Object.fromEntries(vendors.map((v) => [v, [vendorById(v).command, ...(signInCheckArgs(v) ?? ['--version'])]]))
  const checked = (await ask(start, far, ['check'], { env, commands, ms } satisfies FarCheckJob, ms + QUIET_MS)) as Record<string, FarChecked>
  return Object.fromEntries(vendors.map((v) => {
    const c = checked[v]
    // 127: a launcher that is there without its program.
    const installed = !c || c.timedOut || c.code === 127 ? null : !c.missing
    return [v, agentReadiness(v, { installed, signIn: installed ? parseSignIn(v, c!.output) : 'unknown' })]
  }))
}

/** How `words` start without a shell there, with `env` (see FarProgramJob): only Windows needs asking. */
export async function farProgram(start: StartFar, far: Pick<FarReady, 'helper'>, words: readonly string[], env: Record<string, string>, quietMs = QUIET_MS): Promise<FarProgram> {
  return (await ask(start, far, ['program'], { words: [...words], env } satisfies FarProgramJob, quietMs)) as FarProgram
}

/**
 * Why a chat there did not start, from why its command could not be made a program: one that is
 * there but needs a shell (a command file written by hand, say) still runs in a terminal there.
 */
export function farProgramProblem(words: readonly string[], error: string): string {
  return error === `${words[0]} was not found` ? error : `${error}. Start it in a terminal there instead, where PowerShell starts it.`
}

/** A folder on a machine and those in it, to choose one to work in; the person's home folder without `path`. */
export async function farFolders(start: StartFar, far: Pick<FarReady, 'helper'>, path = '', quietMs = QUIET_MS): Promise<FarFolders> {
  return (await ask(start, far, path ? ['folders', path] : ['folders'], undefined, quietMs)) as FarFolders
}

/** The address of the machine's own (127.0.0.1 or ::1) that a server there answers at by `port`; null when none does. */
export async function farPort(start: StartFar, far: Pick<FarReady, 'helper'>, port: number, quietMs = QUIET_MS): Promise<string | null> {
  const at = await ask(start, far, ['port', String(port)], undefined, quietMs)
  return at === '127.0.0.1' || at === '::1' ? at : null
}

type FarHome = Pick<FarReady, 'helper' | 'data'>
const PLAIN_NAME = /^\w[\w.-]*$/

/**
 * Removes the copies of the host and of Node there that nothing has used for a month: each update of the app
 * leaves one. Those this app uses are marked as used now.
 */
export async function tidyFar(start: StartFar, far: Pick<FarReady, 'helper'>, quietMs = QUIET_MS): Promise<string[]> {
  const { dirname, basename } = isWindowsProgram(far.helper[0]!) ? win32 : posix
  const own = far.helper.slice(0, 2).map((program) => dirname(program))
  return (await ask(start, far, ['tidy', dirname(own[0]!), ...own.map((folder) => basename(folder))], undefined, quietMs)) as string[]
}

/** Writes a session's files on a machine, open to their user only, and gives the folder they are in there. */
export async function putFarFiles(start: StartFar, far: FarHome, sessionId: string, files: Record<string, FarFile>, quietMs = QUIET_MS): Promise<string> {
  for (const name of [sessionId, ...Object.keys(files)]) if (!PLAIN_NAME.test(name)) throw new Error(`Not a file's name: ${name}`)
  const folder = `${far.data}/sessions`
  await ask(start, far, ['files', folder], { put: { id: sessionId, files } } satisfies FilesJob, quietMs)
  return `${folder}/${sessionId}`
}

/**
 * Sends a file of this computer to a machine, for a session there, and gives its path there. In a
 * folder of its own, so that one of the same name sent before stays as it is. `word`: the machine's own,
 * when it is known (see machineIdentity.ts); the file is sent only once it has said that one.
 */
export async function putFarFile(start: StartFar, far: FarHome, sessionId: string, file: { path: string; name: string; bytes: number }, word: string | null = null, quietMs = QUIET_MS): Promise<string> {
  if (!PLAIN_NAME.test(sessionId)) throw new Error(`Not a file's name: ${sessionId}`)
  const folder = `${far.data}/sessions/${sessionId}/attached-${randomBytes(4).toString('hex')}`
  const job = ['file', folder, Buffer.from(file.name).toString('base64url'), String(file.bytes)]
  const at = word === null ? await ask(start, far, job, undefined, quietMs, createReadStream(file.path)) : await sentTo(word, start, far, job, file.path, quietMs)
  // Written there with that system's separators.
  const plain = (path: string): string => posix.normalize(path.replaceAll('\\', '/'))
  if (typeof at !== 'string' || plain(at) !== plain(`${folder}/${file.name}`)) throw new Error('The file was not put where it was to go')
  return at
}

/** What was to be sent to one machine came to another. */
export class AnotherMachine extends Error {}

/** Has the helper there take the file at `path`, given to it once it has said `word`. */
async function sentTo(word: string, start: StartFar, far: FarHome, job: string[], path: string, quietMs: number): Promise<unknown> {
  let another = false
  let heard: (line: string | null) => void = () => {}
  const first = new Promise<string | null>((done) => (heard = done))
  const listening: StartFar = (command) => {
    const program = start(command)
    let said = ''
    program.output.on('data', (text: Buffer | string) => {
      said += text
      const line = said.split('\n').slice(0, -1).find((l) => l.startsWith(FAR_ANSWER))
      if (line) heard(line.slice(FAR_ANSWER.length))
    })
    void program.ended.then(() => heard(null))
    return program
  }
  async function* body(): AsyncGenerator<Buffer> {
    const line = await first
    if (line === null) return
    another = (JSON.parse(line) as { word?: unknown } | null)?.word !== word
    if (!another) yield* createReadStream(path)
  }
  const answer = await ask(listening, far, [...job, far.data], undefined, quietMs, Readable.from(body())).catch((err: unknown) => {
    if (!another) throw err
  })
  // An empty file is whole there without its being sent.
  if (another) throw new AnotherMachine('Another machine answers to this name now')
  return answer
}

/** Removes the files there of every session but these: those that ended while the app was away too. */
export async function keepFarFilesOf(start: StartFar, far: FarHome, sessionIds: readonly string[], quietMs = QUIET_MS): Promise<void> {
  for (const id of sessionIds) if (!PLAIN_NAME.test(id)) throw new Error(`Not a file's name: ${id}`)
  await ask(start, far, ['files', `${far.data}/sessions`], { only: sessionIds } satisfies FilesJob, quietMs)
}

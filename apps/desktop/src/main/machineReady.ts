// Another machine made ready for sessions: what its host needs sent there (see farParts.ts), then
// the host there reached (see connectToMachine in sessionHost.ts). Once for each machine while the
// app runs: what was sent stays there, and a connection lost is made again with the same command.
// When that fails, the next try looks at what is there first: the machine may have been made anew.
// A machine reached can also read its conversations there (see chatWatch.ts): its chat worker is
// started with the environment of the person's programs there, asked for once a connection.

import { app, net } from 'electron'
import { join } from 'node:path'
import { parsePlace } from '@oyakata/core'
import { stateNamingSessions } from './appState'
import { setStartFarWorker, chatMachineReached } from './chatWatch'
import { startFarChat } from './farChat'
import { farFoldersReached, setStartFarFolder, startFarFolder } from './farFolder'
import { machineName } from './farConversations'
import { setStartFarUsage, startFarUsage } from './usageElsewhere'
import { FarError, farId, prepareFar, type FarProgress, type FarReady, type StartFar } from './farParts'
import { farEnv, farProgram, farProgramProblem, keepFarFilesOf, putFarFiles, tidyFar, type FarSaid } from './farSession'
import type { FarFile } from '../shared/farJobs'
import { movingSessions } from './mainContext'
import { noteMachineIdentity, timesReplaced } from './machineIdentity'
import { sideProgramThere } from './sideProgram'
import type { StartPiped } from '../shared/pipedProgram'
import { startOn, startQuietlyOn, type Machine } from './machineStart'
import { terminalsOn } from './machineTerminals'
import { connectToMachine, keepOnlyOnMachine, machineConnection, type MachineReached } from './sessionHost'

const ready = new Map<string, Promise<FarReady>>()
/** What earlier versions left there is looked at once what the person waits for is done. */
const TIDY_AFTER_MS = 60_000
/** Those that have all they need, as far as this run of the app knows. */
const have = new Set<string>()

/** Whether a machine was made ready since the app started: what is asked of it then connects to no new one. */
export const partsReady = (machine: Machine): boolean => have.has(machineName(machine))

/**
 * Its parts, sent once; asked again after it failed. `agreed` false: nothing is put on one that has
 * none yet (see prepareFar). `progress` tells of this sending only, not of one that runs already.
 */
export function machineParts(machine: Machine, o: { agreed?: boolean; progress?: FarProgress; quiet?: boolean } = {}): Promise<FarReady> {
  const key = machineName(machine)
  const known = ready.get(key)
  if (known) return known
  const asked = (async () => prepareFar({
    start: (command) => (o.quiet ? startQuietlyOn : startOn)(machine, command),
    scripts: __dirname,
    ptyDir: join(__dirname, 'far', 'node-pty'),
    cache: join(app.getPath('userData'), 'far-node'),
    get: (url, signal) => net.fetch(url, { signal }),
    id: farId(app.getPath('userData')),
    ...o,
  }))()
  ready.set(key, asked)
  asked.then(
    (far) => {
      have.add(key)
      const start: StartFar = (command) => startOn(machine, command)
      const tidy = (): Promise<unknown> => tidyFar(start, far).then(() => keepSessionFiles(machine, start, far)).catch((e: unknown) => console.warn(`Old copies on another machine (${machine.kind}) were not looked at: ${e instanceof Error ? e.message : String(e)}`))
      setTimeout(tidy, TIDY_AFTER_MS).unref()
    },
    () => ready.get(key) === asked && ready.delete(key),
  )
  return asked
}

/** The clearing under way on each machine. */
const clearing = new Map<string, Promise<unknown>>()

/** Waits for the clearing of sessions' files under way there: it may not know of a session about to come. */
export const filesCleared = async (machine: Machine): Promise<void> => void (await clearing.get(machineName(machine))?.catch(() => {}))

/** Removes the files there (settings, attached files) of the sessions removed in the app. Not when its state could not be read: that names none. */
async function keepSessionFiles(machine: Machine, start: StartFar, far: FarReady): Promise<void> {
  const state = stateNamingSessions()
  if (!state) return
  const key = machineName(machine)
  const there = state.sessions.filter((s) => {
    const on = parsePlace(s.cwd)?.machine
    return on && machineName(on) === key
  })
  // What a session on its way there was sent is there before the session is.
  const clear = keepFarFilesOf(start, far, [...there.map((s) => s.id), ...movingSessions.keys()])
  clearing.set(key, clear)
  await clear.finally(() => clearing.delete(key))
}

/** What a machine reached gives its sessions besides its host: how to start there, and the environment there. */
interface Reached {
  machine: Machine
  start: StartFar
  far: FarReady
  /** The connection it was asked for at: another one asks again. */
  connection: object | null
  /** Null till it is known. */
  env: Record<string, string> | null
  /** What the machine said last, at this connection or an earlier one. */
  said: FarSaid | null
  /** Known, or why not. */
  asked: Promise<Record<string, string>>
}
const reached = new Map<string, Reached>()
/** Whether what `r` holds was asked for at the connection `machine` is reached by now. */
const askedAtThis = (r: Reached): boolean => !!r.connection && r.connection === machineConnection(r.machine)

/** The machines that are connected and can be asked things: asking one of these connects to nothing new. */
export const machinesReached = (): Machine[] => [...reached.values()].filter((r) => r.env && askedAtThis(r)).map((r) => r.machine)

// The chat worker of a machine runs there only while it is reached, with the person's environment.
setStartFarWorker((machine) => {
  const r = reached.get(machineName(machine))
  return r?.env && askedAtThis(r) ? startFarChat(r.start, r.far, machine, r.env) : null
})

// So is its folder worker, for the panels that show a session's folder there.
setStartFarFolder((machine) => {
  const r = reached.get(machineName(machine))
  return r?.env && askedAtThis(r) ? startFarFolder(r.start, r.far, r.env) : null
})

// And what counts what its conversations used, while the usage breakdown is open.
setStartFarUsage((machine) => {
  const r = reached.get(machineName(machine))
  return r?.env && askedAtThis(r) ? startFarUsage(r.start, r.far, r.env) : null
})

let machineKnown: (machine: Machine) => void = () => {}
/** Told each time a machine is reached, whatever for, once it has said which one it is. */
export function onMachineKnown(listener: typeof machineKnown): void {
  machineKnown = listener
}

/** What waited for `machine` to be reached goes on: its chats, and the panels that show folders there. */
function readOn(machine: Machine): void {
  chatMachineReached(machine)
  farFoldersReached(machine)
  machineKnown(machine)
}

let machineReached: (machine: Machine) => void = () => {}

/** Told each time a machine is reached anew. */
export function onMachineReached(listener: (machine: Machine) => void): void {
  machineReached = listener
}

/**
 * Notes `machine` reached; its chats are read on once its environment is known. That is asked for at
 * each connection, and again when the last ask failed: the person may have changed it meanwhile.
 */
function noteReached(machine: Machine, far: FarReady): void {
  const key = machineName(machine)
  const known = reached.get(key)
  const connection = machineConnection(machine)
  // Asked already: told once it is known.
  if (known?.far === far && known.connection === connection) {
    if (known.env) readOn(machine)
    return
  }
  const start: StartFar = (command) => startOn(machine, command)
  // Whose machine it is comes first: nothing is started there before its environment is known.
  const before = known?.said ?? null
  const asked = farEnv(start, far, before).then((said) => {
    noteMachineIdentity(key, said.word)
    r.said = said
    return said.env
  })
  const r: Reached = { machine, start, far, connection, env: null, said: before, asked }
  reached.set(key, r)
  machineReached(machine)
  r.asked.then(
    (env) => {
      if (reached.get(key) !== r) return
      r.env = env
      readOn(machine)
    },
    (err: unknown) => {
      if (reached.get(key) === r) reached.delete(key)
      console.warn(`The environment on another machine (${machine.kind}) could not be had: ${err instanceof Error ? err.message : String(err)}`)
    },
  )
}

/** Waits for the machine reached by `name` (see machineName) to have said, at this connection, which one it is; false when it did not. */
export async function machineSaidWho(name: string): Promise<boolean> {
  const r = reached.get(name)
  return !!r && r.asked.then(() => reached.get(name) === r && askedAtThis(r), () => false)
}

/** Whether it has by now. */
export function machineHasSaidWho(name: string): boolean {
  const r = reached.get(name)
  return !!r?.env && askedAtThis(r)
}

/** What `machine`, reached (see readyMachine), is: how a program is started there goes by it. */
export const machineSystem = (machine: Machine): FarReady['system'] | null => reached.get(machineName(machine))?.far.system ?? null

/** The program that does the app's other jobs on `machine`, reached, or null (see FarReady.helper). */
export const machineHelper = (machine: Machine): readonly string[] | null => reached.get(machineName(machine))?.far.helper ?? null

/**
 * The environment of the person's programs on `machine`, reached (see readyMachine): for a session's
 * program started there without a shell, such as an agent run as a chat.
 */
export function machineEnv(machine: Machine): Promise<Record<string, string>> {
  const r = reached.get(machineName(machine))
  return r ? r.asked : Promise.reject(new Error(`${machine.name} is not reached`))
}

/**
 * The program that starts `words` on `machine`, reached, without a shell, and what it is given: on
 * Windows the `.cmd` npm writes is read there for what it starts (see pipeCommand.ts). Throws with why not.
 * `look`: elsewhere too it is looked for first, to say so when it is not there.
 */
export async function machineProgram(machine: Machine, words: readonly string[], look = false): Promise<{ file: string; args: string[] }> {
  const r = reached.get(machineName(machine))
  if (!r) throw new Error(`${machine.name} is not reached`)
  if (r.far.system !== 'win32' && !look) return { file: words[0]!, args: words.slice(1) }
  const got = await farProgram(r.start, r.far, words, await r.asked)
  if ('error' in got) throw new Error(got.error === `${words[0]} was not found` ? `${words[0]} was not found on ${machine.name}. Install it there, then restart this session.` : farProgramProblem(words, got.error))
  return got
}

/**
 * How `command` runs in `cwd` on `machine` beside the sessions there, spoken to from here (see
 * sideProgram.ts), with the environment of the person's programs and `more`; null while it is not reached.
 */
export async function machineSide(machine: Machine, command: string, cwd: string, more: Record<string, string> = {}): Promise<StartPiped | null> {
  const r = reached.get(machineName(machine))
  if (!r || !askedAtThis(r)) return null
  const env = await r.asked.catch(() => null)
  return env && sideProgramThere(r.start, r.far, command, cwd, { ...env, ...more })
}

/**
 * Reaches `machine` for something the person asked of a folder there, when it is not. Nothing is put
 * on one that has nothing of the app's yet. Whether it is reached now.
 */
export async function reachForFolder(machine: Machine): Promise<boolean> {
  try {
    await machineParts(machine, { agreed: false })
    if (!(await readyMachine(machine)).ok) return false
    await machineEnv(machine)
    return true
  } catch {
    return false
  }
}

/**
 * Reaches `machine` again without the person having asked: nothing is put on it that it has not, no
 * window asks anything, and a host there that must be replaced is left as it is. It has `ms` to answer.
 */
export const reachQuietly = (machine: Machine, ms: number): Promise<MachineReached> => reachMachine(machine, false, ms)

/** Writes a session's files on `machine`, reached (see readyMachine), and gives the folder they are in there. */
export function putMachineFiles(machine: Machine, sessionId: string, files: Record<string, FarFile>): Promise<string> {
  const r = reached.get(machineName(machine))
  return r ? putFarFiles(r.start, r.far, sessionId, files) : Promise.reject(new Error(`${machine.name} is not reached`))
}

/**
 * The host on `machine`, made ready and reached. `replace`: a host there of an earlier version, with
 * sessions running, is replaced all the same (they end with it); else the answer says why and how many.
 */
export const readyMachine = (machine: Machine, replace = false): Promise<MachineReached> => reachMachine(machine, replace)

/** `quietMs`: see reachQuietly. */
async function reachMachine(machine: Machine, replace: boolean, quietMs?: number): Promise<MachineReached> {
  let far: FarReady
  const parts = machineParts(machine, quietMs ? { agreed: false, quiet: true } : {})
  try {
    far = await parts
  } catch (e) {
    return { ok: false, error: e instanceof FarError || e instanceof Error ? e.message : String(e) }
  }
  const answer = await connectToMachine(machine, far.connect, {
    fingerprint: far.fingerprint,
    replace,
    taken: (terminals) => terminalsOn(machineName(machine), terminals, stateNamingSessions()?.sessions ?? []),
    ...(quietMs ? { start: startQuietlyOn, ms: quietMs } : {}),
  })
  if (answer.ok) {
    const key = machineName(machine)
    const before = timesReplaced(key)
    noteReached(machine, far)
    // Once it has said it is the one they were on. Its state not read names no session: none is ended then.
    void machineSaidWho(key).then((said) => {
      const state = said && timesReplaced(key) === before ? stateNamingSessions() : null
      if (state) keepOnlyOnMachine(machine, state.sessions.map((s) => s.id))
    })
    // Asked quietly, what is there is not looked at again: most often only the way there is gone.
  } else if (!quietMs && !answer.replacing && ready.get(machineName(machine)) === parts) ready.delete(machineName(machine))
  return answer
}

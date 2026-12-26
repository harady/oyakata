// A session's folder on another machine, asked about there: the folder worker (folderWorker.ts) reads
// it with the code that reads one here, and answers over the connection that started it. One worker for
// each machine, started by the first question and only while that machine is reached: opening a panel
// connects to nothing.
//
// What may be asked is limited twice. Here, only about a folder of one of the app's sessions on that
// machine, a repository found in it, or what is in one. There, the worker has the same list
// (FarAllowed) and checks each request against it as one is here, following links before it reads;
// and it has only the calls of the tables in farCalls. The worktrees of a repository are the exception:
// they are looked for before a session is there, in a folder the person picked (see askMachine). So is
// the list of the agents' past conversations there, which names no folder (see askHistory).

import { parsePlace, placeText } from '@oyakata/core'
import { eachLine, FAR_ANSWER } from '../shared/farJobs'
import { FILE_PIECE_ANSWER_MAX, type FarAllowed, type FarFolderJob, type FarFolderMessage, type FarFolderRequest, type FarResult } from '../shared/farFolderJobs'
import { machineName, type Machine } from './farConversations'
import type { FarProgram, FarReady, StartFar } from './farParts'
import { whyUnreached } from './machineReconnect'
import { workerRest } from './workerRest'

/** `apart`: that machine is not reached now, or was cut off before it answered. */
export type FarAnswer<T> = { ok: true; value: T } | { ok: false; why: 'apart' } | { ok: false; why: 'failed'; message: string }

const APART = { ok: false, why: 'apart' } as const
/** Nothing heard for this long with a question open: the connection is taken for lost. The worker says more often that it is at work. */
const QUIET_MS = 30_000
/** With nothing asked for this long the worker is ended; the next question starts it again. */
const REST_MS = 5 * 60_000

/** Starts the worker on a machine made ready, with the person's environment there. */
export function startFarFolder(start: StartFar, far: Pick<FarReady, 'helper'>, env: Record<string, string>): FarProgram {
  const program = start([...far.helper, 'folder'])
  program.input.on('error', () => {})
  program.input.write(`${JSON.stringify({ env } satisfies FarFolderJob)}\n`)
  return program
}

/** Starts it, or null while that machine is not reached. Given by what reaches machines (machineReady.ts). */
let startWorker: (machine: Machine) => FarProgram | null = () => null
export function setStartFarFolder(start: typeof startWorker): void {
  startWorker = start
}

/** Told when folders elsewhere should be looked at again: a machine is reached, its worker was cut off, or a session was started there. */
const lookAgain = new Set<(machine: Machine) => void>()
export function onLookAgainFar(listener: (machine: Machine) => void): void {
  lookAgain.add(listener)
}
const tellToLook = (machine: Machine): void => {
  for (const listener of lookAgain) listener(machine)
}

/** Told when something changed in a folder that is watched there, by its place. */
let changedThere: (folder: string) => void = () => {}
export function onFarFolderChanged(listener: typeof changedThere): void {
  changedThere = listener
}

/** Whether folders on a machine are watched: its worker is then not ended when nothing is asked. */
let watchedOn: (machine: Machine) => boolean = () => false
export function setFarWatched(is: typeof watchedOn): void {
  watchedOn = is
}

const forward = (path: string): string => path.replaceAll('\\', '/')

class FarFolders {
  allowed: FarAllowed = { folders: [], trusted: [], inside: {} }
  /** How many questions about a folder picked for a new session wait for their answer (see askMachine). */
  picking = 0
  private program: FarProgram | null = null
  private n = 0
  private readonly machine: Machine
  private readonly asked = new Map<number, { text: string; max: number; done: (answer: FarAnswer<unknown>) => void }>()
  /** What the worker running was last told may be asked about. */
  private toldAllowed = ''
  /** The worker ended this many times in a row without an answer. */
  private failures = 0
  /** Set while it rests after that (see workerRest): not started till then, or till the machine is reached anew. */
  private resting: ReturnType<typeof setTimeout> | undefined
  /**
   * The last one did not get there: started all the same when something is asked. The connection the
   * sessions run over may outlast such a time, and then nothing says that the machine is reached anew.
   */
  private unreached = false
  /** Whether the worker running has answered anything. */
  private answered = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(machine: Machine) {
    this.machine = machine
  }

  ask(call: string, args: unknown[]): Promise<FarAnswer<unknown>> {
    if (!this.started()) return Promise.resolve(APART)
    const allowed = JSON.stringify(this.allowed)
    if (allowed !== this.toldAllowed) this.post({ allow: this.allowed })
    this.toldAllowed = allowed
    return new Promise((done) => {
      this.asked.set(++this.n, { text: '', max: call === 'files:piece' ? FILE_PIECE_ANSWER_MAX : Infinity, done })
      this.post({ n: this.n, call, args })
      if (this.asked.size === 1) this.wait()
    })
  }

  /** It is reached: nothing that went wrong before counts any more. */
  reached(): void {
    this.failures = 0
    clearTimeout(this.resting)
    this.resting = undefined
  }

  /** Ends it; whatever was asked is answered at once. */
  stop(): void {
    const { program } = this
    clearTimeout(this.timer)
    this.program = null
    program?.stop()
    const waiting = [...this.asked.values()]
    this.asked.clear()
    for (const { done } of waiting) done(APART)
  }

  private post(request: FarFolderRequest): void {
    this.program?.input.write(`${JSON.stringify(request)}\n`)
  }

  private started(): boolean {
    if (this.program) return true
    if (this.resting && !this.unreached) return false
    const program = startWorker(this.machine)
    if (!program) return false
    this.program = program
    this.toldAllowed = ''
    this.answered = false
    let wrong = ''
    const read = eachLine((line) => {
      // A sign-in script may print words of its own first.
      if (this.program === program && line.startsWith(FAR_ANSWER)) this.received(JSON.parse(line.slice(FAR_ANSWER.length)) as FarFolderMessage)
    })
    program.output.on('data', (chunk: Buffer) => {
      try {
        read(chunk)
      } catch (err) {
        this.cut(program, err instanceof Error ? err.message : String(err))
      }
    })
    program.errors.setEncoding('utf8').on('data', (text: string) => (wrong = (wrong + text).slice(-1000)))
    // For the log: the helper's own words only, as what `ssh` says names the person's machine.
    void program.ended.then(({ code }) => {
      const helper = /^oyakata: (.*)$/m.exec(wrong)?.[1]
      // 255 is ssh's own, which a program there may end with too.
      this.cut(program, helper ?? `exit code ${code}`, code === 255 && !helper && whyUnreached(wrong) === 'unreached')
    })
    return true
  }

  /** The worker ended by itself, or is taken for lost. */
  private cut(program: FarProgram | null, why: string, unreached = false): void {
    if (!program || this.program !== program) return
    const { answered } = this
    if (!answered) this.failures++
    this.unreached = unreached && !answered
    console.warn(`The folder worker on another machine (${this.machine.kind}) stopped (${why})`)
    this.stop()
    // What is shown is looked at again, once: a worker that never answered is not started over and over, but after a rest.
    if (answered) return tellToLook(this.machine)
    const rest = workerRest(this.failures)
    if (!rest) return
    clearTimeout(this.resting)
    this.resting = setTimeout(() => {
      this.resting = undefined
      if (watchedOn(this.machine)) tellToLook(this.machine)
    }, rest)
    this.resting.unref()
  }

  private received(message: FarFolderMessage): void {
    if ('changed' in message) changedThere(placeText(this.machine, message.changed))
    if ('part' in message) {
      this.post({ taken: true })
      const waiting = this.asked.get(message.n)
      if (waiting) {
        waiting.text += message.part
        if (waiting.text.length > waiting.max) throw new Error('an answer longer than what was asked for')
        if (message.last) {
          this.asked.delete(message.n)
          this.answered = true
          this.reached()
          const result = JSON.parse(waiting.text) as FarResult
          waiting.done(result.ok ? { ok: true, value: result.value } : { ok: false, why: 'failed', message: result.message })
        }
      }
    }
    this.wait()
  }

  private wait(): void {
    clearTimeout(this.timer)
    const unsent = this.program?.input.writableLength ?? 0
    // A large file on a slow connection is still on its way there while less of it is left each time.
    const quiet = (): void => ((this.program?.input.writableLength ?? 0) < unsent ? this.wait() : this.cut(this.program, 'it does not answer'))
    this.timer = this.asked.size ? setTimeout(quiet, QUIET_MS) : setTimeout(() => (watchedOn(this.machine) ? this.wait() : this.stop()), REST_MS)
    this.timer.unref()
  }
}

const machines = new Map<string, FarFolders>()

/** The folders of the app's sessions, and those the person trusted, as places: the only ones asked about. */
export function setFarFolders(folders: readonly string[], trusted: readonly string[]): void {
  const there = new Map<string, { machine: Machine; folders: string[]; trusted: string[] }>()
  for (const [places, kind] of [[folders, 'folders'], [trusted, 'trusted']] as const) {
    for (const place of places) {
      const at = parsePlace(place)
      if (!at?.machine) continue
      const key = machineName(at.machine)
      const known = there.get(key) ?? { machine: at.machine, folders: [], trusted: [] }
      there.set(key, known)
      known[kind].push(at.path)
    }
  }
  const more: Machine[] = []
  for (const [key, known] of there) {
    if (!known.folders.length) {
      there.delete(key)
      continue
    }
    const far = machines.get(key) ?? new FarFolders(known.machine)
    machines.set(key, far)
    if (known.folders.some((folder) => !far.allowed.folders.includes(folder))) more.push(known.machine)
    const inside = Object.fromEntries(Object.entries(far.allowed.inside).filter(([folder]) => known.folders.includes(folder)))
    far.allowed = { folders: known.folders, trusted: known.trusted, inside }
  }
  for (const [key, far] of machines) {
    if (there.has(key)) continue
    far.allowed = { folders: [], trusted: [], inside: {} }
    // Ended when it rests, or the next time this is told.
    if (far.picking) continue
    far.stop()
    machines.delete(key)
  }
  // A session just started: its panel may have asked before this was known.
  more.forEach(tellToLook)
}

/** Another machine is reached, for the first time or again (see setStartFarFolder). */
export function farFoldersReached(machine: Machine): void {
  machines.get(machineName(machine))?.reached()
  tellToLook(machine)
}

/** Asks about `place`, a folder on another machine or what is in one: `args` makes what `call` is given from its path there. */
export async function askFar<T>(place: string, call: string, args: (path: string) => unknown[] = (path) => [path]): Promise<FarAnswer<T>> {
  const at = parsePlace(place)
  const far = at?.machine && machines.get(machineName(at.machine))
  // A place has no `..` in it (see parsePlace), so one that starts as a folder does is in it.
  const allowed = far && [...far.allowed.folders, ...Object.values(far.allowed.inside).flat()].some((folder) => at.path === folder || at.path.startsWith(`${folder.replace(/\/+$/, '')}/`))
  if (!at || !far || !allowed) return { ok: false, why: 'failed', message: 'Not in a folder of a session' }
  return (await far.ask(call, args(at.path))) as FarAnswer<T>
}

/**
 * Asks about the worktrees of the repository of `place`, a folder on another machine that the person
 * picked: no session has to be there yet. Only what farCalls/worktrees.ts has is asked this way.
 */
export async function askMachine<T>(place: string, call: `worktrees:${string}`, args: (path: string) => unknown[]): Promise<FarAnswer<T>> {
  const at = parsePlace(place)
  if (!at?.machine) return { ok: false, why: 'failed', message: 'Not a folder on another machine' }
  return askWithNoSession(at.machine, call, args(at.path))
}

/** Asks about the agents' past conversations on a machine: only what farCalls/history.ts has. */
export const askHistory = <T>(machine: Machine, call: `history:${string}`, args: unknown[]): Promise<FarAnswer<T>> => askWithNoSession(machine, call, args)

async function askWithNoSession<T>(machine: Machine, call: string, args: unknown[]): Promise<FarAnswer<T>> {
  const key = machineName(machine)
  const far = machines.get(key) ?? new FarFolders(machine)
  machines.set(key, far)
  far.picking++
  try {
    return (await far.ask(call, args)) as FarAnswer<T>
  } finally {
    far.picking--
  }
}

/** The repositories in a session's folder on another machine that is in none itself, as places; none while that is not known. */
export async function farRepositoriesInside(folder: string): Promise<string[]> {
  const at = parsePlace(folder)
  const far = at?.machine && machines.get(machineName(at.machine))
  if (!at || !far?.allowed.folders.includes(at.path)) return []
  const answer = await far.ask('changes:repositories', [[at.path]])
  if (!answer.ok) return []
  const inside = ((answer.value as Record<string, string[]>)[at.path] ?? []).map(forward)
  const { [at.path]: _before, ...others } = far.allowed.inside
  far.allowed = { ...far.allowed, inside: inside.length ? { ...others, [at.path]: inside } : others }
  return inside.map((path) => placeText(at.machine, path))
}

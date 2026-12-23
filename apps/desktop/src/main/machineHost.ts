// The session host of another machine, reached through the standard input and output of one
// command started there (see machineStart.ts): its connect, which starts the host there if it is
// not running and passes the host's messages through, one JSON a line, as they go here on a
// pipe. The connect says hello for the app, with the host's token, which never leaves that
// machine: here, the host's answer is read first, and nothing is said before it. Whether the
// host there is replaced is decided here, as for this computer's (see hostRenewal.ts).

import { Duplex } from 'node:stream'
import { MessageReader, messageLine, type FromHost } from '../shared/hostProtocol'
import { whyReplaced } from '../shared/hostRenewal'
import { startOn, type Machine, type MachineCommand } from './machineStart'

export type HostHello = Extract<FromHost, { t: 'hello' }>

/**
 * How long another machine's host has to answer: a distribution of WSL that is not running starts
 * first (some seconds), and the host there may have to start too.
 */
export const MACHINE_HELLO_MS = 60_000
/** How long a host there that is replaced has to end before its connect is stopped. */
const STOP_MS = 5_000
/** What is kept of what the connect said on its error output, to say why it did not answer. */
const ERRORS_KEPT = 2_000

/** What a session on another machine is answered when it asks the app something through the `oyakata` command. */
export const CLI_FROM_MACHINE = 'oyakata: the app does not take requests from sessions on another machine yet'

/**
 * Resolves with the first message on `stream` when it is the host's hello, or null (anything else,
 * the stream closing, or no answer within `ms`). What came after it in the same piece is put back,
 * and the stream is held till whoever goes on with it reads on.
 */
export function readHello(stream: Duplex, ms: number, other: (line: string) => void = () => {}): Promise<HostHello | null> {
  return new Promise((resolve) => {
    let got = ''
    const timer = setTimeout(() => finish(null), ms)
    const finish = (answer: HostHello | null) => {
      clearTimeout(timer)
      stream.off('data', onData)
      resolve(answer)
    }
    const onData = (piece: string) => {
      got += piece
      for (let end = got.indexOf('\n'); end >= 0; end = got.indexOf('\n')) {
        const line = got.slice(0, end + 1)
        const answer = new MessageReader().read(line)[0] as FromHost | undefined
        got = got.slice(end + 1)
        // Not one of the host's messages: what the program there said (wsl.exe says why it cannot here).
        if (!answer) {
          other(line)
          continue
        }
        stream.pause()
        if (got) stream.unshift(got, 'utf8')
        finish(answer.t === 'hello' ? answer : null)
        return
      }
    }
    stream.setEncoding('utf8')
    stream.on('data', onData)
    stream.on('error', () => finish(null))
    stream.on('close', () => finish(null))
  })
}

/** A host on another machine that answered, and the command it is reached through. */
export interface OpenMachineHost {
  stream: Duplex
  hello: HostHello
  run: MachineCommand
}

/** Starts the connect once, and reads the host's hello. */
async function openOnce(machine: Machine, command: readonly string[], start: typeof startOn, ms: number): Promise<OpenMachineHost | { error: string }> {
  let run: MachineCommand
  try {
    run = start(machine, command)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
  let errors = ''
  const keep = (piece: string) => {
    errors = (errors + piece).slice(-ERRORS_KEPT)
  }
  run.errors.setEncoding('utf8')
  run.errors.on('data', keep)
  // Node takes its own streams here too, though its types name only the web's.
  const stream = Duplex.from({ readable: run.output, writable: run.input } as unknown as Parameters<typeof Duplex.from>[0])
  const hello = await Promise.race([readHello(stream, ms, keep), run.ended.then(() => null)])
  if (hello) return { stream, hello, run }
  run.stop()
  stream.destroy()
  const ended = await Promise.race([run.ended, new Promise<null>((r) => setTimeout(() => r(null), 1000))])
  const said = errors.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()
  return { error: said ?? ended?.why ?? 'Its session host did not answer' }
}

/** Why a host there would be replaced, when sessions run in it: they end with it. */
export interface Replacing {
  why: string
  sessions: number
}

/**
 * The host on `machine`, reached through `command` (its connect). One that this version cannot go on
 * with (see whyReplaced; `own` is the code this version would put there) is asked to stop, and the
 * connect started again, which starts this version's. Its answer after that is taken as it is.
 * When sessions run in it, they would end with it: then it is replaced only when `own.replace`,
 * and otherwise left running, with why and how many (`replacing`), for the caller to ask about.
 */
export async function openMachineHost(
  machine: Machine, command: readonly string[], own: { fingerprint: string; replace?: boolean },
  start: typeof startOn = startOn, ms = MACHINE_HELLO_MS,
): Promise<OpenMachineHost | { error: string; replacing?: Replacing }> {
  const first = await openOnce(machine, command, start, ms)
  if ('error' in first) return first
  const why = whyReplaced(first.hello, { fingerprint: own.fingerprint, installed: true })
  if (!why) return first
  const sessions = first.hello.terminals?.length ?? 0
  if (sessions && !own.replace) {
    first.run.stop()
    first.stream.destroy()
    return { error: `Its session host must be replaced: ${why}`, replacing: { why, sessions } }
  }
  console.warn(`The session host on ${machine.kind}:${machine.name} is replaced: ${why}`)
  first.stream.write(messageLine({ t: 'stop' }))
  await Promise.race([first.run.ended, new Promise((r) => setTimeout(r, STOP_MS))])
  first.run.stop()
  first.stream.destroy()
  return openOnce(machine, command, start, ms)
}

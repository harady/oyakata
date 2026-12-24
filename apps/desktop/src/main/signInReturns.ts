// A sign-in begun by a command on a machine reached over SSH ends at a page of that command's own:
// the browser is sent back to `http://localhost:1455/…`, say. Opened here, that address is this
// computer's, where nothing listens, and the sign-in never ends. So when the person opens such a page
// (see returnPortOf in core), the same port of this computer leads there for as long as that takes.
//
// The number cannot be another one, as for a page served there (see farPorts.ts): the page that sends
// the browser back holds the address. So a port in use here is said, and the page is not opened.
//
// What listens here is ours, on 127.0.0.1 only, before a port of ssh's own: ssh does not say when
// something came by it, and this is closed once the browser is back, after ten minutes, and as the
// session or the connection ends.

import { createServer, connect, type Server, type Socket } from 'node:net'
import type { Machine } from '@oyakata/core'
import type { ReturnHere } from '../shared/api'
import { machineName } from './farConversations'
import { leadsAlready, ownPort, type OwnPort, type PortThere } from './farPorts'
import { reservePreviewPort } from './projectPreviews'

const OPEN_FOR_MS = 10 * 60_000
/** Once the browser is back: its answer may lead to a last page there, asked for right after. */
const QUIET_FOR_MS = 15_000

interface Return {
  /** Those that asked for it: it stays as long as one of them runs. */
  sessions: Set<string>
  /** Begins the ten minutes anew: the page was opened once more. */
  again(): void
  close(): void
}

const returns = new Map<string, Return>()
/** Those being made, by the same name, and for whom: a second click waits for the first. */
const making = new Map<string, { asked: Promise<ReturnHere>; sessions: Set<string> }>()

/** Listens at `port` here for `way`, until told to close; `over` is told as it does. */
async function listen(port: number, over: () => void, times: { open: number; quiet: number }): Promise<{ to(way: OwnPort): void; again(): void; close(): void }> {
  const { release } = await reservePreviewPort(port, false)
  let way: OwnPort | null = null
  let closed = false
  let quiet: ReturnType<typeof setTimeout> | undefined
  let last: ReturnType<typeof setTimeout> | undefined
  const open = new Set<Socket>()
  /** Asked for something there, and not answered yet. */
  const waiting = new Set<Socket>()
  const close = (): void => {
    if (closed) return
    closed = true
    clearTimeout(quiet)
    clearTimeout(last)
    server.close()
    for (const socket of open) socket.destroy()
    way?.stop()
    release()
    over()
  }
  /** Something came or went by it: closed when nothing more does, unless an answer is still to come. */
  const moved = (): void => {
    clearTimeout(quiet)
    if (!closed && !waiting.size) quiet = setTimeout(close, times.quiet)
  }
  const server: Server = createServer((socket) => {
    if (!way) return void socket.destroy()
    const far = connect(way.here, '127.0.0.1')
    let asked = false
    open.add(socket).add(far)
    socket.on('data', () => {
      asked = true
      waiting.add(socket)
      clearTimeout(quiet)
    })
    far.on('data', () => {
      waiting.delete(socket)
      moved()
    })
    socket.pipe(far).pipe(socket)
    const end = (): void => {
      open.delete(socket)
      open.delete(far)
      waiting.delete(socket)
      socket.destroy()
      far.destroy()
      // A browser may connect ahead of time and ask nothing: it is not back yet.
      if (asked) moved()
    }
    for (const s of [socket, far]) s.on('error', end).on('close', end)
  })
  try {
    await new Promise<void>((done, fail) => server.once('error', fail).listen({ port, host: '127.0.0.1', exclusive: true }, done))
  } catch (err) {
    release()
    throw err
  }
  server.on('error', close)
  const again = (): void => {
    clearTimeout(quiet)
    clearTimeout(last)
    if (!closed) last = setTimeout(close, times.open)
  }
  again()
  return {
    to(made) {
      way = made
      if (closed) made.stop()
      else void made.ended.then(close)
    },
    again,
    close,
  }
}

async function make(name: string, machine: Machine, port: number, sessions: Set<string>, on: PortThere, refused: () => void, times: { open: number; quiet: number }): Promise<ReturnHere> {
  // A page served there by that port may have been opened before: it leads there as it is.
  if (await leadsAlready(machine, port)) return 'ready'
  try {
    // Nothing waits for the browser there: the command is over, or the page needs none. Opened as any other.
    if (!(await on.find(port))) return 'none'
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  let here: Awaited<ReturnType<typeof listen>>
  try {
    here = await listen(port, () => returns.delete(name), times)
  } catch {
    return 'in-use'
  }
  try {
    here.to(await ownPort(machine, port, on, () => {
      here.close()
      refused()
    }))
    // All that asked have ended by now.
    if (!sessions.size) {
      here.close()
      return 'none'
    }
    returns.set(name, { sessions, again: here.again, close: here.close })
    return 'ready'
  } catch (err) {
    here.close()
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Has the browser get back to `port` of `machine` by the same port here, for a page a session there
 * asks the person to open. `refused`: its SSH server turned out to let no port through.
 */
export function leadReturn(
  machine: Machine, port: number, sessionId: string, on: PortThere, refused: () => void,
  times = { open: OPEN_FOR_MS, quiet: QUIET_FOR_MS },
): Promise<ReturnHere> {
  const name = `${machineName(machine)} ${port}`
  const had = returns.get(name)
  if (had) {
    had.sessions.add(sessionId)
    had.again()
    return Promise.resolve('ready')
  }
  const now = making.get(name)
  if (now) {
    now.sessions.add(sessionId)
    return now.asked
  }
  const sessions = new Set([sessionId])
  const asked = make(name, machine, port, sessions, on, refused, times).finally(() => making.delete(name))
  making.set(name, { asked, sessions })
  return asked
}

/** A session ended, and the command that waited there with it; all of them with none named, as the app goes. */
export function endReturnsOf(sessionId?: string): void {
  const without = (sessions: Set<string>): boolean => {
    if (sessionId) sessions.delete(sessionId)
    else sessions.clear()
    return !sessions.size
  }
  for (const { sessions } of making.values()) without(sessions)
  for (const r of [...returns.values()]) if (without(r.sessions)) r.close()
}

// Sessions on another machine whose connection went by itself: they run on there. The connection is
// made again (see machineReconnect.ts for when), and those that still run there are taken up where
// they are. Nothing is started there, and nothing is sent to an agent: one that ended meanwhile
// stays ended, with its Restart, as all did before.
//
// Until then such a session has not ended: it reads as reconnecting, what is held for it waits, and
// nobody is told that it finished.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { usesAcp, type SessionStatus } from '@oyakata/core'
import type { CutSession, NotReconnected, ReconnectNow, SpawnRequest, StatusSource } from '../shared/api'
import { sleptThrough } from '../shared/awakeTimer'
import { execFileHidden } from '../shared/hiddenChild'
import { sessionById } from './appState'
import { claudeSessions, codexSessions, endedAgents, ptys, send, starting, statuses, statusSources } from './mainContext'
import { machineName } from './farConversations'
import { timesReplaced } from './machineIdentity'
import { machineSaidWho, onMachineReached, reachQuietly } from './machineReady'
import { mayAsk, reconnect, saysRefused, whyRefused, whyUnreached, type Reconnect, type ReconnectAnswer } from './machineReconnect'
import type { Machine } from './machineStart'
import { mobileChanged } from './mobile'
import { machineConnection, onMachineLost, runsOnMachine } from './sessionHost'

/** One try has this long: what is not there by then may be waiting for the person (a key to touch, say). */
const TRY_MS = 30_000
/** How long ssh has to say what its settings are for a machine. */
const SETTINGS_MS = 10_000

/** A session whose connection went, as it was then. */
export interface AwaySession {
  id: string
  /** What it was started or taken up with; none for one no window had taken up yet. */
  req?: SpawnRequest
  status?: SessionStatus
  source: StatusSource
  /** Its agent had ended, the shell left open. */
  agentEnded: boolean
  claude: boolean
  codex: boolean
  /** Said to have ended: it is not being reconnected (any more). It is taken up all the same, once the machine is reached. */
  told: boolean
  /** Why it is not reconnected, where that is known. */
  left?: NotReconnected
  /** How often another machine had answered to the name of its own by then (see timesReplaced). */
  replaced: number
}

interface Line {
  machine: Machine
  link: Reconnect
  /** Known once ssh has said how it gets there; until then, it is not automatic. */
  automatic: boolean
  /** Why it is not, once known. */
  why?: NotReconnected
  /** Why the last try was turned away, where ssh said so. */
  refusal?: NotReconnected
  connection: object | null
  away: Map<string, AwaySession>
  waiters: { id: string; done(answer: ReconnectNow): void }[]
}

interface Parts {
  /** Takes up a session that runs on there; false when it could not. */
  takeUp(away: AwaySession): boolean
  /** It has ended after all, or is not waited for any longer. */
  ended(away: AwaySession): void
}

const lines = new Map<string, Line>()
let parts: Parts | null = null

const awayOf = (id: string): AwaySession | undefined => {
  for (const line of lines.values()) if (line.away.has(id)) return line.away.get(id)
  return undefined
}

/** Whether a session's connection went and is being made again. */
export const reconnecting = (id: string): boolean => awayOf(id)?.told === false

/** Whether a session that a host there says it runs is to be taken up here (see takeUpAll): nothing else is done about it. */
export const takenUpSoon = (id: string): boolean => !!awayOf(id)?.req

/** The sessions being reconnected, and those left to the person with why. */
export function reconnectingNow(): Record<string, CutSession> {
  return Object.fromEntries([...lines.values()].flatMap((line) => [...line.away.values()].filter((a) => !a.told || a.left).map((a) => [a.id, { machine: line.machine.name, ...(a.left ? { left: a.left } : {}) }])))
}

let toldLast = '{}'
function tell(): void {
  const now = reconnectingNow()
  const text = JSON.stringify(now)
  if (text === toldLast) return
  toldLast = text
  send('machine:reconnecting', now)
  mobileChanged()
}

function answerWaiters(line: Line, away: boolean): void {
  line.waiters = line.waiters.filter(({ id, done }) => {
    if (line.away.get(id)?.told === false) {
      if (!away) return true
      done('away')
    } else done(ptys.has(id) ? 'back' : 'ended')
    return false
  })
}

/** Not waited for any longer: each has ended, as far as the person is told. */
function giveUp(line: Line, why?: NotReconnected): void {
  for (const a of line.away.values()) {
    if (a.told) continue
    a.told = true
    a.left = why
    parts?.ended(a)
  }
}

function linkOf(line: Line): Reconnect {
  const link = reconnect({
    attempt: () => attempt(line),
    changed: (state) => {
      if (line.link !== link) return
      if (state === 'given-up' || state === 'refused') giveUp(line, state === 'refused' ? line.refusal : state)
      tell()
      if (state !== 'connected' && state !== 'trying') answerWaiters(line, state === 'waiting')
    },
    now: () => Date.now(),
    later: (then, ms) => {
      const timer = setTimeout(then, ms)
      return () => clearTimeout(timer)
    },
    random: Math.random,
  })
  return link
}

async function attempt(line: Line): Promise<ReconnectAnswer> {
  line.refusal = undefined
  const due = Date.now() + TRY_MS
  let turnedAway = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<ReconnectAnswer>((done) => {
    timer = setTimeout(() => done('refused'), TRY_MS)
  })
  const tried = reachQuietly(line.machine, TRY_MS).then((r): ReconnectAnswer => {
    if (r.ok) return 'connected'
    const said = r.said ?? r.error
    line.refusal = whyRefused(said)
    turnedAway = !!r.replacing || saysRefused(said)
    return turnedAway ? 'refused' : whyUnreached(said)
  })
  const answer = await Promise.race([tried, late]).finally(() => clearTimeout(timer))
  if (answer !== 'refused' || turnedAway || !sleptThrough(Date.now() - due)) return answer
  // The computer slept while it was tried, and its time ran out meanwhile: nobody turned it away.
  line.link.networkBack()
  return 'unreached'
}

/** What ssh could ask the person about on the way to `name`, by its own settings; null for nothing, undefined when they cannot be read. */
function asksOnTheWay(name: string): Promise<ReturnType<typeof mayAsk> | undefined> {
  const there = (file: string): boolean => existsSync(file.replace(/^~(?=[\\/])/, homedir()))
  return new Promise((done) => {
    execFileHidden('ssh', ['-G', '--', name], { timeout: SETTINGS_MS, maxBuffer: 1 << 20 }, (err, said) => done(err ? undefined : mayAsk(String(said), there)))
  })
}

function newLine(machine: Machine): Line {
  const line = { machine, automatic: false, connection: null, away: new Map(), waiters: [] } as Omit<Line, 'link'> as Line
  line.link = linkOf(line)
  lines.set(machineName(machine), line)
  return line
}

/** A machine was reached, by a try here or for something the person did: what runs on there is taken up. */
function reached(machine: Machine): void {
  const key = machineName(machine)
  const connection = machineConnection(machine)
  const line = lines.get(key) ?? newLine(machine)
  if (line.connection === connection) return
  line.connection = connection
  line.link.connected()
  // A distribution of WSL stops when the person stops it: connecting would start it again.
  if (machine.kind === 'ssh') void asksOnTheWay(machine.name).then((asks) => {
    line.automatic = asks === null
    line.why = asks ?? undefined
  })
  else line.why = 'wsl'
  if (line.away.size) void takeUpAll(line)
}

/** Takes up what runs on there of the sessions cut off, once the machine has said it is the one they were on. */
async function takeUpAll(line: Line): Promise<void> {
  const { machine, connection } = line
  const key = machineName(machine)
  const known = await machineSaidWho(key)
  // Gone again meanwhile: those still away wait on.
  if (line.connection !== connection || machineConnection(machine) !== connection) return
  const back: string[] = []
  for (const away of [...line.away.values()]) {
    const { id, req } = away
    line.away.delete(id)
    // Started again by the person meanwhile.
    if (ptys.has(id) || starting.has(id)) continue
    const session = sessionById(id)
    const runs = known && timesReplaced(key) === away.replaced && !!session && !session.archived && runsOnMachine(machine, id)
    // One no window had taken up is as it was: the host there says how it is.
    if (runs && !req) continue
    if (runs && parts?.takeUp(away)) back.push(id)
    else if (!away.told) parts?.ended(away)
  }
  // Before the list that no longer has them: a page then knows they came back.
  if (back.length) send('machine:taken-up', back)
  tell()
  answerWaiters(line, false)
}

/** The connection to `key` went by itself, with these sessions on it. Told before any of them is said to have ended. */
function lost(key: string, ids: readonly string[]): void {
  const line = lines.get(key)
  if (!line) return
  line.connection = null
  for (const id of ids) {
    const session = sessionById(id)
    // An agent spoken to over ACP is not taken up halfway (see startAcpOnMachine): its Restart loads the conversation.
    if (!session || session.archived || usesAcp(session) || line.away.has(id)) continue
    line.away.set(id, {
      id, status: statuses.get(id)?.status, source: statusSources.get(id) ?? 'none', agentEnded: endedAgents.has(id),
      claude: claudeSessions.has(id), codex: codexSessions.has(id), told: !line.automatic, ...(line.automatic || !line.why ? {} : { left: line.why }), replaced: timesReplaced(key),
    })
  }
  if (line.automatic && [...line.away.values()].some((a) => !a.told)) line.link.lost()
  tell()
}

/** What a session cut off was started with, for it to be taken up with; asked as it leaves (see runTerminal). */
export function keepForReturn(req: SpawnRequest): void {
  const away = awayOf(req.sessionId)
  if (away) away.req = req
}

/** A session was stopped, removed or started again by the person: it is not waited for. */
export function noLongerAway(id: string): void {
  for (const line of lines.values()) {
    if (!line.away.delete(id)) continue
    // Those said to have ended still come back with the network (see networkIsBack).
    if (!line.away.size && line.link.state !== 'connected') {
      // Nothing there needs the connection any more.
      line.link.stop()
      line.link = linkOf(line)
    }
    tell()
    answerWaiters(line, false)
  }
}

/** The person asks for a session being reconnected: tried at once. Answers when that try is over. */
export function reconnectNow(id: string): Promise<ReconnectNow> {
  const line = [...lines.values()].find((l) => l.away.get(id)?.told === false)
  if (!line) return Promise.resolve(ptys.has(id) ? 'back' : 'ended')
  return new Promise((done) => {
    line.waiters.push({ id, done })
    line.link.tryNow()
  })
}

/**
 * The computer woke, or has a network again: a machine that was away, or given up on, is tried at once.
 * One that turned the app away is not, nor is one left to the person.
 */
export function networkIsBack(): void {
  for (const line of lines.values()) if (line.automatic && line.away.size) line.link.networkBack()
}

/** The app quits: nothing is tried any more. */
export function stopReconnecting(): void {
  for (const line of lines.values()) line.link.stop()
}

/** The app did not quit after all: what was being reconnected is tried again. */
export function resumeReconnecting(): void {
  for (const line of lines.values()) {
    line.link = linkOf(line)
    if (line.connection) line.link.connected()
    else if (line.automatic && [...line.away.values()].some((a) => !a.told)) line.link.lost()
  }
}

export function startMachineBack(given: Parts): void {
  parts = given
  onMachineReached(reached)
  onMachineLost(lost)
}

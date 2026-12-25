// How long each agent at work has shown no sign of moving: its row says so in place of "Working" once
// that is long (core's QUIET_FROM_MINUTES). It is only said. The agent may be stuck, or in the middle
// of a long command, so nothing is stopped or announced for it.
//
// What counts as moving: what a chat says; in a terminal, what the agent's hooks report of its tools,
// or what it prints when they report none (a terminal's own "working" line goes on moving however
// stuck the agent is). A sign of life alone (a command still runs, an answer to the app's own
// question) does not. Only time the computer was awake counts (see awakeTimer.ts).

import { QUIET_FROM_MINUTES } from '@oyakata/core'
import { sleptThrough } from '../shared/awakeTimer.ts'

/** What is counted in: a minute, or less in a check. */
const MINUTE_MS = Number(process.env.OYAKATA_TEST_QUIET_MINUTE_MS) || 60_000

/** For how many minutes each agent at work has not moved. */
const still = new Map<string, number>()
/** Terminals whose agent's hooks tell of its tools: what they print is not looked at. */
const toldByHooks = new Set<string>()
let told = new Map<string, number>()
let changed: (quiet: ReadonlyMap<string, number>) => void = () => {}

/** Lines of a chat's stream that say only that the process is there. */
const ONLY_ALIVE = /^\{(?:"type":"(?:tool_progress|keep_alive|control_response|rate_limit_event)"|(?:"jsonrpc":"2\.0",)?(?:"id":(?:"[^"]*"|\d+),"(?:result|error)"|"method":"account\/rateLimits\/updated"))/

/** The agent did something, or its status changed. */
export function noteMoved(sessionId: string): void {
  if (still.delete(sessionId) && told.has(sessionId)) tell()
}

/** What a chat's process said. Its lines may come in pieces: one is known by how it starts. */
export function noteChatOutput(sessionId: string, data: string): void {
  if (still.has(sessionId) && data.split('\n').some((line) => line.startsWith('{') && !ONLY_ALIVE.test(line))) noteMoved(sessionId)
}

export function noteTerminalMoved(sessionId: string): void {
  if (!toldByHooks.has(sessionId)) noteMoved(sessionId)
}

export function noteHookMoved(sessionId: string, name: string): void {
  if (name === 'PreToolUse' || name === 'PostToolUse') toldByHooks.add(sessionId)
  noteMoved(sessionId)
}

/** For how many minutes each session that is quiet for long has been so. */
export const quietNow = (): ReadonlyMap<string, number> => told

function tell(): void {
  const next = new Map([...still].filter(([, minutes]) => minutes >= QUIET_FROM_MINUTES).map(([id, minutes]) => [id, Math.floor(minutes)]))
  if (next.size === told.size && [...next].every(([id, minutes]) => told.get(id) === minutes)) return
  told = next
  changed(told)
}

/** `atWork`: the sessions whose agent is at work now, and can be heard. */
export function startQuiet(atWork: () => readonly string[], onChanged: typeof changed): void {
  changed = onChanged
  let last = Date.now()
  setInterval(() => {
    const now = Date.now()
    const gap = now - last
    last = now
    const working = new Set(atWork())
    for (const id of still.keys()) if (!working.has(id)) still.delete(id)
    // One that began, or moved, since the last look is counted from now.
    for (const id of working) still.set(id, still.has(id) ? still.get(id)! + (sleptThrough(gap - MINUTE_MS) ? 0 : gap / MINUTE_MS) : 0)
    tell()
  }, MINUTE_MS).unref()
}

/** A session's process is gone. */
export function forgetQuiet(sessionId: string): void {
  toldByHooks.delete(sessionId)
  noteMoved(sessionId)
}

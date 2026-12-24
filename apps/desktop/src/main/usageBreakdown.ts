// The usage breakdown by session: what each conversation on this computer used, read from the
// agents' own records by a worker (usageWorker.ts) only while the breakdown is open, and named after
// the sessions here that hold them.

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { app } from 'electron'
import { parseState, placeText, type UsageBreakdownAnswer, type UsageConversation, type UsageReadProgress } from '@oyakata/core'
import { appState } from './appState'
import { countUsageElsewhere, stopUsageElsewhere, usageMachine, usageMachines, usedElsewhere } from './usageElsewhere'
import type { ConversationUse, SessionUsage } from './usageReader'
import { accountHomes, type AccountHomes } from './vendorHome'

export type UsageWorkerRequest =
  | { type: 'read'; homes: AccountHomes; file: string }
  | { type: 'stop' }
  /** What it counted, asked once all is read: on another machine. */
  | { type: 'counted' }
  /** What other machines counted, by their names: summed with what is counted here. */
  | { type: 'elsewhere'; used: Record<string, ConversationUse[]> }
  | { type: 'ask'; id: number; from: number }

export type UsageWorkerReply =
  | { type: 'answer'; id: number; conversations: SessionUsage[]; progress: UsageReadProgress }
  | { type: 'counted'; used: ConversationUse[] }
  | { type: 'stopped' }

/** How long a stopped worker has to write down what it counted before it is ended. */
const STOP_WAIT_MS = 5_000

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, (answer: UsageWorkerReply | undefined) => void>()

function usageWorker(): Worker {
  if (worker) return worker
  const current = new Worker(join(__dirname, 'usage-worker.js'))
  const ended = () => {
    if (worker !== current) return
    worker = null
    for (const resolve of pending.values()) resolve(undefined)
    pending.clear()
  }
  current.on('error', (err) => {
    console.warn('Usage worker failed:', err instanceof Error ? err.message : err)
    ended()
  })
  current.on('exit', ended)
  current.on('message', (message: UsageWorkerReply) => {
    if (message.type !== 'answer') return
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  })
  // It must not keep the app from quitting.
  current.unref()
  worker = current
  return current
}

/** The breakdown opened: the records are read (on from where they were). */
export function startUsageReading(): void {
  usageWorker().postMessage({ type: 'read', homes: accountHomes(), file: join(app.getPath('userData'), 'usage-by-session.json') } satisfies UsageWorkerRequest)
  tellElsewhere()
  countUsageElsewhere(tellElsewhere)
}

const tellElsewhere = (): void => worker?.postMessage({ type: 'elsewhere', used: usedElsewhere() } satisfies UsageWorkerRequest)

/** The breakdown closed: reading stops, what was counted is written down, and the worker ends. */
export function stopUsageReading(): void {
  stopUsageElsewhere()
  const current = worker
  if (!current) return
  worker = null
  for (const resolve of pending.values()) resolve(undefined)
  pending.clear()
  const end = setTimeout(() => void current.terminate(), STOP_WAIT_MS)
  end.unref()
  current.on('message', (message: UsageWorkerReply) => {
    if (message.type !== 'stopped') return
    clearTimeout(end)
    void current.terminate()
  })
  current.postMessage({ type: 'stop' } satisfies UsageWorkerRequest)
}

/** Each session's conversations by their IDs with their agents: its own and those it had before. */
function sessionsByConversation(): Map<string, { id: string; title: string }> {
  const map = new Map<string, { id: string; title: string }>()
  for (const s of parseState(appState())?.sessions ?? []) {
    if (s.vendor !== 'claude' && s.vendor !== 'codex' && s.vendor !== 'antigravity') continue
    for (const id of [s.vendorSessionId, ...(s.earlierVendorSessionIds ?? [])]) if (id) map.set(`${s.vendor}:${id}`, { id: s.id, title: s.title })
  }
  return map
}

/** What each conversation used from `from` on, as counted so far, and how far reading has got. */
export async function usageBreakdownNow(from: unknown): Promise<UsageBreakdownAnswer | null> {
  if (typeof from !== 'number' || !Number.isFinite(from) || !worker) return null
  // A machine connected since it opened is counted too.
  countUsageElsewhere(tellElsewhere)
  const id = ++nextId
  const current = worker
  const answer = await new Promise<UsageWorkerReply | undefined>((resolve) => {
    pending.set(id, resolve)
    current.postMessage({ type: 'ask', id, from } satisfies UsageWorkerRequest)
  })
  if (answer?.type !== 'answer') return null
  const sessions = sessionsByConversation()
  const conversations = answer.conversations.map((c): UsageConversation => {
    const session = sessions.get(`${c.vendor}:${c.session}`)
    const machine = usageMachine(c.machine)
    return { vendor: c.vendor, id: c.session, sessionId: session?.id, title: session?.title, cwd: machine && c.cwd ? placeText(machine, c.cwd) : c.cwd, lastAt: c.lastAt, models: c.models }
  })
  return { conversations, progress: answer.progress, machines: usageMachines() }
}

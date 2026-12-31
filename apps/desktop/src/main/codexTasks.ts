// The background tasks of a Codex chat (codexAppServerSessions.ts): the counterpart of
// claudeTasks.ts, in the same rows, so the chat lists both the same way.
//
// Codex's app-server names neither as a task. What it does say (checked with codex-cli 0.173.0):
//   - a command started through its unified exec has a process; once Codex stops waiting for it,
//     the conversation goes on (another item begins, or the turn ends) while the command is still
//     in progress. Such a command is listed from then until its item ends, its output as it comes.
//     Commands Codex runs together start within moments of each other and are waited for
//     together: only one that had been running a while before the next item began was left;
//     It is stopped with `thread/backgroundTerminals/terminate` (an experimental method, which the
//     app asks for when it starts the server);
//   - an agent the conversation starts is an item (`subAgentActivity`) when it starts and when it
//     ends; it runs in a conversation of its own, whose messages come on the same server. It is
//     stopped by interrupting its turn.

import type { ClaudeTask, CodexServerEvent } from '@oyakata/core'

const MAX_OUTPUT = 16_384
const MAX_FINISHED = 30
/** Commands waiting to be seen left running, at most: an item of each is all that is kept. */
const MAX_WATCHED = 50
/**
 * How long a command has run before the next item begins, at least, to have been left running:
 * Codex waits several seconds for a command before it goes on without it, while commands run
 * together begin within moments of each other (codex-cli 0.173.0: 10 ms apart).
 */
const LEFT_AFTER_MS = 2000

interface Row {
  view: ClaudeTask
  /** A command's process, to stop it by. */
  processId?: string
  /** A subagent's turn under way, to stop it by. */
  turnId?: string
  output: string
  stopped?: boolean
}

interface Watched {
  processId: string
  command: string
  output: string
  since: number
}

/** How the server is asked something: its answer, or the error. */
export type CodexAsk = (method: string, params: Record<string, unknown>, then: (result: unknown, error?: string) => void) => void

const append = (before: string, more: string) => (before + more).slice(-MAX_OUTPUT)
// Task IDs reach the page and come back from it: Codex's are UUIDs, or `exec-` and a UUID.
const taskId = (id: string) => /^[a-zA-Z0-9_-]{1,100}$/.test(id)

/** Holds the tasks of one Codex app-server's conversation. */
export class CodexTasks {
  private readonly rows = new Map<string, Row>()
  /** Commands that may yet be left running, by item. */
  private readonly watched = new Map<string, Watched>()
  /** What each command of this conversation still running has printed so far, for its row opened meanwhile. */
  private readonly live = new Map<string, string>()
  private threadId: string | null = null
  private readonly ask: CodexAsk
  private readonly publish: (tasks: ClaudeTask[]) => void
  private readonly now: () => number

  constructor(ask: CodexAsk, publish: (tasks: ClaudeTask[]) => void, now: () => number = Date.now) {
    this.ask = ask
    this.publish = publish
    this.now = now
  }

  /** The conversation the session shows: only its commands and its agents are its tasks. */
  setThread(threadId: string): void {
    if (this.threadId === threadId) return
    this.threadId = threadId
    this.watched.clear()
    this.live.clear()
    if (this.rows.size) {
      this.rows.clear()
      this.publish([])
    }
  }

  list(): ClaudeTask[] {
    return [...this.rows.values()].reverse().map((row) => row.view)
  }

  /** Only a child thread already identified by this conversation can name a prompt. */
  subagentName(threadId: string): string | undefined {
    if (threadId === this.threadId) return
    const task = this.rows.get(threadId)?.view
    if (task?.kind === 'agent' && task.status === 'running') return task.description.replace(/\s+/g, ' ').trim() || undefined
  }

  /** Takes what the server said; true when the list changed. */
  accept(event: CodexServerEvent): boolean {
    switch (event.kind) {
      case 'command':
        return this.command(event)
      case 'command-output': {
        const watched = this.watched.get(event.itemId)
        if (watched) watched.output = append(watched.output, event.text)
        const live = this.live.get(event.itemId)
        if (live !== undefined) this.live.set(event.itemId, append(live, event.text))
        const row = this.rows.get(event.itemId)
        if (row) row.output = append(row.output, event.text)
        return false
      }
      case 'item-start':
        return event.threadId === this.threadId && this.leftRunning(event.itemId)
      case 'turn-start': {
        const row = event.subagent ? this.rows.get(event.threadId) : undefined
        if (row?.view.kind === 'agent') row.turnId = event.turnId
        return false
      }
      case 'turn-end': {
        if (!event.subagent) return event.threadId === this.threadId && this.leftRunning(undefined, true)
        const row = this.rows.get(event.threadId)
        if (row?.turnId === event.turnId) delete row.turnId
        return false
      }
      case 'subagent':
        return this.subagent(event)
      case 'agent-message': {
        const row = this.rows.get(event.threadId)
        if (row?.view.kind !== 'agent' || row.view.status !== 'running') return false
        row.view = { ...row.view, output: [row.view.output, event.text].filter(Boolean).join('\n\n').slice(-MAX_OUTPUT) }
        return true
      }
      default:
        return false
    }
  }

  private command(event: Extract<CodexServerEvent, { kind: 'command' }>): boolean {
    if (event.threadId !== this.threadId) return false
    if (!event.ended) {
      if (taskId(event.itemId) && !this.live.has(event.itemId)) {
        this.live.set(event.itemId, '')
        for (const id of [...this.live.keys()].slice(0, Math.max(0, this.live.size - MAX_WATCHED))) this.live.delete(id)
      }
      if (event.canRunOn && event.processId && taskId(event.itemId) && !this.rows.has(event.itemId)) {
        this.watched.set(event.itemId, { processId: event.processId, command: event.command, output: '', since: this.now() })
        for (const id of [...this.watched.keys()].slice(0, Math.max(0, this.watched.size - MAX_WATCHED))) this.watched.delete(id)
      }
      return false
    }
    // Ended while Codex waited for it: never a background task.
    this.watched.delete(event.itemId)
    this.live.delete(event.itemId)
    const row = this.rows.get(event.itemId)
    if (!row) return false
    if (event.output) row.output = event.output
    if (row.view.status !== 'running') return false
    const status = row.stopped ? 'stopped' : event.status === 'completed' && (event.exitCode ?? 0) === 0 ? 'completed' : 'failed'
    this.finish(row, status)
    return true
  }

  /** Commands still in progress once the conversation went on without them (all, at the end of a turn). */
  private leftRunning(after?: string, turnEnded = false): boolean {
    let changed = false
    const now = this.now()
    for (const [itemId, w] of this.watched) {
      if (itemId === after || (!turnEnded && now - w.since < LEFT_AFTER_MS)) continue
      this.watched.delete(itemId)
      this.rows.set(itemId, {
        view: { id: itemId, kind: 'shell', description: w.command, status: 'running', output: '', hasShellOutput: true },
        processId: w.processId,
        output: w.output,
      })
      changed = true
    }
    return changed
  }

  private subagent(event: Extract<CodexServerEvent, { kind: 'subagent' }>): boolean {
    // Its own, or one an agent of its own started.
    if (event.threadId !== this.threadId && this.rows.get(event.threadId)?.view.kind !== 'agent') return false
    const id = event.agentThreadId
    if (!taskId(id)) return false
    const row = this.rows.get(id)
    if (event.activity === 'started') {
      if (row) return false
      this.rows.set(id, { view: { id, kind: 'agent', description: event.name, status: 'running', output: '' }, output: '' })
      return true
    }
    if (row?.view.status !== 'running') return false
    this.finish(row, row.stopped || event.activity === 'interrupted' ? 'stopped' : 'completed')
    return true
  }

  private finish(row: Row, status: ClaudeTask['status']): void {
    row.view = { ...row.view, status }
    delete row.turnId
    // Finished rows in the order they finished, the oldest let go past a limit (as for Claude).
    this.rows.delete(row.view.id)
    this.rows.set(row.view.id, row)
    const finished = [...this.rows].filter(([, r]) => r.view.status !== 'running')
    for (const [id] of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED))) this.rows.delete(id)
  }

  /** What a command printed lately (its task's output). */
  shellOutput(id: string): string | null {
    const row = this.rows.get(id)
    return row?.view.kind === 'shell' ? row.output : null
  }

  /** What a command still running has printed so far; null once it ended, or for one not of this conversation. */
  liveOutput(itemId: string): string | null {
    return this.live.get(itemId) ?? null
  }

  /** Stops a command left running, or an agent's turn under way. */
  stop(id: string): Promise<boolean> {
    const row = this.rows.get(id)
    const threadId = this.threadId
    if (row?.view.status !== 'running' || row.stopped || !threadId) return Promise.resolve(false)
    const [method, params] = row.view.kind === 'shell'
      ? ['thread/backgroundTerminals/terminate', { threadId, processId: row.processId }] as const
      : ['turn/interrupt', { threadId: id, turnId: row.turnId }] as const
    if (!params.processId && !params.turnId) return Promise.resolve(false)
    return new Promise((resolve) => {
      row.stopped = true
      try {
        this.ask(method, params, (result, error) => {
          const ok = !error && (row.view.kind !== 'shell' || (result as { terminated?: unknown } | undefined)?.terminated === true)
          if (!ok) row.stopped = false
          else if (this.rows.get(id) === row && row.view.status === 'running') {
            this.finish(row, 'stopped')
            this.publish(this.list())
          }
          resolve(ok)
        })
      } catch {
        row.stopped = false
        resolve(false)
      }
    })
  }

  /**
   * Taken up from the session host: the commands it has left running are asked for, as this app
   * did not see them start (the agents it started are not known again).
   */
  recover(): void {
    const threadId = this.threadId
    if (!threadId) return
    this.ask('thread/backgroundTerminals/list', { threadId }, (result) => {
      if (this.threadId !== threadId) return
      const data = (result as { data?: unknown } | undefined)?.data
      let changed = false
      for (const t of Array.isArray(data) ? data : []) {
        const item = t as { itemId?: unknown; processId?: unknown; command?: unknown }
        if (typeof item.itemId !== 'string' || typeof item.processId !== 'string' || !taskId(item.itemId) || this.rows.has(item.itemId)) continue
        const command = typeof item.command === 'string' ? item.command.slice(0, 512) : ''
        this.rows.set(item.itemId, {
          view: { id: item.itemId, kind: 'shell', description: command, status: 'running', output: '', hasShellOutput: true },
          processId: item.processId,
          output: '',
        })
        changed = true
      }
      if (changed) this.publish(this.list())
    })
  }

  end(): void {
    this.watched.clear()
    this.live.clear()
    if (this.rows.size) this.publish([])
    this.rows.clear()
  }
}

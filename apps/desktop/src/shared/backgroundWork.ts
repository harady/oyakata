// Whether work an agent started in the background goes on: a command or a subagent it ran with
// `run_in_background`, which it is told of when it ends (a `<task-notification>` naming the tool
// call), or that the agent stopped itself (TaskStop), which is not told in the record. Read from Claude Code's record of the conversation, which its hooks name. Only what is
// added to the record after it is first named is read, a little at a time: work started before
// that belonged to a process that has gone.
//
// Not all of it is marked so in the record (a subagent moved to the background, a monitor): the
// agent's `Stop` hook lists what goes on as the turn ends, and that is counted too. Of a monitor
// only that it watches: it may never end, so it does not keep the turn from being over.

import { AddedLines } from './addedLines.ts'
import type { AgentEvent } from './api'

/** What a session's status asks of its background work (see statusTracker.ts). */
export interface BackgroundWork {
  /** What its agent reported: its hooks name the record of its conversation. */
  noted(event: AgentEvent): void
  /** Whether work it started in the background goes on, as its record says now. */
  pending(): boolean
  /** Whether it left something watching (a monitor) as its last turn ended. */
  watching?(): boolean
}

const NOTIFIED = /<tool-use-id>([^<\s]+)<\/tool-use-id>/g
/** A task that ended, by its own name. What a monitor saw is told in the same way, with no status: it goes on. */
const TASK_ENDED = /<task-id>([^<\s]+)<\/task-id>(?:(?!<\/task-notification>|<task-id>).)*?<status>/gs

export class TranscriptWork implements BackgroundWork {
  /** What is added to the record of its conversation; null until a hook names one. */
  private added: AddedLines | null = null
  private readonly running = new Set<string>()
  /** The name each background task was given when it started, with the tool call that started it. */
  private readonly tasks = new Map<string, string>()
  /** The stops the agent asked for, by tool call, with the task each names: they count once answered without an error. */
  private readonly stops = new Map<string, string>()
  /** What the last turn's end listed as going on, by the name of each task, and has not ended since. */
  private readonly listed = new Set<string>()
  private watches = false

  noted(event: AgentEvent): void {
    // A subagent's hooks name its own record; the session's is the one its own hooks name.
    if (event.agentId) return
    if (event.transcriptPath && event.transcriptPath !== this.added?.path) {
      // Another conversation (/clear starts one): read from its end.
      this.added = new AddedLines(event.transcriptPath)
      this.running.clear()
      this.tasks.clear()
      this.stops.clear()
      this.listed.clear()
      this.watches = false
    }
    if (!event.background) return
    // What the record says up to now is older than the list.
    this.read()
    this.listed.clear()
    for (const task of event.background) if (!task.watch) this.listed.add(task.id)
    this.watches = event.background.some((task) => task.watch)
  }

  pending(): boolean {
    this.read()
    return this.running.size > 0 || this.listed.size > 0
  }

  watching(): boolean {
    return this.watches
  }

  private read(): void {
    for (const line of this.added?.take() ?? []) this.line(line)
  }

  private line(line: string): void {
    // Work started: a tool call of the agent's, made to run in the background.
    if (line.includes('"run_in_background":true')) {
      try {
        const record = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
        const content = record.type === 'assistant' && Array.isArray(record.message?.content) ? (record.message.content as Record<string, unknown>[]) : []
        for (const c of content) {
          const input = c?.input as { run_in_background?: unknown } | undefined
          if (c?.type === 'tool_use' && typeof c.id === 'string' && input?.run_in_background === true) this.running.add(c.id)
        }
      } catch {
        // Not a record of the conversation.
      }
    }
    // Its name: the answer to that tool call says which task it began.
    if (line.includes('tool_result')) this.answered(line)
    // Work stopped by the agent: Claude Code does not tell it, so what it asked for is what ends it.
    if (line.includes('TaskStop') || line.includes('KillShell')) this.stopped(line)
    // Work ended: the agent is told, naming the tool call.
    if (line.includes('<task-notification>')) {
      for (const m of line.matchAll(NOTIFIED)) this.running.delete(m[1]!)
      if (this.listed.size) for (const m of line.matchAll(TASK_ENDED)) this.listed.delete(m[1]!)
    }
  }

  private answered(line: string): void {
    try {
      const record = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
      const content = record.type === 'user' && Array.isArray(record.message?.content) ? (record.message.content as Record<string, unknown>[]) : []
      for (const c of content) {
        if (c?.type !== 'tool_result' || typeof c.tool_use_id !== 'string') continue
        const use = c.tool_use_id
        const stopped = this.stops.get(use)
        if (stopped !== undefined) {
          // A stop that was refused stopped nothing.
          this.stops.delete(use)
          const call = this.tasks.get(stopped)
          if (c.is_error !== true) this.listed.delete(stopped)
          if (call && c.is_error !== true) {
            this.running.delete(call)
            this.tasks.delete(stopped)
          }
          continue
        }
        if (!this.running.has(use)) continue
        // Work that was refused a start is not running.
        if (c.is_error === true) {
          this.running.delete(use)
          continue
        }
        const text = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((p) => (p as { text?: unknown })?.text ?? '').join('') : ''
        const task = /\bID: ([\w-]+)/.exec(text)?.[1]
        if (task) this.tasks.set(task, c.tool_use_id)
      }
    } catch {
      // Not a record of the conversation.
    }
  }

  private stopped(line: string): void {
    try {
      const record = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
      const content = record.type === 'assistant' && Array.isArray(record.message?.content) ? (record.message.content as Record<string, unknown>[]) : []
      for (const c of content) {
        if (c?.type !== 'tool_use' || (c.name !== 'TaskStop' && c.name !== 'KillShell')) continue
        const input = c.input as { task_id?: unknown; shell_id?: unknown } | undefined
        const task = typeof input?.task_id === 'string' ? input.task_id : typeof input?.shell_id === 'string' ? input.shell_id : ''
        if (task && typeof c.id === 'string') this.stops.set(c.id, task)
      }
    } catch {
      // Not a record of the conversation.
    }
  }
}

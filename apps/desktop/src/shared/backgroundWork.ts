// Whether work an agent started in the background goes on: a command or a subagent it ran with
// `run_in_background`, which it is told of when it ends (a `<task-notification>` naming the tool
// call), or that the agent stopped itself (TaskStop), which is not told in the record. Read from Claude Code's record of the conversation, which its hooks name. Only what is
// added to the record after it is first named is read, a little at a time: work started before
// that belonged to a process that has gone.

import { closeSync, openSync, readSync, statSync } from 'node:fs'
import type { AgentEvent } from './api'

/** What a session's status asks of its background work (see statusTracker.ts). */
export interface BackgroundWork {
  /** What its agent reported: its hooks name the record of its conversation. */
  noted(event: AgentEvent): void
  /** Whether work it started in the background goes on, as its record says now. */
  pending(): boolean
}

/** At most this much of the record is read at once; what is not read yet is read next time. */
const READ_AT_ONCE = 4 * 1024 * 1024
/** A line longer than this (a pasted image, say) is skipped. */
const LONGEST_LINE = 16 * 1024 * 1024

const NOTIFIED = /<tool-use-id>([^<\s]+)<\/tool-use-id>/g

export class TranscriptWork implements BackgroundWork {
  private path = ''
  private offset = 0
  private rest = ''
  private readonly running = new Set<string>()
  /** The name each background task was given when it started, with the tool call that started it. */
  private readonly tasks = new Map<string, string>()
  /** The stops the agent asked for, by tool call, with the task each names: they count once answered without an error. */
  private readonly stops = new Map<string, string>()

  noted(event: AgentEvent): void {
    // A subagent's hooks name its own record; the session's is the one its own hooks name.
    if (event.agentId || !event.transcriptPath || event.transcriptPath === this.path) return
    // Another conversation (/clear starts one): read from its end.
    this.path = event.transcriptPath
    this.running.clear()
    this.tasks.clear()
    this.stops.clear()
    this.rest = ''
    this.offset = sizeOf(this.path)
  }

  pending(): boolean {
    this.read()
    return this.running.size > 0
  }

  private read(): void {
    if (!this.path) return
    const size = sizeOf(this.path)
    // Written anew from the start: read from there.
    if (size < this.offset) {
      this.offset = 0
      this.rest = ''
    }
    if (size === this.offset) return
    const length = Math.min(size - this.offset, READ_AT_ONCE)
    const buffer = Buffer.alloc(length)
    let fd: number | null = null
    try {
      fd = openSync(this.path, 'r')
      const got = readSync(fd, buffer, 0, length, this.offset)
      this.offset += got
      const text = this.rest + buffer.subarray(0, got).toString('utf8')
      const lines = text.split('\n')
      this.rest = lines.pop() ?? ''
      if (this.rest.length > LONGEST_LINE) this.rest = ''
      for (const line of lines) this.line(line)
    } catch {
      // Not readable now: read again next time.
    } finally {
      if (fd !== null) closeSync(fd)
    }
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
    if (line.includes('<task-notification>')) for (const m of line.matchAll(NOTIFIED)) this.running.delete(m[1]!)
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

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

// Whether work an agent started in the background goes on: a command or a subagent it ran with
// `run_in_background`, which it is told of when it ends (a `<task-notification>` naming the tool
// call). Read from Claude Code's record of the conversation, which its hooks name. Only what is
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

  noted(event: AgentEvent): void {
    // A subagent's hooks name its own record; the session's is the one its own hooks name.
    if (event.agentId || !event.transcriptPath || event.transcriptPath === this.path) return
    // Another conversation (/clear starts one): read from its end.
    this.path = event.transcriptPath
    this.running.clear()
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
    // Work ended: the agent is told, naming the tool call.
    if (line.includes('<task-notification>')) for (const m of line.matchAll(NOTIFIED)) this.running.delete(m[1]!)
  }
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

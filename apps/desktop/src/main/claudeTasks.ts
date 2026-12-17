import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { claudeStopTaskLine, isValidVendorSessionId, type ClaudeTask, type ClaudeTaskEvent } from '@oyakata/core'

const MAX_OUTPUT = 16_384
const MAX_FINISHED = 30
const STOP_TIMEOUT = 5_000

interface TaskRow {
  view: ClaudeTask
  outputFile?: string
}

interface StopRequest {
  row: TaskRow
  finish: (ok: boolean) => void
}

/** Holds just the tasks announced by one live Claude Code process. */
export class ClaudeTasks {
  private readonly tasks = new Map<string, TaskRow>()
  private readonly stops = new Map<string, StopRequest>()
  private vendorSessionId: string | undefined

  private readonly write: (line: string) => void
  private readonly publish: (tasks: ClaudeTask[]) => void

  constructor(write: (line: string) => void, publish: (tasks: ClaudeTask[]) => void) {
    this.write = write
    this.publish = publish
  }

  setVendorSession(id: unknown): void {
    if (isValidVendorSessionId(id)) this.vendorSessionId = id
  }

  list(): ClaudeTask[] {
    return [...this.tasks.values()].reverse().map((row) => row.view)
  }

  accept(event: ClaudeTaskEvent): boolean {
    const row = this.tasks.get(event.id)
    const differentRun = event.runId && row?.view.runId && event.runId !== row.view.runId
    if (event.kind === 'task-started') {
      if (row && !differentRun) return false
      // The same agent can be continued in a new run, with the same task ID.
      this.tasks.delete(event.id)
      this.tasks.set(event.id, { view: { id: event.id, runId: event.runId, kind: event.task, description: event.description, status: 'running', output: '' } })
    } else {
      if (!row || differentRun) return false
      switch (event.kind) {
        case 'task-shell-file':
          if (row.view.kind !== 'shell' || row.outputFile === event.outputFile) return false
          row.outputFile = event.outputFile
          row.view = { ...row.view, hasShellOutput: true }
          break
        case 'task-agent-text':
          if (row.view.kind !== 'agent' || row.view.status !== 'running') return false
          row.view = { ...row.view, output: [row.view.output, event.text].filter(Boolean).join('\n\n').slice(-MAX_OUTPUT) }
          break
        case 'task-progress':
          if (row.view.status !== 'running' || row.view.description === event.description) return false
          row.view = { ...row.view, description: event.description }
          break
        case 'task-ended':
          if (row.view.kind === 'shell' && event.outputFile) row.outputFile = event.outputFile
          this.finishTask(row, {
            ...row.view,
            status: event.status,
            output: row.view.output || (row.view.kind === 'agent' ? event.summary ?? '' : ''),
            ...(row.outputFile ? { hasShellOutput: true } : {}),
          })
          break
      }
    }
    return true
  }

  private finishTask(row: TaskRow, view: ClaudeTask): void {
    const newlyFinished = row.view.status === 'running'
    row.view = view
    if (!newlyFinished) return
    // Keep terminal rows in completion order. A later notification can fill in the output.
    this.tasks.delete(view.id)
    this.tasks.set(view.id, row)
    const finished = [...this.tasks].filter(([, row]) => row.view.status !== 'running')
    for (const [id] of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED))) this.tasks.delete(id)
  }

  /** Lets the CLI identify and cancel just this task, even if its parent is between turns. */
  stop(id: string): Promise<boolean> {
    const row = this.tasks.get(id)
    if (row?.view.status !== 'running' || [...this.stops.values()].some((stop) => stop.row === row)) return Promise.resolve(false)
    const requestId = 'stop-task-' + randomBytes(8).toString('hex')
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        clearTimeout(timer)
        this.stops.delete(requestId)
        resolve(ok)
      }
      const timer = setTimeout(() => finish(false), STOP_TIMEOUT)
      this.stops.set(requestId, { row, finish })
      try {
        this.write(claudeStopTaskLine(requestId, id) + '\n')
      } catch {
        finish(false)
      }
    })
  }

  response(requestId: string, ok: boolean): void {
    const stop = this.stops.get(requestId)
    if (!stop) return
    const { row } = stop
    if (ok && this.tasks.get(row.view.id) === row && row.view.status === 'running') {
      this.finishTask(row, { ...row.view, status: 'stopped' })
      this.publish(this.list())
    }
    stop.finish(ok)
  }

  end(): void {
    for (const stop of this.stops.values()) stop.finish(false)
    if (this.tasks.size) this.publish([])
    this.tasks.clear()
  }

  /** Reads a bounded tail of Claude Code's own output file, only for the selected shell task. */
  async shellOutput(id: string): Promise<string | null> {
    const file = this.tasks.get(id)?.outputFile
    const sessionId = this.vendorSessionId
    if (!file || !sessionId || !isAbsolute(file)) return null
    const root = join(tmpdir(), 'claude')
    const matches = (base: string, path: string) => {
      const [work, session, directory, name, ...rest] = relative(base, path).split(sep)
      return /^[0-9a-f]{16}$/i.test(work ?? '') && session === sessionId && directory === 'tasks'
        && name === id + '.output' && rest.length === 0
    }
    if (!matches(root, file)) return null
    try {
      // Reject links out of the task directory, including links in its parent directories.
      const [temp, target] = await Promise.all([realpath(tmpdir()), realpath(file)])
      if (!matches(join(temp, 'claude'), target)) return null
      const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      try {
        const stat = await handle.stat()
        if (!stat.isFile()) return null
        const { size } = stat
        const buf = Buffer.alloc(Math.min(size, MAX_OUTPUT))
        const { bytesRead } = await handle.read(buf, 0, buf.length, size - buf.length)
        const output = buf.toString('utf8', 0, bytesRead)
        return size > MAX_OUTPUT ? '…\n' + output.replace(/^\uFFFD+/, '') : output
      } finally {
        await handle.close()
      }
    } catch {
      return null
    }
  }
}

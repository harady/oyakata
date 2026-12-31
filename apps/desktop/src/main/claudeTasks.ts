import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { claudeStopTaskLine, isValidVendorSessionId, type ClaudeTask, type ClaudeTaskEvent } from '@oyakata/core'

const MAX_OUTPUT = 16_384
const MAX_FINISHED = 30
const STOP_TIMEOUT = 5_000
/** The folder Claude Code keeps its tasks' output under, in the temporary folder's `claude`. */
const WORK_FOLDER = /^[0-9a-f]{16}$/i
/** A task's ID, as it names its output file: nothing that could reach another folder. */
const TASK_ID = /^[A-Za-z0-9_-]{1,100}$/
/** Folders under `claude` looked in at most: far more than years of use leave there. */
const MAX_WORK_FOLDERS = 100_000
/** How long, once not found, before the conversation's folder is looked for again. */
const SEARCH_AGAIN_MS = 10_000

/**
 * The folders Claude Code writes this conversation's tasks' output in, one as a rule:
 * `claude/<16 hex digits>/<conversation>` in the temporary folder. Only folders of that shape are
 * looked in, and only for this conversation's; no link is followed (tail() checks the real path again
 * before it reads).
 */
async function conversationFolders(sessionId: string): Promise<string[]> {
  const root = join(tmpdir(), 'claude')
  const folders = await readdir(root, { withFileTypes: true }).catch(() => [])
  const found: string[] = []
  let looked = 0
  for (const folder of folders) {
    if (!folder.isDirectory() || !WORK_FOLDER.test(folder.name)) continue
    if (++looked > MAX_WORK_FOLDERS) break
    const conversation = join(root, folder.name, sessionId)
    if ((await lstat(conversation).catch(() => null))?.isDirectory()) found.push(conversation)
  }
  return found
}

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
  /** The tool calls whose task runs in the foreground, with its task ID; and who waits for one to start. */
  private readonly foreground = new Map<string, string>()
  private readonly foregroundWaits = new Map<string, Set<() => void>>()
  /** Where a foreground task's output was found, once looked for. */
  private readonly foregroundFiles = new Map<string, string>()
  /** This conversation's folders of task output, once found; and when they were last looked for. */
  private conversationFolders: string[] = []
  private searched = Number.NEGATIVE_INFINITY

  private readonly write: (line: string) => void
  private readonly publish: (tasks: ClaudeTask[]) => void

  constructor(write: (line: string) => void, publish: (tasks: ClaudeTask[]) => void) {
    this.write = write
    this.publish = publish
  }

  setVendorSession(id: unknown): void {
    if (!isValidVendorSessionId(id) || id === this.vendorSessionId) return
    this.vendorSessionId = id
    this.conversationFolders = []
    this.searched = Number.NEGATIVE_INFINITY
  }

  list(): ClaudeTask[] {
    return [...this.tasks.values()].reverse().map((row) => row.view)
  }

  accept(event: ClaudeTaskEvent): boolean {
    if (event.kind === 'task-foreground') {
      this.foreground.set(event.toolUseId, event.id)
      for (const told of this.foregroundWaits.get(event.toolUseId) ?? []) told()
      this.foregroundWaits.delete(event.toolUseId)
      return false
    }
    // Moved to the background, or ended: no longer one to move.
    if (event.kind === 'task-started' || event.kind === 'task-ended') {
      for (const [toolUseId, id] of this.foreground) if (id === event.id) this.foreground.delete(toolUseId)
      this.foregroundFiles.delete(event.id)
    }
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

  /**
   * Whether the tool call's task runs in the foreground: at once if it does, else once it starts, if
   * it does within `ms` (a command can wait for a hook or a question before it runs).
   */
  foregroundTask(toolUseId: string, ms: number): Promise<boolean> {
    if (this.foreground.has(toolUseId)) return Promise.resolve(true)
    return new Promise((resolve) => {
      const waits = this.foregroundWaits.get(toolUseId) ?? new Set<() => void>()
      const told = (): void => {
        clearTimeout(timer)
        waits.delete(told)
        resolve(this.foreground.has(toolUseId))
      }
      const timer = setTimeout(told, ms)
      waits.add(told)
      this.foregroundWaits.set(toolUseId, waits)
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
    // Cleared first: those still waiting are told the process is gone, not that their task runs.
    this.foreground.clear()
    this.foregroundFiles.clear()
    for (const waits of this.foregroundWaits.values()) for (const told of [...waits]) told()
    this.foregroundWaits.clear()
    for (const stop of this.stops.values()) stop.finish(false)
    if (this.tasks.size) this.publish([])
    this.tasks.clear()
  }

  /** Reads a bounded tail of Claude Code's own output file, only for the selected shell task. */
  shellOutput(id: string): Promise<string | null> {
    return this.tail(id, this.tasks.get(id)?.outputFile)
  }

  /**
   * What a command the turn waits for has written so far, for its row opened while it runs. Claude
   * Code says nothing of where it writes it: it is looked for where it writes a task's output, by this
   * conversation and this task only. Not found, there is none to show.
   */
  async foregroundOutput(toolUseId: string): Promise<string | null> {
    const id = this.foreground.get(toolUseId)
    const sessionId = this.vendorSessionId
    if (!id || !sessionId || !TASK_ID.test(id)) return null
    let file = this.foregroundFiles.get(id)
    if (!file) {
      const found = await this.findTaskFile(sessionId, id)
      if (!found) return null
      // Ended or moved meanwhile: no longer the one asked about.
      if (this.foreground.get(toolUseId) !== id || this.vendorSessionId !== sessionId) return null
      this.foregroundFiles.set(id, (file = found))
    }
    return this.tail(id, file)
  }

  /**
   * The conversation's folders are found once, then kept: a background task's output tells where one
   * is, or else the folders are looked through, at most once in SEARCH_AGAIN_MS while the file is in
   * none of them yet.
   */
  private async findTaskFile(sessionId: string, id: string): Promise<string | undefined> {
    const inKept = async () => {
      for (const folder of this.conversationFolders) {
        const file = join(folder, 'tasks', id + '.output')
        if ((await lstat(file).catch(() => null))?.isFile()) return file
      }
    }
    const root = join(tmpdir(), 'claude')
    for (const row of this.tasks.values()) {
      const [work, session] = row.outputFile && isAbsolute(row.outputFile) ? relative(root, row.outputFile).split(sep) : []
      const folder = work && WORK_FOLDER.test(work) && session === sessionId ? join(root, work, session) : undefined
      if (folder && !this.conversationFolders.includes(folder)) this.conversationFolders.push(folder)
    }
    const kept = await inKept()
    if (kept || Date.now() - this.searched < SEARCH_AGAIN_MS) return kept
    this.searched = Date.now()
    const folders = await conversationFolders(sessionId)
    if (this.vendorSessionId !== sessionId) return
    this.conversationFolders = folders
    return inKept()
  }

  private async tail(id: string, file: string | undefined): Promise<string | null> {
    const sessionId = this.vendorSessionId
    if (!file || !sessionId || !isAbsolute(file)) return null
    const root = join(tmpdir(), 'claude')
    const matches = (base: string, path: string) => {
      const [work, session, directory, name, ...rest] = relative(base, path).split(sep)
      return WORK_FOLDER.test(work ?? '') && session === sessionId && directory === 'tasks'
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

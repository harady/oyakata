export type ClaudeTaskKind = 'agent' | 'shell'
export type ClaudeTaskStatus = 'running' | 'completed' | 'failed' | 'stopped'

/** A row in the owning session's task list. Output file paths never leave the main process. */
export interface ClaudeTask {
  id: string
  runId?: string
  kind: ClaudeTaskKind
  description: string
  status: ClaudeTaskStatus
  output: string
  hasShellOutput?: boolean
}

export type ClaudeTaskEvent = { id: string; runId?: string } & (
  | { kind: 'task-started'; task: ClaudeTaskKind; description: string }
  | { kind: 'task-progress'; description: string }
  | { kind: 'task-ended'; status: Exclude<ClaudeTaskStatus, 'running'>; summary?: string; outputFile?: string }
  | { kind: 'task-agent-text'; text: string }
  | { kind: 'task-shell-file'; outputFile: string }
  /** A task the turn waits for (a command, a subagent), started by the tool call `toolUseId`: one that can be moved to the background. */
  | { kind: 'task-foreground'; toolUseId: string }
)

const record = (item: unknown): item is Record<string, unknown> =>
  typeof item === 'object' && item !== null && !Array.isArray(item)

const taskId = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value) ? value : undefined

const taskKind = (value: unknown): ClaudeTaskKind | undefined => {
  if (value === 'local_agent') return 'agent'
  if (value === 'local_bash') return 'shell'
  return undefined
}

function taskStatus(value: unknown): Exclude<ClaudeTaskStatus, 'running'> | undefined {
  if (value === 'completed' || value === 'failed' || value === 'stopped') return value
  if (value === 'killed') return 'stopped'
  return undefined
}

/** The CLI also sends a roster when a task moves from the foreground to the background. */
function started(value: Record<string, unknown>): ClaudeTaskEvent[] {
  const id = taskId(value.task_id)
  const task = taskKind(value.task_type)
  return id && task && typeof value.description === 'string'
    ? [{ kind: 'task-started', id, runId: taskId(value.run_id), task, description: value.description.slice(0, 512) }]
    : []
}

/** Of the conversation's own turn only: one a subagent started is not its to move. */
function foreground(value: Record<string, unknown>): ClaudeTaskEvent[] {
  const id = taskId(value.task_id)
  const toolUseId = taskId(value.tool_use_id)
  return id && toolUseId && value.parent_task_id === undefined ? [{ kind: 'task-foreground', id, runId: taskId(value.run_id), toolUseId }] : []
}

export function claudeTaskSystemEvents(value: Record<string, unknown>): ClaudeTaskEvent[] {
  if (value.subtype === 'background_tasks_changed' && Array.isArray(value.tasks)) {
    return value.tasks.flatMap((task) => record(task) ? started(task) : [])
  }
  if (value.subtype === 'task_started') return value.is_backgrounded === false ? foreground(value) : started(value)
  const id = taskId(value.task_id)
  if (!id) return []
  const runId = taskId(value.run_id)
  if (value.subtype === 'task_progress' && typeof value.description === 'string') {
    return [{ kind: 'task-progress', id, runId, description: value.description.slice(0, 512) }]
  }
  if (value.subtype === 'task_notification' || value.subtype === 'task_updated') {
    const status = taskStatus(value.subtype === 'task_notification' ? value.status : record(value.patch) ? value.patch.status : undefined)
    if (!status) return []
    const summary = typeof value.summary === 'string' ? value.summary.slice(-16_384) : undefined
    const outputFile = typeof value.output_file === 'string' ? value.output_file : undefined
    return [{ kind: 'task-ended', id, runId, status, summary, outputFile }]
  }
  return []
}

/** Only assistant text from the child itself is shown. Its tool inputs and thinking stay in the stream. */
export function claudeTaskAgentText(value: Record<string, unknown>): ClaudeTaskEvent[] {
  const id = taskId(value.agent_id)
  if (!id || typeof value.parent_tool_use_id !== 'string' || !record(value.message) || !Array.isArray(value.message.content)) return []
  const text = value.message.content
    .flatMap((block) => record(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
    .join('\n')
  return text ? [{ kind: 'task-agent-text', id, text: text.slice(-16_384) }] : []
}

/** Bash gives its live output path in the background tool result, before it sends the final notification. */
export function claudeTaskShellFile(value: Record<string, unknown>): ClaudeTaskEvent[] {
  if (!record(value.tool_use_result) || !record(value.message) || !Array.isArray(value.message.content)) return []
  const id = taskId(value.tool_use_result.backgroundTaskId)
  if (!id) return []
  const prefix = 'Command running in background with ID: ' + id + '. Output is being written to: '
  for (const block of value.message.content) {
    if (!record(block) || block.type !== 'tool_result' || typeof block.content !== 'string' || !block.content.startsWith(prefix)) continue
    const end = block.content.indexOf('. You will be notified', prefix.length)
    if (end > prefix.length) return [{ kind: 'task-shell-file', id, outputFile: block.content.slice(prefix.length, end) }]
  }
  return []
}

/**
 * Moves the command or subagent the tool call `toolUseId` started to the background, as Ctrl+B does in
 * the terminal: the turn goes on, and the task is told of when it ends. Answered with `backgrounded`.
 */
export function claudeBackgroundTaskLine(requestId: string, toolUseId: string): string {
  return JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'background_tasks', tool_use_id: toolUseId } })
}

export function claudeStopTaskLine(requestId: string, id: string): string {
  return JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'stop_task', task_id: id } })
}

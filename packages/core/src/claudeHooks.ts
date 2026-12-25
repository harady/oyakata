// Claude Code status hooks.
//
// For each Claude Code session it starts, the app writes a small settings file
// and passes it with `claude --settings <file>`. The file only adds HTTP hooks
// that post each event to a local endpoint in the app. The user's own
// settings files are never modified, and settings given with `--settings`
// are merged with them, so the user's own hooks keep working. A `--settings`
// in the user's command is not merged with it (the last one holds whole), so
// its contents are laid under the app's (see withUserClaudeSettings).

import type { AgentHookEvent, BackgroundTask } from './status.ts'

/** Hook events the app listens to. */
export const CLAUDE_STATUS_HOOKS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'Notification',
  'Stop',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
  'StopFailure',
  'SessionEnd',
] as const

/** Seconds Claude Code waits for an answer from the chat. The app gives up a minute earlier. */
export const PERMISSION_HOOK_TIMEOUT_S = 600

/** Events that take a tool-name matcher. */
const MATCHER_EVENTS = new Set<string>(['PreToolUse', 'PostToolUse', 'PermissionRequest', 'SubagentStart', 'SubagentStop'])

/**
 * Builds the settings object for one session. `endpoint` is the full URL
 * (including any secret path segment) that the hooks should post to; the
 * event name is appended as a query parameter.
 */
export function claudeHookSettings(endpoint: string, statusHooks = true, tokenVar?: string): { hooks: Record<string, unknown[]> } {
  // The token is not in the file: Claude Code puts the variable's value in the header it sends,
  // as it is listed in allowedEnvVars. One that does not is refused, and tells no status.
  const byHeader = tokenVar ? { headers: { Authorization: `Bearer $${tokenVar}` }, allowedEnvVars: [tokenVar] } : {}
  const hooks: Record<string, unknown[]> = {}
  for (const name of CLAUDE_STATUS_HOOKS) {
    if (!statusHooks && name !== 'PermissionRequest') continue
    const url = `${endpoint}${endpoint.includes('?') ? '&' : '?'}event=${name}`
    // The app holds a permission request open while the chat shows it (see approval.ts).
    const timeout = name === 'PermissionRequest' ? PERMISSION_HOOK_TIMEOUT_S : 5
    const entry: Record<string, unknown> = { hooks: [{ type: 'http', url, timeout, ...byHeader }] }
    if (MATCHER_EVENTS.has(name)) entry.matcher = '*'
    hooks[name] = [entry]
  }
  return { hooks }
}

/**
 * Reads the parts of a hook payload that matter for status. Claude Code,
 * Codex and Grok Build all send `hook_event_name`.
 */
export function parseClaudeHookPayload(
  eventFromUrl: string | null,
  body: unknown,
): (AgentHookEvent & { vendorSessionId?: string }) | null {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const name = typeof b.hook_event_name === 'string' ? b.hook_event_name : eventFromUrl
  if (!name) return null
  const event: AgentHookEvent & { vendorSessionId?: string } = { name }
  if (typeof b.notification_type === 'string') event.notificationType = b.notification_type
  if (typeof b.reason === 'string') event.reason = b.reason
  if (b.trigger === 'manual' || b.trigger === 'auto') event.trigger = b.trigger
  if (typeof b.error === 'string' && /^[a-z_]{1,60}$/.test(b.error)) event.error = b.error
  if (name === 'StopFailure' && b.error === 'rate_limit' && typeof b.last_assistant_message === 'string' && USAGE_LIMIT_LINE.test(b.last_assistant_message)) {
    event.usageLimit = true
    const resetsAt = limitResetIn(b.last_assistant_message, Date.now())
    if (resetsAt) event.limitResetsAt = resetsAt
  }
  if (name === 'Stop' && Array.isArray(b.background_tasks)) event.background = backgroundTasks(b.background_tasks)
  // What CronCreate, ScheduleWakeup and /loop planned: kept in its process, it runs only while that does.
  if (name === 'Stop' && Array.isArray(b.session_crons)) event.planned = b.session_crons.length > 0
  if (typeof b.permission_mode === 'string' && /^[A-Za-z]{1,40}$/.test(b.permission_mode)) event.permissionMode = b.permission_mode
  // A subagent's start and stop name it; its record is beside the conversation's.
  if (typeof b.agent_id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(b.agent_id)) event.agentId = b.agent_id
  if (typeof b.agent_type === 'string' && b.agent_type.length <= 80) event.agentType = b.agent_type
  if (typeof b.transcript_path === 'string' && b.transcript_path.endsWith('.jsonl')) event.transcriptPath = b.transcript_path
  if (typeof b.session_id === 'string') event.vendorSessionId = b.session_id
  // Grok Build sends camelCase fields next to Claude Code compatible ones.
  else if (typeof b.sessionId === 'string') event.vendorSessionId = b.sessionId
  // Whose words a prompt is, and nothing of what it says.
  if (name === 'UserPromptSubmit' && typeof b.prompt === 'string' && isPersonsPrompt(b.prompt)) event.byPerson = true
  return event
}

/**
 * What Claude Code says when the plan's usage limit stopped it ("You've hit your session limit ·
 * resets 3pm"). A request refused for a passing rate limit has the same error, in other words.
 */
const USAGE_LIMIT_LINE = /^\s*(?:You['’]ve (?:hit|reached) your (?:[\w.-]+ ){0,4}limit\b|Claude AI usage limit reached\b)/i
const LIMIT_RESET = /\bresets (?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec) (\d{1,2})(?:, (\d{4}))?(?:,| at) )?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b(?: \(([^)]+)\))?/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** The longest limit is of a week. */
const RESET_WITHIN_MS = 8 * 24 * 3600_000

/**
 * When the limit resets (ms), as such a line says it: "resets 3pm (Asia/Tokyo)", "resets Nov 20 at
 * 3:30pm", in the time of the computer it was said on. Undefined when it cannot be told for sure.
 */
export function limitResetIn(line: string, now: number): number | undefined {
  const sure = (at: number): number | undefined => (at > now && at - now <= RESET_WITHIN_MS ? at : undefined)
  const seconds = /limit reached\|(\d{9,11})\s*$/.exec(line)?.[1]
  if (seconds) return sure(Number(seconds) * 1000)
  const said = LIMIT_RESET.exec(line)
  if (!said) return undefined
  const [, month, day, year, hour, minute, half, zone] = said
  if (zone && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return undefined
  const today = new Date(now)
  const at = (years: number, days: number) => new Date(
    year ? Number(year) : today.getFullYear() + years,
    month ? MONTHS.indexOf(month.toLowerCase()) : today.getMonth(),
    (day ? Number(day) : today.getDate()) + days,
    (Number(hour) % 12) + (half!.toLowerCase() === 'pm' ? 12 : 0), Number(minute ?? 0),
  ).getTime()
  // A time with no day is the next such time; a day with no year may be in the next one.
  return sure(at(0, 0)) ?? (month ? sure(at(1, 0)) : sure(at(0, 1)))
}

/** How a task that is over is listed. */
const TASK_OVER = /^(?:idle|done|complete|completed|finished|failed|error|killed|stopped|cancell?ed|timed_out)$/i
/** The connections Claude Code itself keeps open for an artifact: nothing the agent waits for. */
const ARTIFACT_CONNECTION = /^(?:live updates for|presence on) artifact /
/** More than this many are not listed one by one. */
const TASKS_MAX = 200

/** The work `Stop` lists as going on. A teammate is listed for as long as it is there, also with nothing to do. */
function backgroundTasks(list: readonly unknown[]): BackgroundTask[] {
  return list.slice(0, TASKS_MAX).flatMap((raw): BackgroundTask[] => {
    const { id, type, status, description } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof type !== 'string' || type === 'teammate') return []
    if (typeof status === 'string' && TASK_OVER.test(status)) return []
    if (type !== 'monitor') return [{ id }]
    return typeof description === 'string' && ARTIFACT_CONNECTION.test(description) ? [] : [{ id, watch: true }]
  })
}

/** The blocks an agent puts into its own conversation as if prompted: a background task's end, another agent's words. */
const AGENTS_OWN_BLOCK = /^<(task-notification|cross-session-message|agent-message|teammate-message|system-reminder)[\s>]/

/** What the app asks of a session it cut off as it restarted, or tells one whose background work stopped then (see terminalSend.ts): no one's own words, whoever's the work was. */
const GO_ON_REQUEST = /^(?:Oyakata restarted|Oyakata's session host was restarted)(?: while you were working, so your work stopped partway\.|, so the work you had left running in the background stopped)|^(?:Oyakata|親方)\s?(?:が|のセッションホストを)\s?再起動したため、(?:作業が途中で止まりました。|バックグラウンドで動いていた作業も止まりました。)/

/**
 * Whether what was submitted to an agent is a person's own words: not what the app typed in for
 * another agent (a message, a report, word of a watch; see sessionSend.ts) or to have it go on after
 * a restart, nor what the agent put in itself. A message sent from a shell session is a person's. Anything not known to be an
 * agent's counts as a person's. Claude Code hands a hook a long paste inside a `<pasted_content>`
 * tag: what is inside says whose it is.
 */
export function isPersonsPrompt(prompt: string): boolean {
  const text = prompt.trimStart().replace(/^<pasted_content\b[^>]*>\s*/, '')
  if (text.startsWith('[Oyakata: a message sent with oyakata session send from the shell session ')) return true
  return text !== '' && !text.startsWith('[Oyakata:') && !AGENTS_OWN_BLOCK.test(text) && !GO_ON_REQUEST.test(text)
}

/** Quotes a path as one argument for the shell that starts the CLI. */
export function quoteShellArg(value: string, platform: string): string {
  // PowerShell, which ends a single-quoted string at a typographic quote too (as in "O’Brien"),
  // and reads two quotes together as the second one.
  if (platform === 'win32') return `'${value.replace(/['‘’‚‛]/g, '$&$&')}'`
  return `'${value.replace(/'/g, `'\\''`)}'` // POSIX sh
}

/**
 * Variables that describe a Claude Code session the app itself was started
 * from (for example from a terminal inside Claude Code). Passed on, they make
 * every Claude Code started here think it is that session's child, which
 * turns its conversation saving off. Settings the user chose on purpose, such
 * as `CLAUDE_CODE_USE_BEDROCK`, are kept.
 */
const PARENT_SESSION_VARS = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_PID',
])

/**
 * What a terminal says of itself to the programs in it, as established terminals do: the kind of
 * terminal, its colours, its name and version (so a tool can tell where it runs, whatever started
 * the app), and that it shows links a program marks (OSC 8), so tools print them.
 */
export function terminalEnv(appVersion: string): Record<string, string> {
  return { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Oyakata', TERM_PROGRAM_VERSION: appVersion, FORCE_HYPERLINK: '1' }
}

/** The environment for a session: the app's own, without a parent Claude Code session's markers. */
export function sessionEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !PARENT_SESSION_VARS.has(key)) out[key] = value
  }
  return out
}

/**
 * The value of the last `--settings` among a Claude Code command's words (its own settings: a
 * file, or JSON written out), or undefined. Only the last holds (checked with 2.1.353).
 */
export function claudeSettingsArg(words: readonly string[]): string | undefined {
  let value: string | undefined
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if (word === '--settings' && i + 1 < words.length) value = words[++i]
    else if (word.startsWith('--settings=')) value = word.slice('--settings='.length)
  }
  return value
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/**
 * The app's settings for a session laid over the ones a `--settings` of the user's command gives
 * (`user`, as read). Claude Code takes only the last `--settings`, which is the app's: the user's
 * values are kept in it. The hooks of both run, their permission lists are joined, and where both
 * set a value (the status line, which runs the user's own; fast mode, as chosen) the app's holds.
 * Settings that turn all hooks off would turn off the app's too: only the user's own are left out.
 */
export function withUserClaudeSettings(given: unknown, ours: Record<string, unknown>): Record<string, unknown> {
  if (!isPlainObject(given)) return ours
  const { disableAllHooks, ...rest } = given
  const user = disableAllHooks === true ? { ...rest, hooks: undefined } : given
  const merged: Record<string, unknown> = { ...user, ...ours }
  if (merged.hooks === undefined) delete merged.hooks
  if (isPlainObject(user.hooks) || isPlainObject(ours.hooks)) {
    const theirs = isPlainObject(user.hooks) ? user.hooks : {}
    const mine = isPlainObject(ours.hooks) ? ours.hooks : {}
    const hooks: Record<string, unknown> = {}
    for (const name of new Set([...Object.keys(theirs), ...Object.keys(mine)])) hooks[name] = [...listOf(theirs[name]), ...listOf(mine[name])]
    merged.hooks = hooks
  }
  if (isPlainObject(user.permissions) && isPlainObject(ours.permissions)) {
    const permissions: Record<string, unknown> = { ...user.permissions, ...ours.permissions }
    for (const key of ['allow', 'additionalDirectories']) {
      const joined = [...listOf(user.permissions[key]), ...listOf(ours.permissions[key])]
      if (joined.length) permissions[key] = [...new Set(joined)]
    }
    merged.permissions = permissions
  }
  return merged
}

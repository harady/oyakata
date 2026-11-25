// Claude Code status hooks.
//
// For each Claude Code session it starts, the app writes a small settings file
// and passes it with `claude --settings <file>`. The file only adds HTTP hooks
// that post each event to a local endpoint in the app. The user's own
// settings files are never modified, and settings given with `--settings`
// are merged with them, so the user's own hooks keep working.

import type { AgentHookEvent } from './status.ts'

/** Hook events the app listens to. */
export const CLAUDE_STATUS_HOOKS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'Notification',
  'Stop',
  'StopFailure',
  'SessionEnd',
] as const

/** Events that take a tool-name matcher. */
const MATCHER_EVENTS = new Set<string>(['PreToolUse', 'PostToolUse', 'PermissionRequest'])

/**
 * Builds the settings object for one session. `endpoint` is the full URL
 * (including any secret path segment) that the hooks should post to; the
 * event name is appended as a query parameter.
 */
export function claudeHookSettings(endpoint: string): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, unknown[]> = {}
  for (const name of CLAUDE_STATUS_HOOKS) {
    const url = `${endpoint}${endpoint.includes('?') ? '&' : '?'}event=${name}`
    const entry: Record<string, unknown> = { hooks: [{ type: 'http', url, timeout: 5 }] }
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
  if (typeof b.session_id === 'string') event.vendorSessionId = b.session_id
  // Grok Build sends camelCase fields next to Claude Code compatible ones.
  else if (typeof b.sessionId === 'string') event.vendorSessionId = b.sessionId
  return event
}

/** Quotes a path as one argument for the shell that starts the CLI. */
export function quoteShellArg(value: string, platform: string): string {
  if (platform === 'win32') return `'${value.replace(/'/g, "''")}'` // PowerShell
  return `'${value.replace(/'/g, `'\\''`)}'` // POSIX sh
}

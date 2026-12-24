// Claude Code's MCP servers, read from and changed through its own `claude mcp` commands.
// The app never writes the CLI's settings files for these: it builds the arguments for the CLI.

import { plainCommandLine } from './plainCommand.ts'

export type McpServerState = 'connected' | 'needs-auth' | 'failed' | 'pending' | 'not-checked' | 'disabled' | 'not-configured' | 'unknown'
export type McpScope = 'local' | 'project' | 'user'
export type McpTransport = 'stdio' | 'http' | 'sse'

export interface McpServerRow {
  name: string
  /** The command line or URL the server is started or reached with, without the values of what is named as a secret. */
  target: string
  state: McpServerState
  /** The CLI's own words after the state sign, for a failure or a note. */
  detail: string
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/

export function isValidMcpName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name)
}

function stateOf(text: string): McpServerState {
  const t = text.toLowerCase()
  if (t.includes('connected') && !t.includes('disconnected')) return 'connected'
  if (t.includes('needs authentication') || t.includes('needs auth')) return 'needs-auth'
  if (t.includes('failed') || t.includes('disconnected') || t.includes('error')) return 'failed'
  if (t.includes('pending')) return 'pending'
  if (t.includes('not checked')) return 'not-checked'
  if (t.includes('disabled')) return 'disabled'
  if (t.includes('not configured')) return 'not-configured'
  return 'unknown'
}

/**
 * Reads the lines of `claude mcp list`: `<name>: <command or URL> [(HTTP)] - <sign> <state>`.
 * Anything that is not such a line (the "Checking…" header, blank lines) is dropped.
 */
export function parseMcpList(output: string): McpServerRow[] {
  const rows: McpServerRow[] = []
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    // The last " - " splits the target from the state: a target may hold hyphens, a state never does.
    const cut = line.lastIndexOf(' - ')
    if (cut < 0) continue
    const head = line.slice(0, cut)
    const colon = head.indexOf(': ')
    if (colon <= 0) continue
    const name = head.slice(0, colon).trim()
    const target = plainCommandLine(head.slice(colon + 2).trim().replace(/\s*\((?:HTTP|SSE|stdio)\)$/i, ''))
    const tail = line.slice(cut + 3).replace(/^[^A-Za-z]+/, '').trim()
    if (!name || !tail) continue
    rows.push({ name, target, state: stateOf(tail), detail: tail })
  }
  return rows
}

export interface McpAddRequest {
  name: string
  scope: McpScope
  transport: McpTransport
  /** A command (stdio) or a URL (http, sse). */
  target: string
  /** Arguments of a stdio command. */
  args?: string[]
  env?: Record<string, string>
}

function cleanText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() && value.length <= max && !/[\0\r\n]/.test(value) ? value.trim() : null
}

/** The arguments for `claude mcp add`, or null when the request is not fit to run. */
export function mcpAddArgs(req: McpAddRequest): string[] | null {
  if (!isValidMcpName(req.name) || !['local', 'project', 'user'].includes(req.scope) || !['stdio', 'http', 'sse'].includes(req.transport)) return null
  const target = cleanText(req.target, 2000)
  if (!target) return null
  if (req.transport !== 'stdio' && !/^https?:\/\/[^\s]+$/i.test(target)) return null
  const args = ['mcp', 'add', '--scope', req.scope, '--transport', req.transport, req.name]
  const env = Object.entries(req.env ?? {})
  if (env.length > 16 || (env.length && req.transport !== 'stdio')) return null
  // `--env` takes every word that follows it, so it comes after the name and just before `--`.
  for (const [key, value] of env) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key) || typeof value !== 'string' || value.length > 2000 || /[\0\r\n]/.test(value)) return null
    args.push('--env', `${key}=${value}`)
  }
  // Everything after `--` is the server's own command line, never read as an option of `claude mcp add`.
  args.push(...(req.transport === 'stdio' ? ['--', target] : [target]))
  const more = (req.transport === 'stdio' ? req.args ?? [] : [])
  if (more.length > 64) return null
  for (const arg of more) {
    const clean = typeof arg === 'string' && arg.length <= 2000 && !/[\0\r\n]/.test(arg) ? arg : null
    if (clean === null) return null
    args.push(clean)
  }
  return args
}

export function mcpRemoveArgs(name: string, scope?: McpScope): string[] | null {
  if (!isValidMcpName(name) || (scope !== undefined && !['local', 'project', 'user'].includes(scope))) return null
  return ['mcp', 'remove', ...(scope ? ['--scope', scope] : []), name]
}

export function mcpLoginArgs(name: string): string[] | null {
  return isValidMcpName(name) ? ['mcp', 'login', name] : null
}

export function mcpLogoutArgs(name: string): string[] | null {
  return isValidMcpName(name) ? ['mcp', 'logout', name] : null
}

/**
 * Turns one project server (declared in `.mcp.json`) on or off for this person in this folder, the
 * way Claude Code's own `disabledMcpjsonServers` setting does. Returns the new settings object.
 */
export function withMcpjsonServerSwitch(settings: Record<string, unknown>, name: string, enabled: boolean): Record<string, unknown> | null {
  if (!isValidMcpName(name)) return null
  const list = (key: string): string[] => Array.isArray(settings[key]) ? (settings[key] as unknown[]).filter((v): v is string => typeof v === 'string') : []
  const disabled = list('disabledMcpjsonServers').filter((n) => n !== name)
  if (!enabled) disabled.push(name)
  const next: Record<string, unknown> = { ...settings }
  if (disabled.length) next.disabledMcpjsonServers = disabled
  else delete next.disabledMcpjsonServers
  return next
}

export function mcpjsonServerDisabled(settings: Record<string, unknown>, name: string): boolean {
  return Array.isArray(settings.disabledMcpjsonServers) && (settings.disabledMcpjsonServers as unknown[]).includes(name)
}

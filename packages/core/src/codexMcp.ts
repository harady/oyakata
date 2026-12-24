// Codex's MCP servers, as Codex itself lists them, and the changes it is asked to make. The app never
// writes Codex's settings file: the edits here are for Codex's own `config/batchWrite`, which changes
// one table and leaves the rest of the file, comments too, as it is.

import { withoutApiKeys } from './apiKeysInText.ts'
import { isValidMcpName } from './mcpServers.ts'

export interface CodexMcpServer {
  name: string
  /** The command line or address it is started or reached with. Never the values of its variables or headers, nor what an address holds after its path, nor an argument named as a secret. */
  target: string
  on: boolean
  /** Whether it takes a sign-in, and has one. Undefined: it takes none. */
  signedIn?: boolean
  /** `user`: the person's own settings, for every folder. `project`: a `.codex/config.toml`. `other`: a plugin, or an administrator's settings. */
  from: 'user' | 'project' | 'other'
  /** The file a project's server is set up in. */
  file?: string
}

export type CodexMcpAdd =
  | { transport: 'stdio'; name: string; command: string; args: string[]; /** Names only. */ variables: string[] }
  | { transport: 'http'; name: string; url: string; /** The name only. */ tokenVariable?: string }

export interface CodexConfigEdit { keyPath: string; value: unknown; mergeStrategy: 'replace' | 'upsert' }

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
const text = (value: unknown): string => typeof value === 'string' ? value : ''

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
export const isVariableName = (name: unknown): name is string => typeof name === 'string' && VARIABLE.test(name)

/** Where each server is set up, from Codex's `config/read` with its layers (the strongest is first), and the version of the person's own file. */
export function codexMcpPlaces(read: unknown): { places: Map<string, Pick<CodexMcpServer, 'from' | 'file'>>; own: Set<string>; version?: string } {
  const places = new Map<string, Pick<CodexMcpServer, 'from' | 'file'>>()
  let own = new Set<string>()
  let version: string | undefined
  const { layers } = fields(read)
  for (const layer of Array.isArray(layers) ? layers.map(fields) : []) {
    const place = fields(layer.name)
    const names = Object.keys(fields(fields(layer.config).mcp_servers))
    if (place.type === 'user' && !place.profile) {
      own = new Set(names)
      version = text(layer.version) || undefined
    }
    const folder = text(place.dotCodexFolder)
    const at: Pick<CodexMcpServer, 'from' | 'file'> = place.type === 'project'
      ? { from: 'project', ...(folder ? { file: folder + (folder.includes('\\') ? '\\' : '/') + 'config.toml' } : {}) }
      : { from: place.type === 'user' && !place.profile ? 'user' : 'other' }
    for (const name of names) if (!places.has(name)) places.set(name, at)
  }
  return { places, own, version }
}

/** An address without its sign-in and its query, which can hold a key. */
function plainAddress(address: string): string {
  if (!address) return ''
  try {
    const url = new URL(address)
    if (!url.username && !url.password && !url.search && !url.hash) return address
    return `${url.protocol}//${url.host}${url.pathname}${url.search ? '?…' : ''}`
  } catch {
    return address.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1').replace(/[?#].*$/s, '?…')
  }
}

/** What a secret is called: `--api-key`, `GITHUB_TOKEN`, `Authorization`. */
const SECRET = String.raw`[\w-]*(?:token|secret|password|passwd|passphrase|(?<![a-z])pass|key|auth|authorization|credentials?|cookie)`
const SECRET_FLAG = new RegExp(`^--?(?!-?no-)${SECRET}$`, 'i')
/** The same in a line of its own inside one argument, as after `bash -c`. */
const SECRET_FLAG_WITHIN = new RegExp(`((?:^|[\\s"'])--?(?!-?no-)${SECRET}\\s+)(?!--)(?:"[^"]*"|'[^']*'|[^\\s"']+)`, 'gi')
/** Its value in the same argument, after `=` or, as a header's, after a colon. */
const SECRET_VALUE = new RegExp(`((?:^|[\\s"'=])${SECRET}["']?(?:=|:(?!//)\\s*)).+$`, 'is')

/** A command line without the values of what is named as a secret, and with each address in it made plain. */
function plainCommand(command: string, args: readonly string[]): string {
  const shown = args.map((arg, i) => {
    // `--api-key value`: the value is an argument of its own.
    if (SECRET_FLAG.test(args[i - 1] ?? '') && !arg.startsWith('--')) return '…'
    const named = arg.replace(SECRET_FLAG_WITHIN, '$1…').replace(SECRET_VALUE, '$1…')
    return withoutApiKeys(named) === named ? named : '…'
  })
  return [command, ...shown].join(' ').replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, plainAddress)
}

/** The servers in the output of `codex mcp list --json`, or null when it is no such list. Its values of variables and headers stop here. */
export function parseCodexMcpList(output: string, read: unknown): CodexMcpServer[] | null {
  let list: unknown
  try { list = JSON.parse(output) } catch { return null }
  if (!Array.isArray(list)) return null
  const { places } = codexMcpPlaces(read)
  return list.map(fields).flatMap((row): CodexMcpServer[] => {
    const name = text(row.name)
    if (!name) return []
    const transport = fields(row.transport)
    const args = Array.isArray(transport.args) ? transport.args.filter((arg) => typeof arg === 'string') : []
    const auth = text(row.auth_status)
    return [{
      name,
      target: plainAddress(text(transport.url)) || plainCommand(text(transport.command), args),
      on: row.enabled !== false,
      ...(auth === 'not_logged_in' ? { signedIn: false } : auth === 'o_auth' || auth === 'oauth' ? { signedIn: true } : {}),
      ...(places.get(name) ?? { from: 'other' as const }),
    }]
  })
}

/** Quoted, so that a dot in a name is part of it. */
const keyOf = (name: string): string => `mcp_servers."${name}"`

const line = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && !/[\0\r\n]/.test(value)

/** What Codex is asked to write for a new server, or null when it is not fit to be one. */
export function codexMcpAddEdit(req: CodexMcpAdd): CodexConfigEdit | null {
  if (!isValidMcpName(req?.name)) return null
  const edit = (value: Fields): CodexConfigEdit => ({ keyPath: keyOf(req.name), value, mergeStrategy: 'replace' })
  if (req.transport === 'http') {
    if (!line(req.url, 2000) || !/^https?:\/\/[^\s]+$/i.test(req.url)) return null
    if (req.tokenVariable && !isVariableName(req.tokenVariable)) return null
    return edit({ url: req.url, ...(req.tokenVariable ? { bearer_token_env_var: req.tokenVariable } : {}) })
  }
  if (req.transport !== 'stdio' || !line(req.command, 2000) || !req.command.trim()) return null
  if (!Array.isArray(req.args) || req.args.length > 64 || !req.args.every((arg) => line(arg, 2000))) return null
  if (!Array.isArray(req.variables) || req.variables.length > 32 || !req.variables.every(isVariableName)) return null
  return edit({
    command: req.command.trim(),
    ...(req.args.length ? { args: [...req.args] } : {}),
    ...(req.variables.length ? { env_vars: [...req.variables] } : {}),
  })
}

export function codexMcpRemoveEdit(name: string): CodexConfigEdit | null {
  return isValidMcpName(name) ? { keyPath: keyOf(name), value: null, mergeStrategy: 'replace' } : null
}

export function codexMcpSwitchEdit(name: string, on: boolean): CodexConfigEdit | null {
  return isValidMcpName(name) ? { keyPath: `${keyOf(name)}.enabled`, value: on, mergeStrategy: 'upsert' } : null
}

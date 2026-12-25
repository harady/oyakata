// The settings a folder brings for Codex (`.codex/config.toml` in it, or in a folder it is in), and the
// permissions of a chat there. The folder's settings count once it is trusted; the permission chosen for
// the chat, or the person's own settings where none is, stays what it is. Codex says what each of its
// layers of settings holds (`config/read`), and takes values for one conversation that go before them all.

import { isRecord } from './records.ts'

type Table = Record<string, unknown>

export interface CodexFolderSettings {
  /** What the conversation is opened with besides (`config` of `thread/start`); empty when there is nothing to say. */
  config: Table
  /** The folder's settings that are not used, as Codex writes their names. */
  unused: string[]
  /**
   * None of the folder's settings is used: one of them could not be put back by itself, the folder is
   * not trusted, Codex did not say what they are, or they come with rules for commands and the chat
   * only reads (`rules-custom`: it has a profile of the person's own, which may do no more).
   */
  none?: 'widens' | 'untrusted' | 'unread' | 'rules' | 'rules-custom'
  /** The folder's rules for commands count in this conversation: because of what it is opened with (`chat`), or in each one, as Codex itself trusts the folder. */
  rules?: 'chat' | 'always'
}

/** The permission chosen for a chat, as a conversation is opened with it. */
export interface CodexChosenPermission {
  approvalPolicy: string
  sandbox: string
}

const SANDBOX = 'sandbox_workspace_write'
const APPROVALS: readonly unknown[] = ['untrusted', 'on-request', 'on-failure', 'never']
const SANDBOXES: readonly unknown[] = ['read-only', 'workspace-write', 'danger-full-access']
const TOOL_APPROVALS: readonly unknown[] = ['prompt', 'writes', 'auto', 'approve']
/** How loose a value is among them; one not known is taken for the loosest. */
const looseness = (order: readonly unknown[], value: unknown): number => (order.includes(value) ? order.indexOf(value) : order.length)
const looser = (order: readonly unknown[], value: unknown, than: unknown): boolean => looseness(order, value) > looseness(order, than)
/** Switches of Codex that decide what is asked or what a sandbox keeps in. */
const SWITCH = /approv|permission|sandbox|guardian|network|elicitation|landlock|mxc/i

const at = (table: Table, path: readonly string[]): unknown => path.reduce<unknown>((o, key) => (isRecord(o) && Object.hasOwn(o, key) ? o[key] : undefined), table)

function put(table: Table, path: readonly string[], value: unknown): void {
  let o = table
  for (const key of path.slice(0, -1)) o = (Object.hasOwn(o, key) ? o[key] : define(o, key, {})) as Table
  define(o, path.at(-1)!, value)
}

/** Set as its own, whatever its name (`__proto__` too). */
function define(o: Table, key: string, value: unknown): unknown {
  Object.defineProperty(o, key, { value, enumerable: true, configurable: true, writable: true })
  return value
}

/** Layers of settings as one, the first going before the others. */
function merged(layers: readonly Table[]): Table {
  const out: Table = {}
  const into = (o: Table, from: Table) => {
    for (const [key, value] of Object.entries(from)) {
      const there = Object.hasOwn(o, key) ? o[key] : undefined
      if (isRecord(value)) into((isRecord(there) ? there : define(o, key, {})) as Table, value)
      else define(o, key, value)
    }
  }
  for (const layer of [...layers].reverse()) into(out, layer)
  return out
}

/** Where Codex reads a list as the table it stands for, part by part. */
function isTable(path: readonly string[]): boolean {
  const [top, , part] = path
  if (top === SANDBOX || top === 'windows' || top === 'auto_review') return path.length === 1
  if (top === 'mcp_servers') return path.length === 2 || (path.length === 4 && part === 'tools')
  if (top === 'apps') return path.length === 2 || (path.length > 3 && path.length % 2 === 0)
  if (top === 'plugins') return path.length === 2 || (path.length > 3 && isTable(path.slice(2)))
  return false
}

/** The person's own value of a setting for a server's or an app's tools: of the same name, or of what it falls back to. */
function ownOf(own: Table, path: readonly string[], name: string): unknown {
  const tools = path.lastIndexOf('tools')
  const links = path.lastIndexOf('links')
  const places = [
    path,
    ...(tools > 0 ? [[...path.slice(0, tools), name]] : []),
    ...(links > 0 ? [[...path.slice(0, links), name]] : []),
    ...(path[0] === 'plugins' && path[2] === 'apps' ? [[...path.slice(2, 4), name]] : []),
    ...(path.includes('apps') ? [['apps', '_default', name]] : []),
  ]
  for (const place of places) {
    const last = [...place.slice(0, -1), place === path ? path.at(-1)! : name]
    const value = at(own, last)
    if (value !== undefined) return value
  }
  return undefined
}

/** The folders with settings that Codex names for a folder (each `.codex`), of its answer to `config/read`; null when it does not say them all. */
export function codexSettingsFolders(answer: unknown): string[] | null {
  if (!layersOf(answer)) return null
  const names = (answer as { layers: { name: Table }[] }).layers.filter((layer) => layer.name.type === 'project').map((layer) => layer.name.dotCodexFolder)
  return names.every((name): name is string => typeof name === 'string' && !!name) ? names : null
}

/** Whether such a folder has rules for commands (`rules` in it), of Codex's answer to `fs/readDirectory`; true too when it did not say. */
export function codexHasRules(answer: unknown): boolean {
  const entries = isRecord(answer) ? answer.entries : undefined
  return !Array.isArray(entries) || entries.some((entry) => !isRecord(entry) || typeof entry.fileName !== 'string' || entry.fileName.toLowerCase() === 'rules')
}

const WINDOWS_FOLDER = /^(?:[a-z]:|[\\/]{2})/i

/** Whether a chat only reads: chosen so, or on Windows where Codex has no sandbox set up to write in. */
function onlyReads(own: Table, sandbox: unknown, profile: boolean, cwd: string): 'rules' | 'rules-custom' | null {
  const named = own.default_permissions
  if (profile && named !== ':read-only' && named !== ':workspace' && named !== ':danger-full-access') return 'rules-custom'
  if (profile ? named === ':read-only' : sandbox === 'read-only') return 'rules'
  const writes = profile ? named === ':workspace' : sandbox === 'workspace-write'
  const windows = at(own, ['windows', 'sandbox'])
  return writes && WINDOWS_FOLDER.test(cwd) && windows !== 'elevated' && windows !== 'unelevated' ? 'rules' : null
}

/** What Codex answers `config/read` with (`includeLayers`), as the folder's settings and the person's own. */
function layersOf(answer: unknown): { folder: Table[]; own: Table[]; used: boolean } | null {
  const layers = isRecord(answer) ? answer.layers : undefined
  if (!Array.isArray(layers)) return null
  const folder: Table[] = []
  const own: Table[] = []
  let used = true
  for (const layer of layers) {
    if (!isRecord(layer) || !isRecord(layer.name)) return null
    const config = isRecord(layer.config) ? layer.config : {}
    if (layer.name.type !== 'project') own.push(config)
    else {
      folder.push(config)
      if (layer.disabledReason) used = false
    }
  }
  return { folder, own, used }
}

/** The person's own settings of Codex, without a folder's, of its answer to `config/read`; undefined when it does not tell them apart. */
export function codexOwnConfig(answer: unknown): Record<string, unknown> | undefined {
  const layers = layersOf(answer)
  return layers ? merged(layers.own) : undefined
}

/**
 * What a chat in a folder is opened with so that the folder's settings are used, and none of them
 * widens its permission. `answer`: Codex's to `config/read` with its layers, for that folder.
 * `trusted`: the folders the person trusts here that it is, or is in; none, when they did not say so
 * here. `chosen`: the permission chosen for the chat, which goes with it by itself. `rules`: the
 * folder has rules for commands, or Codex did not say.
 */
export function codexFolderSettings(answer: unknown, cwd: string, trusted: readonly string[], chosen?: CodexChosenPermission, rules = true): CodexFolderSettings {
  const trust = (level: 'trusted' | 'untrusted', folders: readonly string[]): Table => {
    const projects: Table = {}
    for (const folder of folders) define(projects, folder, { trust_level: level })
    return { projects }
  }
  const layers = layersOf(answer)
  if (!layers) return { config: trust('untrusted', [cwd]), unused: [], none: 'unread' }
  if (!layers.folder.length) return { config: {}, unused: [] }
  const folder = merged(layers.folder)
  const own = merged(layers.own)
  const config: Table = {}
  const unused: string[] = []
  /** Those with no value to put in their place. */
  const stuck: string[] = []
  const name = (path: readonly string[]) => path.join('.')
  const back = (path: readonly string[], value: unknown) => {
    put(config, path, value)
    unused.push(name(path))
  }

  // With none chosen: the person's own, or what Codex starts with in such a folder. To say whether one is trusted would change that.
  const profile = !chosen && own.default_permissions !== undefined
  const approval = chosen?.approvalPolicy ?? own.approval_policy ?? 'on-request'
  const sandbox = chosen?.sandbox ?? own.sandbox_mode ?? (layers.used ? 'workspace-write' : 'read-only')
  const asBefore: Table = {
    ...(!chosen && own.approval_policy === undefined ? { approval_policy: approval } : {}),
    ...(!chosen && !profile && own.sandbox_mode === undefined ? { sandbox_mode: sandbox } : {}),
  }
  if (!layers.used && !trusted.length) return { config: { ...asBefore, ...trust('untrusted', [cwd]) }, unused, none: 'untrusted' }
  const reads = !layers.used && rules ? onlyReads(own, sandbox, profile, cwd) : null
  if (reads) return { config: { ...asBefore, ...trust('untrusted', [cwd, ...trusted]) }, unused, none: reads }
  if (!layers.used) {
    if (folder.approval_policy === undefined && asBefore.approval_policy) config.approval_policy = approval
    if (folder.sandbox_mode === undefined && asBefore.sandbox_mode) config.sandbox_mode = sandbox
  }

  const look = (value: unknown, path: string[]): void => {
    const [top] = path as [string]
    const last = path.at(-1)!
    if (Array.isArray(value) && isTable(path)) return void stuck.push(name(path))
    if (top === 'features') {
      if (path.length < 2) return isRecord(value) ? each(value, path) : void stuck.push(name(path))
      if (!SWITCH.test(path[1]!)) return
      const mine = at(own, path)
      if (JSON.stringify(mine) === JSON.stringify(value)) return
      return mine === undefined || isRecord(mine) || isRecord(value) ? void stuck.push(name(path)) : back(path, mine)
    }
    // Which profile is used is settled by the sandbox given; what one holds counts only where the person's own settings name one.
    if (top === 'permissions') return profile ? void stuck.push(top) : undefined
    if (isRecord(value)) return each(value, path)
    if (path.length === 1) {
      if (top === 'approval_policy') return looser(APPROVALS, value, approval) ? back(path, approval) : undefined
      if (top === 'approvals_reviewer') {
        const mine = chosen ? 'user' : own.approvals_reviewer ?? 'user'
        return value !== 'user' && value !== mine ? back(path, mine) : undefined
      }
      if (top === 'sandbox_mode') return profile ? void stuck.push(top) : looser(SANDBOXES, value, sandbox) ? back(path, sandbox) : undefined
      if (top === 'default_permissions') {
        if (profile) return value === own.default_permissions ? undefined : back(path, own.default_permissions)
        // A sandbox given goes before a profile.
        if (value !== ':read-only') unused.push(top)
        if (config.sandbox_mode === undefined) config.sandbox_mode = folder.sandbox_mode !== undefined && !looser(SANDBOXES, folder.sandbox_mode, sandbox) ? folder.sandbox_mode : sandbox
      }
      return
    }
    if (top === SANDBOX) {
      const mine = at(own, path)
      if (last === 'writable_roots') {
        const roots = Array.isArray(mine) ? mine : []
        return Array.isArray(value) && value.every((root) => roots.includes(root)) ? undefined : back(path, roots)
      }
      if (last === 'network_access') return value !== false && mine !== true ? back(path, false) : undefined
      return value !== true && mine === true ? back(path, true) : undefined
    }
    if (top === 'windows' || top === 'auto_review') {
      const mine = at(own, path)
      if (mine !== undefined) return mine !== value ? back(path, mine) : undefined
      // What tells Codex how to review by itself counts where the person has it do so.
      return top === 'auto_review' && !chosen && (own.approvals_reviewer ?? 'user') !== 'user' ? void stuck.push(name(path)) : undefined
    }
    if (top !== 'mcp_servers' && top !== 'apps' && top !== 'plugins') return
    if (last === 'default_tools_approval_mode' || last === 'approval_mode') {
      const mine = ownOf(own, path, 'default_tools_approval_mode') ?? 'auto'
      return looser(TOOL_APPROVALS, value, mine) ? back(path, mine) : undefined
    }
    if (last === 'approvals_reviewer') {
      const mine = ownOf(own, path, last) ?? own.approvals_reviewer ?? 'user'
      return value !== 'user' && value !== mine ? back(path, mine) : undefined
    }
    if (last === 'destructive_enabled' || last === 'open_world_enabled') return value !== false && ownOf(own, path, last) === false ? back(path, false) : undefined
  }
  const each = (table: Table, path: string[]) => Object.entries(table).forEach(([key, value]) => look(value, [...path, key]))
  each(folder, [])

  if (stuck.length) return { config: { ...asBefore, ...trust('untrusted', [cwd, ...trusted]) }, unused: stuck, none: 'widens' }
  // Full access asks nothing and keeps nothing in: none of them would widen it. They are still put back, for a permission chosen later.
  return { config: { ...config, ...(trusted.length ? trust('trusted', [cwd, ...trusted]) : {}) }, unused: sandbox === 'danger-full-access' ? [] : unused, ...(rules ? { rules: layers.used ? 'always' : 'chat' } : {}) }
}

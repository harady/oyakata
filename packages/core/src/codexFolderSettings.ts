// The settings a folder brings for Codex (`.codex/config.toml` in it, or in a folder it is in), and the
// permissions of a chat there. The folder's settings count once it is trusted; the permission chosen for
// the chat, or the person's own settings where none is, stays what it is. Codex says what each of its
// layers of settings holds (`config/read`), and takes values for one conversation that go before them all.

import { codexSettingKind, isCodexSettingTable, type CodexSettingKind } from './codexSettingKinds.ts'
import { isRecord } from './records.ts'
import { insideTrusted } from './trustedFolders.ts'

type Table = Record<string, unknown>

export interface CodexFolderSettings {
  /** What the conversation is opened with besides (`config` of `thread/start`); empty when there is nothing to say. */
  config: Table
  /** The folder's settings that are not used, as Codex writes their names. */
  unused: string[]
  /**
   * None of the folder's settings is used: one that is not to be has no value to go back to (`widens`),
   * the folder is not trusted, Codex did not say what they are, or they come with rules for commands and
   * the chat only reads (`rules-custom`: it has a profile of the person's own, which may do no more).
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
const SEARCHES: readonly unknown[] = ['disabled', 'cached', 'indexed', 'live']
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** Whether a value is looser than another, of values from the tightest to the loosest; one that is not among them is, unless it is the same. */
const looser = (order: readonly unknown[], value: unknown, than: unknown): boolean =>
  !same(value, than) && (!order.includes(value) || !order.includes(than) || order.indexOf(value) > order.indexOf(than))
/** Switches of Codex by their names before. */
const FORMERLY: Record<string, string> = { apps: 'connectors', multi_agent: 'collab', memories: 'memory_tool', hooks: 'codex_hooks' }
const OTHER_NAME = new Map(Object.entries(FORMERLY).flatMap(([name, before]) => [[name, before], [before, name]] as const))
/** The switches that were the web search's, before `web_search`. */
const SEARCH_SWITCHES = ['web_search', 'web_search_request', 'web_search_cached', 'web_search_indexed_default']
/** Files whose text goes to the model. */
const TEXT_FILES = ['model_instructions_file', 'experimental_compact_prompt_file']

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

/** How far Codex searches the web with such settings; undefined where they do not say. */
function webSearch(settings: Table): unknown {
  if (settings.web_search !== undefined) return settings.web_search
  const has = (name: string) => (at(settings, ['features', name]) ?? false) !== false
  if (has('web_search_cached')) return 'cached'
  if (has('web_search_request') || has('web_search') || at(settings, ['tools', 'web_search']) === true) return 'live'
  return has('web_search_indexed_default') ? 'indexed' : undefined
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

/** Whether Codex was started with these settings on its command line (`-c`), each by its dotted name, of its answer to `config/read`; null when it does not say what it was started with. */
export function codexStartedWith(answer: unknown, settings: Readonly<Table>): boolean | null {
  if (!layersOf(answer)) return null
  const said = (answer as { layers: { name: Table; config?: unknown }[] }).layers.filter((layer) => layer.name.type === 'sessionFlags')
  return Object.entries(settings).every(([name, value]) => said.some((layer) => isRecord(layer.config) && same(at(layer.config, name.split('.')), value)))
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

/** What says how much Codex may do: any of these in its settings, and the app adds none of its own. */
const PERMISSION_SETTINGS = ['sandbox_mode', 'approval_policy', 'approvals_reviewer', 'default_permissions', 'profile']

/**
 * Whether Codex's settings for a folder (its answer to `config/read` with its layers), the person's or
 * the folder's own, say what a chat may do there, or that one of these folders, or one it is in, is
 * not trusted. True too when they could not be read.
 */
export function codexNamesPermission(answer: unknown, folders: readonly string[]): boolean {
  const layers = layersOf(answer)
  if (!layers) return true
  const all = [...layers.own, ...layers.folder]
  if (all.some((layer) => PERMISSION_SETTINGS.some((name) => layer[name] !== undefined && layer[name] !== null))) return true
  return layers.own.some(({ projects }) => isRecord(projects) && Object.entries(projects).some(([path, said]) =>
    isRecord(said) && said.trust_level === 'untrusted' && folders.some((folder) => insideTrusted(folder, path.replace(/^\\\\\?\\/, '')))))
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
  /** Those that widen nothing with full access, which asks nothing and keeps nothing in. */
  const ofPermission = new Set<string>()
  const back = (path: readonly string[], value: unknown, permission = false) => {
    put(config, path, value)
    unused.push(name(path))
    if (permission) ofPermission.add(name(path))
  }
  /** Not the folder's: the person's own, where that is a value that takes its place. */
  const mineOrNone = (path: readonly string[], value: unknown, mine: unknown) =>
    same(mine, value) ? undefined : mine === undefined || isRecord(mine) || isRecord(value) ? void stuck.push(name(path)) : back(path, mine)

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

  // Cached is what Codex starts with, or tighter.
  const mySearch = webSearch(own) ?? 'cached'
  const searches = folder.web_search ?? own.web_search ?? webSearch(merged([folder, own])) ?? 'cached'
  if (looser(SEARCHES, searches, mySearch)) {
    put(config, ['web_search'], mySearch)
    const said = folder.web_search !== undefined ? ['web_search'] : [...SEARCH_SWITCHES.map((s) => `features.${s}`), 'tools.web_search'].filter((s) => !isRecord(at(folder, s.split('.')) ?? {}))
    for (const s of said) {
      unused.push(s)
      ofPermission.add(s)
    }
  }

  /** Whether the person's own settings have something of a kind in such a table. */
  const has = (kind: CodexSettingKind, path: readonly string[], table = at(own, path)): boolean =>
    isRecord(table) && Object.entries(table).some(([key, value]) => same(codexSettingKind([...path, key]), kind) || has(kind, [...path, key], value))
  const look = (value: unknown, path: string[]): void => {
    const [top, second] = path as [string, string | undefined]
    const last = path.at(-1)!
    if (top === 'web_search' || (top === 'features' && path.length === 2 && SEARCH_SWITCHES.includes(second!)) || (top === 'tools' && second === 'web_search' && typeof value === 'boolean')) return
    // Which profile is used is settled by the sandbox given; what one holds counts only where the person's own settings name one.
    if (top === 'permissions') return profile ? void stuck.push(top) : undefined
    if (path.length === 1) {
      if (top === 'approval_policy') return looser(APPROVALS, value, approval) ? back(path, approval, true) : undefined
      if (top === 'approvals_reviewer') {
        const mine = chosen ? 'user' : own.approvals_reviewer ?? 'user'
        return value !== 'user' && value !== mine ? back(path, mine, true) : undefined
      }
      if (top === 'sandbox_mode') return profile ? void stuck.push(top) : looser(SANDBOXES, value, sandbox) ? back(path, sandbox, true) : undefined
      if (top === 'default_permissions') {
        if (profile) return value === own.default_permissions ? undefined : back(path, own.default_permissions, true)
        // A sandbox given goes before a profile.
        if (value !== ':read-only') {
          unused.push(top)
          ofPermission.add(top)
        }
        if (config.sandbox_mode === undefined) config.sandbox_mode = folder.sandbox_mode !== undefined && !looser(SANDBOXES, folder.sandbox_mode, sandbox) ? folder.sandbox_mode : sandbox
        return
      }
      // A profile of the person's own may keep files from being read.
      if (profile && TEXT_FILES.includes(top)) return mineOrNone(path, value, own[top])
    }
    if (isRecord(value) && (Object.keys(value).length || isCodexSettingTable(path))) return each(value, path)
    if (top === SANDBOX && last === 'writable_roots' && path.length === 2) {
      const mine = at(own, path)
      const roots = Array.isArray(mine) ? mine : []
      return Array.isArray(value) && value.every((root) => roots.includes(root)) ? undefined : back(path, roots, true)
    }
    if (path.length === 2 && ((top === 'windows' && second === 'sandbox') || (top === 'auto_review' && (chosen || (own.approvals_reviewer ?? 'user') === 'user')))) {
      // What tells Codex how to review by itself counts where the person has it do so.
      const mine = at(own, path)
      return mine !== undefined && !same(mine, value) ? back(path, mine, true) : undefined
    }
    const tool = path.at(-3) === 'tools' && path.length > 3
    if ((top === 'apps' || (top === 'plugins' && path[2] === 'apps')) && (last === 'approvals_reviewer' || (tool && last === 'enabled'))) {
      if (last === 'approvals_reviewer') {
        const mine = ownOf(own, path, last) ?? own.approvals_reviewer ?? 'user'
        return value !== 'user' && value !== mine ? back(path, mine, true) : undefined
      }
      // A tool turned on by itself is on whatever its app says of such tools.
      const mine = at(own, path) ?? !['default_tools_enabled', 'destructive_enabled', 'open_world_enabled'].some((name) => ownOf(own, path, name) === false)
      return value !== false && value !== mine ? back(path, mine) : undefined
    }

    const kind = isRecord(value) ? undefined : codexSettingKind(path)
    if (kind === 'used') return
    const other = top === 'features' && path.length === 2 ? OTHER_NAME.get(second!) : undefined
    const mine = at(own, path) ?? (other ? at(own, [top, other]) : undefined)
    if (!kind) return mineOrNone(path, value, mine)
    if (kind === 'own') return mine === undefined ? undefined : mineOrNone(path, value, mine)
    if ('table' in kind) return has(kind, path.slice(0, kind.table)) ? mineOrNone(path, value, mine) : undefined
    if ('stays' in kind) return mineOrNone(path, value, mine ?? kind.stays)
    const least = (last === 'approval_mode' ? ownOf(own, path, 'default_tools_approval_mode') : mine ?? ownOf(own, path, last)) ?? kind.start
    return looser(kind.order, value, least) ? back(path, least, kind.permission) : undefined
  }
  const each = (table: Table, path: string[]) => Object.entries(table).forEach(([key, value]) => look(value, [...path, key]))
  each(folder, [])

  if (stuck.length) return { config: { ...asBefore, ...trust('untrusted', [cwd, ...trusted]) }, unused: stuck, none: 'widens' }
  // Those of the permission would not widen full access. They are still put back, for a permission chosen later.
  return { config: { ...config, ...(trusted.length ? trust('trusted', [cwd, ...trusted]) : {}) }, unused: sandbox === 'danger-full-access' ? unused.filter((name) => !ofPermission.has(name)) : unused, ...(rules ? { rules: layers.used ? 'always' : 'chat' } : {}) }
}

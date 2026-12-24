// What an agent starts with when Oyakata passes no model, effort or
// permission mode, read from the vendor's own files so the menus can say
// "Default (Opus 5.5)" instead of a bare "Default", and name the model an
// alias such as `opus` points to now.
//
//   Claude Code  <config dir>/cache/model-catalog/<org>-…-cc.json: the models
//                its own /model picker offers, the model each alias points
//                to, and the account's default model. Then, in the order
//                Claude Code applies them: ANTHROPIC_MODEL, the `model` of the
//                settings files, ANTHROPIC_DEFAULT_MODEL; CLAUDE_CODE_EFFORT_LEVEL,
//                `modelSettings.<model>.effortLevel` or `effortLevel`, file by file;
//                `permissions.defaultMode`. (Checked with 2.1.332: started
//                with nothing, it said "Opus 5.5 with medium effort", as
//                worked out here.)
//   Codex        config.toml: `model`, `model_reasoning_effort`, `sandbox_mode`
//                and `approval_policy`, or the active profile's.
//   Grok Build   `grok models`, already run as the sign-in check, prints
//                "Default model: <id>".

import { isValidOptionValue, type ModelChoice } from './launch.ts'
import type { VendorId } from './vendors.ts'

export interface AgentDefaults {
  /** The model the agent starts with: an ID or alias, as the agent's settings name it. */
  model?: string
  /** The effort it starts with, by model ID (for an alias, the model it points to); `*` for every model. */
  efforts?: Record<string, string>
  /** The permission mode it starts with, as one of the vendor's permission choice IDs. */
  permission?: string
}

/** The model a chosen ID or alias names: matched by ID, then by the model an alias points to. */
export function findModel(models: readonly ModelChoice[], idOrAlias: string | undefined): ModelChoice | undefined {
  if (!idOrAlias) return undefined
  return models.find((m) => m.id === idOrAlias) ?? models.find((m) => m.model === idOrAlias)
}

/** A model's name without what says how large its window is (`opus[1m]`). */
const withoutWindow = (id: string) => id.replace(/\[\w+\]$/, '')

/** The parts of a Claude model's ID: `claude-<family>-<major>[-<minor>][-<date>]`. */
const CLAUDE_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/

/**
 * A model's ID as its vendor writes the name, for one no list names, such as the model of a chat on
 * another machine: `claude-opus-5-6` is "Opus 5.6" and `gpt-6.2-sol` "GPT-6.2-Sol". An ID of any
 * other form stays as it is.
 */
export function modelNameFromId(id: string): string {
  const plain = withoutWindow(id)
  const window = /\[(\d+)m\]$/i.exec(id)
  const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
  const claude = CLAUDE_ID.exec(plain)
  const name = claude ? `${capital(claude[1]!)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`
    : /^gpt-\d[a-z0-9.]*(?:-[a-z0-9.]+)*$/.test(plain) ? `GPT-${plain.slice(4).split('-').map(capital).join('-')}`
    : undefined
  if (!name) return id
  return window ? `${name} (${window[1]}M context)` : plain === id ? name : id
}

/** The model of the list a running agent's own word for it names, whatever the size of its window. */
export function findRunningModel(models: readonly ModelChoice[], id: string | undefined): ModelChoice | undefined {
  return findModel(models, id) ?? (id ? findModel(models, withoutWindow(id)) : undefined)
}

/** Whether two IDs or aliases name one model, whatever the size of its window. */
export function sameModel(models: readonly ModelChoice[], a: string, b: string): boolean {
  const named = (id: string) => withoutWindow(findRunningModel(models, id)?.model ?? id)
  return named(a) === named(b)
}

/**
 * The model or effort to ask for when Default is picked. A conversation goes on with the model it was
 * last on, also when it is resumed, so leaving it unset would change nothing: the default is named.
 * Undefined, as before, where there is no conversation yet, or no telling what the default is.
 */
export function defaultToAskFor(input: { conversation: boolean; chosen?: string; runsDefault: boolean; byDefault?: string }): string | undefined {
  if (!input.conversation || (!input.chosen && input.runsDefault)) return undefined
  return input.byDefault
}

/**
 * The model whose effort levels to offer: the chosen one, or the one the agent's settings name.
 * With neither, Codex and Grok Build run a model of their own list, taken to be its first (Codex's
 * is ordered by priority), so levels added by newer models are offered. Antigravity's list says
 * nothing about which model it runs, so it keeps the vendor-wide levels.
 */
export function effortModel(
  vendor: VendorId,
  models: readonly ModelChoice[],
  chosen: string | undefined,
  configured: string | undefined,
): ModelChoice | undefined {
  const id = chosen || configured
  if (id) return findModel(models, id)
  return vendor === 'codex' || vendor === 'grok' ? models[0] : undefined
}

/** The effort a model starts with when none is chosen, and whether the agent's settings or the model sets it. */
export function defaultEffort(
  model: ModelChoice | undefined,
  defaults: AgentDefaults | undefined,
): { effort: string; from: 'settings' | 'model' } | undefined {
  const set = (model && defaults?.efforts?.[model.model ?? model.id]) ?? defaults?.efforts?.['*']
  if (set) return { effort: set, from: 'settings' }
  if (model?.defaultEffort) return { effort: model.defaultEffort, from: 'model' }
  return undefined
}

// --- Claude Code ----------------------------------------------------------------

export interface ClaudeCatalog {
  /** Aliases and the models of the main list first, then the rest (`more`), in the catalog's order. */
  models: ModelChoice[]
  /** The model the account starts with when nothing on this computer picks one. */
  accountModel?: string
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/**
 * Claude Code's cached model catalog. `provider` is the `apiProvider` of
 * `claude auth status` (`firstParty` for a claude.ai or Console login); some
 * providers point an alias at another model. Null when the text is not a catalog.
 */
export function parseClaudeModelCatalog(text: string, provider?: string): ClaudeCatalog | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const catalog = obj(obj(json)?.catalog)
  const config = obj(catalog?.config)
  const list = config?.models
  if (!Array.isArray(list)) return null

  // Which alias points at which model, for this provider.
  const aliasOf = new Map<string, string>()
  for (const [alias, target] of Object.entries(obj(config?.provider_alias_targets) ?? {})) {
    const t = obj(target)
    const id = str(obj(t?.per_provider)?.[provider ?? '']) ?? str(t?.default)
    if (isValidOptionValue(alias) && isValidOptionValue(id) && !aliasOf.has(id)) aliasOf.set(id, alias)
  }

  // The models fast mode works for have an entry for it. Said only for a claude.ai or Console login
  // (another provider can run other models fast), and not by a catalog from before the entry.
  const saysFast = provider === 'firstParty' && list.some((m) => obj(obj(m)?.fast_mode))

  const main: ModelChoice[] = []
  const more: ModelChoice[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const m = obj(raw)
    const id = m?.id
    if (!m || !isValidOptionValue(id) || seen.has(id)) continue
    seen.add(id)
    const label = str(m.name) ?? id
    const runtime = obj(m.runtime)
    const efforts = Array.isArray(runtime?.effort_levels) ? runtime.effort_levels.filter(isValidOptionValue) : []
    const alias = aliasOf.get(id)
    const choice: ModelChoice = alias ? { id: alias, label, model: id, latest: str(m.short_name) ?? label } : { id, label }
    if (efforts.length) choice.efforts = efforts
    if (isValidOptionValue(runtime?.default_effort)) choice.defaultEffort = runtime.default_effort
    if (saysFast) choice.fast = Boolean(obj(m.fast_mode))
    // Like Claude Code's own picker, the main list holds each family's newest (the aliases) only; an older
    // model of the main section goes under "Other model". A catalog with no aliases keeps its main section.
    if (alias || (m.section === 'main' && aliasOf.size === 0)) main.push(choice)
    else more.push({ ...choice, more: true })
  }
  // An alias whose model the catalog does not list still works; name it by its model ID.
  for (const [id, alias] of aliasOf) {
    if (!seen.has(id)) main.push({ id: alias, label: id, model: id, latest: alias.charAt(0).toUpperCase() + alias.slice(1) })
  }

  const out: ClaudeCatalog = { models: [...main, ...more] }
  const accountModel = obj(catalog?.state)?.model
  if (isValidOptionValue(accountModel)) out.accountModel = accountModel
  return out
}

/** The organization and provider `claude auth status` reports, to find the catalog that belongs to this login. */
export function parseClaudeAuth(output: string): { orgId?: string; apiProvider?: string } {
  const start = output.indexOf('{')
  if (start === -1) return {}
  try {
    const json = obj(JSON.parse(output.slice(start, output.lastIndexOf('}') + 1)))
    const out: { orgId?: string; apiProvider?: string } = {}
    const orgId = str(json?.orgId)
    const apiProvider = str(json?.apiProvider)
    // Used to pick a file name, so only a plain ID is taken.
    if (orgId && /^[A-Za-z0-9-]{1,64}$/.test(orgId)) out.orgId = orgId
    if (apiProvider && /^[A-Za-z0-9_-]{1,32}$/.test(apiProvider)) out.apiProvider = apiProvider
    return out
  } catch {
    return {}
  }
}

/** Values of ANTHROPIC_DEFAULT_MODEL that Claude Code ignores. */
const IGNORED_DEFAULT_MODELS = new Set(['default', 'inherit', 'opusplan', 'haiku'])
/**
 * The first version of each model family for which a top-level `effortLevel` in the user settings
 * file does not count: "Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2, and newer models" (Claude Code's
 * model configuration docs). Project, local and managed settings still set it for them.
 */
const USER_TOP_LEVEL_EFFORT_IGNORED_FROM: Record<string, [number, number]> = { opus: [5, 5], sonnet: [5, 5], haiku: [5, 5], fable: [5, 2] }

/** Whether a model is one of those, by its ID; a family named later is newer. */
function ignoresUserTopLevelEffort(id: string): boolean {
  const name = CLAUDE_ID.exec(id)
  if (!name) return false
  const from = USER_TOP_LEVEL_EFFORT_IGNORED_FROM[name[1]!]
  if (!from) return true
  const major = Number(name[2])
  const minor = Number(name[3] ?? 0)
  return major > from[0] || (major === from[0] && minor >= from[1])
}

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']

/**
 * The level a model actually runs at: a level it does not take falls back to
 * the highest one it takes below it ("xhigh runs as high on Opus 4.6").
 */
function runsAs(effort: string, accepted: string[] | undefined): string | undefined {
  if (!accepted || accepted.includes(effort)) return effort
  const at = EFFORT_ORDER.indexOf(effort)
  for (let i = at - 1; i >= 0; i--) if (accepted.includes(EFFORT_ORDER[i]!)) return EFFORT_ORDER[i]
  return undefined
}

/** Claude Code 2.1 calls its asking mode "manual"; earlier versions, and older settings files, say "default". */
const PERMISSION_ALIASES: Record<string, string> = { default: 'manual' }

/**
 * What Claude Code starts with when no model, effort or permission mode is
 * passed. `settings` are the settings files' contents from the one that wins
 * (managed) to the one that loses, the user settings file, always the last;
 * `env` is what the session's shell gets.
 */
export function claudeDefaults(input: {
  env: Record<string, string | undefined>
  settings: unknown[]
  accountModel?: string
  models: readonly ModelChoice[]
}): AgentDefaults {
  const settings = input.settings.map(obj).filter((s): s is Json => Boolean(s))
  const userSettings = obj(input.settings[input.settings.length - 1])
  const first = <T>(pick: (s: Json) => T | undefined): T | undefined => {
    for (const s of settings) {
      const v = pick(s)
      if (v !== undefined) return v
    }
    return undefined
  }
  const usable = (v: unknown): string | undefined => (isValidOptionValue(v) && v !== 'default' ? v : undefined)

  const out: AgentDefaults = {}
  const defaultModel = usable(input.env.ANTHROPIC_DEFAULT_MODEL)
  const model =
    usable(input.env.ANTHROPIC_MODEL) ??
    first((s) => usable(s.model)) ??
    (defaultModel && !IGNORED_DEFAULT_MODELS.has(defaultModel) ? defaultModel : undefined) ??
    input.accountModel
  if (model) out.model = model

  // Effort, per model: the environment, then the first settings file, in Claude Code's order, that
  // sets one for it: the model's own entry in `modelSettings`, or else a top-level `effortLevel`
  // that counts for it (in the user settings file, it does not for newer models).
  const envEffort = isValidOptionValue(input.env.CLAUDE_CODE_EFFORT_LEVEL) ? input.env.CLAUDE_CODE_EFFORT_LEVEL : undefined
  // "auto" and "unset" make Claude Code send no level at all, so the settings below do not apply.
  const noLevel = envEffort === 'auto' || envEffort === 'unset'
  const level = (v: unknown): string | undefined => (isValidOptionValue(v) && v !== 'max' ? v : undefined)
  const efforts: Record<string, string> = {}
  for (const m of noLevel ? [] : input.models) {
    const id = m.model ?? m.id
    const effort =
      envEffort ??
      first((s) => level(obj(obj(s.modelSettings)?.[id])?.effortLevel) ??
        (s === userSettings && ignoresUserTopLevelEffort(id) ? undefined : level(s.effortLevel)))
    const runs = effort && runsAs(effort, m.efforts)
    if (runs) efforts[id] = runs
  }
  if (Object.keys(efforts).length) out.efforts = efforts

  const permission = claudeDefaultPermission(input.settings)
  if (permission) out.permission = permission
  return out
}

/**
 * The permission mode Claude Code's settings start it in (`permissions.defaultMode`), from the
 * settings files' contents in its order: the one that wins first.
 */
export function claudeDefaultPermission(settings: readonly unknown[]): string | undefined {
  for (const s of settings) {
    const mode = str(obj(obj(s)?.permissions)?.defaultMode)
    if (mode === undefined) continue
    return isValidOptionValue(mode) ? (PERMISSION_ALIASES[mode] ?? mode) : undefined
  }
  return undefined
}

// --- Codex ----------------------------------------------------------------------

/**
 * Codex's config.toml: the model, effort and permission mode at the top, or in
 * the profile `profile` names. String values are read, under their tables
 * (a comment after a table's name, an array of tables, a dotted key, and the
 * inside of a multi-line string kept apart as TOML keeps them). The permission
 * settings set in a way not read here (an inline table, a value not a string)
 * claim no mode: what is not read is never taken as looser than it is.
 */
export function codexDefaults(configText: string): AgentDefaults {
  const tables = new Map<string, Record<string, string>>()
  let table: string[] = []
  // Within a multi-line string, its closing quotes.
  let inString: string | null = null
  let unread = false
  for (const raw of configText.split(/\r?\n/)) {
    if (inString) {
      if (raw.includes(inString)) inString = null
      continue
    }
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const array = TOML_ARRAY_HEADER.exec(line)
    if (array) {
      // Not a table of settings: its keys are kept apart from the table before it.
      table = ['[]', ...tomlKeyParts(array[1]!)]
      continue
    }
    const header = TOML_HEADER.exec(line)
    if (header) {
      table = tomlKeyParts(header[1]!)
      continue
    }
    const kv = TOML_KEY_VALUE.exec(line)
    const parts = kv ? tomlKeyParts(kv[1]!) : []
    const value = kv ? kv[2]! : ''
    const opens = /^("""|''')/.exec(value)
    if (opens && !value.slice(3).includes(opens[1]!)) {
      inString = opens[1]!
      continue
    }
    const text = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(value)
    if (!kv || !text) {
      if (CODEX_PERMISSION_KEYS.test(line)) unread = true
      continue
    }
    const path = [...table, ...parts.slice(0, -1)].join('.')
    const values = tables.get(path) ?? {}
    values[parts[parts.length - 1]!] = text[1] ?? text[2] ?? ''
    tables.set(path, values)
  }
  const top = tables.get('') ?? {}
  const profile = top.profile ? tables.get(`profiles.${top.profile}`) : undefined
  const out: AgentDefaults = {}
  const model = profile?.model ?? top.model
  const effort = profile?.model_reasoning_effort ?? top.model_reasoning_effort
  if (isValidOptionValue(model)) out.model = model
  if (isValidOptionValue(effort)) out.efforts = { '*': effort }
  // A permission mode when the sandbox and approval policy set are one of the presets Codex's
  // /permissions offers (a read-only sandbox lets it change nothing, whatever it asks). A workspace
  // with no reviewer named is reviewed by Codex itself from 0.180.0 on, so it is not the preset that
  // asks unless the person is named.
  const sandbox = profile?.sandbox_mode ?? top.sandbox_mode
  const approval = profile?.approval_policy ?? top.approval_policy
  const reviewer = profile?.approvals_reviewer ?? top.approvals_reviewer
  const preset =
    sandbox === 'read-only'
      ? 'read-only'
      : sandbox === 'workspace-write' && approval === 'on-request' && reviewer === 'user'
        ? 'workspace-write'
        : sandbox === 'danger-full-access' && approval === 'never'
          ? 'full-access'
          : undefined
  if (preset && !unread) out.permission = preset
  return out
}

// A TOML key: bare or quoted parts, joined by dots.
const TOML_KEY_PART = String.raw`(?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*')`
const TOML_KEY = String.raw`${TOML_KEY_PART}(?:\s*\.\s*${TOML_KEY_PART})*`
const TOML_HEADER = new RegExp(String.raw`^\[\s*(${TOML_KEY})\s*\]\s*(?:#.*)?$`)
const TOML_ARRAY_HEADER = new RegExp(String.raw`^\[\[\s*(${TOML_KEY})\s*\]\]\s*(?:#.*)?$`)
const TOML_KEY_VALUE = new RegExp(String.raw`^(${TOML_KEY})\s*=\s*(.*)$`)
/** The settings that choose Codex's permission mode, or which profile's applies. */
const CODEX_PERMISSION_KEYS = /\b(sandbox_mode|approval_policy|approvals_reviewer|profile)\b/

function tomlKeyParts(key: string): string[] {
  return [...key.matchAll(new RegExp(TOML_KEY_PART, 'g'))].map((m) => m[0].replace(/^(["'])([\s\S]*)\1$/, '$2'))
}

// --- Grok Build -----------------------------------------------------------------

/** The "Default model: <id>" line of `grok models`. */
export function grokDefaults(modelsOutput: string): AgentDefaults {
  const id = /^\s*Default model:\s*(\S+)/m.exec(modelsOutput)?.[1]
  return isValidOptionValue(id) ? { model: id } : {}
}

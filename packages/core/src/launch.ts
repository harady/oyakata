// Vendor launch options: the command each vendor starts with, the model,
// effort and permission mode chosen for a session, and signed-out detection.
//
// Every option is optional. Leaving the model or effort on "default" passes
// nothing, so the vendor's own configuration decides, exactly as when the
// CLI is started by hand.
//
//   Claude Code   --model <m>   --effort <e>                       (checked with 2.1)
//   Codex         -m <m>        -c model_reasoning_effort=<e>      (checked with 0.172)
//   Grok Build    -m <m>        --reasoning-effort <e>             (checked with 1.0)
//   Antigravity   --model <m>   --effort <e>                       (from its docs; not yet run)
//
// Permission modes:
//   Claude Code   --permission-mode <mode>                         (checked with 2.1)
//   Codex         -s <sandbox> -a <approval>, as presets           (checked with 0.172)
//   Grok Build    --permission-mode <mode>                         (checked with 1.0)
//   Antigravity   none offered until checked against a real `agy`

import type { AppState, Session, VendorId } from './index.ts'
import { quoteShellArg } from './claudeHooks.ts'

export interface LaunchOptions {
  /** Model ID or alias, passed to the vendor as is. */
  model?: string
  /** Reasoning effort level. */
  effort?: string
  /** One of the vendor's permission choices (`permissionChoices`). */
  permission?: string
  /** Fast mode on or off (Claude Code's `fastMode` setting); unset leaves it to the agent's settings. */
  fast?: boolean
  /** Codex: the speed tier (its `service_tier`, for example "priority" for Fast); unset is the standard speed. */
  speed?: string
}

export interface PermissionChoice {
  id: string
  label: string
  /** Shown in the menu under the label. */
  detail: string
  /** Arguments passed to the vendor. Fixed strings, never user input. */
  args: string[]
}

export interface ModelChoice {
  /** What is passed to the vendor: a model ID, or an alias such as `opus`. */
  id: string
  label: string
  /** For an alias: the model it points to now. */
  model?: string
  /** For an alias that follows the newest model of a family: the family's name ("Opus"). */
  latest?: string
  /** Effort levels this model accepts, when the vendor says. */
  efforts?: string[]
  /** The vendor's default effort for this model. */
  defaultEffort?: string
  /** Older or less used models, offered under "Other model" as the vendor's own picker does. */
  more?: boolean
  /** Speed tiers this model offers besides the standard speed, as the vendor lists them (Codex). */
  speeds?: SpeedChoice[]
  /** Whether fast mode makes this model faster (Claude Code); unset when the agent's list does not say. */
  fast?: boolean
}

export interface SpeedChoice {
  /** What is passed to the vendor (Codex's `service_tier`). */
  id: string
  label: string
  detail?: string
}

interface LaunchSpec {
  modelArgs: (model: string) => string[]
  effortArgs: (effort: string) => string[]
  /** Effort levels offered when the model's own list is not known. */
  efforts: string[]
  /** Models offered before (or instead of) the vendor's own list. */
  models: ModelChoice[]
  /** Permission modes the vendor takes on its command line. */
  permissions: PermissionChoice[]
}

const permissionMode = (id: string, label: string, detail: string): PermissionChoice => ({
  id,
  label,
  detail,
  args: ['--permission-mode', id],
})

const LAUNCH_SPECS: Partial<Record<VendorId, LaunchSpec>> = {
  claude: {
    modelArgs: (m) => ['--model', m],
    effortArgs: (e) => ['--effort', e],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    // Aliases always point at the latest model of each family.
    models: [
      { id: 'fable', label: 'Fable (latest)' },
      { id: 'opus', label: 'Opus (latest)' },
      { id: 'sonnet', label: 'Sonnet (latest)' },
      { id: 'haiku', label: 'Haiku (latest)' },
    ],
    // Claude Code 2.1 calls its asking mode "manual" (earlier versions: "default").
    permissions: [
      permissionMode('manual', 'Ask permissions', 'Asks before edits and commands'),
      permissionMode('acceptEdits', 'Accept edits', 'Edits files without asking'),
      permissionMode('plan', 'Plan mode', 'Explores and plans, changes nothing'),
      permissionMode('auto', 'Auto', 'Decides itself which actions need asking'),
      permissionMode('bypassPermissions', 'Bypass permissions', 'Never asks. Use only in a sandbox'),
    ],
  },
  codex: {
    modelArgs: (m) => ['-m', m],
    // A bare word is not valid TOML, so Codex takes it as a plain string. This
    // avoids double quotes, which PowerShell does not pass through reliably.
    effortArgs: (e) => ['-c', `model_reasoning_effort=${e}`],
    efforts: ['low', 'medium', 'high', 'xhigh'],
    models: [],
    // The presets Codex's own /permissions offers: a sandbox and an approval policy together, and,
    // where it asks, the person as the one asked: since 0.180.0 a session with no reviewer named
    // has its requests in the workspace reviewed by Codex itself ("Approve for me").
    permissions: [
      {
        id: 'read-only',
        label: 'Read only',
        detail: 'Reads files; asks before editing or running anything',
        args: ['-s', 'read-only', '-a', 'on-request', '-c', 'approvals_reviewer=user'],
      },
      {
        id: 'workspace-write',
        label: 'Workspace',
        detail: 'Edits and runs commands in this folder; asks for more',
        args: ['-s', 'workspace-write', '-a', 'on-request', '-c', 'approvals_reviewer=user'],
      },
      {
        id: 'full-access',
        label: 'Full access',
        detail: 'No sandbox, never asks. Use only in a sandbox',
        args: ['-s', 'danger-full-access', '-a', 'never'],
      },
    ],
  },
  grok: {
    modelArgs: (m) => ['-m', m],
    effortArgs: (e) => ['--reasoning-effort', e],
    efforts: ['low', 'medium', 'high', 'xhigh'],
    models: [],
    permissions: [
      permissionMode('default', 'Ask permissions', 'Asks before edits and commands'),
      permissionMode('acceptEdits', 'Accept edits', 'Edits files without asking'),
      permissionMode('plan', 'Plan mode', 'Explores and plans, changes nothing'),
      permissionMode('auto', 'Auto', 'Decides itself which actions need asking'),
      permissionMode('bypassPermissions', 'Bypass permissions', 'Never asks. Use only in a sandbox'),
    ],
  },
  // Checked against Antigravity CLI 1.5.20 (`agy --help`): its agent modes, and a switch that
  // asks for nothing. With none chosen it starts in its own default (auto).
  antigravity: {
    modelArgs: (m) => ['--model', m],
    effortArgs: (e) => ['--effort', e],
    // The efforts its models list; each model offers its own (see parseAgyModels).
    efforts: ['low', 'medium', 'high', 'xhigh'],
    models: [],
    permissions: [
      { id: 'acceptEdits', label: 'Accept edits', detail: 'Edits files without asking', args: ['--mode', 'accept-edits'] },
      { id: 'auto', label: 'Auto', detail: 'Edits and safe commands without asking', args: ['--mode', 'auto'] },
      { id: 'plan', label: 'Plan mode', detail: 'Explores and plans, changes nothing', args: ['--mode', 'plan'] },
      { id: 'bypassPermissions', label: 'Bypass permissions', detail: 'Never asks. Use only in a sandbox', args: ['--dangerously-skip-permissions'] },
    ],
  },
}

/** True when the vendor takes a model and an effort on its command line. */
export function hasLaunchOptions(vendor: VendorId): boolean {
  return vendor in LAUNCH_SPECS
}

/** Effort levels to offer for a vendor, or for one of its models when known. */
export function effortChoices(vendor: VendorId, model?: ModelChoice): string[] {
  if (model?.efforts?.length) return model.efforts
  return LAUNCH_SPECS[vendor]?.efforts ?? []
}

/**
 * An effort level as the menus and chips name it: as the agent calls it, but for Codex's
 * persistent level, which keeps it working on a long task (a day at a time), marked with ∞.
 */
export function effortLabel(effort: string): string {
  return effort === 'persistent' ? '∞ persistent' : effort
}

/** Permission modes to offer for a vendor. Empty when it takes none. */
export function permissionChoices(vendor: VendorId): PermissionChoice[] {
  return LAUNCH_SPECS[vendor]?.permissions ?? []
}

/**
 * The permission modes to offer: all of them, or, with `allowSkipping` off (see
 * AppSettings.allowSkippingPermissions), none that never asks. `keep`: a mode already chosen,
 * still shown, so a menu does not lose what a session runs in.
 */
export function offeredPermissionChoices(vendor: VendorId, allowSkipping: boolean, keep?: string): PermissionChoice[] {
  return permissionChoices(vendor).filter((p) => allowSkipping || p.id === keep || (PERMISSION_LEVELS[p.id] ?? 4) < 4)
}

/**
 * How much a permission choice lets an agent do without asking: 0 changes nothing, 1 asks
 * before edits and commands, 2 edits unasked, 3 decides itself what to ask, 4 never asks.
 */
export const PERMISSION_LEVELS: Readonly<Record<string, number>> = {
  plan: 0,
  manual: 1,
  default: 1,
  'read-only': 1,
  acceptEdits: 2,
  // Edits and runs commands in its folder unasked.
  'workspace-write': 3,
  auto: 3,
  bypassPermissions: 4,
  'full-access': 4,
}

/** What an agent does with no permission choice given: its own default. */
export const VENDOR_DEFAULT_PERMISSION: Partial<Record<VendorId, string>> = { claude: 'manual', grok: 'default', codex: 'workspace-write', antigravity: 'auto' }

/**
 * The mode in which an agent asks the person before each edit and command, for a message someone else
 * wrote; for an agent with none, the one that lets it do the least. Undefined when it has no modes here.
 */
export function askingPermission(vendor: VendorId): string | undefined {
  const modes = permissionChoices(vendor)
  const level = (p: PermissionChoice) => PERMISSION_LEVELS[p.id] ?? 4
  return (modes.find((p) => level(p) === 1) ?? [...modes].sort((a, b) => level(a) - level(b))[0])?.id
}

/**
 * Whether a permission mode (undefined: the agent's own default) lets the session do no more
 * than the one a person chose for it (`chosenPermission`; none chosen is the agent's default).
 * A mode not known is taken as more.
 */
export function withinChosenPermission(session: Pick<Session, 'vendor' | 'chosenPermission'>, permission: string | undefined): boolean {
  if (session.vendor === 'shell') return true
  const own = VENDOR_DEFAULT_PERMISSION[session.vendor]
  const mode = permission ?? own
  const ceiling = session.chosenPermission ?? own
  if (mode === ceiling) return true
  const level = mode === undefined ? undefined : PERMISSION_LEVELS[mode]
  const most = ceiling === undefined ? undefined : PERMISSION_LEVELS[ceiling]
  return level !== undefined && most !== undefined && level <= most
}

/**
 * The options a session starts with: its own, with a permission mode no looser than a person
 * chose. The options follow the mode the agent runs in (its chip shows it), however it got
 * there; one that lets the agent do more than the chosen one is never started with: the
 * chosen one is.
 */
export function startLaunchOptions(session: Pick<Session, 'vendor' | 'launch' | 'chosenPermission'>): LaunchOptions | undefined {
  if (withinChosenPermission(session, session.launch?.permission)) return session.launch
  return cleanLaunchOptions({ ...session.launch, permission: session.chosenPermission })
}

/** The permission choice a session starts with, or undefined for the vendor's default. */
export function permissionChoice(vendor: VendorId, options: LaunchOptions | undefined): PermissionChoice | undefined {
  const id = options?.permission
  return id ? permissionChoices(vendor).find((p) => p.id === id) : undefined
}

/** Models known without asking the vendor (Claude Code's aliases). */
export function builtInModels(vendor: VendorId): ModelChoice[] {
  return LAUNCH_SPECS[vendor]?.models ?? []
}

/**
 * Model and effort values end up on a command line. Only plain IDs are
 * accepted: letters, digits and `. _ - : / @ [ ]` (as in `opus[1m]`).
 */
const OPTION_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,79}$/

export function isValidOptionValue(value: unknown): value is string {
  return typeof value === 'string' && OPTION_VALUE.test(value)
}

/** Keeps only valid, non-empty options. Returns undefined when nothing is left. */
export function cleanLaunchOptions(raw: unknown): LaunchOptions | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as { model?: unknown; effort?: unknown; permission?: unknown; fast?: unknown; speed?: unknown }
  const out: LaunchOptions = {}
  const model = typeof r.model === 'string' ? r.model.trim() : ''
  const effort = typeof r.effort === 'string' ? r.effort.trim() : ''
  const permission = typeof r.permission === 'string' ? r.permission.trim() : ''
  if (isValidOptionValue(model)) out.model = model
  if (isValidOptionValue(effort)) out.effort = effort
  if (isValidOptionValue(permission)) out.permission = permission
  if (typeof r.fast === 'boolean') out.fast = r.fast
  const speed = typeof r.speed === 'string' ? r.speed.trim() : ''
  if (isValidOptionValue(speed)) out.speed = speed
  return out.model || out.effort || out.permission || out.fast !== undefined || out.speed ? out : undefined
}

/**
 * Command-line arguments for a session's model, effort and permission mode,
 * quoted for its shell. A permission ID the vendor does not know passes nothing.
 */
export function launchOptionArgs(vendor: VendorId, options: LaunchOptions | undefined, platform: string): string[] {
  return launchOptionArgv(vendor, options).map((a) => (a.startsWith('-') ? a : quoteShellArg(a, platform)))
}

/** The same arguments unquoted, for a process started without a shell. */
export function launchOptionArgv(vendor: VendorId, options: LaunchOptions | undefined): string[] {
  const spec = LAUNCH_SPECS[vendor]
  const clean = cleanLaunchOptions(options)
  if (!spec || !clean) return []
  const args: string[] = []
  if (clean.model) args.push(...spec.modelArgs(clean.model))
  if (clean.effort) args.push(...spec.effortArgs(clean.effort))
  if (clean.speed && vendor === 'codex') args.push('-c', `service_tier=${clean.speed}`)
  const permission = permissionChoice(vendor, clean)
  if (permission) args.push(...permission.args)
  return args
}

/** True when two sets of options start the agent the same way. */
export function sameLaunchOptions(a: LaunchOptions | undefined, b: LaunchOptions | undefined): boolean {
  const x = cleanLaunchOptions(a) ?? {}
  const y = cleanLaunchOptions(b) ?? {}
  return x.model === y.model && x.effort === y.effort && x.permission === y.permission && x.fast === y.fast && x.speed === y.speed
}

/** The speed tiers a model offers besides the standard speed (none for a model the list does not name). */
export function speedChoices(models: readonly ModelChoice[], modelId: string | undefined): SpeedChoice[] {
  return (modelId && models.find((m) => m.id === modelId)?.speeds) || []
}

/** Whether the vendor has a fast mode to switch (Claude Code). */
export function hasFastMode(vendor: VendorId): boolean {
  return vendor === 'claude'
}

/**
 * Whether a model is known to run at standard speed even with fast mode on, as Opus 5.6 does.
 * False when the list does not say, or does not name the model.
 */
export function ignoresFastMode(model: ModelChoice | undefined): boolean {
  return model?.fast === false
}

/**
 * Changes the model, effort and permission mode a session starts with. Takes effect at its next
 * start. The permission mode is kept as the one a person chose (`chosenPermission`) only when a
 * person picked it (`permissionChosen`): options applied for another reason (a new model, or
 * following what the agent reports of itself) carry the mode as it is, never as chosen.
 */
export function setLaunchOptions(state: AppState, sessionId: string, options: LaunchOptions, permissionChosen = false): AppState {
  const clean = cleanLaunchOptions(options)
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== sessionId) return s
      const next: Session = { ...s }
      if (clean) next.launch = clean
      else delete next.launch
      if (permissionChosen) {
        if (clean?.permission) next.chosenPermission = clean.permission
        else delete next.chosenPermission
      }
      return next
    }),
  }
}

/**
 * Puts back the permission a session had `before` a person chose one that was refused, unless
 * another was chosen since. What else was chosen with it stays.
 */
export function takeBackPermission(state: AppState, before: Session, refused: string | undefined): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== before.id || s.launch?.permission !== refused) return s
      const { launch, chosenPermission: _chosen, ...rest } = s
      const { permission: _refused, ...options } = launch ?? {}
      const kept = cleanLaunchOptions({ ...options, ...(before.launch?.permission ? { permission: before.launch.permission } : {}) })
      return { ...rest, ...(kept ? { launch: kept } : {}), ...(before.chosenPermission ? { chosenPermission: before.chosenPermission } : {}) }
    }),
  }
}

// --- Signed-out detection ---------------------------------------------------

export type SignInState = 'signed-in' | 'signed-out' | 'unknown'

/**
 * Whether an agent can be started now, as its check tells (for a person starting their first
 * session, and for the lists of agents):
 * - `ready`: its CLI is here, and its own check says it is signed in (an agent with no such
 *   check counts as ready: starting it shows);
 * - `needs-sign-in`: its CLI is here, and its own check says it is signed out;
 * - `not-installed`: its CLI is not here;
 * - `unknown`: the check could not tell: it timed out, or the answer of a sign-in check could not
 *   be read (its form changed, or it failed). Never taken as not installed, nor as ready;
 * - `checking`: not told yet.
 */
export type AgentReadiness = 'ready' | 'needs-sign-in' | 'not-installed' | 'unknown' | 'checking'

export function agentReadiness(vendor: VendorId, check: { installed: boolean | null; signIn: SignInState } | null | undefined): AgentReadiness {
  if (!check) return 'checking'
  if (check.installed === false) return 'not-installed'
  if (check.installed === null) return 'unknown'
  if (check.signIn === 'signed-out') return 'needs-sign-in'
  // Only an agent with no sign-in check of its own is ready without its word.
  return check.signIn === 'signed-in' || !signInCheckArgs(vendor) ? 'ready' : 'unknown'
}

/**
 * The read-only subcommand that tells whether the vendor CLI is signed in, or
 * null when the vendor has none (Antigravity signs in inside its TUI).
 */
export function signInCheckArgs(vendor: VendorId): string[] | null {
  switch (vendor) {
    case 'claude':
      return ['auth', 'status']
    case 'codex':
      return ['login', 'status']
    case 'grok':
      // Grok has no status command; `models` starts with "You are logged in with ...", or with
      // "You are not authenticated." when signed out (Grok Build 1.0.116), with a network or without.
      return ['models']
    case 'antigravity':
      // Antigravity has none either; `agy models` lists the models only when signed in (and
      // asks nothing, so it is safe to run unseen).
      return ['models']
    default:
      return null
  }
}

/** Reads the output of `signInCheckArgs`. Anything unexpected is "unknown", never "signed out". */
export function parseSignIn(vendor: VendorId, output: string): SignInState {
  if (vendor === 'claude') {
    const start = output.indexOf('{')
    if (start === -1) return /not logged in|not signed in/i.test(output) ? 'signed-out' : 'unknown'
    try {
      const json = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1)) as { loggedIn?: unknown }
      if (json.loggedIn === true) return 'signed-in'
      if (json.loggedIn === false) return 'signed-out'
    } catch {
      // Fall through.
    }
    return 'unknown'
  }
  if (vendor === 'grok' && /^you are not authenticated\.?\s*$/im.test(output)) return 'signed-out'
  if (vendor === 'codex' || vendor === 'grok') {
    if (/not (logged|signed) in|(log|sign) ?in first|please (log|sign) ?in/i.test(output)) return 'signed-out'
    if (/(logged|signed) in (using|with|as)/i.test(output)) return 'signed-in'
    // Codex 0.177 says this of an API key, followed by a part of the key; it was "Logged in using an API key" before.
    if (vendor === 'codex' && /^API key configured\b/m.test(output)) return 'signed-in'
  }
  if (vendor === 'antigravity') {
    if (/not (logged|signed) in|(log|sign) ?in (first|required)|please (log|sign) ?in|unauthenticated/i.test(output)) return 'signed-out'
    if (parseAgyModels(output).length) return 'signed-in'
  }
  return 'unknown'
}

/** How long before a sign-in ends the person is told: the last 3 days. */
const LOGIN_ENDING_DAYS = 3
const DAY_MS = 86_400_000

/**
 * When Claude Code's sign-in ends (its `auth status` names it as `loginExpiresAt`), in milliseconds;
 * undefined when the answer has none or it cannot be read. Nothing else of the answer is read.
 */
export function parseLoginExpiry(vendor: VendorId, output: string): number | undefined {
  if (vendor !== 'claude') return undefined
  const start = output.indexOf('{')
  if (start === -1) return undefined
  try {
    const json = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1)) as { loggedIn?: unknown; loginExpiresAt?: unknown }
    if (json.loggedIn !== true || typeof json.loginExpiresAt !== 'string') return undefined
    const at = Date.parse(json.loginExpiresAt)
    return Number.isFinite(at) ? at : undefined
  } catch {
    return undefined
  }
}

/** Whether a sign-in that ends at `expiresAt` ends within the last 3 days from `now` (and has not ended yet). */
export function loginEndsSoon(expiresAt: number | undefined, now: number): boolean {
  return expiresAt !== undefined && expiresAt > now && expiresAt - now <= LOGIN_ENDING_DAYS * DAY_MS
}

// --- Model lists the vendors keep on disk ----------------------------------

/** Codex's `$CODEX_HOME/models_cache.json`: the models its own `/model` picker lists. */
export function parseCodexModelsCache(text: string): ModelChoice[] {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return []
  }
  const models = (json as { models?: unknown })?.models
  if (!Array.isArray(models)) return []
  return models
    .filter((m) => m && typeof m === 'object' && m.visibility === 'list' && isValidOptionValue(m.slug))
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map((m) => {
      const efforts = Array.isArray(m.supported_reasoning_levels)
        ? m.supported_reasoning_levels.map((l: { effort?: unknown }) => l?.effort).filter(isValidOptionValue)
        : []
      const choice: ModelChoice = { id: m.slug, label: typeof m.display_name === 'string' ? m.display_name : m.slug }
      if (efforts.length) choice.efforts = efforts
      if (isValidOptionValue(m.default_reasoning_level)) choice.defaultEffort = m.default_reasoning_level
      const speeds = Array.isArray(m.service_tiers)
        ? m.service_tiers
            .filter((s: { id?: unknown; name?: unknown }) => s && isValidOptionValue(s.id) && typeof s.name === 'string' && s.name)
            .map((s: { id: string; name: string; description?: unknown }): SpeedChoice => ({ id: s.id, label: s.name, ...(typeof s.description === 'string' && s.description ? { detail: s.description } : {}) }))
        : []
      if (speeds.length) choice.speeds = speeds
      return choice
    })
}

/** Grok Build's `$GROK_HOME/models_cache.json`. */
const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** Antigravity names a model with its effort on the end (`gemini-4-neon-high`): the model, and the effort when it has one. */
export function splitAgyModel(value: string): { id: string; effort?: string } {
  const effort = AGY_EFFORTS.find((e) => value.endsWith(`-${e}`))
  return effort ? { id: value.slice(0, -effort.length - 1), effort } : { id: value }
}

/**
 * The models `agy models` lists, one a line as "<id><tab><name>" (Antigravity CLI 1.5.20), after
 * a line saying it is fetching them. It lists a model once for each effort it takes
 * ("gemini-3.8-flash-low", "Gemini 3.8 Flash (Low)"); such an ID with another `--effort` is
 * refused, so a model is offered once, by its name without the effort, with the efforts it
 * listed, and the effort goes with `--effort`.
 */
export function parseAgyModels(output: string): ModelChoice[] {
  const out: ModelChoice[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9][\w.:-]{0,120})\t+(\S.{0,160}?)\s*$/.exec(line)
    if (!m) continue
    const { id, effort } = splitAgyModel(m[1]!)
    const label = effort ? m[2]!.replace(/\s*\([^)]*\)\s*$/, '') : m[2]!
    const seen = out.find((x) => x.id === id)
    if (!seen) out.push({ id, label, ...(effort ? { efforts: [effort] } : {}) })
    else if (effort && seen.efforts && !seen.efforts.includes(effort)) seen.efforts.push(effort)
  }
  // Each model's efforts in their usual order.
  for (const m of out) m.efforts?.sort((a, b) => AGY_EFFORTS.indexOf(a) - AGY_EFFORTS.indexOf(b))
  return out
}

export function parseGrokModelsCache(text: string): ModelChoice[] {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return []
  }
  const models = (json as { models?: unknown })?.models
  if (!models || typeof models !== 'object') return []
  const out: ModelChoice[] = []
  for (const entry of Object.values(models as Record<string, { info?: Record<string, unknown> }>)) {
    const info = entry?.info
    if (!info || info.hidden === true || !isValidOptionValue(info.id)) continue
    const choice: ModelChoice = { id: info.id, label: typeof info.name === 'string' ? info.name : info.id }
    if (info.supports_reasoning_effort !== false && Array.isArray(info.reasoning_efforts)) {
      const efforts = (info.reasoning_efforts as { value?: unknown }[]).map((e) => e?.value).filter(isValidOptionValue)
      // Grok lists them from the highest down; offer them from the lowest up like the others.
      if (efforts.length) choice.efforts = efforts.reverse()
    }
    if (isValidOptionValue(info.reasoning_effort)) choice.defaultEffort = info.reasoning_effort
    out.push(choice)
  }
  return out
}

/**
 * The permission mode another vendor's agent takes over in, when a conversation is handed to it:
 * its own mode that lets it do the most without exceeding what the source was set to. When even
 * its strictest mode exceeds that, the strictest one. Undefined when nothing was chosen for the source.
 */
export function handOffPermission(fromVendor: VendorId, chosen: string | undefined, toVendor: VendorId): string | undefined {
  const level = PERMISSION_LEVELS[chosen ?? VENDOR_DEFAULT_PERMISSION[fromVendor] ?? '']
  if (level === undefined || chosen === undefined) return undefined
  const levels = permissionChoices(toVendor).map((p) => ({ id: p.id, level: PERMISSION_LEVELS[p.id] ?? 4 }))
  if (levels.length === 0) return undefined
  const within = levels.filter((p) => p.level <= level).sort((a, b) => b.level - a.level)
  return (within[0] ?? levels.sort((a, b) => a.level - b.level)[0])?.id
}

/**
 * Whether Claude Code, started with these words (its command, split as commandWords splits it),
 * runs in Bypass permissions by them alone: the flag that skips asking, `--permission-mode
 * bypassPermissions`, or, with no mode passed, a `--settings` whose default mode is that one
 * (checked with 2.1.353: the flag wins over a mode, a mode over `--settings`, the last mode wins,
 * and the last `--settings` wins whole: pass the words as it starts, with those Oyakata adds). `readSettings`
 * gives what a `--settings` value holds: JSON written out, or a file's. Its own settings files are
 * not looked at here (see pinPermissionAwayFromSkipping).
 */
export function claudeWordsSkipPermissions(words: readonly string[], readSettings: (value: string) => unknown): boolean {
  let mode: string | undefined
  let settings: string | undefined
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    if (word === '--dangerously-skip-permissions') return true
    const [flag, inline] = word.startsWith('--') && word.includes('=') ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)] : [word, undefined]
    if (flag !== '--permission-mode' && flag !== '--settings') continue
    const value = inline ?? words[++i]
    if (value === undefined) continue
    if (flag === '--permission-mode') mode = value
    else settings = value
  }
  if (mode !== undefined) return mode === 'bypassPermissions'
  if (settings === undefined) return false
  const read = readSettings(settings)
  const permissions = typeof read === 'object' && read !== null ? (read as { permissions?: unknown }).permissions : undefined
  return typeof permissions === 'object' && permissions !== null && (permissions as { defaultMode?: unknown }).defaultMode === 'bypassPermissions'
}

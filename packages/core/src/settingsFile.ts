// The settings and the workbenches as one file, to take to another computer or to keep as a copy.
//
// Only what is marked here goes in: what may hold a secret (environment variables, commands), what is
// this computer's own (folders, accounts), what loosens a guard (permission modes, the phone) and the
// sessions stay out. Reading goes by the same marks, so a file someone added a command to brings none in.

import { cleanName } from './names.ts'
import { addWorkbenchApart, type AppState } from './index.ts'
import { parseSettings, type AppSettings } from './settings.ts'
import { hasLaunchOptions, type LaunchOptions } from './launch.ts'
import { isCustomAgentId, type VendorId } from './vendors.ts'
import { isWorkbenchColor, setWorkbenchColor, type WorkbenchColor } from './workbenchColors.ts'
import { setWorkbenchGroup } from './workbenchGroups.ts'

const FORMAT = 'oyakata-settings'
const FORMAT_VERSION = 1
/** The most of a file that is read: ours are a few kilobytes. */
export const SETTINGS_FILE_MAX_BYTES = 1024 * 1024
/** The most workbenches taken from one file. */
const WORKBENCHES_MAX = 200

/**
 * Every setting, and whether the file has it. A new setting does not compile until it is decided here:
 * `true` only when its value can hold no secret and no place on this computer, runs nothing, and loosens no guard.
 */
const IN_FILE = {
  theme: true,
  accentColor: true,
  diffColors: true,
  interfaceDensity: true,
  language: true,
  appFontFamily: true,
  editorFontFamily: true,
  chatTextSize: true,
  chatWidth: true,
  terminalFontSize: true,
  terminalColorTheme: true,
  terminalPalettes: true,
  terminalFontFamily: true,
  terminalLineHeight: true,
  terminalPadding: true,
  terminalCursor: true,
  terminalCursorBlink: true,
  terminalBoldBright: true,
  terminalScrollback: true,
  terminalYenBackslash: true,
  terminalUrlClick: true,
  editorWordWrap: true,
  editorMinimap: true,
  editorFinalNewline: true,
  editorFormatOnSave: true,
  spellCheck: true,
  defaultVendor: true,
  defaultSessionView: true,
  sessionViews: true,
  // Without the permission modes.
  newSessionDefaults: true,
  hiddenAgents: true,
  branchPrefix: true,
  followUps: true,
  sendWithModifierEnter: true,
  compactIdleClaude: true,
  continueLimitedChats: true,
  continueAfterRestart: true,
  claudePromptSuggestions: true,
  agentStatusHooks: true,
  browserLinksInApp: true,
  cleanBrowserUserAgent: true,
  browserIdleHours: true,
  browserDefaultZoom: true,
  notifyFinished: true,
  notifyNeedsYou: true,
  notificationSound: true,
  notificationVolume: true,
  workbenchSort: true,
  archiveFinishedPullRequests: true,
  hideDetachedWorktrees: true,
  hideBotsSection: true,
  keepAwake: true,
  lowerAgentPriority: true,
  keepProcessorsFree: true,
  updateChannel: true,
  updateMode: true,
  installUpdatesOnQuit: true,
  // Taken only on the same system: the keys differ between them.
  shortcutKeys: true,

  // May hold a secret, or run something.
  agentEnv: false,
  commands: false,
  customAgents: false,
  shell: false,
  quickCommands: false,
  worktreeSetups: false,
  worktreeArchives: false,
  // Places on this computer.
  accounts: false,
  lastAccounts: false,
  rememberedAccounts: false,
  trustedFolders: false,
  trustedPlaces: false,
  conversationMachines: false,
  worktreeFolder: false,
  updateFolder: false,
  rememberedPermissions: false,
  rememberedWorktrees: false,
  repositoryPreferences: false,
  // Guards.
  allowSkippingPermissions: false,
  terminalClipboardWrites: false,
  mobile: false,
  mobileRelay: false,
  // Remembered from use, or tied to data that does not go along.
  recentModels: false,
  browserProfiles: false,
  browserProfile: false,
  otherComputers: false,
} as const satisfies Record<keyof AppSettings, boolean>

export type SettingsFileKey = { [K in keyof typeof IN_FILE]: (typeof IN_FILE)[K] extends true ? K : never }[keyof typeof IN_FILE]
export const SETTINGS_FILE_KEYS = (Object.keys(IN_FILE) as (keyof AppSettings)[]).filter((key): key is SettingsFileKey => IN_FILE[key])

export interface FileWorkbench {
  name: string
  color?: WorkbenchColor
  group?: string
}

/** A file that was read. The settings are as written there: they are checked when compared or taken. */
export interface SettingsFile {
  savedAt?: string
  platform?: string
  settings: Record<string, unknown>
  workbenches: FileWorkbench[]
}

/** A model given by a place on this computer, a server's address, or a path that names a cloud account or project. */
const namesAPlace = (model: string | undefined): boolean => !!model && /^([a-z]:|arn:|projects\/|accounts\/)|:\/\//i.test(model)

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

function forFile(settings: AppSettings, key: SettingsFileKey, ownCopy: boolean): unknown {
  if (key === 'hiddenAgents') return settings.hiddenAgents?.filter((v) => !isCustomAgentId(v))
  if (key === 'sessionViews') return settings.sessionViews && Object.fromEntries(Object.entries(settings.sessionViews).filter(([v]) => !isCustomAgentId(v)))
  if (key === 'newSessionDefaults') {
    const agents = Object.entries(settings.newSessionDefaults ?? {}).flatMap(([vendor, options]) => {
      if (isCustomAgentId(vendor) || !options) return []
      const { model, effort, fast, speed } = options
      const kept = withoutUndefined({ model: !ownCopy && namesAPlace(model) ? undefined : model, effort, fast, speed })
      return Object.keys(kept).length ? [[vendor, kept] as const] : []
    })
    return Object.fromEntries(agents)
  }
  return settings[key]
}

const isEmpty = (value: unknown): boolean => value === undefined || (typeof value === 'object' && value !== null && Object.keys(value).length === 0)

/**
 * The text of the file. A setting left at its default is written as `null`, so that reading the file
 * sets it back. `ownCopy`: the copy kept on this computer before a file is taken, which also says that an
 * agent added here is the default one, to put that back.
 */
export function settingsFileText(state: AppState, about: { platform: string; at: Date }, ownCopy = false): string {
  const now = parseSettings(state.settings)
  const settings: Record<string, unknown> = {}
  for (const key of SETTINGS_FILE_KEYS) {
    // An agent added here is not on the other computer: that one's own default stays.
    if (key === 'defaultVendor' && !ownCopy && now.defaultVendor && isCustomAgentId(now.defaultVendor)) continue
    const value = forFile(now, key, ownCopy)
    settings[key] = isEmpty(value) ? null : value
  }
  const workbenches = state.workbenches.filter((w) => !w.from).map((w): FileWorkbench =>
    withoutUndefined({ name: w.name, color: w.color, group: w.group }))
  return `${JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, savedAt: about.at.toISOString(), platform: about.platform, settings, workbenches }, null, 2)}\n`
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Reads a file's text; null when it is not one of ours, or is damaged. One a newer version wrote is read for what this one knows. */
export function readSettingsFile(text: string): SettingsFile | null {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  if (!isRecord(raw) || raw.format !== FORMAT || !isRecord(raw.settings)) return null
  const workbenches = (Array.isArray(raw.workbenches) ? raw.workbenches : []).slice(0, WORKBENCHES_MAX).flatMap((w: unknown): FileWorkbench[] => {
    const name = isRecord(w) && typeof w.name === 'string' ? cleanName(w.name) : ''
    if (!name || !isRecord(w)) return []
    const group = typeof w.group === 'string' ? cleanName(w.group) : ''
    return [{ name, ...(isWorkbenchColor(w.color) ? { color: w.color } : {}), ...(group ? { group } : {}) }]
  })
  return {
    ...(typeof raw.savedAt === 'string' && !Number.isNaN(Date.parse(raw.savedAt)) ? { savedAt: raw.savedAt } : {}),
    ...(typeof raw.platform === 'string' ? { platform: raw.platform } : {}),
    settings: raw.settings,
    workbenches,
  }
}

/** What taking the file does, before anything is changed. */
export interface SettingsFilePlan {
  /** The settings as they would be. */
  settings: AppSettings
  changed: SettingsFileKey[]
  /** Workbenches the file has and this app has none of that name. */
  workbenches: FileWorkbench[]
  /** Settings of the file left out: unknown here, not usable, or of a kind a file may not bring. */
  skipped: number
  /** The file's shortcuts are for another system, and are left out. */
  otherSystemKeys: boolean
}

const ofAddedAgents = <V>(record: Partial<Record<VendorId, V>> | undefined): Partial<Record<VendorId, V>> =>
  Object.fromEntries(Object.entries(record ?? {}).filter(([vendor]) => isCustomAgentId(vendor))) as Partial<Record<VendorId, V>>

/** The file's value for a setting (undefined: the default), with what only this computer has kept. */
function taken(key: SettingsFileKey, value: AppSettings, now: AppSettings): unknown {
  if (key === 'terminalPalettes') return { ...now.terminalPalettes, ...value.terminalPalettes }
  if (key === 'hiddenAgents') return [...(value.hiddenAgents ?? []).filter((v) => !isCustomAgentId(v)), ...(now.hiddenAgents ?? []).filter((v) => isCustomAgentId(v))]
  if (key === 'sessionViews') {
    const fromFile = Object.entries(value.sessionViews ?? {}).filter(([vendor]) => !isCustomAgentId(vendor))
    return { ...Object.fromEntries(fromFile), ...ofAddedAgents(now.sessionViews) }
  }
  if (key === 'newSessionDefaults') {
    const result: Partial<Record<VendorId, LaunchOptions>> = {}
    for (const vendor of new Set([...Object.keys(now.newSessionDefaults ?? {}), ...Object.keys(value.newSessionDefaults ?? {})] as VendorId[])) {
      if (!hasLaunchOptions(vendor) || isCustomAgentId(vendor)) continue
      const own = now.newSessionDefaults?.[vendor]
      const given = value.newSessionDefaults?.[vendor]
      // A model that names a place was left out when the file was written: the one here stays, unless the file has another.
      const model = given?.model ?? (namesAPlace(own?.model) ? own?.model : undefined)
      // The permission mode is this computer's: a file neither has one nor brings one.
      const options = withoutUndefined({ ...given, model, permission: own?.permission })
      if (Object.keys(options).length) result[vendor] = options
    }
    return { ...result, ...ofAddedAgents(now.newSessionDefaults) }
  }
  return value[key]
}

/** The same whatever the order its keys were written in. */
const written = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? ''

export function planSettingsFile(state: AppState, file: SettingsFile, platform: string): SettingsFilePlan {
  const now = parseSettings(state.settings)
  const settings: Record<string, unknown> = { ...state.settings }
  const changed: SettingsFileKey[] = []
  let otherSystemKeys = false
  let skipped = Object.keys(file.settings).filter((key) => !(SETTINGS_FILE_KEYS as string[]).includes(key)).length
  const palettes = { ...now.terminalPalettes, ...parseSettings({ terminalPalettes: file.settings.terminalPalettes }).terminalPalettes }
  for (const key of SETTINGS_FILE_KEYS) {
    if (!Object.hasOwn(file.settings, key)) continue
    const raw = file.settings[key]
    if (key === 'shortcutKeys' && file.platform !== platform) {
      otherSystemKeys ||= raw !== null
      continue
    }
    // Alone, so that nothing else the file says is read with it. A color theme needs its colors.
    const value = parseSettings({ [key]: raw, ...(key === 'terminalColorTheme' ? { terminalPalettes: palettes } : {}) })
    const agentGone = key === 'defaultVendor' && !!value.defaultVendor && isCustomAgentId(value.defaultVendor) && !now.customAgents?.some((a) => a.id === value.defaultVendor)
    // A value this version cannot use leaves the setting as it is, not at its default.
    if ((raw !== null && value[key] === undefined) || agentGone) {
      skipped++
      continue
    }
    const next = taken(key, value, now)
    if (isEmpty(next) ? isEmpty(now[key]) : written(next) === written(now[key])) continue
    changed.push(key)
    if (isEmpty(next)) delete settings[key]
    else settings[key] = next
  }
  const names = new Set(state.workbenches.map((w) => w.name))
  const workbenches = file.workbenches.filter((w) => !names.has(w.name) && names.add(w.name))
  return { settings: settings as AppSettings, changed, workbenches, skipped, otherSystemKeys }
}

/** Takes the file: the settings that differ, and the workbenches not here yet, each with empty panes. Nothing is removed. */
export function takeSettingsFile(state: AppState, file: SettingsFile, platform: string): AppState {
  const plan = planSettingsFile(state, file, platform)
  let next = plan.changed.length ? { ...state, settings: plan.settings } : state
  for (const w of plan.workbenches) {
    next = addWorkbenchApart(next, w.name)
    const { id } = next.workbenches.at(-1)!
    if (w.color) next = setWorkbenchColor(next, id, w.color)
    if (w.group) next = setWorkbenchGroup(next, id, w.group)
  }
  return next
}

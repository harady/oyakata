// App-wide settings. They are few and grouped, and only Oyakata's own: a
// vendor's own settings are never read or written here (requirement 12).
//
//   General       theme, where updates come from
//   Terminal      terminal appearance, scrollback and clipboard
//   New sessions  which agent the form starts with, and each agent's default
//                 model, effort and permission mode
//   Agents        the command each agent starts with

import { cleanEnvText, ENV_LINES_MAX, ENV_NAME, ENV_OWN_NAME, ENV_VALUE_MAX } from './envText.ts'
import { unknownKeys } from './unknownKeys.ts'
import type { AppState, Session, SessionView, VendorId } from './index.ts'
import { VENDORS, hasChatView, isCustomAgentId, isRemovedAgent, validCustomAgents, vendorById, type CustomAgent } from './index.ts'
import { acpAgentArgs } from './acpAgents.ts'
import { isHere, isOnMachine, machineKey } from './place.ts'
import { cleanLaunchOptions, hasLaunchOptions, isValidOptionValue, permissionChoices, PERMISSION_LEVELS, VENDOR_DEFAULT_PERMISSION, type LaunchOptions } from './launch.ts'
import { accountEnv, cleanAccounts, hasAccounts, type AccountVendor, type VendorAccount } from './accounts.ts'
import { cleanBranchPrefix, DEFAULT_BRANCH_PREFIX } from './worktrees.ts'
import { parseRepositoryPreferences, type RepositoryPreference } from './repositoryPreferences.ts'
import { parseWorktreeArchives, type WorktreeArchive } from './worktreeArchive.ts'
import { parseWorktreeSetups, type WorktreeSetup } from './worktreeSetup.ts'
import { parseQuickCommands, type QuickCommand } from './quickCommands.ts'
import { validShortcutKeyChoices, type ShortcutKeyChoices } from './keyboardShortcuts.ts'
import { cleanTerminalPalette, type TerminalPalette } from './terminalPalette.ts'
import type { SessionStatus } from './status.ts'
import { validOtherComputers, type OtherComputer } from './otherComputer.ts'

export type ThemeSetting = 'system' | 'light' | 'dark'
export const THEME_CHOICES: readonly { id: ThemeSetting; label: string }[] = [
  { id: 'system', label: 'Match the system' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

export function cleanAccentColor(value: unknown): 'blue' | 'purple' | undefined {
  return value === 'blue' || value === 'purple' ? value : undefined
}

/**
 * Whether the app keeps the computer from sleeping: always, only while an
 * agent is in the middle of a turn, or never. The display may still turn off.
 */
export type KeepAwakeMode = 'on' | 'agent' | 'off'

export const KEEP_AWAKE_CHOICES: readonly { id: KeepAwakeMode; label: string }[] = [
  { id: 'on', label: 'On' },
  { id: 'agent', label: 'Agent' },
  { id: 'off', label: 'Off' },
]

/** Off until the user turns it on: holding a computer awake is the user's choice, as is usual for such a setting. */
export const DEFAULT_KEEP_AWAKE: KeepAwakeMode = 'off'

export function keepAwakeMode(settings: AppSettings | undefined): KeepAwakeMode {
  return settings?.keepAwake ?? DEFAULT_KEEP_AWAKE
}

/** Whether to hold the computer awake now, with this many agents in the middle of a turn. */
export function shouldKeepAwake(mode: KeepAwakeMode, workingAgents: number): boolean {
  return mode === 'on' || (mode === 'agent' && workingAgents > 0)
}

/**
 * How the app holds the computer awake (an Electron power save blocker type).
 * On Windows, the request that keeps only the system running does not stop
 * sleep on PCs with Modern Standby (S0 low power idle), where the system
 * sleeps once the display is off; only keeping the display on holds them
 * awake. Elsewhere system sleep is held off and the display may turn off.
 */
export function keepAwakeBlocker(platform: string): 'prevent-display-sleep' | 'prevent-app-suspension' {
  return platform === 'win32' ? 'prevent-display-sleep' : 'prevent-app-suspension'
}

const isKeepAwakeMode =(v: unknown): v is KeepAwakeMode => v === 'on' || v === 'agent' || v === 'off'

export const TERMINAL_FONT_SIZE = { min: 10, max: 22, default: 13 } as const
/** The terminals' fonts, the first one there is used: a CSS font list. */
export const TERMINAL_FONT_FAMILY_DEFAULT = 'Cascadia Mono, Consolas, Menlo, monospace'
/** The space a terminal's line takes, as a multiple of its text's height. */
export const TERMINAL_LINE_HEIGHT = { min: 1, max: 2, step: 0.1, default: 1 } as const
export const TERMINAL_PADDING = { min: 0, max: 24, step: 4, default: 0 } as const
export type TerminalCursor = 'block' | 'bar' | 'underline'
export const TERMINAL_CURSOR_CHOICES: readonly { id: TerminalCursor; label: string }[] = [
  { id: 'block', label: 'Block' },
  { id: 'bar', label: 'Bar' },
  { id: 'underline', label: 'Underline' },
]

/**
 * The chat view's text size: two steps rather than a slider, so the settings
 * stay short. Each step sizes the prose and the code (code a step smaller) and
 * the space between lines; the large step also spaces lines more widely.
 */
export type ChatTextSize = 'standard' | 'large'
export const CHAT_TEXT_SIZES: Readonly<Record<ChatTextSize, { text: number; code: number; leading: number }>> = {
  standard: { text: 13, code: 12, leading: 1.6 },
  large: { text: 14, code: 13, leading: 1.7 },
}
export const CHAT_TEXT_CHOICES: readonly { id: ChatTextSize; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'large', label: 'Large' },
]

/**
 * How wide the chat's column (messages, the composer and its cards) may grow. Standard keeps lines
 * short enough to read; the others are for a large window. In pixels; undefined is all there is.
 */
export type ChatWidth = 'standard' | 'wide' | 'full'
export const CHAT_WIDTHS: Readonly<Record<ChatWidth, number | undefined>> = { standard: 760, wide: 960, full: undefined }
export const CHAT_WIDTH_CHOICES: readonly { id: ChatWidth; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'wide', label: 'Wide' },
  { id: 'full', label: 'Full' },
]

/** The language of the app's own words. Agents and terminals are not translated. */
export type Language = 'en' | 'ja'
export type LanguageSetting = 'system' | Language
/** Each language is named in itself, as language menus usually do. */
export const LANGUAGE_CHOICES: readonly { id: LanguageSetting; label: string }[] = [
  { id: 'system', label: 'Match the system' },
  { id: 'en', label: 'English' },
  { id: 'ja', label: '日本語' },
]

export type TerminalColorTheme = 'light' | 'dark' | 'midnight' | `import:${string}`
export const TERMINAL_COLOR_THEMES: readonly { id: TerminalColorTheme; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'midnight', label: 'Midnight blue' },
]

function cleanTerminalColorTheme(value: unknown, palettes: AppSettings['terminalPalettes']): TerminalColorTheme | undefined {
  if (typeof value === 'string' && value.startsWith('import:') && palettes && Object.hasOwn(palettes, value)) return value as TerminalColorTheme
  return TERMINAL_COLOR_THEMES.find(({ id }) => id === value)?.id
}

function parseTerminalPalettes(value: unknown): AppSettings['terminalPalettes'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const palettes: Record<string, TerminalPalette> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (!/^import:[^\x00-\x1f]{1,80}$/.test(key)) continue
    const palette = cleanTerminalPalette(raw)
    if (palette) palettes[key] = palette
  }
  return Object.keys(palettes).length ? palettes : undefined
}

/** Saves a copy of the colors under the imported file's name and selects it. */
export function addTerminalPalette(state: AppState, label: string, palette: TerminalPalette): AppState {
  const name = label.replace(/[\x00-\x1f]/g, '').trim().slice(0, 80)
  const key = `import:${name}` as const
  if (!name) return state
  const previous = Object.entries(state.settings?.terminalPalettes ?? {}).filter(([id]) => id !== key)
  const terminalPalettes = Object.fromEntries([...previous, [key, palette]])
  return { ...state, settings: { ...state.settings, terminalPalettes, terminalColorTheme: key } }
}

export function removeTerminalPalette(state: AppState, key: string): AppState {
  const settings = { ...state.settings }
  if (!settings.terminalPalettes || !Object.hasOwn(settings.terminalPalettes, key)) return state
  const terminalPalettes = { ...settings.terminalPalettes }
  delete terminalPalettes[key]
  if (Object.keys(terminalPalettes).length) settings.terminalPalettes = terminalPalettes
  else delete settings.terminalPalettes
  if (settings.terminalColorTheme === key) delete settings.terminalColorTheme
  return { ...state, settings }
}

export const BROWSER_IDLE_HOURS = [0, 1, 2, 4, 8, 12, 24] as const
export const DEFAULT_BROWSER_IDLE_HOURS = 4

function browserIdleHours(value: unknown): number | undefined {
  return BROWSER_IDLE_HOURS.find(hours => hours === value && hours !== DEFAULT_BROWSER_IDLE_HOURS)
}

/** The zooms a page of the built-in browser steps through, and the choices for the one it starts at. */
export const BROWSER_ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const

function browserDefaultZoom(value: unknown): number | undefined {
  return BROWSER_ZOOM_STEPS.find(zoom => zoom === value && zoom !== 1)
}

/** A browser profile besides the built-in one: its own cookies, site storage and cache. */
export interface BrowserProfile {
  id: string
  name: string
}

export const BROWSER_PROFILES_MAX = 8
const BROWSER_PROFILE_NAME_MAX = 40

/** The profiles in a saved or patched list: a short ID, a name, no repeats, at most BROWSER_PROFILES_MAX. Undefined when none is usable. */
export function validBrowserProfiles(raw: unknown): BrowserProfile[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: BrowserProfile[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const { id, name } = x as Record<string, unknown>
    if (typeof id !== 'string' || !/^[a-z0-9]{3,12}$/.test(id) || out.some((p) => p.id === id)) continue
    const label = typeof name === 'string' ? name.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, '').trim().slice(0, BROWSER_PROFILE_NAME_MAX) : ''
    if (!label) continue
    out.push({ id, name: label })
    if (out.length === BROWSER_PROFILES_MAX) break
  }
  return out.length ? out : undefined
}

export interface AppSettings {
  /** Light or dark. Missing means the system's choice. */
  theme?: ThemeSetting
  /** The interface's accent. Missing uses the theme's neutral accent. */
  accentColor?: 'blue' | 'purple'
  /** The colors added and removed lines are drawn in; red and green when unset. */
  diffColors?: 'blue-orange'
  /** More closely spaced navigation rows. Missing keeps the standard spacing. */
  interfaceDensity?: 'compact'
  /** Text size in the terminals, in pixels. */
  terminalFontSize?: number
  /** Missing follows the interface. */
  terminalColorTheme?: TerminalColorTheme
  /** Validated color values from user-selected theme files, keyed by their display name. */
  terminalPalettes?: Record<string, TerminalPalette>
  /** The terminals' fonts (a CSS font list). Missing means TERMINAL_FONT_FAMILY_DEFAULT. */
  terminalFontFamily?: string
  /** The interface's fonts. Missing uses the system font stack. */
  appFontFamily?: string
  /** The file editor's fonts. Missing follows the terminal font. */
  editorFontFamily?: string
  /** The terminals' line spacing (see TERMINAL_LINE_HEIGHT). Missing means the default. */
  terminalLineHeight?: number
  /** Extra space around the terminal in pixels. Missing means no extra padding. */
  terminalPadding?: number
  /** The terminals' cursor shape. Missing means a block. */
  terminalCursor?: 'bar' | 'underline'
  /** The terminals' cursor blinks unless turned off; only `false` is stored. */
  terminalCursorBlink?: false
  /** Only kept when off: bold text in the eight base colors is drawn in their bright ones otherwise. */
  terminalBoldBright?: false
  /** The file editor wraps long lines unless turned off (Alt+Z in it); only `false` is stored. */
  editorWordWrap?: false
  /** The editor can show a miniature outline beside its text, off by default. */
  editorMinimap?: true
  /** Add a final newline when saving a nonempty text file, off by default. */
  editorFinalNewline?: true
  /** Only kept when on: a file saved by hand is formatted first, with the editor's own formatters. */
  editorFormatOnSave?: true
  /** An agent may be set to run without asking (the loosest mode) unless turned off; only `false` is stored. */
  allowSkippingPermissions?: false
  /** Managed status hooks are enabled by default for new agent terminals. */
  agentStatusHooks?: false
  /** How many lines a terminal keeps to scroll back to (one of TERMINAL_SCROLLBACK_CHOICES). Missing means the default. */
  terminalScrollback?: number
  /**
   * Whether a program in a terminal (an editor, tmux, an agent's copy command) may put text on the
   * clipboard (OSC 52). On unless turned off; only `false` is stored.
   */
  terminalClipboardWrites?: false
  /** The unmodified Japanese Yen key sends a backslash in macOS terminals. */
  terminalYenBackslash?: true
  /** Put a session away once the pull request of its branch is merged or closed. Off unless turned on; only `true` is stored. */
  archiveFinishedPullRequests?: true
  /** Leave sessions in worktrees with no branch checked out out of the sidebar. Off unless turned on; only `true` is stored. */
  hideDetachedWorktrees?: true
  /** Leave the Bots group out of the sidebar. It is shown otherwise, with no bot made yet too. Only `true` is stored. */
  hideBotsSection?: true
  /** Open web links from desktop chats and terminals in the app by default. */
  browserLinksInApp?: true
  /** What an unmodified click on an HTTP(S) link in a terminal does. Omit for the actions menu. */
  terminalUrlClick?: 'open' | 'modifier'
  /** Use the Chromium user agent without the application and Electron version tokens. */
  cleanBrowserUserAgent?: true
  /** Hours before releasing an idle browser page. Zero disables it, missing means four. */
  browserIdleHours?: number
  /** The zoom a page of the built-in browser starts at. Missing means 1 (100%). */
  browserDefaultZoom?: number
  /** Extra browser profiles (cookies and site storage kept apart). The first, built-in one is not listed. Missing means only that one. */
  browserProfiles?: BrowserProfile[]
  /** The profile new browser tabs, and the tabs agents open, use. Missing means the built-in one. */
  browserProfile?: string
  /** Other computers opened in a tab, the one opened last first (see otherComputer.ts). Their keys are not here. */
  otherComputers?: OtherComputer[]
  /** Text size in the chat view. Missing means standard; only `large` is stored. */
  chatTextSize?: 'large'
  /** How wide the chat's column grows. Missing means standard. */
  chatWidth?: 'wide' | 'full'
  /** The app's language. Missing means the system's language (Japanese for Japanese, English otherwise). */
  language?: Language
  /** The agent the new session form starts with. */
  defaultVendor?: VendorId
  /** How new sessions start. Missing means chat where supported. */
  defaultSessionView?: 'terminal'
  /** How one agent's new sessions start, where it was chosen apart from defaultSessionView. */
  sessionViews?: Partial<Record<VendorId, SessionView>>
  /** Each agent's model, effort and permission mode for new sessions. */
  newSessionDefaults?: Partial<Record<VendorId, LaunchOptions>>
  /**
   * The permission mode last started with in a folder (only when it differed from the agent's
   * default), or picked since in a session running there, per agent, so the new session page offers
   * it again there and nowhere else. AGENT_OWN_PERMISSION: Default was picked.
   */
  rememberedPermissions?: Record<string, Partial<Record<VendorId, string>>>
  /**
   * The folders (as `permissionFolderKey` writes them), newest last, where the last session started
   * in a worktree of its own, so the new session page turns the worktree on there again. A folder
   * where one started without is taken out.
   */
  rememberedWorktrees?: string[]
  /** Explicitly chosen model IDs, latest first and limited per vendor. */
  recentModels?: Partial<Record<VendorId, string[]>>
  /** Replaces a vendor's default command, for example a full path or a wrapper. */
  commands?: Partial<Record<VendorId, string>>
  /** Environment variables an agent's sessions start with, as `NAME=value` lines. */
  agentEnv?: Partial<Record<VendorId, string>>
  /** Accounts of an agent beside its usual one, each a folder of its CLI's own (see accounts.ts). */
  accounts?: Partial<Record<AccountVendor, VendorAccount[]>>
  /** The folder of the account last started with, by agent. Unset: the usual one. */
  lastAccounts?: Partial<Record<AccountVendor, string>>
  /**
   * The same for each project (its folder as `permissionFolderKey` writes it, newest last), so the
   * New session page offers it again there. '' is the usual account.
   */
  rememberedAccounts?: Record<string, Partial<Record<AccountVendor, string>>>
  /** Agents left out of the new session list (found here, not used). Never a shell. */
  hiddenAgents?: VendorId[]
  /** Programs added by the person, started in a terminal like the other extra agents. */
  customAgents?: CustomAgent[]
  /**
   * The shell a Shell session starts, with its arguments, as one command line (`pwsh -NoLogo`,
   * `"C:\Program Files\Git\bin\bash.exe" --login -i`). Missing means the default one.
   */
  shell?: string
  /** Where new sessions' worktrees go: a folder of their own, by repository. Unset: `.claude/worktrees` in the repository. */
  worktreeFolder?: string
  /** Folders the user trusted for chats here, beyond those Claude Code already trusts. */
  trustedFolders?: string[]
  /**
   * Where each of them really is, as far as is known: another place through a link (a junction, a
   * symbolic link), else the folder itself. Once it is somewhere else, it is asked about again.
   */
  trustedPlaces?: Record<string, string>
  /** Machines (see machineKey in place.ts) a conversation was sent to, once the person had read what goes with it. */
  conversationMachines?: string[]
  /** What new worktrees' branches start with. Unset: `worktree-`. */
  branchPrefix?: string
  /** Each project's command to run in its new worktrees, by project (see worktreeSetup.ts). */
  worktreeSetups?: Record<string, WorktreeSetup>
  /** Each project's command to run in a worktree before it is deleted, by project (see worktreeArchive.ts). */
  worktreeArchives?: Record<string, WorktreeArchive>
  /** Local starting branches and sidebar marks. */
  repositoryPreferences?: RepositoryPreference[]
  /** Commands explicitly saved by the person for a project folder. */
  quickCommands?: Record<string, QuickCommand>
  /**
   * A folder holding electron-builder's output (`latest.yml` and the
   * installer) to update from instead of GitHub Releases. For builds made on
   * this computer, before they are released.
   */
  updateFolder?: string
  /**
   * Which releases on GitHub to update to: `latest` takes each new version as soon as it is out (a
   * pre-release there), the default takes only those marked stable after a day's use. Missing means
   * stable; only `latest` is stored.
   */
  updateChannel?: 'latest'
  /** By default updates download as soon as they are found. */
  updateMode?: 'notify' | 'off'
  /** Install a downloaded update when Oyakata quits. Missing means yes; only `false` is stored. */
  installUpdatesOnQuit?: false
  /** Compact a large Claude Code conversation resting near an hour (see compactsAtRest). Missing means yes; only `false` is stored. */
  compactIdleClaude?: false
  /** A chat its usage limit stops goes on by itself once that is lifted (see limitWait.ts). Off unless turned on. */
  continueLimitedChats?: true
  /** Agents a restart cut off are asked to go on, and told of background work it stopped. Missing means yes; only `false` is stored. */
  continueAfterRestart?: false
  /** A Claude Code chat offers its predicted next message in the empty box. Missing means yes; only `false` is stored. */
  claudePromptSuggestions?: false
  /**
   * What a message sent while an agent works does (see FollowUps): it waits for the turn to end, or
   * goes into the running turn where the agent can take one. Missing means into the turn.
   */
  followUps?: FollowUps
  /** Send a message with Ctrl+Enter (Cmd+Enter on macOS); Enter then adds a new line. Off unless turned on; only `true` is stored. */
  sendWithModifierEnter?: true
  /** The order of the sidebar's workbenches; unset is the order arranged by hand. */
  workbenchSort?: 'recent' | 'name'
  /** Keep the computer awake. Missing means the default (`DEFAULT_KEEP_AWAKE`). */
  keepAwake?: KeepAwakeMode
  /** Sessions run below normal priority (see lowersAgentPriority). Missing means yes; only `false` is stored. */
  lowerAgentPriority?: false
  /**
   * Sessions keep to three quarters of the processors, leaving the rest for using the computer
   * (Windows; see keepsProcessorsFree). Missing means no; only `true` is stored.
   */
  keepProcessorsFree?: true
  /** When an agent finishes: absent means the OS notification, false means the unread mark only. */
  notifyFinished?: false | 'sound'
  /** When an agent needs the user: absent means the OS notification, false means the unread mark only. */
  notifyNeedsYou?: false | 'sound'
  /** The sound of a notification. Missing means the computer's own. */
  notificationSound?: NotificationSound
  /** How loud that sound is, in percent. Missing means full. The computer's own is not changed. */
  notificationVolume?: number
  /** Keys chosen for shortcuts in place of the ones the list gives. Missing means none were changed. */
  shortcutKeys?: ShortcutKeyChoices
  /** Serve the phone's page (see mobile.ts). Missing means no: it is opened only when asked. */
  mobile?: true
  /**
   * Reach the phone's page through a relay too (see relay.ts in the desktop app), where a relay is
   * set up on this computer. Missing means no.
   */
  mobileRelay?: true
}

/** What to deliver in addition to the session's unread mark. */
export function notificationDelivery(settings: AppSettings | undefined, reason: 'finished' | 'needs-you'): 'system' | 'sound' | 'unread' {
  const choice = reason === 'finished' ? settings?.notifyFinished : settings?.notifyNeedsYou
  return choice === false ? 'unread' : choice === 'sound' ? 'sound' : 'system'
}

/** The sounds Oyakata makes itself (see the desktop app's notificationSound.ts). */
export const NOTIFICATION_SOUNDS = [
  { id: 'two-tone', label: 'Two tone' },
  { id: 'ding', label: 'Ding' },
  { id: 'blip', label: 'Blip' },
  { id: 'bong', label: 'Bong' },
] as const

export type NotificationSound = (typeof NOTIFICATION_SOUNDS)[number]['id']

export function isNotificationSound(value: unknown): value is NotificationSound {
  return NOTIFICATION_SOUNDS.some((sound) => sound.id === value)
}

/** A volume in percent; anything else, and full, is left out. */
function cleanNotificationVolume(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 && value < 100 ? Math.round(value) : undefined
}

export type UpdateChannel = 'stable' | 'latest'
export type UpdateMode = 'download' | 'notify' | 'off'

export function updateModeOf(settings: AppSettings | undefined): UpdateMode {
  return settings?.updateMode === 'notify' || settings?.updateMode === 'off' ? settings.updateMode : 'download'
}

/** Which releases the app updates to (stable unless latest is chosen). */
export function updateChannelOf(settings: AppSettings | undefined): UpdateChannel {
  return settings?.updateChannel === 'latest' ? 'latest' : 'stable'
}

/** Whether a downloaded update is installed when Oyakata quits (on unless turned off). */
export function installsUpdatesOnQuit(settings: AppSettings | undefined): boolean {
  return settings?.installUpdatesOnQuit !== false
}

/** Whether a large Claude Code conversation resting near an hour is compacted (on unless turned off). */
export function compactsIdleClaude(settings: AppSettings | undefined): boolean {
  return settings?.compactIdleClaude !== false
}

/** Whether every chat its usage limit stops goes on by itself once that is lifted (off unless turned on). */
export function continuesLimitedChats(settings: AppSettings | undefined): boolean {
  return settings?.continueLimitedChats === true
}

/** Whether agents a restart cut off are asked to go on, and told of background work it stopped (on unless turned off). */
export function continuesAfterRestart(settings: AppSettings | undefined): boolean {
  return settings?.continueAfterRestart !== false
}

/** Whether a Claude Code chat offers the next message it predicts (on unless turned off). */
export function suggestsPrompts(settings: AppSettings | undefined): boolean {
  return settings?.claudePromptSuggestions !== false
}

/**
 * A message sent while an agent works: `queue` keeps it until the turn ends (it can be edited or
 * cancelled until then); `steer` hands it to an agent that takes one into its running turn; `agent`
 * does as each agent did before there was a choice: Claude Code's wait, Codex's go into the turn.
 * Ctrl+Enter does the other, for that message. An agent that takes none always queues.
 */
export type FollowUps = 'agent' | 'queue' | 'steer'
export const FOLLOW_UP_CHOICES: readonly { id: FollowUps; label: string }[] = [
  { id: 'agent', label: 'Per agent' },
  { id: 'queue', label: 'After the turn' },
  { id: 'steer', label: 'Into the turn' },
]

/** Whether a message is sent with Ctrl+Enter (Cmd+Enter on macOS) rather than Enter. */
export function sendsWithModifierEnter(settings: AppSettings | undefined): boolean {
  return settings?.sendWithModifierEnter === true
}

export function followUpsOf(settings: AppSettings | undefined): FollowUps {
  return settings?.followUps ?? 'steer'
}

/**
 * Whether the agent takes a message into its running turn without being stopped: Claude Code
 * reads it after the step it is on, and Codex adds it to the turn. Sending one now to either goes
 * that way; only Esc or the stop button stops the step.
 */
export function takesMessagesInTurn(vendor: string): boolean {
  return vendor === 'claude' || vendor === 'codex'
}

/**
 * What Enter does with a message written while an agent works, as the settings say, or Ctrl+Enter
 * (`chord`), the other. `into`: into the running turn, for an agent that takes one there (Claude
 * Code reads it after its current step; Codex adds it to the turn, and its app server takes one
 * while asking too: an agent asking in its terminal would read the text as its answer). Otherwise
 * it waits for the turn to end, and with `now` the agent's step is stopped so that it goes at once:
 * Ctrl+Enter to an agent that takes one turn at a time, which has no other way to read it sooner.
 */
export function sendWhileWorking(o: { vendor: string; status: SessionStatus; appServer: boolean; followUps: FollowUps; chord: boolean }): { into: boolean; now: boolean } {
  const steerable = takesMessagesInTurn(o.vendor)
  const steers = o.followUps === 'steer' || (o.followUps === 'agent' && o.vendor === 'codex')
  const now = o.chord && o.status === 'working' && !steerable
  const takesOne = o.status === 'working' || (o.appServer && o.status === 'needs-approval')
  return { into: !now && steerable && takesOne && steers !== o.chord, now }
}

/**
 * Whether the sessions' programs, and all they start (an agent's builds and tests), run below
 * normal priority (on unless turned off): they still use all the time the person leaves unused,
 * and give way while the person uses the computer.
 */
export function lowersAgentPriority(settings: AppSettings | undefined): boolean {
  return settings?.lowerAgentPriority !== false
}

/**
 * Whether the sessions' programs, and all they start, keep to three quarters of the processors,
 * leaving the rest for the person using the computer (off unless turned on). Below normal priority
 * alone already lets the person's work go first, with agents getting much more done than on fewer
 * processors: this is for keeping processors free beyond that. Only Windows keeps them to fewer.
 */
export function keepsProcessorsFree(settings: AppSettings | undefined): boolean {
  return settings?.keepProcessorsFree === true
}

/** A usable folder path, or undefined. */
export function cleanFolder(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const folder = value.trim()
  return folder && folder.length <= 1024 && !/[\0\r\n]/.test(folder) ? folder : undefined
}

function isVendorId(value: unknown): value is VendorId {
  return typeof value === 'string' && (VENDORS.some((v) => v.id === value) || isCustomAgentId(value))
}

export function themeSetting(settings: AppSettings | undefined): ThemeSetting {
  return settings?.theme ?? 'system'
}

/** The theme to draw with, given whether the system is in dark mode. */
export function resolvedTheme(settings: AppSettings | undefined, systemDark: boolean): 'light' | 'dark' {
  const theme = themeSetting(settings)
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
}

export function languageSetting(settings: AppSettings | undefined): LanguageSetting {
  return settings?.language ?? 'system'
}

/** The language to show, given the system's (a BCP 47 tag such as `ja-JP` or `en-US`). */
export function resolvedLanguage(settings: AppSettings | undefined, systemLanguage: string): Language {
  const setting = languageSetting(settings)
  if (setting !== 'system') return setting
  return systemLanguage.toLowerCase().startsWith('ja') ? 'ja' : 'en'
}

export function chatWidth(settings: AppSettings | undefined): ChatWidth {
  return settings?.chatWidth ?? 'standard'
}

export function chatTextSize(settings: AppSettings | undefined): ChatTextSize {
  return settings?.chatTextSize === 'large' ? 'large' : 'standard'
}

/**
 * Lines a terminal keeps to scroll back to. More cost memory in the window for each terminal
 * (about 20 MB for 5,000 lines of a wide one): 5,000 by default, as is usual for such apps, and
 * more when chosen.
 */
export const TERMINAL_SCROLLBACK_CHOICES = [5_000, 10_000, 25_000, 50_000] as const
export const DEFAULT_TERMINAL_SCROLLBACK = 5_000

function isScrollbackChoice(value: unknown): value is number {
  return typeof value === 'number' && (TERMINAL_SCROLLBACK_CHOICES as readonly number[]).includes(value)
}

export function terminalScrollback(settings: AppSettings | undefined): number {
  return isScrollbackChoice(settings?.terminalScrollback) ? settings.terminalScrollback : DEFAULT_TERMINAL_SCROLLBACK
}

/** The terminals' fonts, line spacing, padding and cursor, as set or by default. */
export function terminalLook(settings: AppSettings | undefined): { fontFamily: string; lineHeight: number; padding: number; cursor: TerminalCursor; cursorBlink: boolean; boldBright: boolean } {
  return {
    fontFamily: cleanFontFamily(settings?.terminalFontFamily) ?? TERMINAL_FONT_FAMILY_DEFAULT,
    lineHeight: cleanLineHeight(settings?.terminalLineHeight) ?? TERMINAL_LINE_HEIGHT.default,
    padding: cleanTerminalPadding(settings?.terminalPadding) ?? TERMINAL_PADDING.default,
    cursor: settings?.terminalCursor === 'bar' || settings?.terminalCursor === 'underline' ? settings.terminalCursor : 'block',
    cursorBlink: settings?.terminalCursorBlink !== false,
    boldBright: settings?.terminalBoldBright !== false,
  }
}

/** A font list as typed: one line, no more than a few hundred characters, nothing that ends a CSS value. */
export function cleanFontFamily(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  if (!v || v.length > 300 || /[;{}<>\\\u0000-\u001f]/.test(v)) return undefined
  return v
}

function cleanLineHeight(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.round(Math.min(TERMINAL_LINE_HEIGHT.max, Math.max(TERMINAL_LINE_HEIGHT.min, value)) * 10) / 10
}

function cleanTerminalPadding(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(TERMINAL_PADDING.max, Math.max(TERMINAL_PADDING.min, Math.round(value)))
}

/** Whether an agent may be set to run without asking (see AppSettings.allowSkippingPermissions). */
export function allowsSkippingPermissions(settings: AppSettings | undefined): boolean {
  return settings?.allowSkippingPermissions !== false
}

/** Whether the file editor wraps long lines (see AppSettings.editorWordWrap). */
export function editorWordWrap(settings: AppSettings | undefined): boolean {
  return settings?.editorWordWrap !== false
}

/** Whether a session whose pull request is merged or closed is put away by itself (see AppSettings.archiveFinishedPullRequests). */
export function archivesFinishedPullRequests(settings: AppSettings | undefined): boolean {
  return settings?.archiveFinishedPullRequests === true
}

/** Whether the sidebar leaves out its Bots group (see AppSettings.hideBotsSection). */
export function hidesBotsSection(settings: AppSettings | undefined): boolean {
  return settings?.hideBotsSection === true
}

/** Whether the sidebar leaves out sessions in worktrees with no branch checked out (see AppSettings.hideDetachedWorktrees). */
export function hidesDetachedWorktrees(settings: AppSettings | undefined): boolean {
  return settings?.hideDetachedWorktrees === true
}

/** Whether a program in a terminal may put text on the clipboard (see AppSettings.terminalClipboardWrites). */
export function terminalClipboardWrites(settings: AppSettings | undefined): boolean {
  return settings?.terminalClipboardWrites !== false
}

export function terminalFontSize(settings: AppSettings | undefined): number {
  return cleanFontSize(settings?.terminalFontSize) ?? TERMINAL_FONT_SIZE.default
}

function cleanFontSize(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, Math.round(value)))
}

/** The agent new sessions start with; one since removed from the settings is passed over. */
export function defaultVendor(settings: AppSettings | undefined, cwd?: string): VendorId {
  const own = cwd ? projectPreference(settings, cwd)?.agent : undefined
  if (own && isVendorId(own) && !isRemovedAgent(own)) return own
  const chosen = settings?.defaultVendor
  return chosen && !isRemovedAgent(chosen) ? chosen : 'claude'
}

/** Whether this agent can start in the app's chat, including agents that use ACP. */
export function canStartAsChat(vendor: VendorId): boolean {
  return hasChatView(vendor) || acpAgentArgs(vendor) !== null
}

export function defaultSessionView(settings: AppSettings | undefined, vendor?: VendorId): SessionView {
  return (vendor && settings?.sessionViews?.[vendor]) ?? settings?.defaultSessionView ?? 'chat'
}

/** Chooses how one agent's new sessions start; nothing chosen goes by the setting for all. */
export function setVendorSessionView(state: AppState, vendor: VendorId, view: SessionView | undefined): AppState {
  const sessionViews = { ...state.settings?.sessionViews }
  if (view) sessionViews[vendor] = view
  else delete sessionViews[vendor]
  const settings: AppSettings = { ...state.settings, sessionViews }
  if (!Object.keys(sessionViews).length) delete settings.sessionViews
  return { ...state, settings }
}

/** An explicit choice for this launch wins over the setting. */
export function newSessionView(settings: AppSettings | undefined, vendor: VendorId, requested?: SessionView): SessionView {
  return canStartAsChat(vendor) ? requested ?? defaultSessionView(settings, vendor) : 'terminal'
}

/** The process type is saved with the session, so reopening it uses the same one. */
export function newSessionViewFields(settings: AppSettings | undefined, vendor: VendorId, requested?: SessionView): Pick<Session, 'view' | 'chatOnly'> {
  if (newSessionView(settings, vendor, requested) === 'terminal') return {}
  return hasChatView(vendor) ? { view: 'chat', chatOnly: true } : { chatOnly: true }
}

/**
 * Options for a session about to be started, with the mode that never asks taken out when the
 * settings forbid it (see AppSettings.allowSkippingPermissions): the agent's own default stands
 * in. Every way of starting a session (new page, schedule, draft, command) passes through this.
 */
export function withoutForbiddenPermission<T extends LaunchOptions | undefined>(settings: AppSettings | undefined, launch: T): T {
  if (!launch?.permission || allowsSkippingPermissions(settings) || (PERMISSION_LEVELS[launch.permission] ?? 4) < 4) return launch
  const { permission: _permission, ...rest } = launch
  return (Object.keys(rest).length ? rest : undefined) as T
}

/**
 * With skipping forbidden, an agent whose own settings start it in the mode that never asks must
 * be told a mode: with none passed, it would use its own. The agent's asking default stands in
 * (`defaults`: as read from its settings, see DefaultPermission). Options with a mode, or an
 * agent that starts in an allowed one, are returned as they are.
 */
export function pinPermissionAwayFromSkipping(
  settings: AppSettings | undefined,
  vendor: VendorId,
  launch: LaunchOptions | undefined,
  defaults: { runs?: string } | undefined,
): LaunchOptions | undefined {
  if (allowsSkippingPermissions(settings) || !hasLaunchOptions(vendor) || launch?.permission) return launch
  const own = VENDOR_DEFAULT_PERMISSION[vendor]
  const starts = defaults?.runs ?? own
  if (starts === undefined || (PERMISSION_LEVELS[starts] ?? 4) < 4 || own === undefined) return launch
  return { ...launch, permission: own }
}

/**
 * The options a session is started with, whatever way it is started (a schedule, a draft, the
 * new page): a mode that is forbidden is taken out first, then an agent that would start in the
 * mode that never asks by itself is told an asking one.
 */
export function launchToStart(
  settings: AppSettings | undefined,
  vendor: VendorId,
  launch: LaunchOptions | undefined,
  defaults: { runs?: string } | undefined,
): LaunchOptions | undefined {
  return pinPermissionAwayFromSkipping(settings, vendor, withoutForbiddenPermission(settings, launch), defaults)
}

/**
 * `launchToStart`, decided on what the settings and the options are once the agent's own default
 * is read: `latest` is asked after the reading, so a change made while it was read counts.
 */
export async function launchToStartAfterReading(
  vendor: VendorId,
  readDefaults: () => Promise<{ runs?: string } | undefined>,
  latest: () => { settings: AppSettings | undefined; launch: LaunchOptions | undefined },
): Promise<LaunchOptions | undefined> {
  const defaults = await readDefaults()
  const { settings, launch } = latest()
  return launchToStart(settings, vendor, launch, defaults)
}

/**
 * What an agent on another machine is started with where nobody looks first: told its permission mode in any
 * case. Its own settings there cannot be read from here, and may have it never ask.
 */
export function toldPermission(vendor: VendorId, launch: LaunchOptions | undefined): LaunchOptions | undefined {
  const own = VENDOR_DEFAULT_PERMISSION[vendor]
  return launch?.permission || own === undefined ? launch : { ...launch, permission: own }
}

/** The saved preferences of the project a folder belongs to (the folder is written the same however it is spelled). */
export function projectPreference(settings: AppSettings | undefined, cwd: string): RepositoryPreference | undefined {
  const key = permissionFolderKey(cwd)
  return settings?.repositoryPreferences?.find((entry) => permissionFolderKey(entry.folder) === key)
}

/**
 * Model, effort and permission mode in the order they are taken: what was last started with in the
 * folder (permission only), then the project's own, then the general default for the agent.
 */
function launchWithoutRemembered(settings: AppSettings | undefined, vendor: VendorId, cwd?: string): LaunchOptions | undefined {
  const general = settings?.newSessionDefaults?.[vendor]
  const own = cwd ? projectPreference(settings, cwd)?.launch?.[vendor] : undefined
  if (!own) return general
  const permission = own.permission && permissionChoices(vendor).some((c) => c.id === own.permission) ? own.permission : undefined
  return { ...general, ...own, ...(permission ? { permission } : own.permission ? { permission: general?.permission } : {}) }
}

/**
 * The options of a start nobody looks at first (a scheduled task's, a phone's, which shows no mode):
 * the project's own, then the general default. The mode last picked in the folder is left out: it
 * was picked for a session someone was at, and would loosen a task made to ask.
 */
export function unattendedDefaults(settings: AppSettings | undefined, vendor: VendorId, project: string): LaunchOptions {
  return withoutForbiddenPermission(settings, launchWithoutRemembered(settings, vendor, project)) ?? {}
}

/** The options a new session for this agent starts with, before the user changes them. */
export function newSessionDefaults(settings: AppSettings | undefined, vendor: VendorId, cwd?: string): LaunchOptions {
  const base = launchWithoutRemembered(settings, vendor, cwd)
  const remembered = cwd ? settings?.rememberedPermissions?.[permissionFolderKey(cwd)]?.[vendor] : undefined
  let launch = base
  if (remembered === AGENT_OWN_PERMISSION) {
    launch = { ...base }
    delete launch.permission
  } else if (remembered && permissionChoices(vendor).some((c) => c.id === remembered)) launch = { ...base, permission: remembered }
  return withoutForbiddenPermission(settings, launch) ?? {}
}

/**
 * The permission mode a new-session page holds after its folder changes from `from` to `to`:
 * a folder with a remembered mode replaces the page's; with none, a mode picked on the page stays,
 * but one held only because the folder left had it remembered does not follow. `null` leaves
 * the page's mode as it is; otherwise the mode to set (unset when the agent's own default applies).
 */
export function permissionAfterFolderPick(settings: AppSettings | undefined, vendor: VendorId, from: string | undefined, to: string, held: string | undefined): { permission: string | undefined } | null {
  const remembered = newSessionDefaults(settings, vendor, to).permission
  const standard = newSessionDefaults(settings, vendor).permission
  const fromFolderLeft = !!from && from !== to && held === newSessionDefaults(settings, vendor, from).permission
  if (remembered === standard && !(fromFolderLeft && held !== standard)) return null
  return { permission: remembered }
}

/** The folders something is remembered for, at most. */
export const REMEMBERED_FOLDERS_MAX = 50

/** Remembered for a folder where Default was picked: the agent's own default, not a mode the settings name. */
const AGENT_OWN_PERMISSION = 'agent-own'

/** Plan mode (the same id for every agent that has it) is for the session at hand: never remembered from one. */
const PLAN_PERMISSION = 'plan'

/** One key for a folder however its path is written (slashes, a trailing one, case on Windows paths). */
export function permissionFolderKey(cwd: string): string {
  const path = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[A-Za-z]:/.test(path) ? path.toLowerCase() : path
}

/**
 * Remembers the permission mode a session started with in a folder. A mode equal to the agent's
 * default for new sessions forgets the folder's, so a changed default reaches it again.
 */
export function rememberPermission(state: AppState, vendor: VendorId, cwd: string, permission: string | undefined): AppState {
  if (!cwd || !hasLaunchOptions(vendor)) return state
  const chosen = permission && isValidOptionValue(permission) && permissionChoices(vendor).some((c) => c.id === permission) ? permission : undefined
  const fallback = launchWithoutRemembered(state.settings, vendor, cwd)?.permission ?? VENDOR_DEFAULT_PERMISSION[vendor]
  return keepFolderPermission(state, vendor, cwd, chosen && chosen !== fallback ? chosen : undefined)
}

/**
 * Remembers the permission mode a person has just picked in a running session (call it for nothing
 * else: not for a mode the agent took itself), for the session's folder and agent only. A session in
 * a worktree also counts for the same folder of its repository, where the next one is started from.
 * Plan mode is for the session at hand and leaves what is remembered as it is.
 *
 * Unlike at a start, the general default does not become the picked mode. So the pick is kept even
 * when it is the agent's usual mode, or Default: forgetting either could offer a looser mode than
 * the one just picked, now or once the general default becomes one.
 */
export function rememberPickedPermission(state: AppState, sessionId: string): AppState {
  const session = state.sessions.find((s) => s.id === sessionId)
  if (!session || session.draft || !session.cwd || !hasLaunchOptions(session.vendor)) return state
  const { vendor, cwd, worktree } = session
  const picked = session.launch?.permission
  if (picked === PLAN_PERMISSION || (picked && !permissionChoices(vendor).some((c) => c.id === picked))) return state
  const folders = [cwd]
  if (worktree) {
    const [inside, top] = [permissionFolderKey(cwd), permissionFolderKey(worktree.path)]
    const within = inside.startsWith(`${top}/`) ? inside.slice(top.length) : ''
    folders.push(permissionFolderKey(worktree.root) + within)
  }
  return folders.reduce((s, folder) => keepFolderPermission(s, vendor, folder, picked ?? AGENT_OWN_PERMISSION), state)
}

/**
 * Remembers what a session was started with on the New session page: the permission mode for its
 * folder, and the model, effort and mode for the agent's next one anywhere. A mode the folder already
 * had remembered stays that folder's: starting with it as offered changes neither the folder's nor
 * the general one, so a mode picked for one folder never reaches the others. Nor does Plan mode change
 * either: the next session is offered the mode that would have been offered without it. Plan mode that
 * an earlier version remembered for a folder stays until a start in another mode: dropping it could
 * bring a looser general default to the folder by an update alone.
 */
export function rememberStart(state: AppState, vendor: VendorId, cwd: string, launch: LaunchOptions | undefined): AppState {
  const remembered = state.settings?.rememberedPermissions?.[permissionFolderKey(cwd)]?.[vendor]
  if (launch?.permission === PLAN_PERMISSION || (remembered && remembered === (launch?.permission ?? AGENT_OWN_PERMISSION))) {
    return rememberStartedOptions(state, vendor, { ...launch, permission: state.settings?.newSessionDefaults?.[vendor]?.permission }, cwd)
  }
  return rememberStartedOptions(rememberPermission(state, vendor, cwd, launch?.permission), vendor, launch, cwd)
}

/** Writes what is remembered for a folder and agent; undefined forgets it. */
function keepFolderPermission(state: AppState, vendor: VendorId, cwd: string, keep: string | undefined): AppState {
  const key = permissionFolderKey(cwd)
  const all = { ...state.settings?.rememberedPermissions }
  const { [vendor]: _old, ...others } = all[key] ?? {}
  if (_old === keep) return state
  delete all[key]
  const entry = keep ? { ...others, [vendor]: keep } : others
  // Newest last; the oldest folders go first.
  const next = Object.keys(entry).length ? { ...all, [key]: entry } : all
  const keys = Object.keys(next).slice(-REMEMBERED_FOLDERS_MAX)
  const trimmed: Record<string, Partial<Record<VendorId, string>>> = Object.fromEntries(keys.map((k) => [k, next[k] as Partial<Record<VendorId, string>>]))
  const settings = { ...state.settings } as AppSettings
  if (keys.length) settings.rememberedPermissions = trimmed
  else delete settings.rememberedPermissions
  return { ...state, settings }
}

/** Whether the last session started in this folder was in a worktree of its own. */
export function worktreeRemembered(settings: AppSettings | undefined, cwd: string | undefined): boolean {
  return !!cwd && !!settings?.rememberedWorktrees?.includes(permissionFolderKey(cwd))
}

/** Remembers whether a session started in this folder was in a worktree of its own. */
export function rememberWorktree(state: AppState, cwd: string, on: boolean): AppState {
  if (!cwd) return state
  const key = permissionFolderKey(cwd)
  const before = state.settings?.rememberedWorktrees ?? []
  if (before.includes(key) === on && (!on || before[before.length - 1] === key)) return state
  const kept = before.filter((k) => k !== key)
  // Newest last; the oldest folders go first.
  const next = (on ? [...kept, key] : kept).slice(-REMEMBERED_FOLDERS_MAX)
  const settings = { ...state.settings } as AppSettings
  if (next.length) settings.rememberedWorktrees = next
  else delete settings.rememberedWorktrees
  return { ...state, settings }
}

/** Writes a started model and effort over the project's own. A field left at Default is cleared in the general default too, so it shows as Default next time. */
function rememberForProject(state: AppState, project: RepositoryPreference, vendor: VendorId, picked: LaunchOptions | undefined): AppState {
  const own: LaunchOptions = { ...project.launch?.[vendor] }
  const general: LaunchOptions = { ...state.settings?.newSessionDefaults?.[vendor] }
  let changed = false
  let generalChanged = false
  for (const field of ['model', 'effort'] as const) {
    const value = picked?.[field]
    if (own[field] !== value) changed = true
    if (value) own[field] = value
    else {
      delete own[field]
      if (general[field]) { delete general[field]; generalChanged = true }
    }
  }
  const next = generalChanged ? setNewSessionDefaults(state, vendor, general) : state
  if (!changed) return next
  const { [vendor]: _old, ...others } = project.launch ?? {}
  const launch = { ...others, ...(cleanLaunchOptions(own) ? { [vendor]: own } : {}) }
  const { launch: _launch, ...rest } = project
  const updated: RepositoryPreference = Object.keys(launch).length ? { ...rest, launch } : rest
  const preferences = (next.settings?.repositoryPreferences ?? [])
    .map((entry) => (entry.folder === project.folder ? updated : entry))
    .filter((entry) => Object.keys(entry).length > 1)
  const settings = { ...next.settings } as AppSettings
  if (preferences.length) settings.repositoryPreferences = preferences
  else delete settings.repositoryPreferences
  return { ...next, settings }
}

/**
 * Makes the model, effort and permission mode a new session was started with those of the agent's
 * next new session (Settings → New sessions, where they show and can be changed). The effort goes
 * with its model: a model picked with no effort leaves none behind from the one before. A session
 * started with the agent's own mode (none picked) clears the mode. A folder's remembered mode still
 * comes first (see rememberPermission and newSessionDefaults); this one is for a folder with none.
 *
 * In a folder whose project sets its own model or effort for the agent, those would win over the
 * general default and hide the pick, so the model and effort are written to the project instead.
 */
export function rememberStartedOptions(state: AppState, vendor: VendorId, launch: LaunchOptions | undefined, cwd?: string): AppState {
  if (!hasLaunchOptions(vendor)) return state
  const picked = cleanLaunchOptions(launch)
  const project = cwd ? projectPreference(state.settings, cwd) : undefined
  const own = project?.launch?.[vendor]
  const forProject = project && (own?.model || own?.effort) ? project : undefined
  const base = forProject ? rememberForProject(state, forProject, vendor, picked) : state
  const current = base.settings?.newSessionDefaults?.[vendor]
  const next: LaunchOptions = { ...current }
  if (!forProject) {
    if (picked?.model) next.model = picked.model
    else delete next.model
    if (picked?.effort) next.effort = picked.effort
    else delete next.effort
  }
  const permission = picked?.permission && permissionChoices(vendor).some((c) => c.id === picked.permission) ? picked.permission : undefined
  if (permission) next.permission = permission
  else delete next.permission
  if (next.model === current?.model && next.effort === current?.effort && next.permission === current?.permission) return base
  return setNewSessionDefaults(base, vendor, next)
}

/**
 * Changes the general and new-session settings. A value equal to the default
 * is not stored, so a later change of the default reaches everyone who never
 * picked one.
 */
export function updateSettings(
  state: AppState,
  patch: Partial<Pick<AppSettings, 'theme' | 'accentColor' | 'interfaceDensity' | 'diffColors' | 'terminalFontSize' | 'terminalScrollback' | 'defaultVendor' | 'updateFolder' | 'keepAwake'>> & {
    terminalFontFamily?: string
    terminalColorTheme?: TerminalColorTheme | 'match'
    appFontFamily?: string
    editorFontFamily?: string
    terminalLineHeight?: number
    terminalPadding?: number
    terminalCursor?: TerminalCursor
    terminalCursorBlink?: boolean
    terminalBoldBright?: boolean
    editorWordWrap?: boolean
    editorMinimap?: boolean
    editorFinalNewline?: boolean
    editorFormatOnSave?: boolean
    allowSkippingPermissions?: boolean
    agentStatusHooks?: boolean
    installUpdatesOnQuit?: boolean
    updateChannel?: UpdateChannel
    updateMode?: UpdateMode
    compactIdleClaude?: boolean
    continueLimitedChats?: boolean
    continueAfterRestart?: boolean
    claudePromptSuggestions?: boolean
    followUps?: FollowUps
    sendWithModifierEnter?: boolean
    workbenchSort?: 'recent' | 'name' | 'manual'
    lowerAgentPriority?: boolean
    keepProcessorsFree?: boolean
    notifyFinished?: boolean | 'sound'
    terminalClipboardWrites?: boolean
    terminalYenBackslash?: boolean
    archiveFinishedPullRequests?: boolean
    hideDetachedWorktrees?: boolean
    hideBotsSection?: boolean
    /** Replaces all the chosen keys; empty or missing removes them. */
    shortcutKeys?: ShortcutKeyChoices
    /** Replaces the whole list; empty or missing removes it. */
    customAgents?: CustomAgent[]
    browserLinksInApp?: boolean
    terminalUrlClick?: 'menu' | NonNullable<AppSettings['terminalUrlClick']>
    cleanBrowserUserAgent?: boolean
    browserIdleHours?: number
    browserDefaultZoom?: number
    /** Replaces the whole list; empty or missing removes it (and the chosen profile with it). */
    browserProfiles?: BrowserProfile[]
    /** A profile of the list for new tabs; empty or missing means the built-in one. */
    browserProfile?: string
    notifyNeedsYou?: boolean | 'sound'
    /** A name not on the list means the computer's own sound. */
    notificationSound?: string
    notificationVolume?: number
    mobile?: boolean
    mobileRelay?: boolean
    language?: LanguageSetting
    chatTextSize?: ChatTextSize
    chatWidth?: ChatWidth
    defaultSessionView?: SessionView
  },
): AppState {
  const next: AppSettings = { ...state.settings }
  if ('terminalColorTheme' in patch) {
    const palette = cleanTerminalColorTheme(patch.terminalColorTheme, next.terminalPalettes)
    if (palette) next.terminalColorTheme = palette
    else delete next.terminalColorTheme
  }
  if ('chatWidth' in patch) {
    if (patch.chatWidth === 'wide' || patch.chatWidth === 'full') next.chatWidth = patch.chatWidth
    else delete next.chatWidth
  }
  if ('chatTextSize' in patch) {
    if (patch.chatTextSize === 'large') next.chatTextSize = 'large'
    else delete next.chatTextSize
  }
  if ('terminalScrollback' in patch) {
    if (isScrollbackChoice(patch.terminalScrollback) && patch.terminalScrollback !== DEFAULT_TERMINAL_SCROLLBACK) next.terminalScrollback = patch.terminalScrollback
    else delete next.terminalScrollback
  }
  if ('theme' in patch) {
    if (patch.theme && patch.theme !== 'system' && THEME_CHOICES.some((t) => t.id === patch.theme)) next.theme = patch.theme
    else delete next.theme
  }
  if ('diffColors' in patch) {
    if (patch.diffColors === 'blue-orange') next.diffColors = 'blue-orange'
    else delete next.diffColors
  }
  if ('accentColor' in patch) {
    const accent = cleanAccentColor(patch.accentColor)
    if (accent) next.accentColor = accent
    else delete next.accentColor
  }
  if ('interfaceDensity' in patch) {
    if (patch.interfaceDensity === 'compact') next.interfaceDensity = 'compact'
    else delete next.interfaceDensity
  }
  if ('language' in patch) {
    if (patch.language === 'en' || patch.language === 'ja') next.language = patch.language
    else delete next.language
  }
  if ('terminalFontSize' in patch) {
    const size = cleanFontSize(patch.terminalFontSize)
    if (size !== undefined && size !== TERMINAL_FONT_SIZE.default) next.terminalFontSize = size
    else delete next.terminalFontSize
  }
  if ('terminalFontFamily' in patch) {
    const family = cleanFontFamily(patch.terminalFontFamily)
    if (family && family !== TERMINAL_FONT_FAMILY_DEFAULT) next.terminalFontFamily = family
    else delete next.terminalFontFamily
  }
  for (const key of ['appFontFamily', 'editorFontFamily'] as const) {
    if (!(key in patch)) continue
    const family = cleanFontFamily(patch[key])
    if (family) next[key] = family
    else delete next[key]
  }
  if ('terminalLineHeight' in patch) {
    const height = cleanLineHeight(patch.terminalLineHeight)
    if (height !== undefined && height !== TERMINAL_LINE_HEIGHT.default) next.terminalLineHeight = height
    else delete next.terminalLineHeight
  }
  if ('terminalPadding' in patch) {
    const padding = cleanTerminalPadding(patch.terminalPadding)
    if (padding !== undefined && padding !== TERMINAL_PADDING.default) next.terminalPadding = padding
    else delete next.terminalPadding
  }
  if ('terminalCursor' in patch) {
    if (patch.terminalCursor === 'bar' || patch.terminalCursor === 'underline') next.terminalCursor = patch.terminalCursor
    else delete next.terminalCursor
  }
  if ('allowSkippingPermissions' in patch) {
    if (patch.allowSkippingPermissions === false) next.allowSkippingPermissions = false
    else delete next.allowSkippingPermissions
  }
  if ('agentStatusHooks' in patch) {
    if (patch.agentStatusHooks === false) next.agentStatusHooks = false
    else delete next.agentStatusHooks
  }
  if ('editorWordWrap' in patch) {
    if (patch.editorWordWrap === false) next.editorWordWrap = false
    else delete next.editorWordWrap
  }
  for (const key of ['editorMinimap', 'editorFinalNewline', 'editorFormatOnSave'] as const) {
    if (!(key in patch)) continue
    if (patch[key] === true) next[key] = true
    else delete next[key]
  }
  if ('terminalBoldBright' in patch) {
    if (patch.terminalBoldBright === false) next.terminalBoldBright = false
    else delete next.terminalBoldBright
  }
  if ('terminalCursorBlink' in patch) {
    if (patch.terminalCursorBlink === false) next.terminalCursorBlink = false
    else delete next.terminalCursorBlink
  }
  if ('defaultVendor' in patch) {
    if (isVendorId(patch.defaultVendor) && patch.defaultVendor !== 'claude') next.defaultVendor = patch.defaultVendor
    else delete next.defaultVendor
  }
  if ('defaultSessionView' in patch) {
    if (patch.defaultSessionView === 'terminal') next.defaultSessionView = 'terminal'
    else delete next.defaultSessionView
  }
  if ('updateFolder' in patch) {
    const folder = cleanFolder(patch.updateFolder)
    if (folder) next.updateFolder = folder
    else delete next.updateFolder
  }
  if ('installUpdatesOnQuit' in patch) {
    if (patch.installUpdatesOnQuit === false) next.installUpdatesOnQuit = false
    else delete next.installUpdatesOnQuit
  }
  if ('updateMode' in patch) {
    if (patch.updateMode === 'notify' || patch.updateMode === 'off') next.updateMode = patch.updateMode
    else delete next.updateMode
  }
  if ('updateChannel' in patch) {
    if (patch.updateChannel === 'latest') next.updateChannel = 'latest'
    else delete next.updateChannel
  }
  if ('compactIdleClaude' in patch) {
    if (patch.compactIdleClaude === false) next.compactIdleClaude = false
    else delete next.compactIdleClaude
  }
  if ('continueLimitedChats' in patch) {
    if (patch.continueLimitedChats === true) next.continueLimitedChats = true
    else delete next.continueLimitedChats
  }
  if ('continueAfterRestart' in patch) {
    if (patch.continueAfterRestart === false) next.continueAfterRestart = false
    else delete next.continueAfterRestart
  }
  if ('claudePromptSuggestions' in patch) {
    if (patch.claudePromptSuggestions === false) next.claudePromptSuggestions = false
    else delete next.claudePromptSuggestions
  }
  if ('followUps' in patch) {
    if (patch.followUps === 'agent' || patch.followUps === 'queue' || patch.followUps === 'steer') next.followUps = patch.followUps
    else delete next.followUps
  }
  if ('lowerAgentPriority' in patch) {
    if (patch.lowerAgentPriority === false) next.lowerAgentPriority = false
    else delete next.lowerAgentPriority
  }
  if ('keepProcessorsFree' in patch) {
    if (patch.keepProcessorsFree === true) next.keepProcessorsFree = true
    else delete next.keepProcessorsFree
  }
  if ('keepAwake' in patch) {
    if (isKeepAwakeMode(patch.keepAwake) && patch.keepAwake !== DEFAULT_KEEP_AWAKE) next.keepAwake = patch.keepAwake
    else delete next.keepAwake
  }
  for (const key of ['notifyFinished', 'notifyNeedsYou'] as const) {
    if (!(key in patch)) continue
    const choice = patch[key]
    if (choice === false || choice === 'sound') next[key] = choice
    else delete next[key]
  }
  if ('notificationSound' in patch) {
    if (isNotificationSound(patch.notificationSound)) next.notificationSound = patch.notificationSound
    else delete next.notificationSound
  }
  if ('notificationVolume' in patch) {
    const volume = cleanNotificationVolume(patch.notificationVolume)
    if (volume === undefined) delete next.notificationVolume
    else next.notificationVolume = volume
  }
  if ('terminalClipboardWrites' in patch) {
    if (patch.terminalClipboardWrites === false) next.terminalClipboardWrites = false
    else delete next.terminalClipboardWrites
  }
  if ('shortcutKeys' in patch) {
    const shortcutKeys = validShortcutKeyChoices(patch.shortcutKeys)
    if (shortcutKeys) next.shortcutKeys = shortcutKeys
    else delete next.shortcutKeys
  }
  if ('customAgents' in patch) {
    const customAgents = validCustomAgents(patch.customAgents)
    if (customAgents) next.customAgents = customAgents
    else delete next.customAgents
  }
  if ('archiveFinishedPullRequests' in patch) {
    if (patch.archiveFinishedPullRequests === true) next.archiveFinishedPullRequests = true
    else delete next.archiveFinishedPullRequests
  }
  if ('hideDetachedWorktrees' in patch) {
    if (patch.hideDetachedWorktrees === true) next.hideDetachedWorktrees = true
    else delete next.hideDetachedWorktrees
  }
  if ('hideBotsSection' in patch) {
    if (patch.hideBotsSection === true) next.hideBotsSection = true
    else delete next.hideBotsSection
  }
  if ('workbenchSort' in patch) {
    if (patch.workbenchSort === 'recent' || patch.workbenchSort === 'name') next.workbenchSort = patch.workbenchSort
    else delete next.workbenchSort
  }
  if ('sendWithModifierEnter' in patch) {
    if (patch.sendWithModifierEnter === true) next.sendWithModifierEnter = true
    else delete next.sendWithModifierEnter
  }
  if ('terminalYenBackslash' in patch) {
    if (patch.terminalYenBackslash === true) next.terminalYenBackslash = true
    else delete next.terminalYenBackslash
  }
  for (const key of ['browserLinksInApp', 'cleanBrowserUserAgent'] as const) {
    if (!(key in patch)) continue
    if (patch[key] === true) next[key] = true
    else delete next[key]
  }
  if ('browserIdleHours' in patch) {
    const hours = browserIdleHours(patch.browserIdleHours)
    if (hours === undefined) delete next.browserIdleHours
    else next.browserIdleHours = hours
  }
  if ('browserDefaultZoom' in patch) {
    const zoom = browserDefaultZoom(patch.browserDefaultZoom)
    if (zoom === undefined) delete next.browserDefaultZoom
    else next.browserDefaultZoom = zoom
  }
  if ('browserProfiles' in patch || 'browserProfile' in patch) {
    const profiles = 'browserProfiles' in patch ? validBrowserProfiles(patch.browserProfiles) : next.browserProfiles
    if (profiles) next.browserProfiles = profiles
    else delete next.browserProfiles
    const chosen = 'browserProfile' in patch ? patch.browserProfile : next.browserProfile
    if (profiles && typeof chosen === 'string' && profiles.some((p) => p.id === chosen)) next.browserProfile = chosen
    else delete next.browserProfile
  }
  if ('terminalUrlClick' in patch) {
    if (patch.terminalUrlClick === 'open' || patch.terminalUrlClick === 'modifier') next.terminalUrlClick = patch.terminalUrlClick
    else delete next.terminalUrlClick
  }
  if ('mobile' in patch) {
    if (patch.mobile === true) next.mobile = true
    else delete next.mobile
  }
  if ('mobileRelay' in patch) {
    if (patch.mobileRelay === true) next.mobileRelay = true
    else delete next.mobileRelay
  }
  return { ...state, settings: next }
}

/** Sets (or with empty options, clears) an agent's defaults for new sessions. */
export function setNewSessionDefaults(state: AppState, vendor: VendorId, options: LaunchOptions): AppState {
  if (!hasLaunchOptions(vendor)) return state
  const defaults = { ...state.settings?.newSessionDefaults }
  const clean = cleanLaunchOptions(options)
  if (clean) defaults[vendor] = clean
  else delete defaults[vendor]
  return { ...state, settings: { ...state.settings, newSessionDefaults: defaults } }
}

const RECENT_MODELS_MAX = 5

/** Remembers a model the user picked, without changing how it is applied to the session. */
export function rememberModel(state: AppState, vendor: VendorId, model: string): AppState {
  if (!hasLaunchOptions(vendor) || !isValidOptionValue(model)) return state
  const recentModels = state.settings?.recentModels
  const previous = recentModels?.[vendor] ?? []
  if (previous[0] === model) return state
  const next = [model, ...previous.filter((id) => id !== model)].slice(0, RECENT_MODELS_MAX)
  return { ...state, settings: { ...state.settings, recentModels: { ...recentModels, [vendor]: next } } }
}

// --- The command each vendor starts with -----------------------------------

/**
 * A command the user typed for a vendor. It runs in their own shell, as if
 * typed in a terminal, so it is only trimmed; line breaks are refused because
 * they would start a second command.
 */
export function cleanCommand(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || /[\r\n]/.test(trimmed)) return undefined
  return trimmed
}

/**
 * The full path of a Windows program, and nothing after it, put in quotes when it has spaces (as the
 * folder of a person named with two words has): without them the command would end at the first.
 */
function quotedProgram(command: string | undefined): string | undefined {
  return command && /^[a-z]:\\[^"$`]*\.(?:exe|cmd|bat)$/i.test(command) && /\s/.test(command) && !/\.(?:exe|cmd|bat)\s/i.test(command) ? `"${command}"` : command
}

/** The command a vendor's sessions start with: the user's own, or the default. */
export function vendorCommand(settings: AppSettings | undefined, vendor: VendorId): string {
  if (vendor === 'shell') return ''
  return cleanCommand(settings?.commands?.[vendor]) ?? vendorById(vendor).command
}

/**
 * Splits a command line into words: spaces separate them, and double or single quotes keep
 * spaces in one word. Backslashes are kept as they are, for Windows paths.
 */
export function splitCommandLine(line: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: '"' | "'" | null = null
  let started = false
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (started) words.push(word)
      word = ''
      started = false
    } else {
      word += ch
      started = true
    }
  }
  if (started) words.push(word)
  return words
}

/** The shell a Shell session starts and its arguments, from the settings; undefined for the default one. */
export function shellLaunch(settings: AppSettings | undefined): { file: string; args: string[] } | undefined {
  const [file, ...args] = splitCommandLine(settings?.shell ?? '')
  return file ? { file, args } : undefined
}

export const WINDOWS_SHELL_PRESETS = [
  { id: 'powershell', command: 'powershell.exe -NoLogo', label: 'Windows PowerShell' },
  { id: 'cmd', command: 'cmd.exe', label: 'Command Prompt' },
  { id: 'wsl', command: 'wsl.exe', label: 'WSL' },
  // Its program is replaced by the full path of the Git Bash found on this computer (see windowsShellCommand): a bare bash.exe on PATH is often WSL's launcher.
  { id: 'git-bash', command: 'bash.exe --login -i', label: 'Git Bash' },
] as const

export type WindowsShellPreset = (typeof WINDOWS_SHELL_PRESETS)[number]['id']

export function windowsShellPreset(id: unknown): (typeof WINDOWS_SHELL_PRESETS)[number] | undefined {
  return WINDOWS_SHELL_PRESETS.find((preset) => preset.id === id)
}

/** Where new worktrees go, and what their branches start with: as set, else the defaults. */
export function worktreeOptions(settings: AppSettings | undefined): { folder?: string; branchPrefix: string } {
  const folder = cleanFolder(settings?.worktreeFolder)
  return { ...(folder ? { folder } : {}), branchPrefix: cleanBranchPrefix(settings?.branchPrefix) ?? DEFAULT_BRANCH_PREFIX }
}

/** Sets where new worktrees go; empty puts them back in the repository. */
export function setWorktreeFolder(state: AppState, folder: string): AppState {
  const settings: AppSettings = { ...state.settings }
  const clean = cleanFolder(folder)
  if (clean) settings.worktreeFolder = clean
  else delete settings.worktreeFolder
  return { ...state, settings }
}

/** Sets what new worktrees' branches start with; one git would not take is not kept. */
export function setBranchPrefix(state: AppState, prefix: string): AppState {
  const settings: AppSettings = { ...state.settings }
  const clean = cleanBranchPrefix(prefix)
  if (clean !== undefined && clean !== DEFAULT_BRANCH_PREFIX) settings.branchPrefix = clean
  else delete settings.branchPrefix
  return { ...state, settings }
}

/** Sets (or with an empty value, resets) the shell Shell sessions start. */
export function setShellCommand(state: AppState, command: string): AppState {
  const settings: AppSettings = { ...state.settings }
  const clean = cleanCommand(command)
  if (clean) settings.shell = clean
  else delete settings.shell
  return { ...state, settings }
}

/**
 * `NAME=value` lines, one variable each, as written in settings: blank lines and `#` comments
 * are skipped, and so are lines that are not a usable name and a value (see envText.ts for what is said of those).
 */
export function parseEnvLines(text: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof text !== 'string') return out
  for (const raw of text.split(/\r?\n/).slice(0, ENV_LINES_MAX)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const at = line.indexOf('=')
    const name = at > 0 ? line.slice(0, at).trim() : ''
    const value = at > 0 ? line.slice(at + 1).trim() : ''
    if (ENV_NAME.test(name) && !ENV_OWN_NAME.test(name) && value.length <= ENV_VALUE_MAX && !/\0/.test(value)) out[name] = value
  }
  return out
}

/** The environment variables a vendor's sessions start with, from settings, and those of the account chosen. */
export function vendorEnv(settings: AppSettings | undefined, vendor: VendorId, account?: VendorAccount): Record<string, string> {
  return vendor === 'shell' ? {} : { ...parseEnvLines(settings?.agentEnv?.[vendor]), ...accountEnv(vendor, account?.folder) }
}

/**
 * The command and the variables a session's agent starts with. On another machine they are that
 * machine's own: the command set here may be a path of this computer, the account a folder of it,
 * and a variable may hold a key the person gave to this computer only.
 */
export function vendorStart(settings: AppSettings | undefined, session: Pick<Session, 'vendor' | 'cwd' | 'account'>): { command: string; env: Record<string, string> } {
  const { vendor, cwd, account } = session
  return isHere(cwd) ? { command: vendorCommand(settings, vendor), env: vendorEnv(settings, vendor, account) } : { command: vendorCommand(undefined, vendor), env: {} }
}

/** Whether an agent is in the new session list (see AppSettings.hiddenAgents). */
export function agentShown(settings: AppSettings | undefined, vendor: VendorId): boolean {
  return vendor === 'shell' || !settings?.hiddenAgents?.includes(vendor)
}

/** Puts an agent in the new session list, or leaves it out. A shell is always in it. */
export function setAgentShown(state: AppState, vendor: VendorId, shown: boolean): AppState {
  if (vendor === 'shell' || agentShown(state.settings, vendor) === shown) return state
  const hidden = (state.settings?.hiddenAgents ?? []).filter((v) => v !== vendor)
  if (!shown) hidden.push(vendor)
  const settings: AppSettings = { ...state.settings, hiddenAgents: hidden }
  if (!hidden.length) delete settings.hiddenAgents
  return { ...state, settings }
}

/** Sets (or with nothing usable, resets) the environment variables for a vendor, kept as written. */
export function setVendorEnv(state: AppState, vendor: VendorId, text: string): AppState {
  if (vendor === 'shell') return state
  const agentEnv = { ...state.settings?.agentEnv }
  const clean = cleanEnvText(text)
  if (clean && Object.keys(parseEnvLines(clean)).length) agentEnv[vendor] = clean
  else delete agentEnv[vendor]
  const settings: AppSettings = { ...state.settings, agentEnv }
  if (!Object.keys(agentEnv).length) delete settings.agentEnv
  return { ...state, settings }
}

/** Sets (or with an empty value, resets) the command for a vendor. */
export function setVendorCommand(state: AppState, vendor: VendorId, command: string): AppState {
  if (vendor === 'shell') return state
  const commands = { ...state.settings?.commands }
  const clean = quotedProgram(cleanCommand(command))
  if (clean && clean !== vendorById(vendor).command) commands[vendor] = clean
  else delete commands[vendor]
  return { ...state, settings: { ...state.settings, commands } }
}

// --- Loading -----------------------------------------------------------------

/**
 * Every key of AppSettings. parseSettings keeps the others as they were (a newer version's, for
 * going back to it): one it knows and drops, for a value it cannot use, must be named here.
 */
const SETTINGS_KEYS = [
  'accentColor',
  'accounts',
  'agentEnv',
  'agentStatusHooks',
  'allowSkippingPermissions',
  'appFontFamily',
  'archiveFinishedPullRequests',
  'branchPrefix',
  'browserDefaultZoom',
  'browserIdleHours',
  'browserLinksInApp',
  'browserProfile',
  'browserProfiles',
  'chatTextSize',
  'chatWidth',
  'claudePromptSuggestions',
  'cleanBrowserUserAgent',
  'commands',
  'compactIdleClaude',
  'continueAfterRestart',
  'continueLimitedChats',
  'conversationMachines',
  'customAgents',
  'defaultSessionView',
  'defaultVendor',
  'diffColors',
  'editorFinalNewline',
  'editorFontFamily',
  'editorFormatOnSave',
  'editorMinimap',
  'editorWordWrap',
  'followUps',
  'hiddenAgents',
  'hideBotsSection',
  'hideDetachedWorktrees',
  'installUpdatesOnQuit',
  'interfaceDensity',
  'keepAwake',
  'keepProcessorsFree',
  'language',
  'lastAccounts',
  'lowerAgentPriority',
  'mobile',
  'mobileRelay',
  'newSessionDefaults',
  'notificationSound',
  'notificationVolume',
  'notifyFinished',
  'notifyNeedsYou',
  'otherComputers',
  'quickCommands',
  'recentModels',
  'rememberedAccounts',
  'rememberedPermissions',
  'rememberedWorktrees',
  'repositoryPreferences',
  'sendWithModifierEnter',
  'sessionViews',
  'shell',
  'shortcutKeys',
  'terminalBoldBright',
  'terminalClipboardWrites',
  'terminalColorTheme',
  'terminalCursor',
  'terminalCursorBlink',
  'terminalFontFamily',
  'terminalFontSize',
  'terminalLineHeight',
  'terminalPadding',
  'terminalPalettes',
  'terminalScrollback',
  'terminalUrlClick',
  'terminalYenBackslash',
  'theme',
  'trustedFolders',
  'trustedPlaces',
  'updateChannel',
  'updateFolder',
  'updateMode',
  'workbenchSort',
  'worktreeArchives',
  'worktreeFolder',
  'worktreeSetups',
] as const satisfies readonly (keyof AppSettings)[]
// Fails to compile when a key of AppSettings is not in SETTINGS_KEYS.
const everySettingsKey: Exclude<keyof AppSettings, (typeof SETTINGS_KEYS)[number]> extends never ? true : never = true
void everySettingsKey
const KNOWN_SETTINGS: ReadonlySet<string> = new Set(SETTINGS_KEYS)

/** Reads settings saved on disk, keeping only what is usable. */
export function parseSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const settings: AppSettings = { commands: {} }

  if (r.theme === 'light' || r.theme === 'dark') settings.theme = r.theme
  const accent = cleanAccentColor(r.accentColor)
  if (accent) settings.accentColor = accent
  if (r.diffColors === 'blue-orange') settings.diffColors = 'blue-orange'
  if (r.interfaceDensity === 'compact') settings.interfaceDensity = 'compact'
  if (r.language === 'en' || r.language === 'ja') settings.language = r.language
  const size = cleanFontSize(r.terminalFontSize)
  if (size !== undefined && size !== TERMINAL_FONT_SIZE.default) settings.terminalFontSize = size
  if (r.chatTextSize === 'large') settings.chatTextSize = 'large'
  if (r.chatWidth === 'wide' || r.chatWidth === 'full') settings.chatWidth = r.chatWidth
  if (Array.isArray(r.hiddenAgents)) {
    const hidden = [...new Set(r.hiddenAgents.filter((v): v is VendorId => isVendorId(v) && v !== 'shell'))]
    if (hidden.length) settings.hiddenAgents = hidden
  }
  const family = cleanFontFamily(r.terminalFontFamily)
  const terminalPalettes = parseTerminalPalettes(r.terminalPalettes)
  if (terminalPalettes) settings.terminalPalettes = terminalPalettes
  const palette = cleanTerminalColorTheme(r.terminalColorTheme, terminalPalettes)
  if (palette) settings.terminalColorTheme = palette
  if (family && family !== TERMINAL_FONT_FAMILY_DEFAULT) settings.terminalFontFamily = family
  for (const key of ['appFontFamily', 'editorFontFamily'] as const) {
    const custom = cleanFontFamily(r[key])
    if (custom) settings[key] = custom
  }
  const height = cleanLineHeight(r.terminalLineHeight)
  if (height !== undefined && height !== TERMINAL_LINE_HEIGHT.default) settings.terminalLineHeight = height
  const padding = cleanTerminalPadding(r.terminalPadding)
  if (padding !== undefined && padding !== TERMINAL_PADDING.default) settings.terminalPadding = padding
  if (r.terminalCursor === 'bar' || r.terminalCursor === 'underline') settings.terminalCursor = r.terminalCursor
  if (r.terminalCursorBlink === false) settings.terminalCursorBlink = false
  if (r.terminalBoldBright === false) settings.terminalBoldBright = false
  if (r.editorWordWrap === false) settings.editorWordWrap = false
  if (r.editorMinimap === true) settings.editorMinimap = true
  if (r.editorFinalNewline === true) settings.editorFinalNewline = true
  if (r.editorFormatOnSave === true) settings.editorFormatOnSave = true
  if (r.allowSkippingPermissions === false) settings.allowSkippingPermissions = false
  if (r.agentStatusHooks === false) settings.agentStatusHooks = false
  if (isScrollbackChoice(r.terminalScrollback) && r.terminalScrollback !== DEFAULT_TERMINAL_SCROLLBACK) settings.terminalScrollback = r.terminalScrollback
  if (isVendorId(r.defaultVendor) && r.defaultVendor !== 'claude') settings.defaultVendor = r.defaultVendor
  if (r.defaultSessionView === 'terminal') settings.defaultSessionView = 'terminal'
  if (r.sessionViews && typeof r.sessionViews === 'object') {
    const views = Object.entries(r.sessionViews).filter(([vendor, view]) => isVendorId(vendor) && (view === 'chat' || view === 'terminal'))
    if (views.length) settings.sessionViews = Object.fromEntries(views)
  }
  const folder = cleanFolder(r.updateFolder)
  if (folder) settings.updateFolder = folder
  if (r.installUpdatesOnQuit === false) settings.installUpdatesOnQuit = false
  if (r.updateChannel === 'latest') settings.updateChannel = 'latest'
  if (r.updateMode === 'notify' || r.updateMode === 'off') settings.updateMode = r.updateMode
  if (r.compactIdleClaude === false) settings.compactIdleClaude = false
  if (r.continueLimitedChats === true) settings.continueLimitedChats = true
  if (r.continueAfterRestart === false) settings.continueAfterRestart = false
  if (r.claudePromptSuggestions === false) settings.claudePromptSuggestions = false
  if (r.followUps === 'agent' || r.followUps === 'queue' || r.followUps === 'steer') settings.followUps = r.followUps
  if (r.lowerAgentPriority === false) settings.lowerAgentPriority = false
  if (r.keepProcessorsFree === true) settings.keepProcessorsFree = true
  const shell = cleanCommand(r.shell)
  if (shell) settings.shell = shell
  const worktreeFolder = cleanFolder(r.worktreeFolder)
  if (worktreeFolder) settings.worktreeFolder = worktreeFolder
  if (Array.isArray(r.trustedFolders)) {
    const trusted = [...new Set(r.trustedFolders.map(cleanFolder).filter((f): f is string => !!f))].slice(0, 500)
    if (trusted.length > 0) settings.trustedFolders = trusted
    const places = r.trustedPlaces && typeof r.trustedPlaces === 'object' ? (r.trustedPlaces as Record<string, unknown>) : {}
    const led = trusted.flatMap((folder) => {
      const place = Object.hasOwn(places, folder) ? cleanFolder(places[folder]) : undefined
      return place ? [[folder, place] as const] : []
    })
    if (led.length > 0) settings.trustedPlaces = Object.fromEntries(led)
  }
  if (Array.isArray(r.conversationMachines)) {
    const machines = [...new Set(r.conversationMachines.filter((m): m is string => typeof m === 'string' && /^(?:ssh|wsl):[^\0\r\n]{1,255}$/.test(m)))].slice(0, 100)
    if (machines.length > 0) settings.conversationMachines = machines
  }
  const branchPrefix = cleanBranchPrefix(r.branchPrefix)
  if (branchPrefix !== undefined && branchPrefix !== DEFAULT_BRANCH_PREFIX) settings.branchPrefix = branchPrefix
  const worktreeSetups = parseWorktreeSetups(r.worktreeSetups)
  if (worktreeSetups) settings.worktreeSetups = worktreeSetups
  const worktreeArchives = parseWorktreeArchives(r.worktreeArchives)
  if (worktreeArchives) settings.worktreeArchives = worktreeArchives
  const quickCommands = parseQuickCommands(r.quickCommands)
  if (quickCommands) settings.quickCommands = quickCommands
  const repositoryPreferences = parseRepositoryPreferences(r.repositoryPreferences)
  if (repositoryPreferences) settings.repositoryPreferences = repositoryPreferences
  if (isKeepAwakeMode(r.keepAwake) && r.keepAwake !== DEFAULT_KEEP_AWAKE) settings.keepAwake = r.keepAwake
  if (r.notifyFinished === false || r.notifyFinished === 'sound') settings.notifyFinished = r.notifyFinished
  if (isNotificationSound(r.notificationSound)) settings.notificationSound = r.notificationSound
  const notificationVolume = cleanNotificationVolume(r.notificationVolume)
  if (notificationVolume !== undefined) settings.notificationVolume = notificationVolume
  if (r.terminalClipboardWrites === false) settings.terminalClipboardWrites = false
  if (r.terminalYenBackslash === true) settings.terminalYenBackslash = true
  if (r.sendWithModifierEnter === true) settings.sendWithModifierEnter = true
  if (r.workbenchSort === 'recent' || r.workbenchSort === 'name') settings.workbenchSort = r.workbenchSort
  if (r.archiveFinishedPullRequests === true) settings.archiveFinishedPullRequests = true
  if (r.hideDetachedWorktrees === true) settings.hideDetachedWorktrees = true
  if (r.hideBotsSection === true) settings.hideBotsSection = true
  const shortcutKeys = validShortcutKeyChoices(r.shortcutKeys)
  if (shortcutKeys) settings.shortcutKeys = shortcutKeys
  const customAgents = validCustomAgents(r.customAgents)
  if (customAgents) settings.customAgents = customAgents
  if (r.browserLinksInApp === true) settings.browserLinksInApp = true
  if (r.terminalUrlClick === 'open' || r.terminalUrlClick === 'modifier') settings.terminalUrlClick = r.terminalUrlClick
  if (r.cleanBrowserUserAgent === true) settings.cleanBrowserUserAgent = true
  const hours = browserIdleHours(r.browserIdleHours)
  if (hours !== undefined) settings.browserIdleHours = hours
  const zoom = browserDefaultZoom(r.browserDefaultZoom)
  if (zoom !== undefined) settings.browserDefaultZoom = zoom
  const browserProfiles = validBrowserProfiles(r.browserProfiles)
  if (browserProfiles) {
    settings.browserProfiles = browserProfiles
    if (typeof r.browserProfile === 'string' && browserProfiles.some((p) => p.id === r.browserProfile)) settings.browserProfile = r.browserProfile
  }
  const otherComputers = validOtherComputers(r.otherComputers)
  if (otherComputers) settings.otherComputers = otherComputers
  if (r.notifyNeedsYou === false || r.notifyNeedsYou === 'sound') settings.notifyNeedsYou = r.notifyNeedsYou
  if (r.mobile === true) settings.mobile = true
  if (r.mobileRelay === true) settings.mobileRelay = true

  if (r.newSessionDefaults && typeof r.newSessionDefaults === 'object') {
    const defaults: Partial<Record<VendorId, LaunchOptions>> = {}
    for (const [vendor, value] of Object.entries(r.newSessionDefaults as Record<string, unknown>)) {
      const clean = cleanLaunchOptions(value)
      if (clean && isVendorId(vendor) && hasLaunchOptions(vendor)) defaults[vendor] = clean
    }
    if (Object.keys(defaults).length) settings.newSessionDefaults = defaults
  }

  if (r.rememberedPermissions && typeof r.rememberedPermissions === 'object') {
    const byFolder: Record<string, Partial<Record<VendorId, string>>> = {}
    for (const [folder, value] of Object.entries(r.rememberedPermissions as Record<string, unknown>).slice(-REMEMBERED_FOLDERS_MAX)) {
      if (!value || typeof value !== 'object') continue
      const entry: Partial<Record<VendorId, string>> = {}
      for (const [vendor, permission] of Object.entries(value as Record<string, unknown>)) {
        if (isVendorId(vendor) && hasLaunchOptions(vendor) && typeof permission === 'string' && (permission === AGENT_OWN_PERMISSION || permissionChoices(vendor).some((c) => c.id === permission))) entry[vendor] = permission
      }
      if (Object.keys(entry).length) byFolder[folder] = entry
    }
    if (Object.keys(byFolder).length) settings.rememberedPermissions = byFolder
  }

  if (Array.isArray(r.rememberedWorktrees)) {
    const folders = [...new Set((r.rememberedWorktrees as unknown[]).filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length < 4096))].slice(-REMEMBERED_FOLDERS_MAX)
    if (folders.length) settings.rememberedWorktrees = folders
  }

  if (r.recentModels && typeof r.recentModels === 'object') {
    const byVendor: Partial<Record<VendorId, string[]>> = {}
    for (const [vendor, value] of Object.entries(r.recentModels)) {
      if (!isVendorId(vendor) || !hasLaunchOptions(vendor) || !Array.isArray(value)) continue
      const models = [...new Set(value.filter(isValidOptionValue))].slice(0, RECENT_MODELS_MAX)
      if (models.length) byVendor[vendor] = models
    }
    if (Object.keys(byVendor).length) settings.recentModels = byVendor
  }

  if (r.agentEnv && typeof r.agentEnv === 'object') {
    const agentEnv: Partial<Record<VendorId, string>> = {}
    for (const [vendor, value] of Object.entries(r.agentEnv as Record<string, unknown>)) {
      if (typeof value === 'string' && isVendorId(vendor) && vendor !== 'shell' && Object.keys(parseEnvLines(value)).length) agentEnv[vendor] = value.slice(0, 8192)
    }
    if (Object.keys(agentEnv).length) settings.agentEnv = agentEnv
  }

  if (r.accounts && typeof r.accounts === 'object') {
    const accounts: AppSettings['accounts'] = {}
    for (const [vendor, value] of Object.entries(r.accounts as Record<string, unknown>)) {
      const list = cleanAccounts(value)
      if (hasAccounts(vendor as VendorId) && list.length) accounts[vendor as AccountVendor] = list
    }
    if (Object.keys(accounts).length) settings.accounts = accounts
  }
  if (r.lastAccounts && typeof r.lastAccounts === 'object') {
    const last: AppSettings['lastAccounts'] = {}
    for (const [vendor, value] of Object.entries(r.lastAccounts as Record<string, unknown>)) {
      const folder = cleanFolder(value)
      if (hasAccounts(vendor as VendorId) && folder) last[vendor as AccountVendor] = folder
    }
    if (Object.keys(last).length) settings.lastAccounts = last
  }
  if (r.rememberedAccounts && typeof r.rememberedAccounts === 'object') {
    const byFolder: NonNullable<AppSettings['rememberedAccounts']> = {}
    for (const [key, value] of Object.entries(r.rememberedAccounts as Record<string, unknown>).slice(-REMEMBERED_FOLDERS_MAX)) {
      if (!value || typeof value !== 'object') continue
      const entry: Partial<Record<AccountVendor, string>> = {}
      for (const [vendor, account] of Object.entries(value as Record<string, unknown>)) {
        const folder = account === '' ? '' : cleanFolder(account)
        if (hasAccounts(vendor as VendorId) && folder !== undefined) entry[vendor as AccountVendor] = folder
      }
      if (Object.keys(entry).length) byFolder[key] = entry
    }
    if (Object.keys(byFolder).length) settings.rememberedAccounts = byFolder
  }

  if (r.commands && typeof r.commands === 'object') {
    for (const [vendor, value] of Object.entries(r.commands as Record<string, unknown>)) {
      const clean = cleanCommand(value)
      if (clean && isVendorId(vendor) && vendor !== 'shell') settings.commands![vendor] = clean
    }
  }
  // What a newer version saved that this one does not know is kept, for going back to it.
  return { ...unknownKeys(r, KNOWN_SETTINGS), ...settings }
}

/** A folder path in one form, to compare paths written with either slash and any drive-letter case. */
function trustKey(folder: string): string {
  const path = folder.split('\\').join('/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(path) ? path.toLowerCase() : path
}

function insideTrusted(folder: string, trusted: string): boolean {
  // A folder trusted on one machine says nothing of the same path on another.
  const machine = machineKey(folder)
  if (machine === null || machine !== machineKey(trusted)) return false
  const f = trustKey(folder)
  const t = trustKey(trusted)
  return !!t && (f === t || f.startsWith(`${t}/`))
}

/** Agents whose folder Oyakata asks about before a terminal starts, as before a chat. */
const TRUST_ASKED_HERE: readonly VendorId[] = ['qwen', 'opencode', 'kilo', 'goose', 'crush', 'aider', 'junie', 'auggie', 'amp', 'minimax']
/** One the user added is asked about too: whether it asks by itself is not known. */
export const asksTrustForTerminal = (vendor: VendorId): boolean => TRUST_ASKED_HERE.includes(vendor) || isCustomAgentId(vendor)

/** Whether the user trusted this folder, or a folder it is in, here. */
export function folderTrustedHere(settings: AppSettings | undefined, folder: string): boolean {
  return (settings?.trustedFolders ?? []).some((trusted) => insideTrusted(folder, trusted))
}

/** The folders trusted here that hold `folder`, as they are written. */
export function trustedAround(settings: AppSettings | undefined, folder: string): string[] {
  return (settings?.trustedFolders ?? []).filter((trusted) => insideTrusted(folder, trusted))
}

/** Whether one of them is no link as far as is known (see trustedPlaces): for what need not be asked, as a start looks for itself. */
export function trustedWithoutLook(settings: AppSettings | undefined, folder: string): boolean {
  return trustedAround(settings, folder).some((trusted) => {
    const place = settings?.trustedPlaces?.[trusted]
    return !place || trustKey(place) === trustKey(trusted)
  })
}

/**
 * Whether Claude Code's own record (its `.claude.json`, read as text) says the user trusted this
 * folder or a folder it is in. Only read, never written.
 */
export function claudeTrustsFolder(claudeJson: string | undefined, folder: string): boolean {
  if (!claudeJson) return false
  try {
    const projects = (JSON.parse(claudeJson) as { projects?: Record<string, { hasTrustDialogAccepted?: unknown }> }).projects
    if (!projects || typeof projects !== 'object') return false
    return Object.entries(projects).some(([path, entry]) => entry?.hasTrustDialogAccepted === true && insideTrusted(folder, path))
  } catch {
    return false
  }
}

/**
 * Whether Codex's own record (its `config.toml`, read as text) says something of one of these
 * folders, trusted or not. Only the folders themselves count, not those they are in, as Codex
 * looks up the folder it works in and the root of its repository. Only read, never written.
 * `only`: just those it says this of.
 */
export function codexKnowsFolder(configToml: string | undefined, folders: readonly string[], only?: 'trusted' | 'untrusted'): boolean {
  if (!configToml) return false
  const key = (path: string) => trustKey(path.replace(/^\\\\\?\\/, ''))
  const asked = new Set(folders.map(key))
  let project: string | undefined
  for (const line of configToml.split(/\r?\n/)) {
    const table = /^\s*\[/.test(line)
    if (table) {
      const named = /^\s*\[\s*projects\s*\.\s*(?:'([^']*)'|("(?:[^"\\]|\\.)*"))\s*\]\s*(?:#.*)?$/.exec(line)
      project = named?.[1]
      if (named?.[2]) {
        try {
          project = JSON.parse(named[2]) as string
        } catch {
          project = undefined
        }
      }
    } else if (project !== undefined && asked.has(key(project))) {
      const level = /^\s*trust_level\s*=\s*["'](trusted|untrusted)["']/.exec(line)?.[1]
      if (level && (!only || level === only)) return true
    }
  }
  return false
}

/** What a chat's start answers when the folder is not trusted yet (the page asks the user). */
export const FOLDER_NOT_TRUSTED = 'The folder is not trusted yet'

/**
 * What a start on another machine answers when the command of an agent added in the settings has an
 * API key in it: the command is all that is sent there of what the person wrote for this computer.
 */
export const KEY_IN_COMMAND = 'The command of this agent has an API key in it, which Oyakata does not send to another machine. Take it out in Settings → Agents, and set the key on that machine.'

/**
 * What a Claude Code start answers when its command (its flags, or a `--settings` it names) would
 * start it in Bypass permissions while Settings forbid that (see claudeWordsSkipPermissions).
 */
export const SKIPPING_NOT_ALLOWED = 'Claude Code’s command starts it in Bypass permissions, which Settings do not allow. Check the command for Claude Code in Settings → Agents.'

/**
 * Marks a folder as trusted for chats here. `place`: where it really is, which is trusted too when a
 * link leads there, as what works in it may name it either way. Not known, what was kept of it stays.
 */
export function trustFolder(state: AppState, folder: string, place?: string | null): AppState {
  const clean = cleanFolder(folder)
  if (!clean) return state
  const real = cleanFolder(place)
  const known = state.settings?.trustedFolders ?? []
  const led = real && trustKey(real) !== trustKey(clean) ? real : undefined
  // One in a folder trusted already needs no entry of its own, unless a link leads to it.
  if (real ? !led && !known.includes(clean) && trustedWithoutLook(state.settings, clean) : folderTrustedHere(state.settings, clean)) return state
  const { [clean]: before, ...others } = state.settings?.trustedPlaces ?? {}
  const trustedFolders = [...new Set([...known, clean, ...(led && !folderTrustedHere(state.settings, led) ? [led] : [])])]
  if (before === real && trustedFolders.length === known.length) return state
  const places = real ? { ...others, [clean]: real } : others
  const { trustedPlaces: _, ...settings } = state.settings ?? { commands: {} }
  return { ...state, settings: { ...settings, trustedFolders, ...(Object.keys(places).length > 0 ? { trustedPlaces: places } : {}) } }
}

/** Conversations go to this machine: what goes with one is not told again. */
export function noteConversationSent(state: AppState, machine: string): AppState {
  const known = state.settings?.conversationMachines ?? []
  return known.includes(machine) ? state : { ...state, settings: { commands: {}, ...state.settings, conversationMachines: [...known, machine] } }
}

/** Keeps where a trusted folder really is, once. The place is not trusted for that. */
export function notePlaceOfTrusted(state: AppState, folder: string, place: string): AppState {
  const real = cleanFolder(place)
  if (!real || !state.settings?.trustedFolders?.includes(folder) || state.settings.trustedPlaces?.[folder]) return state
  return { ...state, settings: { ...state.settings, trustedPlaces: { ...state.settings.trustedPlaces, [folder]: real } } }
}

/** What was trusted on a machine (see machineKey in place.ts) no longer is: another one answers to its name. */
export function forgetTrustOn(before: AppState, machine: string): AppState {
  const sentTo = before.settings?.conversationMachines
  const { conversationMachines: _all, ...others } = before.settings ?? { commands: {} }
  const stillSent = sentTo?.filter((name) => name !== machine) ?? []
  const state = stillSent.length === (sentTo?.length ?? 0) ? before : { ...before, settings: stillSent.length ? { ...others, conversationMachines: stillSent } : others }
  const trusted = state.settings?.trustedFolders ?? []
  const left = trusted.filter((folder) => !isOnMachine(folder, machine))
  if (left.length === trusted.length) return state
  const { trustedFolders: _gone, ...settings } = state.settings!
  return { ...state, settings: left.length ? { ...settings, trustedFolders: left } : settings }
}

/**
 * The command a shell preset starts. Git Bash's program is the path found on this computer (null
 * when there is none), quoted for the command line; the other presets are as written.
 */
export function windowsShellCommand(preset: (typeof WINDOWS_SHELL_PRESETS)[number], gitBash: string | null): string {
  if (preset.id !== 'git-bash') return preset.command
  return gitBash ? preset.command.replace('bash.exe', `"${gitBash}"`) : preset.command
}

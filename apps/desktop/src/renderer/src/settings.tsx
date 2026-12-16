// The settings screen. It lists a few
// groups on the left and shows one at a time; every change is saved at once,
// so there is no Save button and nothing to hand-edit.

import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react'
import {
  defaultVendor,
  defaultSessionView,
  hasLaunchOptions,
  allowsSkippingPermissions,
  compactsIdleClaude,
  suggestsPrompts,
  followUpsOf,
  sendsWithModifierEnter,
  FOLLOW_UP_CHOICES,
  keysForPlatform,
  lowersAgentPriority,
  keepsProcessorsFree,
  installsUpdatesOnQuit,
  updateChannelOf,
  type UpdateChannel,
  archivesFinishedPullRequests,
  hidesDetachedWorktrees,
  notificationDelivery,
  newSessionDefaults,
  setNewSessionDefaults,
  setShellCommand,
  WINDOWS_SHELL_PRESETS,
  windowsShellCommand,
  setWorktreeFolder,
  setBranchPrefix,
  worktreeOptions,
  cleanBranchPrefix,
  DEFAULT_BRANCH_PREFIX,
  setVendorCommand,
  agentShown,
  setAgentShown,
  setVendorEnv,
  CHAT_TEXT_CHOICES,
  chatTextSize,
  terminalFontSize,
  terminalClipboardWrites,
  terminalScrollback,
  TERMINAL_SCROLLBACK_CHOICES,
  TERMINAL_FONT_SIZE,
  TERMINAL_FONT_FAMILY_DEFAULT,
  TERMINAL_LINE_HEIGHT,
  TERMINAL_PADDING,
  TERMINAL_CURSOR_CHOICES,
  TERMINAL_COLOR_THEMES,
  addTerminalPalette,
  removeTerminalPalette,
  readKeyValuePalette,
  readYamlPalette,
  terminalLook,
  THEME_CHOICES,
  cleanAccentColor,
  LANGUAGE_CHOICES,
  languageSetting,
  themeSetting,
  updateSettings,
  BROWSER_PROFILES_MAX,
  vendorById,
  vendorProgram,
  setupLine,
  folderName,
  projectFolder,
  projectKey,
  PROJECT_BADGES,
  repositoryPreference,
  setRepositoryPreference,
  projectPreference,
  cleanLaunchOptions,
  type RepositoryPreference,
  setWorktreeSetup,
  worktreeSetup,
  vendorCommand,
  VENDORS,
  allVendors,
  newCustomAgentId,
  validCustomAgents,
  type CustomAgent,
  type AppSettings,
  type AppState,
  type LaunchOptions,
  type SessionView,
  type TerminalColorTheme,
  type VendorId,
  ACCOUNTS_MAX,
  cleanAccount,
  cleanAccounts,
  hasAccounts,
  setVendorAccounts,
  sameAccountFolder,
  vendorAbilities,
  vendorAccounts,
  type AccountVendor,
  type VendorAccount,
} from '@oyakata/core'
import { LaunchOptionFields, SignInNote, useAgentCheck, useAgentUpdate } from './agents'
import { CopyTextButton } from './chatMarkdown'
import type { AppInfo, MemorySnapshot, ProjectTools, UpdateStatus } from '../../shared/api'
import { t } from './i18n'
import { McpServers } from './mcpServers'
import { KeepAwakeSetting } from './keepAwake'
import { PhoneGroup } from './mobileSettings'
import { BrowserSiteDataDialog } from './browserSiteData'
import * as terminals from './terminalPool'
import { setUsageVisible, USAGE_VENDORS, useHiddenUsageVendors } from './usageVisibility'

type Update = (fn: (s: AppState) => AppState) => void

const NOTIFICATION_EVENTS = [
  { key: 'notifyFinished', reason: 'finished', label: 'When an agent finishes' },
  { key: 'notifyNeedsYou', reason: 'needs-you', label: 'When an agent needs you' },
] as const

const GROUPS = [
  { id: 'general', label: 'General' },
  { id: 'new-sessions', label: 'New sessions' },
  { id: 'agents', label: 'Agents' },
  { id: 'phone', label: 'Phone' },
  { id: 'terminal', label: 'Terminal' },
] as const
type GroupId = (typeof GROUPS)[number]['id']

const AGENT_VENDORS = VENDORS.filter((v) => hasLaunchOptions(v.id))

const INSTALL_ON_QUIT = { name: 'When you quit', option: 'Install a downloaded update' }
type SettingNames = string | readonly [name: string, ...aliases: string[]]

const SETTING_NAMES: Record<GroupId, Record<string, SettingNames>> = {
  general: {
    theme: 'Theme',
    'accent-color': 'Accent color',
    'interface-density': ['Interface density', 'Compact spacing'],
    language: 'Language',
    'app-font': 'Interface font',
    'editor-font': 'Editor font',
    'editor-minimap': 'Editor minimap',
    'editor-final-newline': 'Insert final newline on save',
    'chat-text-size': 'Chat text size',
    'send-key': 'Send messages with',
    'browser-links': ['Open web links in', 'Built-in browser'],
    'terminal-url-click': 'Terminal URL clicks',
    'browser-user-agent': ['Browser user agent', 'Built-in browser'],
    'browser-profiles': ['Browser profiles', 'Built-in browser'],
    'browser-cookies': ['Clear browser cookies', 'Built-in browser'],
    'usage-visibility': ['Subscription usage', 'Status bar', ...USAGE_VENDORS.map((vendor) => vendorById(vendor).label)],
    notifications: 'Notifications',
    ...(window.oyakata.platform === 'win32' || window.oyakata.platform === 'darwin' ? { 'open-at-login': ['Open at login', 'Startup'] } : {}),
    'keep-awake': 'Keep computer awake',
    'agent-priority': ['Run agents at low priority', 'Priority'],
    ...(window.oyakata.platform === 'win32' ? { 'keep-processors-free': ['Keep processors free for using the computer', 'CPU'] } : {}),
    resources: ['Memory usage', 'Resources'],
    updates: 'Updates',
    'usage-data': ['Share usage counts', 'Privacy'],
    version: 'Version',
    'update-source': 'Update from',
    'update-channel': 'Update channel',
    'install-update': [INSTALL_ON_QUIT.name, INSTALL_ON_QUIT.option],
  },
  'new-sessions': {
    'default-agent': 'Agent',
    'session-view': 'Start sessions in',
    ...Object.fromEntries(AGENT_VENDORS.map((v) => [`defaults-${v.id}`, v.label])),
    worktrees: 'Worktrees',
    'worktree-location': 'Location',
    'branch-prefix': 'Branch prefix',
    'archive-finished-pull-requests': 'Archive when the pull request is finished',
    'hide-detached-worktrees': 'Hide detached worktrees',
    'repository-preferences': ['Repository preferences', 'Create worktrees from', 'Sidebar badge'],
    'worktree-setup': 'Setup command for new worktrees',
    'github-budget': 'GitHub API budget',
  },
  agents: {
    ...Object.fromEntries(VENDORS.map((v) => [`agent-${v.id}`, hasAccounts(v.id) ? [vendorProgram(v.id), 'Accounts'] : vendorProgram(v.id)])),
    'allow-skipping-permissions': ['Permissions', 'Allow agents to run without asking'],
    'agent-status-hooks': 'Agent status hooks',
    'follow-ups': ['Messages sent while an agent works', 'Queue', 'Steer', 'After the turn', 'Into the turn', 'Ctrl+Enter'],
    'compact-idle-claude': ['Compact idle Claude conversations', 'Compact'],
    'claude-prompt-suggestions': 'Suggest the next message in Claude Code chats',
    'other-agents': 'Other agents',
    'agent-add': 'Add your own',
    'project-tools': ['Project tools', 'MCP servers', 'Skills', 'Plugins'],
  },
  phone: { phone: 'Open Oyakata on the phone' },
  terminal: {
    'terminal-text-size': 'Terminal text size',
    'terminal-font': 'Terminal font',
    'terminal-line-spacing': 'Terminal line spacing',
    'terminal-color-theme': 'Terminal color theme',
    'terminal-padding': 'Terminal padding',
    'terminal-cursor': 'Terminal cursor',
    'terminal-scrollback': 'Terminal scrollback',
    'terminal-clipboard': 'Terminal clipboard',
    ...(window.oyakata.platform === 'darwin' ? { 'terminal-yen-key': 'Japanese yen key' } : {}),
  },
}

const settingTarget = (name: string) => ({ 'data-setting': name, tabIndex: -1 })
const searchText = (text: string) => text.normalize('NFKC').toLowerCase().trim()

export function SettingsDialog(props: { state: AppState; update: Update; onClose: () => void }) {
  const [group, setGroup] = useState<GroupId>('general')
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<string | null>(null)
  const page = useRef<HTMLDivElement>(null)
  const words = searchText(query).split(/\s+/).filter(Boolean)
  const searching = words.length > 0
  const matches = searching ? GROUPS.flatMap(({ id, label }) =>
    Object.entries(SETTING_NAMES[id]).flatMap(([key, entry]) => {
      const [name, ...aliases]: readonly [string, ...string[]] = typeof entry === 'string' ? [entry] : entry
      const translated = t(name)
      const groupName = t(label)
      const terms = [translated, groupName, name, label, ...aliases, ...aliases.map((alias) => t(alias))]
      const text = searchText(terms.join(' '))
      return words.every((word) => text.includes(word)) ? [{ group: id, groupName, key, name: translated }] : []
    }),
  ) : []
  const openResult = (result: { group: GroupId; key: string }) => {
    setGroup(result.group)
    setQuery('')
    setTarget(result.key)
  }
  useEffect(() => {
    const container = page.current
    if (!container) return
    if (!target || searching) {
      container.scrollTop = 0
      return
    }
    const row = container.querySelector<HTMLElement>(`[data-setting="${target}"]`)
    const folded = row?.closest('details')
    if (folded && row?.tagName !== 'SUMMARY') folded.open = true
    row?.scrollIntoView({ block: 'nearest' })
    row?.focus({ preventScroll: true })
  }, [group, searching, target])
  useEffect(() => {
    // Taken first and kept from going further: Esc closes the settings and must not reach a
    // terminal or a chat behind them, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      if (page.current?.querySelector('dialog[open]')) return
      e.preventDefault()
      e.stopPropagation()
      props.onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [props.onClose])

  // The keyboard goes into the dialog when it opens, stays inside while it is open, and goes back
  // to where it was when it closes. Without this, a key that opens it (Ctrl+,) leaves the keyboard in
  // the chat or terminal behind it, where typing and Tab still act.
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
    return () => {
      const now = document.activeElement
      // Not when the person has put the keyboard somewhere else since.
      if (back?.isConnected && (!now || now === document.body || now.closest('.modal-backdrop'))) back.focus()
    }
  }, [])
  const keepTabInside = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return
    // A dialog opened from the settings (the setting's own) takes the keys itself.
    if ((e.target as HTMLElement).closest('dialog[open]')) return
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]') ?? [])]
      .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0)
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const last = stops.length - 1
    if (e.shiftKey ? at <= 0 : at === last) {
      e.preventDefault()
      stops[e.shiftKey ? last : 0]!.focus()
    }
  }

  const settings = props.state.settings
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <section ref={dialog} className="modal settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} onKeyDown={keepTabInside}>
        <header className="modal-head">
          <h1 id="settings-title">{t('Settings')}</h1>
          <button className="mini" aria-label={t('Close settings')} title={t('Close settings')} onClick={props.onClose}>
            ×
          </button>
        </header>
        <input
          type="search"
          className="settings-search"
          aria-label={t('Search settings')}
          placeholder={t('Search settings')}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setTarget(null) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && matches[0]) openResult(matches[0])
          }}
        />
        <div className="settings-body">
          <nav className="settings-nav" aria-label={t('Settings groups')}>
            {GROUPS.map((g) => (
              <button
                key={g.id}
                className={!searching && g.id === group ? 'on' : ''}
                aria-current={!searching && g.id === group ? 'page' : undefined}
                onClick={() => { setGroup(g.id); setQuery(''); setTarget(null) }}
              >
                {t(g.label)}
              </button>
            ))}
          </nav>
          <div className="settings-page" ref={page}>
            {searching && (matches.length ? (
              <ul className="settings-results">
                {matches.map((match) => (
                  <li key={match.key}>
                    <button type="button" onClick={() => openResult(match)}>
                      <span>{match.name}</span>
                      <small>{match.groupName}</small>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="hint" role="status">{t('No settings found')}</p>)}
            <div hidden={searching}>
              {group === 'general' && <GeneralGroup settings={settings} shareUsageCounts={props.state.shareUsageCounts} update={props.update} />}
              {group === 'new-sessions' && <NewSessionsGroup state={props.state} settings={settings} update={props.update} />}
              {group === 'agents' && <AgentsGroup state={props.state} settings={settings} update={props.update} />}
              {group === 'terminal' && <TerminalGroup settings={settings} update={props.update} />}
              {group === 'phone' && <PhoneGroup settings={settings} update={props.update} />}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

function GeneralGroup(props: { settings: AppSettings | undefined; shareUsageCounts?: boolean; update: Update }) {
  const hiddenUsage = useHiddenUsageVendors()
  const theme = themeSetting(props.settings)
  const language = languageSetting(props.settings)
  const chatText = chatTextSize(props.settings)
  return (
    <>
      <h2>{t('General')}</h2>
      <div className="setting" {...settingTarget('theme')}>
        <span className="setting-name" id="theme-label">
          {t('Theme')}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
          {THEME_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === theme}
              className={choice.id === theme ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { theme: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </div>
      <div className="setting" {...settingTarget('accent-color')}>
        <label className="setting-name" htmlFor="accent-color">{t('Accent color')}</label>
        <select id="accent-color" value={props.settings?.accentColor ?? ''}
          onChange={(e) => {
            const accentColor = cleanAccentColor(e.currentTarget.value)
            props.update((s) => updateSettings(s, { accentColor }))
          }}>
          <option value="">{t('Default')}</option>
          <option value="blue">{t('Blue')}</option>
          <option value="purple">{t('Purple')}</option>
        </select>
      </div>
      <div className="setting" {...settingTarget('interface-density')}>
        <label className="setting-name" htmlFor="interface-density">{t('Interface density')}</label>
        <select id="interface-density" value={props.settings?.interfaceDensity ?? ''}
          onChange={(e) => {
            const interfaceDensity = e.currentTarget.value === 'compact' ? 'compact' : undefined
            props.update((s) => updateSettings(s, { interfaceDensity }))
          }}>
          <option value="">{t('Standard')}</option>
          <option value="compact">{t('Compact spacing')}</option>
        </select>
      </div>
      <div className="setting" {...settingTarget('language')}>
        <span className="setting-name" id="language-label">
          {t('Language')}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="language-label">
          {LANGUAGE_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === language}
              className={choice.id === language ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { language: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </div>
      <FontFamilySetting id="app-font" label="Interface font" value={props.settings?.appFontFamily}
        placeholder={t('System font')} save={(appFontFamily) => props.update((s) => updateSettings(s, { appFontFamily }))} />
      <FontFamilySetting id="editor-font" label="Editor font" value={props.settings?.editorFontFamily}
        placeholder={t('Follow terminal font')} save={(editorFontFamily) => props.update((s) => updateSettings(s, { editorFontFamily }))} />
      <div className="setting" {...settingTarget('editor-minimap')}>
        <label className="check">
          <input type="checkbox" checked={props.settings?.editorMinimap === true}
            onChange={(e) => props.update((s) => updateSettings(s, { editorMinimap: e.target.checked }))} />
          {t('Editor minimap')}
        </label>
      </div>
      <div className="setting" {...settingTarget('editor-final-newline')}>
        <label className="check">
          <input type="checkbox" checked={props.settings?.editorFinalNewline === true}
            onChange={(e) => props.update((s) => updateSettings(s, { editorFinalNewline: e.target.checked }))} />
          {t('Insert final newline on save')}
        </label>
      </div>
      <div className="setting" {...settingTarget('usage-visibility')}>
        <span className="setting-name" id="usage-visibility-label">{t('Subscription usage')}</span>
        <div className="stepper" role="group" aria-labelledby="usage-visibility-label">
          {USAGE_VENDORS.map((vendor) => (
            <label className="check" key={vendor}>
              <input type="checkbox" checked={!hiddenUsage.includes(vendor)} onChange={(e) => setUsageVisible(vendor, e.target.checked)} />
              {vendorById(vendor).label}
            </label>
          ))}
        </div>
      </div>
      <div className="setting" {...settingTarget('chat-text-size')}>
        <span className="setting-name" id="chat-text-label">
          {t('Chat text size')}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="chat-text-label">
          {CHAT_TEXT_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === chatText}
              className={choice.id === chatText ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { chatTextSize: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </div>
      <div className="setting" {...settingTarget('send-key')}>
        <span className="setting-name">{t('Send messages with')}</span>
        <label className="check">
          <input
            type="checkbox"
            checked={sendsWithModifierEnter(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { sendWithModifierEnter: e.target.checked }))}
          />
          {window.oyakata.platform === 'darwin' ? t('⌘+Enter (Enter adds a new line)') : t('Ctrl+Enter (Enter adds a new line)')}
        </label>
      </div>
      <div className="setting" {...settingTarget('notifications')}>
        <span className="setting-name">{t('Notifications')}</span>
        <div className="checks">
          {NOTIFICATION_EVENTS.map(({ key, reason, label }) => (
            <label key={key} className="check">
              {t(label)}
              <select
                aria-label={t(label)}
                value={notificationDelivery(props.settings, reason)}
                onChange={(e) => {
                  const value = e.target.value
                  props.update((s) => updateSettings(s, { [key]: value === 'sound' ? 'sound' : value === 'system' }))
                }}
              >
                <option value="system">{t('System notification')}</option>
                <option value="sound">{t('Sound only')}</option>
                <option value="unread">{t('Unread mark only')}</option>
              </select>
            </label>
          ))}
        </div>
      </div>
      <p className="hint setting-note">
        {window.oyakata.platform === 'darwin'
          ? t('Not sent for the session you are viewing while Oyakata is in the foreground. Unread sessions are shown in bold and counted on the Dock.')
          : t('Not sent for the session you are viewing while Oyakata is in the foreground. Unread sessions are shown in bold and counted on the taskbar.')}
      </p>
      <OpenAtLoginSetting />
      <KeepAwakeSetting settings={props.settings} update={props.update} />
      <label className="setting" {...settingTarget('agent-priority')}>
        <span className="setting-name">{t('Run agents at low priority')}</span>
        <input type="checkbox" checked={lowersAgentPriority(props.settings)}
          onChange={(e) => props.update((s) => updateSettings(s, { lowerAgentPriority: e.target.checked }))} />
      </label>
      <p className="hint setting-note">
        {window.oyakata.platform === 'win32'
          ? t('Agents, and the builds and tests they start, give way to what you are doing, and still use the time you leave unused. Applies at once to agents running and what they have started.')
          : t('Agents, and the builds and tests they start, give way to what you are doing, and still use the time you leave unused. Turned on, it applies at once to agents running; turned off, to agents started next.')}
      </p>
      {window.oyakata.platform === 'win32' && (
        <>
          <label className="setting" {...settingTarget('keep-processors-free')}>
            <span className="setting-name">{t('Keep processors free for using the computer')}</span>
            <input type="checkbox" checked={keepsProcessorsFree(props.settings)}
              onChange={(e) => props.update((s) => updateSettings(s, { keepProcessorsFree: e.target.checked }))} />
          </label>
          <p className="hint setting-note">
            {t('Agents, and what they start, use three quarters of the processors, leaving the rest for you. Low priority already lets what you do go first; this keeps processors free as well, and agents get less done meanwhile. Applies at once.')}
          </p>
        </>
      )}
      <MemorySettings />
      <BrowserSettings settings={props.settings} update={props.update} />
      <UpdateSettings settings={props.settings} update={props.update} />
      <UsageDataSetting enabled={props.shareUsageCounts !== false} update={props.update} />
    </>
  )
}

/**
 * Open at login. The system keeps it (see main/openAtLogin.ts), so the row reads it from there:
 * turned off in the system's list of startup apps, it shows off here too. Windows and macOS only.
 */
function OpenAtLoginSetting() {
  const platform = window.oyakata.platform
  // undefined: not read yet; null: this build cannot (a development build).
  const [on, setOn] = useState<boolean | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void window.oyakata.openAtLogin().then((value) => live && setOn(value))
    return () => {
      live = false
    }
  }, [])
  if (platform !== 'win32' && platform !== 'darwin') return null
  const change = (next: boolean) => {
    setOn(next)
    void window.oyakata.setOpenAtLogin(next).then(setOn)
  }
  return (
    <>
      <label className="setting" {...settingTarget('open-at-login')}>
        <span className="setting-name">{t('Open at login')}</span>
        <input type="checkbox" checked={on === true} disabled={on == null} onChange={(e) => change(e.target.checked)} />
      </label>
      <p className="hint setting-note">
        {on === null
          ? t('Development builds do not open at login.')
          : platform === 'darwin'
            ? t('When you log in, Oyakata starts in the menu bar without a window, so your phone and scheduled tasks reach it after a restart.')
            : t('When you sign in to Windows, Oyakata starts by its icon at the bottom right without a window, so your phone and scheduled tasks reach it after a restart.')}
      </p>
    </>
  )
}

function UsageDataSetting({ enabled, update }: { enabled: boolean; update: Update }) {
  const [block, setBlock] = useState<'environment' | 'build' | null>(null)
  useEffect(() => { void window.oyakata.telemetryBlock().then(setBlock) }, [])
  return (
    <section>
      <h3 className="setting-group">{t('Privacy')}</h3>
      <label className="setting" {...settingTarget('usage-data')}>
        <span className="setting-name">{t('Share usage counts')}</span>
        <input type="checkbox" checked={enabled}
          onChange={(e) => {
            const shareUsageCounts = e.target.checked
            update((s) => ({ ...s, shareUsageCounts }))
          }} />
      </label>
      <p className="hint setting-note">{block === 'environment' ? t('An environment variable has turned off collection.')
        : block === 'build' ? t('This build or test run does not send usage counts.')
        : t('Sends daily feature and failure counts and, in hours with activity, a sign that the app is in use, with a random installation ID, to PostHog in the US, which works out your approximate location from the connection. No conversation content is included.')}</p>
    </section>
  )
}

function MemorySettings() {
  const [sample, setSample] = useState<MemorySnapshot | null>()
  const [busy, setBusy] = useState(false)
  const gib = (bytes: number) => (bytes / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 1 })
  const measure = async () => {
    setBusy(true)
    setSample(await window.oyakata.memorySnapshot().catch(() => null))
    setBusy(false)
  }
  return (
    <section aria-label={t('Memory usage')}>
      <h3 className="setting-group" {...settingTarget('resources')}>{t('Memory usage')}</h3>
      <div className="setting">
        <span className="setting-name">{t('Resources')}</span>
        <div><button type="button" className="mini" disabled={busy} onClick={() => void measure()}>
          {t(sample ? 'Refresh memory readings' : 'Measure memory usage')}
        </button></div>
      </div>
      {sample === null && <p className="hint" role="status">{t('Memory usage could not be read.')}</p>}
      {sample && <div role="status">
        <p>{t('Computer memory: {free} GiB free of {total} GiB', { free: gib(sample.freeBytes), total: gib(sample.totalBytes) })}</p>
        {sample.appWorkingSetBytes !== null && <>
          <p>{t('Oyakata windows and services: {amount} MiB', { amount: Math.round(sample.appWorkingSetBytes / 1024 ** 2) })}</p>
          <p className="hint">{t('The sum of Electron’s working sets; shared memory can be counted more than once. Agents and the session host are not included.')}</p>
        </>}
      </div>}
    </section>
  )
}

function BrowserSettings({ settings, update }: { settings?: AppSettings; update: Update }) {
  const [confirmCookies, setConfirmCookies] = useState(false)
  return (
    <section aria-label={t('Built-in browser')}>
      <h3 className="setting-group">{t('Built-in browser')}</h3>
      <label className="setting" {...settingTarget('browser-links')}>
        <span className="setting-name">{t('Open web links in')}</span>
        <select value={settings?.browserLinksInApp ? 'built-in' : 'system'}
          onChange={(e) => update((s) => updateSettings(s, { browserLinksInApp: e.target.value === 'built-in' }))}>
          <option value="system">{t('System browser')}</option>
          <option value="built-in">{t('Built-in browser')}</option>
        </select>
      </label>
      <p className="hint setting-note">{t('Hold Shift to use the other browser when opening a link from chat or a terminal.')}</p>
      <label className="setting" {...settingTarget('terminal-url-click')}>
        <span className="setting-name">{t('Terminal URL clicks')}</span>
        <select aria-label={t('Terminal URL clicks')} value={settings?.terminalUrlClick ?? 'menu'} onChange={(e) => {
          const value = e.target.value
          update((s) => updateSettings(s, { terminalUrlClick: value === 'open' || value === 'modifier' ? value : 'menu' }))
        }}>
          <option value="menu">{t('Show link actions')}</option>
          <option value="open">{t('Open directly')}</option>
          <option value="modifier">{t('Require Ctrl or Command')}</option>
        </select>
      </label>
      <label className="setting" {...settingTarget('browser-user-agent')}>
        <span className="setting-name">{t('Browser user agent')}</span>
        <select value={settings?.cleanBrowserUserAgent ? 'chromium' : 'native'}
          onChange={(e) => update((s) => updateSettings(s, { cleanBrowserUserAgent: e.target.value === 'chromium' }))}>
          <option value="native">{t('Native')}</option>
          <option value="chromium">Chromium</option>
        </select>
      </label>
      <BrowserProfiles settings={settings} update={update} />
      <div className="setting" {...settingTarget('browser-cookies')}>
        <span className="setting-name">{t('Cookies')}</span>
        <div><button type="button" className="mini" onClick={() => setConfirmCookies(true)}>{t('Clear browser cookies…')}</button></div>
      </div>
      {confirmCookies && <BrowserSiteDataDialog profiles={(settings?.browserProfiles ?? []).map((p) => p.id)} onClose={() => setConfirmCookies(false)} />}
    </section>
  )
}

/** Extra browser profiles: each keeps its own cookies and site storage. None until one is added; the built-in one stays. */
function BrowserProfiles({ settings, update }: { settings?: AppSettings; update: Update }) {
  const profiles = settings?.browserProfiles ?? []
  const [name, setName] = useState('')
  const add = () => {
    const label = name.trim()
    if (!label || profiles.length >= BROWSER_PROFILES_MAX) return
    const id = `p${Math.random().toString(36).slice(2, 8).padEnd(5, '0')}`
    update((s) => updateSettings(s, { browserProfiles: [...(s.settings?.browserProfiles ?? []), { id, name: label }] }))
    setName('')
  }
  return (
    <div {...settingTarget('browser-profiles')}>
      <div className="setting">
        <span className="setting-name">{t('Browser profiles')}</span>
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); add() }}>
          <input aria-label={t('Profile name')} value={name} maxLength={40} placeholder={t('Profile name')} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="mini" disabled={!name.trim() || profiles.length >= BROWSER_PROFILES_MAX}>{t('Add profile')}</button>
        </form>
      </div>
      {profiles.map((p) => (
        <div className="setting" key={p.id}>
          <span className="setting-name">{p.name}</span>
          <div>
            <button type="button" className="mini" onClick={() => {
              update((s) => updateSettings(s, { browserProfiles: (s.settings?.browserProfiles ?? []).filter((x) => x.id !== p.id) }))
              void window.oyakata.forgetBrowserProfile(p.id)
            }}>{t('Remove')}</button>
          </div>
        </div>
      ))}
      {profiles.length > 0 && (
        <label className="setting">
          <span className="setting-name">{t('Profile for new tabs')}</span>
          <select value={settings?.browserProfile ?? ''} onChange={(e) => update((s) => updateSettings(s, { browserProfile: e.target.value }))}>
            <option value="">{t('Default')}</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <p className="hint setting-note">{t('Each profile keeps its own cookies and site data, so you can sign in to the same site as two people. Tabs agents open use the profile for new tabs.')}</p>
    </div>
  )
}

function statusText(status: UpdateStatus, info: AppInfo | null, onQuit: boolean): string {
  switch (status.kind) {
    case 'none':
      return info?.isDevBuild ? t('Development builds do not update.') : ''
    case 'checking':
      return t('Checking for updates…')
    case 'up-to-date':
      return t('Up to date.')
    case 'downloading':
      return t('Downloading {version}… {percent}%', { version: status.version, percent: status.percent })
    case 'ready':
      return onQuit
        ? t('{version} is ready. It is installed when you restart or quit.', { version: status.version })
        : t('{version} is ready. It is installed when you restart.', { version: status.version })
    case 'failed':
      return t(status.message)
  }
}

/** The version, where updates come from, and a check-now button. */
function UpdateSettings(props: { settings: AppSettings | undefined; update: Update }) {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [status, setStatus] = useState<UpdateStatus>({ kind: 'none' })
  useEffect(() => {
    void window.oyakata.appInfo().then(setInfo)
    void window.oyakata.updateStatus().then(setStatus)
    return window.oyakata.onUpdateStatus(setStatus)
  }, [])
  const folder = props.settings?.updateFolder
  const onQuit = installsUpdatesOnQuit(props.settings)
  const setOnQuit = (on: boolean) => {
    props.update((s) => updateSettings(s, { installUpdatesOnQuit: on }))
    window.oyakata.setInstallUpdatesOnQuit(on)
  }
  const channel = updateChannelOf(props.settings)
  const setChannel = (next: UpdateChannel) => {
    props.update((s) => updateSettings(s, { updateChannel: next }))
    window.oyakata.setUpdateChannel(next)
  }
  const setFolder = (updateFolder: string | null) => {
    props.update((s) => updateSettings(s, { updateFolder: updateFolder ?? undefined }))
    window.oyakata.setUpdateFolder(updateFolder)
  }
  const choose = async () => {
    const picked = await window.oyakata.pickFolder()
    if (picked) setFolder(picked)
  }
  const busy = status.kind === 'checking' || status.kind === 'downloading'
  return (
    <>
      <h3 className="setting-group" {...settingTarget('updates')}>{t('Updates')}</h3>
      <div className="setting" {...settingTarget('version')}>
        <span className="setting-name">{t('Version')}</span>
        <div className="update-row">
          <span className="update-version">{info?.version ?? ''}</span>
          <span className="hint update-status" role="status">
            {statusText(status, info, onQuit)}
          </span>
          {status.kind === 'ready' ? (
            <button className="primary" onClick={() => void terminals.agreeToRestartForUpdate().then((ok) => ok && window.oyakata.restartToUpdate())}>
              {t('Restart to update')}
            </button>
          ) : (
            !info?.isDevBuild && (
              <button disabled={busy} onClick={() => window.oyakata.checkForUpdates()}>
                {t('Check for updates')}
              </button>
            )
          )}
        </div>
      </div>
      <div className="setting" {...settingTarget('update-source')}>
        <span className="setting-name">{t('Update from')}</span>
        <div className="update-row">
          {/* A build may come with its own folder (see updater.ts); it applies while none is chosen here. */}
          <span className="update-source" title={folder ?? info?.defaultUpdateFolder}>
            {folder ?? info?.defaultUpdateFolder ?? t('GitHub Releases')}
          </span>
          <button onClick={() => void choose()}>{folder ?? info?.defaultUpdateFolder ? t('Change folder…') : t('Use a folder…')}</button>
          {folder && (
            <button className="link" onClick={() => setFolder(null)}>
              {info?.defaultUpdateFolder ? t('Use this build’s folder') : t('Use GitHub Releases')}
            </button>
          )}
        </div>
      </div>
      {/* Only for GitHub Releases: a folder holds one build, with no channels. */}
      {!(folder ?? info?.defaultUpdateFolder) && <div className="setting" {...settingTarget('update-channel')}>
        <label className="setting-name" htmlFor="update-channel">{t('Update channel')}</label>
        <div className="update-row">
          <select id="update-channel" value={channel} onChange={(e) => setChannel(e.target.value === 'latest' ? 'latest' : 'stable')}>
            {/* The channels' names, the same in every language (as agents' CLIs name theirs). */}
            <option value="stable">Stable</option>
            <option value="latest">Latest</option>
          </select>
          <span className="hint">{t(channel === 'latest'
            ? 'Each new version as soon as it is out.'
            : 'A new version once it has been used for a day without problems.')}</span>
        </div>
      </div>}
      <div className="setting" {...settingTarget('install-update')}>
        <span className="setting-name">{t(INSTALL_ON_QUIT.name)}</span>
        <label className="check">
          <input type="checkbox" checked={onQuit} onChange={(e) => setOnQuit(e.target.checked)} />
          {t(INSTALL_ON_QUIT.option)}
        </label>
      </div>
      <p className="hint setting-note">
        {t(
          'Turned off, an update waits until you press Restart to update. A folder holds an installer you built yourself, with its latest.yml, so you can try a version before it is released.',
        )}
      </p>
    </>
  )
}

function NewSessionsGroup(props: { state: AppState; settings: AppSettings | undefined; update: Update }) {
  return (
    <>
      <h2>{t('New sessions')}</h2>
      <p className="hint">{t('Choose how new sessions start. Agents that only support a terminal always use it.')}</p>
      <div className="setting" {...settingTarget('default-agent')}>
        <label className="setting-name" htmlFor="default-agent">
          {t('Agent')}
        </label>
        <select
          id="default-agent"
          value={defaultVendor(props.settings)}
          onChange={(e) => props.update((s) => updateSettings(s, { defaultVendor: e.target.value as VendorId }))}
        >
          {allVendors().map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <div className="setting" {...settingTarget('session-view')}>
        <label className="setting-name" htmlFor="default-session-view">{t('Start sessions in')}</label>
        <select
          id="default-session-view"
          value={defaultSessionView(props.settings)}
          onChange={(e) => props.update((s) => updateSettings(s, { defaultSessionView: e.target.value as SessionView }))}
        >
          <option value="chat">{t('Chat')}</option>
          <option value="terminal">{t('Terminal')}</option>
        </select>
      </div>
      {AGENT_VENDORS.map((v) => (
        <DefaultsRow key={v.id} vendor={v.id} settings={props.settings} update={props.update} />
      ))}
      <WorktreeSettings settings={props.settings} update={props.update} />
      <GitHubBudgetSetting />
      <WorktreeSetupSettings state={props.state} update={props.update} />
      <RepositoryPreferencesSettings state={props.state} update={props.update} />
    </>
  )
}

function GitHubBudgetSetting() {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.oyakata.githubBudget>>>()
  const [loading, setLoading] = useState(false)
  const load = async () => {
    setLoading(true)
    try {
      setResult(await window.oyakata.githubBudget())
    } catch {
      setResult({ ok: false, error: 'The GitHub request failed.' })
    } finally {
      setLoading(false)
    }
  }
  const names = { core: 'REST', graphql: 'GraphQL', search: t('Search') }
  return <div className="setting" {...settingTarget('github-budget')}>
    <span className="setting-name">{t('GitHub API budget')}</span>
    <div>
      <button type="button" disabled={loading} onClick={() => void load()}>{t(loading ? 'Loading…' : 'Check budget')}</button>
      {result?.ok ? <ul className="github-budget-rows">
        {result.rows.map((row) => <li key={row.kind}>{t('{kind}: {remaining} of {limit} remaining', { kind: names[row.kind], remaining: row.remaining, limit: row.limit })}
          {row.reset > 0 && <small>{t('Resets at {time}', { time: new Date(row.reset * 1000).toLocaleString() })}</small>}
        </li>)}
      </ul> : result && <p className="hint" role="status">{t(result.error)}</p>}
    </div>
  </div>
}

/** Where new sessions' worktrees go, and what their branches start with. */
function WorktreeSettings(props: { settings: AppSettings | undefined; update: Update }) {
  const { folder, branchPrefix } = worktreeOptions(props.settings)
  const [draft, setDraft] = useState(props.settings?.branchPrefix ?? DEFAULT_BRANCH_PREFIX)
  const usable = cleanBranchPrefix(draft) !== undefined
  const choose = async () => {
    const picked = await window.oyakata.pickFolder()
    if (picked) props.update((s) => setWorktreeFolder(s, picked))
  }
  return (
    <>
      <h3 className="setting-group" {...settingTarget('worktrees')}>{t('Worktrees')}</h3>
      <div className="setting" {...settingTarget('worktree-location')}>
        <span className="setting-name">{t('Location')}</span>
        <div className="update-row">
          <span className="worktree-location" title={folder}>
            {folder ? `${folder}${window.oyakata.platform === 'win32' ? '\\' : '/'}<${t('repository')}>` : t('Inside the repository (.claude/worktrees)')}
          </span>
          <button onClick={() => void choose()}>{folder ? t('Change folder…') : t('Use a folder…')}</button>
          {folder && (
            <button className="link" onClick={() => props.update((s) => setWorktreeFolder(s, ''))}>
              {t('Inside the repository')}
            </button>
          )}
        </div>
      </div>
      <div className="setting" {...settingTarget('branch-prefix')}>
        <label className="setting-name" htmlFor="branch-prefix">
          {t('Branch prefix')}
        </label>
        <input
          id="branch-prefix"
          className={`branch-prefix${usable ? '' : ' invalid'}`}
          value={draft}
          placeholder={DEFAULT_BRANCH_PREFIX}
          spellCheck={false}
          aria-invalid={!usable}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            props.update((s) => setBranchPrefix(s, draft))
            if (!usable) setDraft(branchPrefix)
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </div>
      <p className="hint setting-note">
        {t('A new worktree’s branch is named {example}. Existing worktrees stay as they are.', { example: `${branchPrefix}<${t('name')}>` })}
      </p>
      <div className="setting" {...settingTarget('archive-finished-pull-requests')}>
        <label className="check">
          <input
            type="checkbox"
            checked={archivesFinishedPullRequests(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { archiveFinishedPullRequests: e.target.checked }))}
          />
          {t('Archive when the pull request is finished')}
        </label>
      </div>
      <p className="hint setting-note">
        {t('A session waiting for a prompt is archived once the pull request of its branch is merged or closed. One whose worktree has changes that are not committed stays. The files are kept. A finished pull request left on a branch of the same name counts too.')}
      </p>
      <div className="setting" {...settingTarget('hide-detached-worktrees')}>
        <label className="check">
          <input
            type="checkbox"
            checked={hidesDetachedWorktrees(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { hideDetachedWorktrees: e.target.checked }))}
          />
          {t('Hide detached worktrees')}
        </label>
      </div>
      <p className="hint setting-note">
        {t('Sessions in worktrees with no branch checked out are left out of the sidebar list.')}
      </p>
    </>
  )
}

function RepositoryPreferencesSettings(props: { state: AppState; update: Update }) {
  const platform = window.oyakata.platform
  const folders = new Map<string, string>()
  for (const folder of [...props.state.sessions.map(projectFolder), ...(props.state.settings?.repositoryPreferences ?? []).map((entry) => entry.folder)]) {
    if (folder) folders.set(projectKey(folder, platform), folder)
  }
  const sorted = [...folders.values()].sort((a, b) => folderName(a).localeCompare(folderName(b)))
  const [picked, setPicked] = useState('')
  const folder = folders.get(picked) ?? sorted[0] ?? ''
  type Points = NonNullable<Awaited<ReturnType<typeof window.oyakata.worktreeStartingPoints>>>
  const [points, setPoints] = useState<{ folder: string; result: Points }>()
  useEffect(() => {
    if (!folder) return
    let current = true
    void window.oyakata.worktreeStartingPoints(folder).then((result) => {
      if (current) setPoints(result ? { folder, result } : undefined)
    }).catch(() => {
      if (current) setPoints(undefined)
    })
    return () => { current = false }
  }, [folder])
  const branches = points?.folder === folder ? points.result : undefined
  const base = branches && repositoryPreference(props.state.settings, branches.root, platform)?.base
  const badge = folder ? repositoryPreference(props.state.settings, folder, platform)?.badge : undefined
  if (!folder) return null
  return (
    <>
      <h3 className="setting-group" {...settingTarget('repository-preferences')}>{t('Repository preferences')}</h3>
      <div className="setting">
        <label className="setting-name" htmlFor="repository-preference-project">{t('Project')}</label>
        <select id="repository-preference-project" value={projectKey(folder, platform)} onChange={(event) => setPicked(event.currentTarget.value)}>
          {sorted.map((path) => <option key={path} value={projectKey(path, platform)} title={path}>{folderName(path)}</option>)}
        </select>
      </div>
      {branches && (
        <div className="setting">
          <label className="setting-name" htmlFor="repository-worktree-base">{t('Create worktrees from')}</label>
          <select id="repository-worktree-base" value={base ?? ''} onChange={(event) => {
            const ref = event.currentTarget.value || undefined
            props.update((state) => setRepositoryPreference(state, branches.root, { base: ref }, platform))
          }}>
            <option value="">{t('Use the repository default')}</option>
            {base && !branches.branches.includes(base) && <option value={base} disabled>{base}</option>}
            {[...new Set(branches.branches)].map((branch) => <option key={branch} value={branch}>{branch}</option>)}
          </select>
        </div>
      )}
      <ProjectAgentSettings state={props.state} folder={folder} update={props.update} />
      <div className="setting">
        <label className="setting-name" htmlFor="sidebar-project-badge">{t('Sidebar badge')}</label>
        <div className="stepper">
          <select id="sidebar-project-badge" value={badge?.shape ?? ''} onChange={(event) => {
            const shape = PROJECT_BADGES.find(({ id }) => id === event.currentTarget.value)?.id
            const next = shape ? { shape, color: badge?.color ?? '#347ac6' } : undefined
            props.update((state) => setRepositoryPreference(state, folder, { badge: next }, platform))
          }}>
            <option value="">{t('None')}</option>
            {PROJECT_BADGES.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
          {badge && <input type="color" aria-label={t('Sidebar badge color')} value={badge.color} onChange={(event) => {
            const color = event.currentTarget.value
            props.update((state) => setRepositoryPreference(state, folder, { badge: { ...badge, color } }, platform))
          }} />}
        </div>
      </div>
    </>
  )
}

/**
 * A project's own default agent and, for that agent, model and permission mode for new sessions
 * there. What is not set here follows the general default (Settings › New sessions).
 */
function ProjectAgentSettings(props: { state: AppState; folder: string; update: Update }) {
  const { folder } = props
  const settings = props.state.settings
  const own = projectPreference(settings, folder)
  const general = defaultVendor(settings)
  const agent = defaultVendor(settings, folder)
  const { check } = useAgentCheck(agent, vendorCommand(settings, agent), undefined, true)
  const patch = (change: Partial<Pick<RepositoryPreference, 'agent' | 'launch'>>) =>
    props.update((state) => setRepositoryPreference(state, folder, change, window.oyakata.platform))
  const setLaunch = (value: LaunchOptions) => {
    const { [agent]: _old, ...others } = own?.launch ?? {}
    patch({ launch: { ...others, ...(cleanLaunchOptions(value) ? { [agent]: value } : {}) } })
  }
  return (
    <>
      <div className="setting">
        <label className="setting-name" htmlFor="repository-default-agent">{t('Default agent')}</label>
        <select id="repository-default-agent" value={own?.agent ?? ''} onChange={(event) => patch({ agent: (event.currentTarget.value || undefined) as VendorId | undefined })}>
          <option value="">{t('Use the general default ({agent})', { agent: vendorById(general).label })}</option>
          {allVendors().map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </div>
      <fieldset className="defaults-row project-defaults">
        <legend>{t('{agent} in this project', { agent: vendorById(agent).label })}</legend>
        <LaunchOptionFields vendor={agent} check={check} value={own?.launch?.[agent] ?? {}} onChange={setLaunch} />
      </fieldset>
      <p className="hint setting-note">{t('Order: the mode last used in the folder, then this project, then the general default. A field left at Default follows the general default.')}</p>
    </>
  )
}

/** Each project's command for its new worktrees, and whether the agent waits for it. */
function WorktreeSetupSettings(props: { state: AppState; update: Update }) {
  const platform = window.oyakata.platform
  const saved = Object.values(props.state.settings?.worktreeSetups ?? {})
  // The projects there are sessions in, and those with a command already.
  const folders = new Map<string, string>()
  for (const folder of [...props.state.sessions.map(projectFolder), ...saved.map((s) => s.folder)]) if (folder) folders.set(projectKey(folder, platform), folder)
  const sorted = [...folders.values()].sort((a, b) => folderName(a).localeCompare(folderName(b)))
  return (
    <>
      <h3 className="setting-group" {...settingTarget('worktree-setup')}>{t('Setup command for new worktrees')}</h3>
      <p className="hint">{t('Runs in a terminal in each new worktree of the project, for example to install dependencies.')}</p>
      <p className="hint">{t('A repository can also carry one in oyakata.yaml (scripts: setup:). It runs after you have seen and allowed it, and only when no command is set here.')}</p>
      <p className="hint">{t('The command receives OYAKATA_ROOT_PATH (main checkout), OYAKATA_WORKTREE_PATH (new checkout), and OYAKATA_WORKTREE_NAME (folder name).')}</p>
      {sorted.length === 0 && <p className="hint">{t('Projects show here once they have a session, or one being set up on the New session page.')}</p>}
      {sorted.map((folder) => (
        <SetupRow key={projectKey(folder, platform)} folder={folder} settings={props.state.settings} update={props.update} />
      ))}
      {sorted.length > 0 && (
        <p className="hint setting-note">{t('If the box is off, the agent starts right away and may run tests before the setup has finished.')}</p>
      )}
    </>
  )
}

function SetupRow(props: { folder: string; settings: AppSettings | undefined; update: Update }) {
  const platform = window.oyakata.platform
  const setup = worktreeSetup(props.settings, [props.folder], platform)
  const [draft, setDraft] = useState(setup?.command ?? '')
  const save = (command: string, wait: boolean) => props.update((s) => setWorktreeSetup(s, props.folder, command, wait, platform))
  const name = folderName(props.folder)
  return (
    <div className="setting setup-row">
      <span className="setting-name" title={props.folder}>
        {name}
      </span>
      <div className="update-row">
        <input
          className="setup-command"
          aria-label={t('Setup command for {folder}', { folder: name })}
          value={draft}
          placeholder="pnpm install"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => save(draft, setup?.wait === true)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <label className="check">
          <input type="checkbox" checked={setup?.wait === true} disabled={!draft.trim()} onChange={(e) => save(draft, e.target.checked)} />
          {t('Start the agent after setup')}
        </label>
      </div>
    </div>
  )
}

/** One agent's default model, effort and permission mode. "Default" leaves it to the agent's own config. */
function DefaultsRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const { vendor } = props
  // Kept here as typed, so a half-typed model name is not thrown away; what is saved is cleaned.
  const [draft, setDraft] = useState<LaunchOptions>(() => newSessionDefaults(props.settings, vendor))
  const { check } = useAgentCheck(vendor, vendorCommand(props.settings, vendor), undefined, true)
  return (
    <fieldset className="defaults-row" {...settingTarget(`defaults-${vendor}`)}>
      <legend>{vendorById(vendor).label}</legend>
      <LaunchOptionFields
        vendor={vendor}
        check={check}
        value={draft}
        onChange={(value) => {
          setDraft(value)
          props.update((s) => setNewSessionDefaults(s, vendor, value))
        }}
      />
    </fieldset>
  )
}

function AgentsGroup(props: { state: AppState; settings: AppSettings | undefined; update: Update }) {
  const followUps = followUpsOf(props.settings)
  return (
    <>
      <h2>{t('Agents')}</h2>
      <p className="hint">
        {t('The command each agent starts with, as you would type it in a terminal, with any arguments (such as --model). Leave it empty for the default.')}
      </p>
      <div className="setting" {...settingTarget('allow-skipping-permissions')}>
        <span className="setting-name">{t('Permissions')}</span>
        <label className="check">
          <input
            type="checkbox"
            checked={allowsSkippingPermissions(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { allowSkippingPermissions: e.target.checked }))}
          />
          {t('Allow agents to run without asking')}
        </label>
      </div>
      <p className="hint setting-note">
        {t('When off, the modes that never ask (Bypass permissions, Full access) are not offered, and a session started by another session cannot use them. Sessions already running in one keep their mode.')}
      </p>
      <div className="setting" {...settingTarget('agent-status-hooks')}>
        <label className="check">
          <input type="checkbox" checked={props.settings?.agentStatusHooks !== false}
            onChange={(e) => props.update((s) => updateSettings(s, { agentStatusHooks: e.target.checked }))} />
          {t('Agent status hooks')}
        </label>
      </div>
      <p className="hint setting-note">{t('When off, status is estimated from terminal activity. Applies to Claude Code and Codex terminals started after the change.')}</p>
      <div className="setting" {...settingTarget('follow-ups')}>
        <span className="setting-name" id="follow-ups-label">
          {t('Messages sent while an agent works')}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="follow-ups-label">
          {FOLLOW_UP_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === followUps}
              className={choice.id === followUps ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { followUps: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </div>
      <p className="hint setting-note">{keysForPlatform(t("By default, messages join the running turn in Claude Code and Codex. With Per agent, Claude Code’s messages wait. One that waits can be edited or cancelled until the turn ends; Claude Code reads one sent into its turn after its current step. Ctrl+Enter does the other for that message. Other agents take one turn at a time, so theirs always wait, and Ctrl+Enter stops the turn to send."))}</p>
      <div className="setting" {...settingTarget('compact-idle-claude')}>
        <label className="check">
          <input type="checkbox" checked={compactsIdleClaude(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { compactIdleClaude: e.target.checked }))} />
          {t('Compact idle Claude conversations')}
        </label>
      </div>
      <p className="hint setting-note">{t('A Claude Code conversation over 200,000 tokens that has waited nearly an hour is compacted before its cache expires, so the next turn does not read it all again.')}</p>
      <div className="setting" {...settingTarget('claude-prompt-suggestions')}>
        <label className="check">
          <input type="checkbox" checked={suggestsPrompts(props.settings)}
            onChange={(e) => props.update((s) => updateSettings(s, { claudePromptSuggestions: e.target.checked }))} />
          {t('Suggest the next message in Claude Code chats')}
        </label>
      </div>
      <p className="hint setting-note">{t('Claude Code predicts what you may send next and shows it faintly in the empty message box; Tab or → puts it in the box. It asks for a short extra request after each reply, which counts toward your plan. Applies when a chat starts.')}</p>
      <ul className="agent-rows">
        {AGENT_VENDORS.map((v) => (
          <AgentRow key={v.id} vendor={v.id} settings={props.settings} update={props.update} />
        ))}
        <ShellRow settings={props.settings} update={props.update} />
      </ul>
      <OtherAgentRows settings={props.settings} update={props.update} />
      <ProjectToolsSettings state={props.state} />
    </>
  )
}

function ProjectToolsSettings({ state }: { state: AppState }) {
  const folders = [...new Set(state.sessions.filter((session) => !session.draft).map((session) => session.cwd).filter(Boolean))]
  const [picked, setPicked] = useState('')
  const [result, setResult] = useState<{ folder: string; tools: ProjectTools | null }>()
  const [busy, setBusy] = useState(false)
  const folder = folders.includes(picked) ? picked : folders[0] ?? ''
  const tools = result?.folder === folder ? result.tools : undefined
  const read = async () => {
    setBusy(true)
    setResult({ folder, tools: await window.oyakata.projectTools(folder).catch(() => null) })
    setBusy(false)
  }
  return (
    <section className="project-tools" aria-label={t('Project tools')}>
      <h3 className="setting-group" {...settingTarget('project-tools')}>{t('Project tools')}</h3>
      {folder ? <>
        <div className="setting">
          <label className="setting-name" htmlFor="project-tools-folder">{t('Session folder')}</label>
          <select id="project-tools-folder" value={folder} disabled={busy} title={folder} onChange={(e) => setPicked(e.currentTarget.value)}>
            {folders.map((path) => <option key={path} value={path} title={path}>{folderName(path)}</option>)}
          </select>
        </div>
        <p><button type="button" className="mini" disabled={busy} onClick={() => void read()}>{t('Show project tools')}</button></p>
        {tools === null && <p className="hint" role="status">{t('Project tools could not be read.')}</p>}
        {tools && <>
          <p className="hint">{t('Read-only project declarations. The agent determines which entries it loads.')}</p>
          <h4>{t('MCP servers')}</h4>
          <McpServers folder={folder} declared={tools.servers} />
          <h4>{t('Skills')}</h4>
          {tools.skills.length ? <ul>{tools.skills.map(({ name, source }) => <li key={`${source}/${name}`}>{name} · <code>{source}</code></li>)}</ul>
            : <p className="hint">{t('No project skills found.')}</p>}
          <h4>{t('Plugins')}</h4>
          {tools.plugins.length ? <ul>{tools.plugins.map(({ name, enabled }) => <li key={name}>{name} · {t(enabled ? 'Enabled in project' : 'Disabled in project')}</li>)}</ul>
            : <p className="hint">{t('No project plugins found.')}</p>}
        </>}
      </> : <p className="hint">{t('Open a session in a folder to see its project tools.')}</p>}
    </section>
  )
}

/**
 * The other well-known agents, folded away: the command each starts with (a program installed
 * elsewhere, or arguments to add), and whether it is found here, looked for all at once.
 */
function OtherAgentRows(props: { settings: AppSettings | undefined; update: Update }) {
  const extras = allVendors().filter((v) => v.extra)
  const custom = props.settings?.customAgents ?? []
  const commands = extras.map((v) => vendorCommand(props.settings, v.id))
  const key = commands.join('\n')
  const [found, setFound] = useState<readonly string[] | null>(null)
  const look = (force: boolean) => {
    setFound(null)
    void window.oyakata.findAgents(key.split('\n'), force).then(setFound)
  }
  useEffect(() => look(false), [key])
  return (
    <details className="other-agents">
      <summary data-setting="other-agents">{t('Other agents')}</summary>
      <p className="hint">{t('They run in a terminal, and their status is read from it. Once found, they appear on the New session page.')}</p>
      <ul className="agent-rows">
        {extras.map((v, i) => (
          <ExtraAgentRow
            onRemove={custom.some((a) => a.id === v.id) ? () => props.update((s) => updateSettings(s, { customAgents: custom.filter((a) => a.id !== v.id) })) : undefined}
            key={v.id} vendor={v.id} settings={props.settings} update={props.update} found={found === null ? null : found.includes(commands[i]!.trim().split(/\s+/)[0] ?? '')} />
        ))}
      </ul>
      <AddAgentForm custom={custom} update={props.update} />
      <button className="mini" onClick={() => look(true)} disabled={found === null}>
        {t('Check again')}
      </button>
    </details>
  )
}

/** The environment variables an agent starts with, folded away until some are set. */
function EnvField(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const saved = props.settings?.agentEnv?.[props.vendor] ?? ''
  const [draft, setDraft] = useState(saved)
  return (
    <details className="agent-env" open={saved !== '' || undefined}>
      <summary>{t('Environment variables')}</summary>
      <textarea
        value={draft}
        rows={2}
        placeholder="NAME=value"
        spellCheck={false}
        aria-label={t('Environment variables for {agent}', { agent: vendorProgram(props.vendor) })}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => props.update((s) => setVendorEnv(s, props.vendor, draft))}
      />
      <p className="hint">{t('One NAME=value a line. New sessions start with them. They are saved as plain text: keep secrets such as API keys out.')}</p>
    </details>
  )
}

/**
 * The agent's accounts beside its usual one, each a folder where its CLI keeps the sign-in,
 * settings and conversations. The app only names the folder: the person signs in with the CLI.
 */
function AccountRows(props: { vendor: AccountVendor; settings: AppSettings | undefined; update: Update }) {
  const { vendor } = props
  const accounts = vendorAccounts(props.settings, vendor)
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('')
  const save = (list: readonly VendorAccount[]) => props.update((s) => setVendorAccounts(s, vendor, list))
  const usual = `~/${vendorAbilities(vendor)?.home.dir.join('/')}`
  const add = async () => {
    const path = folder.trim()
    const inHome = window.oyakata.platform === 'win32' ? path.slice(1).replace(/\//g, '\\') : path.slice(1)
    const full = /^~[\\/]/.test(path) ? `${await window.oyakata.homeFolder()}${inHome}` : path
    const account = cleanAccount({ name, folder: full })
    // The usual account's own folder is not another account.
    const usualFolder = `${await window.oyakata.homeFolder()}/${vendorAbilities(vendor)?.home.dir.join('/')}`
    if (!account || sameAccountFolder(account.folder, usualFolder) || cleanAccounts([...accounts, account]).length === accounts.length) return setRefused(true)
    save([...accounts, account])
    setName('')
    setFolder('')
  }
  const [refused, setRefused] = useState(false)
  useEffect(() => setRefused(false), [name, folder])
  return (
    <details className="agent-env agent-accounts" open={accounts.length > 0 || undefined}>
      <summary>{t('Accounts')}</summary>
      {accounts.length > 0 && (
        <ul>
          {accounts.map((a) => (
            <AccountRow key={a.folder} vendor={vendor} account={a} settings={props.settings} onRemove={() => save(accounts.filter((x) => x !== a))} />
          ))}
        </ul>
      )}
      {accounts.length < ACCOUNTS_MAX && (
        <div className="agent-add">
          <input value={name} placeholder={t('Name')} aria-label={t('Account name')} spellCheck={false} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <input
            value={folder}
            placeholder={`${usual}-work`}
            aria-label={t('Account folder')}
            spellCheck={false}
            onChange={(e) => setFolder(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void add()}
          />
          <button type="button" className="mini" onClick={() => void add()} disabled={!name.trim() || !folder.trim()}>
            {t('Add account')}
          </button>
        </div>
      )}
      {refused && <p className="hint" role="alert">{t('Use a name and a full folder path that no other account here has.')}</p>}
      <p className="hint">{t('Each account has a folder of its own for its sign-in, settings and conversations. Choose one on the New session page, and sign in there with {agent} itself. Oyakata does not read or store the sign-in.', { agent: vendorProgram(vendor) })}</p>
    </details>
  )
}

function AccountRow(props: { vendor: VendorId; account: VendorAccount; settings: AppSettings | undefined; onRemove: () => void }) {
  const { vendor, account } = props
  const { check } = useAgentCheck(vendor, vendorCommand(props.settings, vendor), undefined, true, account.folder)
  const signedIn = check?.installed === false ? undefined : check?.signIn
  return (
    <li>
      <span>{account.name}</span> <code title={account.folder}>{account.folder}</code>
      {signedIn === 'signed-in' && <span className="hint">{t('Signed in')}</span>}
      {signedIn === 'signed-out' && <span className="hint">{t('Not signed in')}</span>}
      <button type="button" className="mini" aria-label={t('Remove {name}', { name: account.name })} title={t('Its folder and conversations stay. Sessions started with it keep it.')} onClick={props.onRemove}>
        {t('Remove')}
      </button>
    </li>
  )
}

/** Whether the agent is in the new session list: one found here and not used can be left out. */
function ShownInList(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  return (
    <label className="agent-shown">
      <input type="checkbox" checked={agentShown(props.settings, props.vendor)} onChange={(e) => props.update((s) => setAgentShown(s, props.vendor, e.target.checked))} />
      {t('Show on the New session page')}
    </label>
  )
}

function ExtraAgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update; found: boolean | null; onRemove?: () => void }) {
  const { vendor } = props
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <label>
        <span className="agent-name">{vendorProgram(vendor)}</span>
        <input
          value={draft}
          placeholder={vendorById(vendor).command}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="agent-status">
        <span className="hint">{props.found === null ? t('Checking…') : props.found ? t('Found') : t('Not installed')}</span>
      </div>
      {props.found && <ShownInList vendor={vendor} settings={props.settings} update={props.update} />}
      <EnvField vendor={vendor} settings={props.settings} update={props.update} />
      {props.onRemove && (
        <button className="mini" onClick={props.onRemove}>
          {t('Remove')}
        </button>
      )}
    </li>
  )
}

/** Adds a program of the person's own as an agent: a name and the command it starts with. */
function AddAgentForm(props: { custom: CustomAgent[]; update: Update }) {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const entry: CustomAgent = { id: newCustomAgentId(name, props.custom.map((a) => a.id)), label: name, command }
  const ok = validCustomAgents([entry]) !== undefined && props.custom.length < 12
  const add = () => {
    if (!ok) return
    props.update((s) => updateSettings(s, { customAgents: [...props.custom, entry] }))
    setName('')
    setCommand('')
  }
  return (
    <div className="agent-add" {...settingTarget('agent-add')}>
      <input value={name} placeholder={t('Name')} aria-label={t('Name')} spellCheck={false} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <input
        value={command}
        placeholder={t('Command, for example mytool --flag')}
        aria-label={t('Command')}
        spellCheck={false}
        onChange={(e) => setCommand(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()}
      />
      <button className="mini" onClick={add} disabled={!ok}>
        {t('Add your own')}
      </button>
    </div>
  )
}

/**
 * The shell Shell sessions start, with its arguments. Agents keep starting in the default
 * shell, whose syntax their commands are written for.
 */
function ShellRow(props: { settings: AppSettings | undefined; update: Update }) {
  const [draft, setDraft] = useState(props.settings?.shell ?? '')
  const [wsl, setWsl] = useState(false)
  const [gitBash, setGitBash] = useState<string | null>(null)
  const windows = window.oyakata.platform === 'win32'
  useEffect(() => {
    if (!windows) return
    let live = true
    void window.oyakata.findGitBash().then((found) => {
      if (live) setGitBash(found)
    })
    void window.oyakata.hasWindowsWslShell().then((available) => {
      if (live) setWsl(available)
    })
    return () => { live = false }
  }, [windows])
  const presets = [
    { command: '', label: 'System default' },
    ...WINDOWS_SHELL_PRESETS.filter((preset) => (wsl || preset.id !== 'wsl') && (gitBash || preset.id !== 'git-bash'))
      .map((preset) => ({ command: windowsShellCommand(preset, gitBash), label: preset.label })),
  ]
  const isPreset = presets.some((preset) => preset.command === draft)
  const save = (command: string) => props.update((s) => setShellCommand(s, command))
  return (
    <li className="agent-row shell-row" {...settingTarget('agent-shell')}>
      {windows && (
        <label>
          <span className="agent-name">{t('Shell preset')}</span>
          <select
            value={isPreset ? draft : 'custom'}
            onChange={(e) => {
              const command = e.currentTarget.value
              setDraft(command)
              save(command)
            }}
          >
            {presets.map(({ command, label }) => <option key={command} value={command}>{t(label)}</option>)}
            {!isPreset && <option value="custom" disabled>{t('Custom command')}</option>}
          </select>
        </label>
      )}
      <label>
        <span className="agent-name">{t(vendorById('shell').label)}</span>
        <input
          value={draft}
          placeholder={windows ? 'powershell.exe -NoLogo' : '$SHELL -l'}
          spellCheck={false}
          aria-label={t('Shell and its arguments')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => save(draft)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <p className="hint">{t('The shell that Shell sessions run, with its arguments. Put a path with spaces in quotes. New Shell sessions use it; agents start in the default shell.')}</p>
    </li>
  )
}

function AgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const { vendor } = props
  const command = vendorCommand(props.settings, vendor)
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const { check, recheck } = useAgentCheck(vendor, command, undefined, true)
  const updateVersion = useAgentUpdate(vendor, command, check?.installed)
  const updateLine = updateVersion ? setupLine(vendor, 'update', window.oyakata.platform, command) : null
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <label>
        <span className="agent-name">{vendorProgram(vendor)}</span>
        <input
          value={draft}
          placeholder={vendorById(vendor).command}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="agent-status">
        <SignInNote vendor={vendor} command={command} check={check} />
        <button className="mini" onClick={recheck} disabled={!check}>
          {t('Check again')}
        </button>
      </div>
      {updateVersion && updateLine && (
        <p className="hint agent-update" role="note">
          {t('{agent} {version} is available.', { agent: vendorProgram(vendor), version: updateVersion })} {t('Type this in a terminal:')} <code>{updateLine}</code>{' '}
          <CopyTextButton label="Copy command" read={() => updateLine} />
        </p>
      )}
      <ShownInList vendor={vendor} settings={props.settings} update={props.update} />
      {hasAccounts(vendor) && <AccountRows vendor={vendor} settings={props.settings} update={props.update} />}
      <EnvField vendor={vendor} settings={props.settings} update={props.update} />
    </li>
  )
}

function FontFamilySetting(props: { id: string; label: string; value?: string; placeholder: string; save: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="setting" {...settingTarget(props.id)}>
      <label className="setting-name" htmlFor={props.id}>{t(props.label)}</label>
      <div className="stepper">
        <input
          id={props.id}
          className="setting-text"
          value={draft ?? props.value ?? ''}
          placeholder={props.placeholder}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft !== null) props.save(draft)
            setDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }}
        />
        {props.value && <button className="link" onClick={() => props.save('')}>{t('Reset')}</button>}
      </div>
    </div>
  )
}

function TerminalGroup(props: { settings: AppSettings | undefined; update: Update }) {
  const size = terminalFontSize(props.settings)
  const [sizeDraft, setSizeDraft] = useState<string | null>(null)
  const scrollback = terminalScrollback(props.settings)
  const setSize = (terminalFontSize: number) => props.update((s) => updateSettings(s, { terminalFontSize }))
  const commitSize = () => {
    setSizeDraft(null)
    if (!sizeDraft) return
    const value = Number(sizeDraft)
    if (!Number.isFinite(value)) return
    const next = terminalFontSize({ terminalFontSize: value })
    if (next !== size) setSize(next)
  }
  return (
    <>
      <h2>{t('Terminal')}</h2>
      <div className="setting" {...settingTarget('terminal-text-size')}>
        <span className="setting-name" id="font-label">
          {t('Terminal text size')}
        </span>
        <div className="stepper" role="group" aria-labelledby="font-label">
          <button aria-label={t('Smaller')} title={t('Smaller')} disabled={size <= TERMINAL_FONT_SIZE.min} onClick={() => setSize(size - 1)}>
            −
          </button>
          <input
            className="terminal-size-input"
            type="number"
            min={TERMINAL_FONT_SIZE.min}
            max={TERMINAL_FONT_SIZE.max}
            step={1}
            aria-labelledby="font-label"
            value={sizeDraft ?? size}
            onChange={(e) => setSizeDraft(e.currentTarget.value)}
            onBlur={commitSize}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              e.currentTarget.blur()
            }}
          />
          <span aria-hidden="true">px</span>
          <button aria-label={t('Larger')} title={t('Larger')} disabled={size >= TERMINAL_FONT_SIZE.max} onClick={() => setSize(size + 1)}>
            ＋
          </button>
          {size !== TERMINAL_FONT_SIZE.default && (
            <button className="link" onClick={() => setSize(TERMINAL_FONT_SIZE.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </div>
      <TerminalLookSettings settings={props.settings} update={props.update} />
      <div className="setting" {...settingTarget('terminal-scrollback')}>
        <span className="setting-name" id="scrollback-label">
          {t('Terminal scrollback')}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="scrollback-label">
          {TERMINAL_SCROLLBACK_CHOICES.map((lines) => (
            <button
              key={lines}
              role="radio"
              aria-checked={lines === scrollback}
              className={lines === scrollback ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { terminalScrollback: lines }))}
            >
              {t('{n} lines', { n: lines.toLocaleString('en-US') })}
            </button>
          ))}
        </div>
      </div>
      <p className="hint setting-note">{t('Each terminal keeps this many lines to scroll back to. More use more memory.')}</p>
      <div className="setting" {...settingTarget('terminal-clipboard')}>
        <span className="setting-name">{t('Terminal clipboard')}</span>
        <div className="checks">
          <label className="check">
            <input
              type="checkbox"
              checked={terminalClipboardWrites(props.settings)}
              onChange={(e) => props.update((s) => updateSettings(s, { terminalClipboardWrites: e.target.checked }))}
            />
            {t('Let programs in a terminal copy to the clipboard (OSC 52)')}
          </label>
        </div>
      </div>
      <p className="hint setting-note">{t('Editors, tmux and agents copy this way. They can never read the clipboard.')}</p>
      {window.oyakata.platform === 'darwin' && (
        <div className="setting" {...settingTarget('terminal-yen-key')}>
          <span className="setting-name">{t('Japanese yen key')}</span>
          <label className="check">
            <input
              type="checkbox"
              checked={props.settings?.terminalYenBackslash === true}
              onChange={(e) => props.update((s) => updateSettings(s, { terminalYenBackslash: e.target.checked }))}
            />
            {t('Send a backslash from the yen key in terminals')}
          </label>
        </div>
      )}
    </>
  )
}

/** The terminals' font, line spacing, padding and cursor, below their text size. */
function TerminalLookSettings(props: { settings: AppSettings | undefined; update: Update }) {
  const look = terminalLook(props.settings)
  const themeFile = useRef<HTMLInputElement>(null)
  const [themeError, setThemeError] = useState(false)
  const choice = props.settings?.terminalColorTheme ?? 'match'
  const imported = Object.keys(props.settings?.terminalPalettes ?? {})
  const importPalette = async (file: File) => {
    setThemeError(false)
    try {
      if (file.size > 64 * 1024) {
        setThemeError(true)
        return
      }
      const content = await file.text()
      const yaml = /\.ya?ml$/i.test(file.name)
      const palette = yaml
        ? await import('js-yaml').then(({ load, JSON_SCHEMA }) => readYamlPalette(load(content, { schema: JSON_SCHEMA })))
        : readKeyValuePalette(content)
      if (!palette) {
        setThemeError(true)
        return
      }
      props.update((state) => addTerminalPalette(state, file.name.replace(/\.ya?ml$/i, ''), palette))
    } catch {
      setThemeError(true)
    }
  }
  const setHeight = (terminalLineHeight: number) => props.update((s) => updateSettings(s, { terminalLineHeight }))
  const setPadding = (terminalPadding: number) => props.update((s) => updateSettings(s, { terminalPadding }))
  const step = TERMINAL_LINE_HEIGHT.step
  return (
    <>
      <div className="setting" {...settingTarget('terminal-color-theme')}>
        <label className="setting-name" htmlFor="terminal-color-theme">{t('Terminal color theme')}</label>
        <div className="stepper">
          <select id="terminal-color-theme" value={choice} onChange={(event) => {
            const terminalColorTheme = event.currentTarget.value as TerminalColorTheme | 'match'
            props.update((state) => updateSettings(state, { terminalColorTheme }))
          }}>
            <option value="match">{t('Match the app theme')}</option>
            {TERMINAL_COLOR_THEMES.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
            {imported.map((id) => <option key={id} value={id}>{id.slice('import:'.length)}</option>)}
          </select>
          <button className="link" title={t('Choose a Ghostty theme file or a Warp YAML theme')} onClick={() => themeFile.current?.click()}>{t('Import theme…')}</button>
          {choice.startsWith('import:') && (
            <button className="link" onClick={() => props.update((state) => removeTerminalPalette(state, choice))}>{t('Remove theme')}</button>
          )}
          <input type="file" ref={themeFile} hidden onChange={(event) => {
            const [file] = event.currentTarget.files ?? []
            event.currentTarget.value = ''
            if (file) void importPalette(file)
          }} />
          {themeError && <span role="status">{t('Could not read the theme colors.')}</span>}
        </div>
      </div>
      <FontFamilySetting id="terminal-font" label="Terminal font" value={props.settings?.terminalFontFamily}
        placeholder={TERMINAL_FONT_FAMILY_DEFAULT} save={(terminalFontFamily) => props.update((s) => updateSettings(s, { terminalFontFamily }))} />
      <div className="setting" {...settingTarget('terminal-line-spacing')}>
        <span className="setting-name" id="term-line-label">
          {t('Terminal line spacing')}
        </span>
        <div className="stepper" role="group" aria-labelledby="term-line-label">
          <button aria-label={t('Less')} title={t('Less')} disabled={look.lineHeight <= TERMINAL_LINE_HEIGHT.min} onClick={() => setHeight(look.lineHeight - step)}>
            −
          </button>
          <output aria-live="polite">{look.lineHeight.toFixed(1)}</output>
          <button aria-label={t('More')} title={t('More')} disabled={look.lineHeight >= TERMINAL_LINE_HEIGHT.max} onClick={() => setHeight(look.lineHeight + step)}>
            ＋
          </button>
          {look.lineHeight !== TERMINAL_LINE_HEIGHT.default && (
            <button className="link" onClick={() => setHeight(TERMINAL_LINE_HEIGHT.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </div>
      <div className="setting" {...settingTarget('terminal-padding')}>
        <span className="setting-name" id="term-padding-label">
          {t('Terminal padding')}
        </span>
        <div className="stepper" role="group" aria-labelledby="term-padding-label">
          <button aria-label={t('Less')} title={t('Less')} disabled={look.padding <= TERMINAL_PADDING.min} onClick={() => setPadding(look.padding - TERMINAL_PADDING.step)}>
            −
          </button>
          <output aria-live="polite">{look.padding}px</output>
          <button aria-label={t('More')} title={t('More')} disabled={look.padding >= TERMINAL_PADDING.max} onClick={() => setPadding(look.padding + TERMINAL_PADDING.step)}>
            ＋
          </button>
          {look.padding !== TERMINAL_PADDING.default && (
            <button className="link" onClick={() => setPadding(TERMINAL_PADDING.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </div>
      <div className="setting" {...settingTarget('terminal-cursor')}>
        <span className="setting-name" id="term-cursor-label">
          {t('Terminal cursor')}
        </span>
        <div className="stepper">
        <div className="segmented" role="radiogroup" aria-labelledby="term-cursor-label">
          {TERMINAL_CURSOR_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === look.cursor}
              className={choice.id === look.cursor ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { terminalCursor: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={look.cursorBlink} onChange={(e) => props.update((s) => updateSettings(s, { terminalCursorBlink: e.target.checked }))} />
          {t('Blink')}
        </label>
        </div>
      </div>
    </>
  )
}

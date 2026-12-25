// The settings screen. It lists a few
// groups on the left and shows one at a time; every change is saved at once,
// so there is no Save button and nothing to hand-edit.

import { type ClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react'
import {
  BROWSER_IDLE_HOURS,
  BROWSER_ZOOM_STEPS,
  clearLocalHistory,
  DEFAULT_BROWSER_IDLE_HOURS,
  defaultVendor,
  defaultSessionView,
  hasLaunchOptions,
  allowsSkippingPermissions,
  compactsIdleClaude,
  continuesAfterRestart,
  continuesLimitedChats,
  suggestsPrompts,
  followUpsOf,
  sendsWithModifierEnter,
  FOLLOW_UP_CHOICES,
  keysForPlatform,
  lowersAgentPriority,
  keepsProcessorsFree,
  installsUpdatesOnQuit,
  updateChannelOf,
  updateModeOf,
  type UpdateMode,
  type UpdateChannel,
  archivesFinishedPullRequests,
  hidesBotsSection,
  hidesDetachedWorktrees,
  notificationDelivery,
  cleanBadgeText,
  NOTIFICATION_SOUNDS,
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
  setVendorSessionView,
  canStartAsChat,
  envFromDotenv,
  setVendorEnv,
  unusedEnvLines,
  CHAT_TEXT_CHOICES,
  chatTextSize,
  CHAT_WIDTH_CHOICES,
  chatWidth,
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
  setWorktreeArchive,
  setWorktreeSetup,
  worktreeArchive,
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
  isHere,
} from '@oyakata/core'
import { LaunchOptionFields, SignInNote, useAgentCheck, useAgentUpdate } from './agents'
import { CopyTextButton } from './chatMarkdown'
import type { AppInfo, MemorySnapshot, ProjectTools, UpdateStatus } from '../../shared/api'
import { dateLocale, t, tAt } from './i18n'
import { CodexMcpServers } from './codexMcpServers'
import { McpServers } from './mcpServers'
import { NotificationTry } from './notificationTry'
import { InstructionFiles } from './instructionFilesList'
import { SettingRow, SwitchRow } from './settingRow'
import { SettingsFileSettings } from './settingsFile'
import { ProjectFoldersSetting } from './projectFoldersSetting'
import { PlusIcon } from './badges'
import { KeepAwakeSetting } from './keepAwake'
import { PhoneGroup } from './mobileSettings'
import { BrowserSiteDataDialog } from './browserSiteData'
import { roomText } from './roomText'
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
    'diff-colors': ['Diff colors', 'Red & green', 'Blue & orange'],
    'interface-density': ['Interface density', 'Compact spacing'],
    language: 'Language',
    'app-font': 'Interface font',
    'editor-font': 'Editor font',
    'editor-minimap': 'Editor minimap',
    'editor-final-newline': 'Insert final newline on save',
    'editor-format-on-save': ['Format on save', 'JSON', 'CSS', 'HTML', 'JavaScript', 'TypeScript'],
    'chat-text-size': 'Chat text size',
    'chat-width': 'Chat width',
    'send-key': 'Send messages with',
    'browser-links': ['Open web links in', 'Built-in browser'],
    'terminal-url-click': 'Terminal URL clicks',
    'browser-user-agent': ['Browser user agent', 'Built-in browser'],
    'browser-zoom': ['Default zoom', 'Built-in browser'],
    'browser-memory': ['Memory Saver', 'Built-in browser'],
    'browser-profiles': ['Browser profiles', 'Built-in browser'],
    'browser-data': ['Clear browsing data', 'Built-in browser', 'Cookies', 'Cache', 'Site data', 'Browsing history'],
    'usage-visibility': ['Subscription usage', 'Status bar', ...USAGE_VENDORS.map((vendor) => vendorById(vendor).label)],
    'show-bots': ['Show Bots in the sidebar', 'Bots'],
    notifications: 'Notifications',
    ...(window.oyakata.platform === 'win32' || window.oyakata.platform === 'darwin' ? { 'open-at-login': ['Open at login', 'Startup'] } : {}),
    'keep-awake': 'Keep computer awake',
    'agent-priority': ['Run agents at low priority', 'Priority'],
    ...(window.oyakata.platform === 'win32' ? { 'keep-processors-free': ['Keep processors free for using the computer', 'CPU'] } : {}),
    resources: ['Memory usage', 'Resources'],
    updates: 'Updates',
    'usage-data': ['Share usage counts', 'Privacy'],
    'settings-export': ['Export', 'Settings file', 'Backup', 'New computer'],
    'settings-import': ['Import', 'Settings file', 'Restore', 'New computer'],
    version: 'Version',
    'update-source': 'Update from',
    'update-mode': ['Automatic updates', 'Download automatically', 'Notify only', 'Off'],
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
    'repository-preferences': ['Repository preferences', 'Create worktrees from', 'Other folders', 'Sidebar badge'],
    'worktree-setup': 'Setup command for new worktrees',
    'worktree-archive': 'Archive command',
    'github-budget': 'GitHub API budget',
  },
  agents: {
    ...Object.fromEntries(VENDORS.map((v) => [`agent-${v.id}`, hasAccounts(v.id) ? [vendorProgram(v.id), 'Accounts'] : vendorProgram(v.id)])),
    'allow-skipping-permissions': ['Permissions', 'Allow agents to run without asking'],
    'agent-status-hooks': 'Agent status hooks',
    'follow-ups': ['Messages sent while an agent works', 'Queue', 'Steer', 'After the turn', 'Into the turn', 'Ctrl+Enter'],
    'compact-idle-claude': ['Compact idle Claude conversations', 'Compact'],
    'continue-limited-chats': ['Continue chats when the usage limit resets', 'Usage limit'],
    'continue-after-restart': ['Continue interrupted work after a restart', 'Resume'],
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
    'terminal-bold-bright': 'Bold text in bright colors',
    'terminal-scrollback': 'Terminal scrollback',
    'terminal-clipboard': 'Terminal clipboard',
    ...(window.oyakata.platform === 'darwin' ? { 'terminal-yen-key': 'Japanese yen key' } : {}),
  },
}

const settingTarget = (name: string) => ({ 'data-setting': name, tabIndex: -1 })
const searchText = (text: string) => text.normalize('NFKC').toLowerCase().trim()

/** `folder`: opened from a project's menu, at that project's repository preferences. */
export function SettingsDialog(props: { state: AppState; update: Update; onClose: () => void; folder?: string; agent?: VendorId }) {
  const [group, setGroup] = useState<GroupId>(props.folder ? 'new-sessions' : props.agent ? 'agents' : 'general')
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<string | null>(props.folder ? 'repository-preferences' : props.agent ? `agent-${props.agent}` : null)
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
    <div className="modal-backdrop centered" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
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
              {group === 'general' && <GeneralGroup state={props.state} settings={settings} shareUsageCounts={props.state.shareUsageCounts} update={props.update} />}
              {group === 'new-sessions' && <NewSessionsGroup state={props.state} settings={settings} update={props.update} folder={props.folder} />}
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

function GeneralGroup(props: { state: AppState; settings: AppSettings | undefined; shareUsageCounts?: boolean; update: Update }) {
  const hiddenUsage = useHiddenUsageVendors()
  const theme = themeSetting(props.settings)
  const language = languageSetting(props.settings)
  const chatText = chatTextSize(props.settings)
  const chatColumn = chatWidth(props.settings)
  const soundVolume = props.settings?.notificationVolume ?? 100
  const trySound = (volume: number) => window.oyakata.playNotificationSound(props.settings?.notificationSound ?? '', volume)
  return (
    <>
      <h2>{t('General')}</h2>
      <SettingRow {...settingTarget('theme')} name={t('Theme')} nameId="theme-label">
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
      </SettingRow>
      <SettingRow {...settingTarget('accent-color')} name={t('Accent color')} htmlFor="accent-color">
        <select id="accent-color" value={props.settings?.accentColor ?? ''}
          onChange={(e) => {
            const accentColor = cleanAccentColor(e.currentTarget.value)
            props.update((s) => updateSettings(s, { accentColor }))
          }}>
          <option value="">{t('Default')}</option>
          <option value="blue">{t('Blue')}</option>
          <option value="purple">{t('Purple')}</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('diff-colors')} name={t('Diff colors')} htmlFor="diff-colors">
        <select id="diff-colors" value={props.settings?.diffColors ?? ''}
          onChange={(e) => {
            const diffColors = e.currentTarget.value === 'blue-orange' ? 'blue-orange' : undefined
            props.update((s) => updateSettings(s, { diffColors }))
          }}>
          <option value="">{t('Red & green')}</option>
          <option value="blue-orange">{t('Blue & orange')}</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('interface-density')} name={t('Interface density')} htmlFor="interface-density">
        <select id="interface-density" value={props.settings?.interfaceDensity ?? ''}
          onChange={(e) => {
            const interfaceDensity = e.currentTarget.value === 'compact' ? 'compact' : undefined
            props.update((s) => updateSettings(s, { interfaceDensity }))
          }}>
          <option value="">{t('Standard')}</option>
          <option value="compact">{t('Compact spacing')}</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('language')} name={t('Language')} nameId="language-label">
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
      </SettingRow>
      <FontFamilySetting id="app-font" label="Interface font" value={props.settings?.appFontFamily}
        placeholder={t('System font')} save={(appFontFamily) => props.update((s) => updateSettings(s, { appFontFamily }))} />
      <FontFamilySetting id="editor-font" label="Editor font" value={props.settings?.editorFontFamily}
        placeholder={t('Follow terminal font')} save={(editorFontFamily) => props.update((s) => updateSettings(s, { editorFontFamily }))} />
      <SwitchRow {...settingTarget('editor-minimap')} name={t('Editor minimap')}
        checked={props.settings?.editorMinimap === true}
        onChange={(on) => props.update((s) => updateSettings(s, { editorMinimap: on }))} />
      <SwitchRow {...settingTarget('editor-final-newline')} name={t('Insert final newline on save')}
        checked={props.settings?.editorFinalNewline === true}
        onChange={(on) => props.update((s) => updateSettings(s, { editorFinalNewline: on }))} />
      <SwitchRow {...settingTarget('editor-format-on-save')} name={t('Format on save')}
        note={keysForPlatform(t('For JSON, CSS, HTML, JavaScript and TypeScript, with the editor’s own formatters. It formats when you press Ctrl+S or Save; auto save leaves the text as it is.'))}
        checked={props.settings?.editorFormatOnSave === true}
        onChange={(on) => props.update((s) => updateSettings(s, { editorFormatOnSave: on }))} />
      <SwitchRow {...settingTarget('show-bots')} name={t('Show Bots in the sidebar')}
        note={t('Shown with no bot made too, so there is a way in. Turn off to hide the group until you make one.')}
        checked={!hidesBotsSection(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { hideBotsSection: !on }))} />
      <SettingRow {...settingTarget('usage-visibility')} name={t('Subscription usage')} nameId="usage-visibility-label"
        note={t('Hiding an agent removes it from the bar. Oyakata may still check its usual account’s usage, to keep an active bot within its limit.')}>
        <div className="stepper" role="group" aria-labelledby="usage-visibility-label">
          {USAGE_VENDORS.map((vendor) => (
            <label className="check" key={vendor}>
              <input type="checkbox" checked={!hiddenUsage.includes(vendor)} onChange={(e) => setUsageVisible(vendor, e.target.checked)} />
              {vendorById(vendor).label}
            </label>
          ))}
        </div>
      </SettingRow>
      <SettingRow {...settingTarget('chat-text-size')} name={t('Chat text size')} nameId="chat-text-label">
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
      </SettingRow>
      <SettingRow {...settingTarget('chat-width')} name={t('Chat width')} nameId="chat-width-label">
        <div className="segmented" role="radiogroup" aria-labelledby="chat-width-label">
          {CHAT_WIDTH_CHOICES.map((choice) => (
            <button
              key={choice.id}
              role="radio"
              aria-checked={choice.id === chatColumn}
              className={choice.id === chatColumn ? 'on' : ''}
              onClick={() => props.update((s) => updateSettings(s, { chatWidth: choice.id }))}
            >
              {t(choice.label)}
            </button>
          ))}
        </div>
      </SettingRow>
      <SwitchRow {...settingTarget('send-key')} name={t('Send messages with')} says={keysForPlatform(t('Ctrl+Enter (Enter adds a new line)'))}
        checked={sendsWithModifierEnter(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { sendWithModifierEnter: on }))} />
      <SettingRow {...settingTarget('notifications')} name={t('Notifications')}
        note={window.oyakata.platform === 'darwin'
          ? t('Not sent for the session you are viewing while Oyakata is in the foreground. Unread sessions are shown in bold and counted on the Dock.')
          : t('Not sent for the session you are viewing while Oyakata is in the foreground. Unread sessions are shown in bold and counted on the taskbar.')}
        below={<NotificationTry />}>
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
          <label className="check">
            {t('Notification sound')}
            <select
              aria-label={t('Notification sound')}
              value={props.settings?.notificationSound ?? ''}
              onChange={(e) => {
                const sound = e.target.value
                props.update((s) => updateSettings(s, { notificationSound: sound }))
                if (sound) window.oyakata.playNotificationSound(sound, soundVolume)
              }}
            >
              <option value="">{t('System default')}</option>
              {NOTIFICATION_SOUNDS.map((sound) => (
                <option key={sound.id} value={sound.id}>{t(sound.label)}</option>
              ))}
            </select>
          </label>
          {props.settings?.notificationSound && (
            <label className="check">
              {t('Sound volume')}
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                aria-label={t('Sound volume')}
                value={soundVolume}
                onChange={(e) => {
                  const volume = Number(e.target.value)
                  props.update((s) => updateSettings(s, { notificationVolume: volume }))
                }}
                onPointerUp={(e) => trySound(Number(e.currentTarget.value))}
                onKeyUp={(e) => trySound(Number(e.currentTarget.value))}
              />
              <span aria-hidden="true">{soundVolume}%</span>
              <button type="button" onClick={() => trySound(soundVolume)}>{t('Play sound')}</button>
            </label>
          )}
        </div>
      </SettingRow>
      <OpenAtLoginSetting />
      <KeepAwakeSetting settings={props.settings} update={props.update} />
      <SwitchRow {...settingTarget('agent-priority')} name={t('Run agents at low priority')}
        note={window.oyakata.platform === 'win32'
          ? t('Agents, and the builds and tests they start, give way to what you are doing, and still use the time you leave unused. Applies at once to agents running and what they have started.')
          : t('Agents, and the builds and tests they start, give way to what you are doing, and still use the time you leave unused. Turned on, it applies at once to agents running; turned off, to agents started next.')}
        checked={lowersAgentPriority(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { lowerAgentPriority: on }))} />
      {window.oyakata.platform === 'win32' && (
        <SwitchRow {...settingTarget('keep-processors-free')} name={t('Keep processors free for using the computer')}
          note={t('Agents, and what they start, use three quarters of the processors, leaving the rest for you. Low priority already lets what you do go first; this keeps processors free as well, and agents get less done meanwhile. Applies at once.')}
          checked={keepsProcessorsFree(props.settings)}
          onChange={(on) => props.update((s) => updateSettings(s, { keepProcessorsFree: on }))} />
      )}
      <MemorySettings />
      <BrowserSettings settings={props.settings} update={props.update} />
      <UpdateSettings settings={props.settings} update={props.update} />
      <UsageDataSetting enabled={props.shareUsageCounts !== false} update={props.update} />
      <SettingsFileSettings state={props.state} update={props.update} />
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
    <SwitchRow {...settingTarget('open-at-login')} name={t('Open at login')}
      note={on === null
        ? t('Development builds do not open at login.')
        : platform === 'darwin'
          ? t('When you log in, Oyakata starts in the menu bar without a window, so your phone and scheduled tasks reach it after a restart.')
          : t('When you sign in to Windows, Oyakata starts by its icon at the bottom right without a window, so your phone and scheduled tasks reach it after a restart.')}
      checked={on === true} disabled={on == null} onChange={change} />
  )
}

function UsageDataSetting({ enabled, update }: { enabled: boolean; update: Update }) {
  const [block, setBlock] = useState<'environment' | 'build' | null>(null)
  useEffect(() => { void window.oyakata.telemetryBlock().then(setBlock) }, [])
  return (
    <section>
      <h3 className="setting-group">{t('Privacy')}</h3>
      <SwitchRow {...settingTarget('usage-data')} name={t('Share usage counts')}
        note={block === 'environment' ? t('An environment variable has turned off collection.')
          : block === 'build' ? t('This build or test run does not send usage counts.')
          : t('Sends daily feature and failure counts and, in hours with activity, a sign that the app is in use, with a random installation ID, to PostHog in the US, which works out your approximate location from the connection. No conversation content is included.')}
        checked={enabled}
        onChange={(shareUsageCounts) => update((s) => ({ ...s, shareUsageCounts }))} />
    </section>
  )
}

function MemorySettings() {
  const [sample, setSample] = useState<MemorySnapshot | null>()
  const [busy, setBusy] = useState(false)
  const gib = (bytes: number) => (bytes / 1024 ** 3).toLocaleString(dateLocale(), { maximumFractionDigits: 1 })
  const measure = async () => {
    setBusy(true)
    setSample(await window.oyakata.memorySnapshot().catch(() => null))
    setBusy(false)
  }
  return (
    <section aria-label={t('Memory usage')}>
      <h3 className="setting-group" {...settingTarget('resources')}>{t('Memory usage')}</h3>
      <SettingRow name={t('Resources')}
        below={sample === null ? <p className="hint" role="status">{t('Memory usage could not be read.')}</p> : sample && <div role="status">
          <p>{t('Computer memory: {free} GiB free of {total} GiB', { free: gib(sample.freeBytes), total: gib(sample.totalBytes) })}</p>
          {sample.appWorkingSetBytes !== null && <>
            <p>{t('Oyakata windows and services: {amount} MiB', { amount: Math.round(sample.appWorkingSetBytes / 1024 ** 2) })}</p>
            <p className="hint">{t('The sum of Electron’s working sets; shared memory can be counted more than once. Agents and the session host are not included.')}</p>
          </>}
        </div>}>
        <button type="button" className="mini" disabled={busy} onClick={() => void measure()}>
          {t(sample ? 'Refresh memory readings' : 'Measure memory usage')}
        </button>
      </SettingRow>
    </section>
  )
}

function BrowserSettings({ settings, update }: { settings?: AppSettings; update: Update }) {
  const [confirmData, setConfirmData] = useState(false)
  return (
    <section aria-label={t('Built-in browser')}>
      <h3 className="setting-group">{t('Built-in browser')}</h3>
      <SettingRow {...settingTarget('browser-links')} name={t('Open web links in')} htmlFor="browser-links"
        note={keysForPlatform(t('To open a link in the other browser, Shift+click it in a chat, or Ctrl+Shift+click it in a terminal.'))}>
        <select id="browser-links" value={settings?.browserLinksInApp ? 'built-in' : 'system'}
          onChange={(e) => { const { value } = e.target; update((s) => updateSettings(s, { browserLinksInApp: value === 'built-in' })) }}>
          <option value="system">{t('System browser')}</option>
          <option value="built-in">{t('Built-in browser')}</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('terminal-url-click')} name={t('Terminal URL clicks')} htmlFor="terminal-url-click">
        <select id="terminal-url-click" value={settings?.terminalUrlClick ?? 'menu'} onChange={(e) => {
          const value = e.target.value
          update((s) => updateSettings(s, { terminalUrlClick: value === 'open' || value === 'modifier' ? value : 'menu' }))
        }}>
          <option value="menu">{t('Show link actions')}</option>
          <option value="open">{t('Open directly')}</option>
          <option value="modifier">{t('Require Ctrl or Command')}</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('browser-user-agent')} name={t('Browser user agent')} htmlFor="browser-user-agent">
        <select id="browser-user-agent" value={settings?.cleanBrowserUserAgent ? 'chromium' : 'native'}
          onChange={(e) => { const { value } = e.target; update((s) => updateSettings(s, { cleanBrowserUserAgent: value === 'chromium' })) }}>
          <option value="native">{t('Native')}</option>
          <option value="chromium">Chromium</option>
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('browser-zoom')} name={t('Default zoom')} htmlFor="browser-zoom"
        note={t('The zoom pages open at. A page you zoom keeps its own.')}>
        <select id="browser-zoom" value={settings?.browserDefaultZoom ?? 1}
          onChange={(e) => { const { value } = e.target; update((s) => updateSettings(s, { browserDefaultZoom: Number(value) })) }}>
          {BROWSER_ZOOM_STEPS.map(zoom => <option key={zoom} value={zoom}>{t('{percent}%', { percent: Math.round(zoom * 100) })}</option>)}
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('browser-memory')} name={t('Memory Saver')} htmlFor="browser-memory"
        note={t('Free memory from inactive tabs after this much time. Pages reload when you return. Tabs with edits or playing media stay loaded.')}>
        <select id="browser-memory" value={settings?.browserIdleHours ?? DEFAULT_BROWSER_IDLE_HOURS}
          onChange={(e) => { const { value } = e.target; update((s) => updateSettings(s, { browserIdleHours: Number(value) })) }}>
          {BROWSER_IDLE_HOURS.map(hours => <option key={hours} value={hours}>
            {hours === 0 ? t('Off') : hours === 1 ? t('1 hour') : t('{hours} hours', { hours })}
          </option>)}
        </select>
      </SettingRow>
      <BrowserProfiles settings={settings} update={update} />
      <SettingRow {...settingTarget('browser-data')} name={t('Browsing data')}>
        <button type="button" className="mini" onClick={() => setConfirmData(true)}>{t('Clear browsing data…')}</button>
      </SettingRow>
      {confirmData && <BrowserSiteDataDialog onClearHistory={(range) => update((s) => clearLocalHistory(s, range))} onClose={() => setConfirmData(false)} />}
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
      <SettingRow name={t('Browser profiles')}
        note={t('Each profile keeps its own cookies and site data, so you can sign in to the same site as two people. Tabs agents open use the profile for new tabs.')}>
        <form className="update-row" onSubmit={(e) => { e.preventDefault(); add() }}>
          <input className="setting-text" aria-label={t('Profile name')} value={name} maxLength={40} placeholder={t('Profile name')} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="mini" disabled={!name.trim() || profiles.length >= BROWSER_PROFILES_MAX}>{t('Add profile')}</button>
        </form>
      </SettingRow>
      {profiles.map((p) => (
        <SettingRow key={p.id} name={p.name}>
          <button type="button" className="mini" onClick={() => {
            update((s) => updateSettings(s, { browserProfiles: (s.settings?.browserProfiles ?? []).filter((x) => x.id !== p.id) }))
            void window.oyakata.forgetBrowserProfile(p.id)
          }}>{t('Remove')}</button>
        </SettingRow>
      ))}
      {profiles.length > 0 && (
        <SettingRow name={t('Profile for new tabs')} htmlFor="browser-profile">
          <select id="browser-profile" value={settings?.browserProfile ?? ''} onChange={(e) => { const { value } = e.target; update((s) => updateSettings(s, { browserProfile: value })) }}>
            <option value="">{t('Default')}</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </SettingRow>
      )}
    </div>
  )
}

function statusText(status: UpdateStatus, info: AppInfo | null, onQuit: boolean, mode: UpdateMode): string {
  switch (status.kind) {
    case 'none':
      return info?.isDevBuild ? t('Development builds do not update.') : ''
    case 'checking':
      return t('Checking for updates…')
    case 'up-to-date':
      return t('Up to date.')
    case 'available':
      return t('Update {version} available.', { version: status.version })
    case 'downloading':
      return t('Downloading {version}… {percent}%', { version: status.version, percent: status.percent })
    case 'ready':
      if (status.missingRoom && status.missingOn) return t('Not enough space on {drive} to install {version}. Free up {size}, then restart.', { drive: status.missingOn, version: status.version, size: roomText(status.missingRoom) })
      if (status.missingRoom) return t('Not enough disk space to install {version}. Free up {size}, then restart.', { version: status.version, size: roomText(status.missingRoom) })
      return onQuit
        ? t('{version} is ready. It is installed when you restart or quit.', { version: status.version })
        : t('{version} is ready. It is installed when you restart.', { version: status.version })
    case 'preparing':
      if (mode === 'off') return t('{version} is being prepared. Check again later.', { version: status.version })
      return t('{version} is being prepared. Oyakata checks again by itself.', { version: status.version })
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
  const mode = updateModeOf(props.settings)
  const setMode = (next: UpdateMode) => {
    props.update((s) => updateSettings(s, { updateMode: next }))
    window.oyakata.setUpdateMode(next)
  }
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
      <SettingRow {...settingTarget('version')} name={t('Version')}
        state={<p className="hint setting-note update-status" role="status">{statusText(status, info, onQuit, mode)}</p>}>
        <div className="update-row">
          <span className="update-version">{info?.version ?? ''}</span>
          {status.kind === 'available' && (
            <button className="primary" onClick={() => window.oyakata.downloadUpdate()}>{t('Download update')}</button>
          )}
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
      </SettingRow>
      <SettingRow {...settingTarget('update-mode')} name={t('Automatic updates')} htmlFor="update-mode"
        note={t('Notify only lets you choose when to download. Off stops automatic checks. You can still check manually.')}>
        <select id="update-mode" value={mode} onChange={(e) => setMode(e.target.value as UpdateMode)}>
          <option value="download">{t('Download automatically')}</option>
          <option value="notify">{t('Notify only')}</option>
          <option value="off">{t('Off')}</option>
        </select>
      </SettingRow>
      {/* A build may come with its own folder (see updater.ts); it applies while none is chosen here. */}
      <SettingRow {...settingTarget('update-source')} name={t('Update from')}
        state={<p className="update-source" title={folder ?? info?.defaultUpdateFolder}>{folder ?? info?.defaultUpdateFolder ?? t('GitHub Releases')}</p>}>
        <div className="update-row">
          <button onClick={() => void choose()}>{folder ?? info?.defaultUpdateFolder ? t('Change folder…') : t('Use a folder…')}</button>
          {folder && (
            <button className="link" onClick={() => setFolder(null)}>
              {info?.defaultUpdateFolder ? t('Use this build’s folder') : t('Use GitHub Releases')}
            </button>
          )}
        </div>
      </SettingRow>
      {/* Only for GitHub Releases: a folder holds one build, with no channels. */}
      {!(folder ?? info?.defaultUpdateFolder) && <SettingRow {...settingTarget('update-channel')} name={t('Update channel')} htmlFor="update-channel"
        note={t(channel === 'latest'
          ? 'Each new version as soon as it is out. It may still have problems.'
          : 'Each version a day after it is out, if no serious problem was found.')}>
        <select id="update-channel" value={channel} onChange={(e) => setChannel(e.target.value === 'latest' ? 'latest' : 'stable')}>
          <option value="stable">{t('Stable (recommended)')}</option>
          <option value="latest">{tAt('Update channel', 'Latest')}</option>
        </select>
      </SettingRow>}
      <SwitchRow {...settingTarget('install-update')} name={t(INSTALL_ON_QUIT.name)} says={t(INSTALL_ON_QUIT.option)}
        note={t('Turned off, an update waits until you press Restart to update. A folder holds an installer you built yourself, with its latest.yml, so you can try a version before it is released.')}
        checked={onQuit} onChange={setOnQuit} />
    </>
  )
}

function NewSessionsGroup(props: { state: AppState; settings: AppSettings | undefined; update: Update; folder?: string }) {
  return (
    <>
      <h2>{t('New sessions')}</h2>
      <p className="hint">{t('Choose how new sessions start. Agents that only support a terminal always use it.')}</p>
      <SettingRow {...settingTarget('default-agent')} name={t('Agent')} htmlFor="default-agent">
        <select
          id="default-agent"
          value={defaultVendor(props.settings)}
          onChange={(e) => { const { value } = e.target; props.update((s) => updateSettings(s, { defaultVendor: value as VendorId })) }}
        >
          {allVendors().map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow {...settingTarget('session-view')} name={t('Start sessions in')} htmlFor="default-session-view">
        <select
          id="default-session-view"
          value={defaultSessionView(props.settings)}
          onChange={(e) => { const { value } = e.target; props.update((s) => updateSettings(s, { defaultSessionView: value as SessionView })) }}
        >
          <option value="chat">{t('Chat')}</option>
          <option value="terminal">{t('Terminal')}</option>
        </select>
      </SettingRow>
      {AGENT_VENDORS.map((v) => (
        <DefaultsRow key={v.id} vendor={v.id} settings={props.settings} update={props.update} />
      ))}
      <WorktreeSettings state={props.state} settings={props.settings} update={props.update} />
      <GitHubBudgetSetting />
      <WorktreeSetupSettings state={props.state} update={props.update} />
      <RepositoryPreferencesSettings state={props.state} update={props.update} folder={props.folder} />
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
  return <SettingRow {...settingTarget('github-budget')} name={t('GitHub API budget')}
    below={result?.ok ? <ul className="github-budget-rows">
      {result.rows.map((row) => <li key={row.kind}>{t('{kind}: {remaining} of {limit} remaining', { kind: names[row.kind], remaining: row.remaining, limit: row.limit })}
        {row.reset > 0 && <small>{t('Resets at {time}', { time: new Date(row.reset * 1000).toLocaleString(dateLocale()) })}</small>}
      </li>)}
    </ul> : result && <p className="hint" role="status">{t(result.error)}</p>}>
    <button type="button" className="mini" disabled={loading} onClick={() => void load()}>{t(loading ? 'Loading…' : 'Check budget')}</button>
  </SettingRow>
}

/** Where new sessions' worktrees go, and what their branches start with. */
function WorktreeSettings(props: { state: AppState; settings: AppSettings | undefined; update: Update }) {
  const { folder, branchPrefix } = worktreeOptions(props.settings)
  // The folder is one of this computer (see createFarWorktree): said to those who work on another machine too.
  const elsewhere = !!folder && [...props.state.sessions.map((s) => s.cwd), ...(props.settings?.trustedFolders ?? [])].some((place) => !isHere(place))
  const [draft, setDraft] = useState(props.settings?.branchPrefix ?? DEFAULT_BRANCH_PREFIX)
  const usable = cleanBranchPrefix(draft) !== undefined
  const choose = async () => {
    const picked = await window.oyakata.pickFolder()
    if (picked) props.update((s) => setWorktreeFolder(s, picked))
  }
  return (
    <>
      <h3 className="setting-group" {...settingTarget('worktrees')}>{t('Worktrees')}</h3>
      <SettingRow {...settingTarget('worktree-location')} name={t('Location')}
        state={<p className="worktree-location" title={folder}>
          {folder ? `${folder}${window.oyakata.platform === 'win32' ? '\\' : '/'}<${t('repository')}>` : t('Inside the repository (.claude/worktrees)')}
        </p>}
        note={elsewhere ? t(window.oyakata.platform === 'win32'
          ? 'For folders over SSH or in WSL, inside the repository (.claude/worktrees).'
          : 'For folders over SSH, inside the repository (.claude/worktrees).') : undefined}>
        <div className="update-row">
          <button onClick={() => void choose()}>{folder ? t('Change folder…') : t('Use a folder…')}</button>
          {folder && (
            <button className="link" onClick={() => props.update((s) => setWorktreeFolder(s, ''))}>
              {t('Inside the repository')}
            </button>
          )}
        </div>
      </SettingRow>
      <SettingRow {...settingTarget('branch-prefix')} name={t('Branch prefix')} htmlFor="branch-prefix"
        note={t('A new worktree’s branch is named {example}. Existing worktrees stay as they are.', { example: `${branchPrefix}<${t('name')}>` })}>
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
      </SettingRow>
      <SwitchRow {...settingTarget('archive-finished-pull-requests')} name={t('Archive when the pull request is finished')}
        note={t('A session waiting for a prompt is archived once the pull request of its branch is merged or closed. One whose worktree has changes that are not committed stays. The files are kept. A finished pull request left on a branch of the same name counts too.')}
        checked={archivesFinishedPullRequests(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { archiveFinishedPullRequests: on }))} />
      <SwitchRow {...settingTarget('hide-detached-worktrees')} name={t('Hide detached worktrees')}
        note={t('Sessions in worktrees with no branch checked out are left out of the sidebar list.')}
        checked={hidesDetachedWorktrees(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { hideDetachedWorktrees: on }))} />
    </>
  )
}

function RepositoryPreferencesSettings(props: { state: AppState; update: Update; folder?: string }) {
  const platform = window.oyakata.platform
  const folders = new Map<string, string>()
  for (const folder of [...props.state.sessions.map(projectFolder), ...(props.state.settings?.repositoryPreferences ?? []).map((entry) => entry.folder)]) {
    if (folder) folders.set(projectKey(folder, platform), folder)
  }
  const sorted = [...folders.values()].sort((a, b) => folderName(a).localeCompare(folderName(b)))
  const [picked, setPicked] = useState(props.folder ? projectKey(props.folder, platform) : '')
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
      <SettingRow name={t('Project')} htmlFor="repository-preference-project">
        <select id="repository-preference-project" value={projectKey(folder, platform)} onChange={(event) => setPicked(event.currentTarget.value)}>
          {sorted.map((path) => <option key={path} value={projectKey(path, platform)} title={path}>{folderName(path)}</option>)}
        </select>
      </SettingRow>
      {branches && (
        <SettingRow name={t('Create worktrees from')} htmlFor="repository-worktree-base">
          <select id="repository-worktree-base" value={base ?? ''} onChange={(event) => {
            const ref = event.currentTarget.value || undefined
            props.update((state) => setRepositoryPreference(state, branches.root, { base: ref }, platform))
          }}>
            <option value="">{t('Use the repository default')}</option>
            {base && !branches.branches.includes(base) && <option value={base} disabled>{base}</option>}
            {[...new Set(branches.branches)].map((branch) => <option key={branch} value={branch}>{branch}</option>)}
          </select>
        </SettingRow>
      )}
      <ProjectFoldersSetting state={props.state} folder={folder} update={props.update} />
      <ProjectAgentSettings state={props.state} folder={folder} update={props.update} />
      <SettingRow name={t('Sidebar badge')} htmlFor="sidebar-project-badge">
        <div className="stepper">
          <select id="sidebar-project-badge" value={badge?.shape ?? ''} onChange={(event) => {
            const shape = PROJECT_BADGES.find(({ id }) => id === event.currentTarget.value)?.id
            // Letters start as the project's initial, so there is a mark to see at once.
            const text = shape === 'text' ? badge?.text ?? cleanBadgeText(Array.from(folderName(folder))[0]?.toUpperCase()) ?? '?' : undefined
            const next = shape ? { shape, color: badge?.color ?? '#347ac6', ...(text ? { text } : {}) } : undefined
            props.update((state) => setRepositoryPreference(state, folder, { badge: next }, platform))
          }}>
            <option value="">{t('None')}</option>
            {PROJECT_BADGES.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
          {badge?.shape === 'text' && <BadgeText key={projectKey(folder, platform)} text={badge.text ?? ''}
            onChange={(text) => props.update((state) => setRepositoryPreference(state, folder, { badge: { ...badge, text } }, platform))} />}
          {badge && <input type="color" aria-label={t('Sidebar badge color')} value={badge.color} onChange={(event) => {
            const color = event.currentTarget.value
            props.update((state) => setRepositoryPreference(state, folder, { badge: { ...badge, color } }, platform))
          }} />}
        </div>
      </SettingRow>
    </>
  )
}

/** The letters or emoji of a project's mark. While emptied to type anew, the mark keeps what it had. */
function BadgeText(props: { text: string; onChange: (text: string) => void }) {
  const [typed, setTyped] = useState<string>()
  return <input type="text" size={8} aria-label={t('Letters or emoji')} placeholder={t('1–2 letters')} value={typed ?? props.text}
    onChange={(event) => {
      const value = event.currentTarget.value
      setTyped(value)
      const text = cleanBadgeText(value)
      if (text) props.onChange(text)
    }}
    onBlur={() => setTyped(undefined)} />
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
      <SettingRow name={t('Default agent')} htmlFor="repository-default-agent">
        <select id="repository-default-agent" value={own?.agent ?? ''} onChange={(event) => patch({ agent: (event.currentTarget.value || undefined) as VendorId | undefined })}>
          <option value="">{t('Use the general default ({agent})', { agent: vendorById(general).label })}</option>
          {allVendors().map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </SettingRow>
      <fieldset className="defaults-row project-defaults">
        <legend>{t('{agent} in this project', { agent: vendorById(agent).label })}</legend>
        <LaunchOptionFields vendor={agent} check={check} value={own?.launch?.[agent] ?? {}} onChange={setLaunch} />
        <p className="hint setting-note">{t('Order: the mode last used in the folder, then this project, then the general default. A field left at Default follows the general default.')}</p>
      </fieldset>
    </>
  )
}

/** Each project's command for its new worktrees, and whether the agent waits for it; and the one before a worktree is deleted. */
function WorktreeSetupSettings(props: { state: AppState; update: Update }) {
  const platform = window.oyakata.platform
  const settings = props.state.settings
  const saved = [...Object.values(settings?.worktreeSetups ?? {}), ...Object.values(settings?.worktreeArchives ?? {})]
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
      <p className="hint">{sorted.length > 0
        ? t('If the box is off, the agent starts right away and may run tests before the setup has finished.')
        : t('Projects show here once they have a session, or one being set up on the New session page.')}</p>
      {sorted.map((folder) => (
        <SetupRow key={projectKey(folder, platform)} folder={folder} settings={props.state.settings} update={props.update} />
      ))}
      <h3 className="setting-group" {...settingTarget('worktree-archive')}>{t('Archive command')}</h3>
      <p className="hint">{t('Runs in a worktree of the project before it is deleted, for example to stop its containers. If it fails or takes more than 2 minutes, the worktree is kept and you are asked.')}</p>
      <p className="hint">{t('A repository can also carry one in oyakata.yaml (scripts: archive:). It runs after you have seen and allowed it, and only when no command is set here. It receives the same variables.')}</p>
      {sorted.map((folder) => (
        <ArchiveRow key={projectKey(folder, platform)} folder={folder} settings={props.state.settings} update={props.update} />
      ))}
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
    <SettingRow className="setup-row" name={name} title={props.folder}>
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
    </SettingRow>
  )
}

function ArchiveRow(props: { folder: string; settings: AppSettings | undefined; update: Update }) {
  const platform = window.oyakata.platform
  const [draft, setDraft] = useState(worktreeArchive(props.settings, [props.folder], platform)?.command ?? '')
  const name = folderName(props.folder)
  return (
    <SettingRow className="setup-row" name={name} title={props.folder}>
      <input
        className="setup-command"
        aria-label={t('Archive command for {folder}', { folder: name })}
        value={draft}
        placeholder="docker compose down"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => props.update((s) => setWorktreeArchive(s, props.folder, draft, platform))}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </SettingRow>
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
      <SwitchRow {...settingTarget('allow-skipping-permissions')} name={t('Permissions')} says={t('Allow agents to run without asking')}
        note={t('When off, the modes that never ask (Bypass permissions, Full access) are not offered, and a session started by another session cannot use them. Sessions already running in one keep their mode.')}
        checked={allowsSkippingPermissions(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { allowSkippingPermissions: on }))} />
      <SwitchRow {...settingTarget('agent-status-hooks')} name={t('Agent status hooks')}
        note={t('When off, status is estimated from terminal activity. Applies to Claude Code and Codex terminals started after the change.')}
        checked={props.settings?.agentStatusHooks !== false}
        onChange={(on) => props.update((s) => updateSettings(s, { agentStatusHooks: on }))} />
      <SettingRow {...settingTarget('follow-ups')} name={t('Messages sent while an agent works')} nameId="follow-ups-label"
        below={<p className="hint setting-note">{keysForPlatform(t("By default, messages join the running turn in Claude Code and Codex. With Per agent, Claude Code’s messages wait. One that waits can be edited or cancelled until the turn ends; Claude Code reads one sent into its turn after its current step. Ctrl+Enter does the other for that message. Other agents take one turn at a time, so theirs always wait, and Ctrl+Enter stops the turn to send."))}</p>}>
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
      </SettingRow>
      <SwitchRow {...settingTarget('compact-idle-claude')} name={t('Compact idle Claude conversations')}
        note={t('A Claude Code conversation over 200,000 tokens that has waited nearly an hour is compacted before its cache expires, so the next turn does not read it all again.')}
        checked={compactsIdleClaude(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { compactIdleClaude: on }))} />
      <SwitchRow {...settingTarget('continue-limited-chats')} name={t('Continue chats when the usage limit resets')}
        note={t('When a usage limit stops a Claude Code or Codex chat, its agent is asked to carry on once the limit is lifted, one chat at a time. Chats already stopped when you turn this on are not included.')}
        checked={continuesLimitedChats(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { continueLimitedChats: on }))} />
      <SwitchRow {...settingTarget('continue-after-restart')} name={t('Continue interrupted work after a restart')}
        note={t('After Oyakata or the computer restarts, agents that were working, also in the background, are asked to carry on, one at a time. This counts toward your plan. When off, their sessions are marked unread instead.')}
        checked={continuesAfterRestart(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { continueAfterRestart: on }))} />
      <SwitchRow {...settingTarget('claude-prompt-suggestions')} name={t('Suggest the next message in Claude Code chats')}
        note={t('Claude Code predicts what you may send next and shows it faintly in the empty message box; Tab or → puts it in the box. It asks for a short extra request after each reply, which counts toward your plan. Applies when a chat starts.')}
        checked={suggestsPrompts(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { claudePromptSuggestions: on }))} />
      <p className="hint agent-commands">
        {t('The command each agent starts with, as you would type it in a terminal, with any arguments (such as --model). Leave it empty for the default.')}
      </p>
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
        <SettingRow name={t('Session folder')} htmlFor="project-tools-folder">
          <div className="update-row">
            <select id="project-tools-folder" value={folder} disabled={busy} title={folder} onChange={(e) => setPicked(e.currentTarget.value)}>
              {folders.map((path) => <option key={path} value={path} title={path}>{folderName(path)}</option>)}
            </select>
            <button type="button" className="mini" disabled={busy} onClick={() => void read()}>{t('Show project tools')}</button>
          </div>
        </SettingRow>
        {tools === null && <p className="hint" role="status">{t('Project tools could not be read.')}</p>}
        {tools && <>
          <p className="hint">{t('Read-only project declarations. The agent determines which entries it loads.')}</p>
          <h4>{t('MCP servers: {agent}', { agent: 'Claude Code' })}</h4>
          <McpServers folder={folder} declared={tools.servers} />
          <h4>{t('MCP servers: {agent}', { agent: 'Codex' })}</h4>
          <CodexMcpServers state={state} folder={folder} />
          <h4>{t('Skills')}</h4>
          {tools.skills.length ? <ul>{tools.skills.map(({ name, source }) => <li key={`${source}/${name}`}>{name} · <code>{source}</code></li>)}</ul>
            : <p className="hint">{t('No project skills found.')}</p>}
          <h4>{t('Plugins')}</h4>
          {tools.plugins.length ? <ul>{tools.plugins.map(({ name, enabled }) => <li key={name}>{name} · {t(enabled ? 'Enabled in project' : 'Disabled in project')}</li>)}</ul>
            : <p className="hint">{t('No project plugins found.')}</p>}
        </>}
        {tools !== undefined && <InstructionFiles state={state} folder={folder} />}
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
      <p className="hint">{t('Agents with a chat view open in it; the rest run in a terminal. Once found, they appear on the New session page.')}</p>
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
  // Said once a text is done with, not at each key: half a line is not a wrong one.
  const [checked, setChecked] = useState<string | null>(saved)
  const [leftOut, setLeftOut] = useState<string[]>([])
  const unused = checked === null ? null : unusedEnvLines(checked)
  const numbers = (lines: number[]) => lines.join(', ')
  const notes = [
    leftOut.length > 0 && t('Left out, as a value must be on one line with no spaces at its ends: {names}', { names: leftOut.join(', ') }),
    !!unused?.notPairs.length && t('Not used, as not a usable NAME=value: line {lines}', { lines: numbers(unused.notPairs) }),
    !!unused?.ownNames.length && t('Not used, as names that start with OYAKATA_ are for the app: line {lines}', { lines: numbers(unused.ownNames) }),
    !!unused?.longValues.length && t('Not used, as the value is longer than 4,096 characters: line {lines}', { lines: numbers(unused.longValues) }),
    unused?.pastEnd !== undefined && t('Not used from line {line} on: at most 64 lines and 8,192 characters are kept.', { line: unused.pastEnd }),
  ].filter((note) => typeof note === 'string')
  /** Lines of a .env file, pasted where a line starts, go in as the lines this box takes. */
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const box = e.currentTarget
    const before = box.value.slice(0, box.selectionStart)
    const pasted = e.clipboardData.getData('text/plain')
    if (!pasted || (before && !before.endsWith('\n'))) return
    const read = envFromDotenv(pasted)
    if (read.text === pasted && !read.leftOut.length) return
    e.preventDefault()
    // As typed, so that undo takes it back.
    if (read.text) document.execCommand('insertText', false, read.text)
    setLeftOut(read.leftOut)
  }
  return (
    <details className="agent-env" open={saved !== '' || undefined}>
      <summary>{t('Environment variables')}</summary>
      <textarea
        value={draft}
        rows={2}
        placeholder="NAME=value"
        spellCheck={false}
        aria-label={t('Environment variables for {agent}', { agent: vendorProgram(props.vendor) })}
        onChange={(e) => { setDraft(e.target.value); setChecked(null); setLeftOut([]) }}
        onPaste={paste}
        onBlur={() => { setChecked(draft); props.update((s) => setVendorEnv(s, props.vendor, draft)) }}
      />
      <div role="status">{notes.map((note) => <p key={note} className="hint warn">{note}</p>)}</div>
      <p className="hint">{t('One NAME=value a line, or paste a .env file. New sessions start with them. They are saved as plain text: keep secrets such as API keys out.')}</p>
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
      <input type="checkbox" checked={agentShown(props.settings, props.vendor)} onChange={(e) => { const { checked } = e.target; props.update((s) => setAgentShown(s, props.vendor, checked)) }} />
      {t('Show on the New session page')}
    </label>
  )
}

/** Whether this agent's new sessions open as a chat or in a terminal, or go by the setting for all. */
function AgentSessionView(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  if (!canStartAsChat(props.vendor)) return null
  return (
    <label className="agent-view">
      {t('Start sessions in')}
      <select value={props.settings?.sessionViews?.[props.vendor] ?? ''}
        onChange={(e) => {
          const view = (e.currentTarget.value || undefined) as SessionView | undefined
          props.update((s) => setVendorSessionView(s, props.vendor, view))
        }}>
        <option value="">{t('Use global setting')}</option>
        <option value="chat">{t('Chat')}</option>
        <option value="terminal">{t('Terminal')}</option>
      </select>
    </label>
  )
}

/** The command an agent starts with: kept as it is typed, saved when the field is left. */
function AgentCommandField(props: { vendor: VendorId; value: string; onChange: (value: string) => void; onSave: () => void }) {
  return (
    <input
      id={`agent-command-${props.vendor}`}
      className="agent-command"
      value={props.value}
      placeholder={vendorById(props.vendor).command}
      spellCheck={false}
      onChange={(e) => props.onChange(e.target.value)}
      onBlur={props.onSave}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

function ExtraAgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update; found: boolean | null; onRemove?: () => void }) {
  const { vendor } = props
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <SettingRow name={vendorProgram(vendor)} htmlFor={`agent-command-${vendor}`}
        state={<p className="agent-note">{props.found === null ? t('Checking…') : props.found ? t('Found') : t('Not installed')}</p>}
        below={<>
          {props.found && <ShownInList vendor={vendor} settings={props.settings} update={props.update} />}
          {props.found && <AgentSessionView vendor={vendor} settings={props.settings} update={props.update} />}
          {props.onRemove && <ChatCommandField vendor={vendor} settings={props.settings} update={props.update} />}
          <EnvField vendor={vendor} settings={props.settings} update={props.update} />
        </>}>
        <div className="update-row">
          <AgentCommandField vendor={vendor} value={draft} onChange={setDraft} onSave={save} />
          {props.onRemove && <button className="mini" onClick={props.onRemove}>{t('Remove')}</button>}
        </div>
      </SettingRow>
    </li>
  )
}

/**
 * An agent of the person's own that also speaks the Agent Client Protocol: the command line that
 * starts it so (`mytool acp`), which lets it open as a chat. In beta: the app shows only what
 * the agent says of itself.
 */
function ChatCommandField(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const custom = props.settings?.customAgents ?? []
  const own = custom.find((a) => a.id === props.vendor)
  const [draft, setDraft] = useState(own?.acp ?? '')
  useEffect(() => setDraft(own?.acp ?? ''), [own?.acp])
  if (!own) return null
  const save = () => {
    const acp = draft.trim()
    if (acp === (own.acp ?? '')) return
    props.update((s) => updateSettings(s, { customAgents: custom.map((a) => {
      if (a.id !== own.id) return a
      const { acp: _old, ...rest } = a
      return acp ? { ...rest, acp } : rest
    }) }))
  }
  const id = `agent-acp-${props.vendor}`
  return (
    <div className="agent-acp">
      <label htmlFor={id}>{t('Chat command (ACP, beta)')}</label>
      <input id={id} value={draft} placeholder={t('For example mytool acp')} spellCheck={false} maxLength={512}
        onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <p className="hint">{t('For an agent that speaks the Agent Client Protocol: it can then open as a chat. Sign in to it in a terminal first.')}</p>
    </div>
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
        <SettingRow name={t('Shell preset')} htmlFor="shell-preset">
          <select
            id="shell-preset"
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
        </SettingRow>
      )}
      <SettingRow name={t(vendorById('shell').label)} htmlFor="shell-command"
        note={t('The shell that Shell sessions run, with its arguments. Put a path with spaces in quotes. New Shell sessions use it; agents start in the default shell.')}>
        <input
          id="shell-command"
          className="agent-command"
          value={draft}
          placeholder={windows ? 'powershell.exe -NoLogo' : '$SHELL -l'}
          spellCheck={false}
          aria-label={t('Shell and its arguments')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => save(draft)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </SettingRow>
    </li>
  )
}

function AgentRow(props: { vendor: VendorId; settings: AppSettings | undefined; update: Update }) {
  const { vendor } = props
  const command = vendorCommand(props.settings, vendor)
  const [draft, setDraft] = useState(props.settings?.commands?.[vendor] ?? '')
  const { check, recheck } = useAgentCheck(vendor, command, undefined, true)
  const newer = useAgentUpdate(vendor, command, check?.installed)
  const updateLine = newer ? setupLine(vendor, newer.step, window.oyakata.platform, command) : null
  const save = () => props.update((s) => setVendorCommand(s, vendor, draft))
  return (
    <li className="agent-row" {...settingTarget(`agent-${vendor}`)}>
      <SettingRow name={vendorProgram(vendor)} htmlFor={`agent-command-${vendor}`}
        state={<SignInNote vendor={vendor} command={command} check={check} />}
        below={<>
          {newer && updateLine && (
            <p className="hint agent-update" role="note">
              {t('{agent} {version} is available.', { agent: vendorProgram(vendor), version: newer.version })} {t('Type this in a terminal:')} <code>{updateLine}</code>{' '}
              <CopyTextButton label="Copy command" read={() => updateLine} />
            </p>
          )}
          <ShownInList vendor={vendor} settings={props.settings} update={props.update} />
          <AgentSessionView vendor={vendor} settings={props.settings} update={props.update} />
          {hasAccounts(vendor) && <AccountRows vendor={vendor} settings={props.settings} update={props.update} />}
          <EnvField vendor={vendor} settings={props.settings} update={props.update} />
        </>}>
        <div className="update-row">
          <AgentCommandField vendor={vendor} value={draft} onChange={setDraft} onSave={save} />
          <button className="mini" onClick={recheck} disabled={!check}>{t('Check again')}</button>
        </div>
      </SettingRow>
    </li>
  )
}

function FontFamilySetting(props: { id: string; label: string; value?: string; placeholder: string; save: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <SettingRow {...settingTarget(props.id)} name={t(props.label)} htmlFor={props.id}>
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
    </SettingRow>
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
      <SettingRow {...settingTarget('terminal-text-size')} name={t('Terminal text size')} nameId="font-label">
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
            <PlusIcon />
          </button>
          {size !== TERMINAL_FONT_SIZE.default && (
            <button className="link" onClick={() => setSize(TERMINAL_FONT_SIZE.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </SettingRow>
      <TerminalLookSettings settings={props.settings} update={props.update} />
      <SettingRow {...settingTarget('terminal-scrollback')} name={t('Terminal scrollback')} nameId="scrollback-label"
        note={t('Each terminal keeps this many lines to scroll back to. More use more memory.')}>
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
      </SettingRow>
      <SwitchRow {...settingTarget('terminal-clipboard')} name={t('Terminal clipboard')} says={t('Let programs in a terminal copy to the clipboard (OSC 52)')}
        note={t('Editors, tmux and agents copy this way. They can never read the clipboard.')}
        checked={terminalClipboardWrites(props.settings)}
        onChange={(on) => props.update((s) => updateSettings(s, { terminalClipboardWrites: on }))} />
      {window.oyakata.platform === 'darwin' && (
        <SwitchRow {...settingTarget('terminal-yen-key')} name={t('Japanese yen key')} says={t('Send a backslash from the yen key in terminals')}
          checked={props.settings?.terminalYenBackslash === true}
          onChange={(on) => props.update((s) => updateSettings(s, { terminalYenBackslash: on }))} />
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
      <SettingRow {...settingTarget('terminal-color-theme')} name={t('Terminal color theme')} htmlFor="terminal-color-theme">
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
      </SettingRow>
      <FontFamilySetting id="terminal-font" label="Terminal font" value={props.settings?.terminalFontFamily}
        placeholder={TERMINAL_FONT_FAMILY_DEFAULT} save={(terminalFontFamily) => props.update((s) => updateSettings(s, { terminalFontFamily }))} />
      <SettingRow {...settingTarget('terminal-line-spacing')} name={t('Terminal line spacing')} nameId="term-line-label">
        <div className="stepper" role="group" aria-labelledby="term-line-label">
          <button aria-label={t('Less')} title={t('Less')} disabled={look.lineHeight <= TERMINAL_LINE_HEIGHT.min} onClick={() => setHeight(look.lineHeight - step)}>
            −
          </button>
          <output aria-live="polite">{look.lineHeight.toFixed(1)}</output>
          <button aria-label={t('More')} title={t('More')} disabled={look.lineHeight >= TERMINAL_LINE_HEIGHT.max} onClick={() => setHeight(look.lineHeight + step)}>
            <PlusIcon />
          </button>
          {look.lineHeight !== TERMINAL_LINE_HEIGHT.default && (
            <button className="link" onClick={() => setHeight(TERMINAL_LINE_HEIGHT.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </SettingRow>
      <SettingRow {...settingTarget('terminal-padding')} name={t('Terminal padding')} nameId="term-padding-label">
        <div className="stepper" role="group" aria-labelledby="term-padding-label">
          <button aria-label={t('Less')} title={t('Less')} disabled={look.padding <= TERMINAL_PADDING.min} onClick={() => setPadding(look.padding - TERMINAL_PADDING.step)}>
            −
          </button>
          <output aria-live="polite">{look.padding}px</output>
          <button aria-label={t('More')} title={t('More')} disabled={look.padding >= TERMINAL_PADDING.max} onClick={() => setPadding(look.padding + TERMINAL_PADDING.step)}>
            <PlusIcon />
          </button>
          {look.padding !== TERMINAL_PADDING.default && (
            <button className="link" onClick={() => setPadding(TERMINAL_PADDING.default)}>
              {t('Reset')}
            </button>
          )}
        </div>
      </SettingRow>
      <SettingRow {...settingTarget('terminal-cursor')} name={t('Terminal cursor')} nameId="term-cursor-label">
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
          <input type="checkbox" checked={look.cursorBlink} onChange={(e) => { const { checked } = e.target; props.update((s) => updateSettings(s, { terminalCursorBlink: checked })) }} />
          {t('Blink')}
        </label>
        </div>
      </SettingRow>
      <SwitchRow {...settingTarget('terminal-bold-bright')} name={t('Bold text in bright colors')} says={t('Use brighter versions of the eight base ANSI colors for bold text.')}
        checked={look.boldBright}
        onChange={(on) => props.update((s) => updateSettings(s, { terminalBoldBright: on }))} />
    </>
  )
}

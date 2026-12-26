// docs/settings.md is written by hand. These hold it to the settings page (settings.tsx) and to
// what is saved (AppSettings), so a setting added, renamed or removed does not leave it behind.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const docs = read('../../../docs/settings.md')
const page = read('./renderer/src/settings.tsx')
// The parts of the page that live in files of their own.
const screen = page + ['keepAwake.tsx', 'mobileSettings.tsx', 'agents.tsx', 'settingsAgents.tsx'].map((file) => read(`./renderer/src/${file}`)).join('')

/** The names a part of the document gives: its headings and what it sets in bold. */
const namesIn = (text: string) =>
  new Set([...text.matchAll(/^#{2,3} (.+)$|\*\*(.+?)\*\*/gm)].map((m) => (m[1] ?? m[2]!).replace(/[.…]+$/, '')))

const documented = namesIn(docs)
const section = (group: string) => docs.split(/^## /m).find((part) => part.startsWith(`${group}\n`)) ?? ''

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start)
  assert.ok(start >= 0 && end > start, `${from} … ${to} not found`)
  return text.slice(start, end)
}

test('each group of the settings page is a section of the document', () => {
  const groups = [...between(page, 'const GROUPS', 'as const').matchAll(/label: '([^']+)'/g)].map((m) => m[1]!)
  assert.ok(groups.length >= 4, String(groups))
  assert.deepEqual(groups.filter((group) => !section(group)), [])
})

test('each setting the search lists is in the document, in its group', () => {
  // The document names these by what the row says, not by the name the search shows.
  const saidAs: Record<string, string> = { Permissions: 'Allow agents to run without asking' }
  const list = between(page, 'const SETTING_NAMES', 'const searchText')
  const parts = list.split(/^  (?='?[a-z-]+'?: \{)/m).slice(1)
  const missing: string[] = []
  let seen = 0
  for (const part of parts) {
    const id = /^'?([a-z-]+)/.exec(part)![1]!
    const group = new RegExp(`id: '${id}', label: '([^']+)'`).exec(page)![1]!
    const here = namesIn(section(group))
    // `key: 'Name'` or `key: ['Name', …aliases]`. Rows made from the list of agents have no name
    // written here; the document covers them in prose.
    const names = [...part.matchAll(/(?<![\w$])'?[a-z][a-z-]*'?: \[?'([^']+)'/g)].map((m) => m[1]!)
    seen += names.length
    for (const name of names) if (!here.has(saidAs[name] ?? name)) missing.push(`${group}: ${name}`)
  }
  assert.ok(seen > 35, String(seen))
  assert.deepEqual(missing, [], 'add these to docs/settings.md')
})

test('each row of the document names something the settings page shows', () => {
  // Rows that describe a control instead of naming it.
  const described = ['Each agent\'s Model, Effort and Permissions', 'Model, Effort and Permissions', 'The command']
  const rows = [...docs.matchAll(/^\| \*\*(.+?)\*\* \|/gm)].map((m) => m[1]!)
  assert.ok(rows.length > 35, String(rows.length))
  const gone = rows.filter((name) => !described.includes(name) && !screen.includes(`'${name}'`) && !screen.includes(`'${name}…'`))
  assert.deepEqual(gone, [], 'docs/settings.md has rows the settings page no longer shows')
})

test('each saved setting is in the document, or listed here as not on the settings page', () => {
  /** What is saved, and the name the document gives it. */
  const named: Record<string, string> = {
    theme: 'Theme',
    notificationSound: 'Notification sound',
    notificationVolume: 'Sound volume',
    accentColor: 'Accent color',
    diffColors: 'Diff colors',
    interfaceDensity: 'Interface density',
    language: 'Language',
    appFontFamily: 'Interface font',
    editorFontFamily: 'Editor font',
    editorMinimap: 'Editor minimap',
    editorFinalNewline: 'Insert final newline on save',
    editorFormatOnSave: 'Format on save',
    spellCheck: 'Spell check',
    terminalFontSize: 'Terminal text size',
    terminalColorTheme: 'Terminal color theme',
    terminalPalettes: 'Import theme',
    terminalFontFamily: 'Terminal font',
    terminalLineHeight: 'Terminal line spacing',
    terminalPadding: 'Terminal padding',
    terminalCursor: 'Terminal cursor',
    terminalCursorBlink: 'Blink',
    terminalBoldBright: 'Bold text in bright colors',
    terminalScrollback: 'Terminal scrollback',
    terminalClipboardWrites: 'Terminal clipboard',
    terminalYenBackslash: 'Japanese yen key',
    chatTextSize: 'Chat text size',
    chatWidth: 'Chat width',
    sendWithModifierEnter: 'Send messages with',
    notifyFinished: 'when an agent finishes',
    notifyNeedsYou: 'when an agent needs you',
    keepAwake: 'Keep computer awake',
    lowerAgentPriority: 'Run agents at low priority',
    keepProcessorsFree: 'Keep processors free for using the computer',
    browserLinksInApp: 'Open web links in',
    terminalUrlClick: 'Terminal URL clicks',
    cleanBrowserUserAgent: 'Browser user agent',
    browserDefaultZoom: 'Default zoom',
    browserIdleHours: 'Memory Saver',
    browserProfiles: 'Browser profiles',
    browserProfile: 'Profile for new tabs',
    updateFolder: 'Update from',
    updateChannel: 'Update channel',
    updateMode: 'Automatic updates',
    installUpdatesOnQuit: 'Install a downloaded update when you quit',
    defaultVendor: 'Agent',
    defaultSessionView: 'Start sessions in',
    sessionViews: 'Start sessions in',
    newSessionDefaults: 'Each agent\'s Model, Effort and Permissions',
    worktreeFolder: 'Location',
    branchPrefix: 'Branch prefix',
    archiveFinishedPullRequests: 'Archive when the pull request is finished',
    hideDetachedWorktrees: 'Hide detached worktrees',
    hideBotsSection: 'Show Bots in the sidebar',
    worktreeSetups: 'Setup command for new worktrees',
    worktreeArchives: 'Archive command',
    repositoryPreferences: 'Repository preferences',
    allowSkippingPermissions: 'Allow agents to run without asking',
    agentStatusHooks: 'Agent status hooks',
    followUps: 'Messages sent while an agent works',
    compactIdleClaude: 'Compact idle Claude conversations',
    continueLimitedChats: 'Continue chats when the usage limit resets',
    continueAfterRestart: 'Continue interrupted work after a restart',
    claudePromptSuggestions: 'Suggest the next message in Claude Code chats',
    commands: 'the command it starts with',
    accounts: 'Accounts',
    agentEnv: 'Environment variables',
    hiddenAgents: 'Show on the New session page',
    customAgents: 'Add your own',
    shell: 'Shell',
    mobile: 'Open Oyakata on the phone',
    mobileRelay: 'Reach it through the relay too',
  }
  /** Saved, but not chosen on the settings page. */
  const elsewhere = [
    'lastAccounts', // remembered from the New session page, per agent
    'rememberedAccounts', // the same, per project
    'recentModels', // remembered from the model menu
    'rememberedPermissions', // remembered from the permission chip, per folder
    'rememberedWorktrees', // remembered when a session starts, per folder
    'conversationMachines', // noted when a conversation is moved to a machine
    'trustedFolders', // answered when a chat asks to trust a folder
    'trustedPlaces', // kept with that answer
    'quickCommands', // saved from the Quick commands menu
    'editorWordWrap', // Alt+Z in the editor
    'shortcutKeys', // the keyboard shortcuts dialog (docs/keyboard-shortcuts.md)
    'otherComputers', // remembered from Open another computer… (docs/phone.md)
    'workbenchSort', // chosen from the Workbenches heading in the sidebar (docs/workbenches.md)
  ]
  const saved = between(read('../../../packages/core/src/settings.ts'), 'export interface AppSettings {', '\n}\n')
  const fields = [...saved.matchAll(/^  (\w+)\??:/gm)].map((m) => m[1]!)
  assert.ok(fields.length > 40, String(fields.length))
  assert.deepEqual(fields.filter((f) => !(f in named) && !elsewhere.includes(f)), [], 'a new setting: document it and name it above')
  assert.deepEqual([...Object.keys(named), ...elsewhere].filter((f) => !fields.includes(f)), [], 'no longer saved: take it off the lists above')
  assert.deepEqual(Object.values(named).filter((name) => !documented.has(name)), [], 'docs/settings.md does not name these')
})

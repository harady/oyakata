import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addWorkbenchApart, createInitialState, parseSettings, planSettingsFile, readSettingsFile, SETTINGS_FILE_KEYS, settingsFileText, takeSettingsFile,
  type AppSettings, type AppState, type SettingsFile,
} from './index.ts'

const AT = new Date('2026-01-02T03:04:05Z')
const about = { platform: 'win32', at: AT }
const stateWith = (settings: AppSettings, names: string[] = []): AppState =>
  names.reduce((s, name) => addWorkbenchApart(s, name), { ...createInitialState(), settings } as AppState)
const read = (text: string): SettingsFile => {
  const file = readSettingsFile(text)
  assert.ok(file)
  return file
}
const fileOf = (settings: Record<string, unknown>, more: object = {}) =>
  read(JSON.stringify({ format: 'oyakata-settings', version: 1, platform: 'win32', settings, workbenches: [], ...more }))

/** Everything that must stay on this computer, each with a word to look for. */
const PRIVATE = {
  agentEnv: { claude: 'API_KEY=secret-env' },
  commands: { claude: 'C:/secret-command/claude.exe' },
  customAgents: [{ id: 'custom-secretagent', label: 'secret-label', command: 'secret-custom' }],
  shell: 'secret-shell -x',
  quickCommands: { 'C:/secret-quick': { name: 'secret-name', command: 'secret-quick-command' } },
  worktreeSetups: { 'C:/secret-setup': { command: 'secret-setup-command' } },
  worktreeArchives: { 'C:/secret-archive': { command: 'secret-archive-command' } },
  accounts: { claude: [{ name: 'secret-account', folder: 'C:/secret-account' }] },
  lastAccounts: { claude: 'C:/secret-last' },
  rememberedAccounts: { 'c:/secret-project': { claude: 'C:/secret-remembered-account' } },
  trustedFolders: ['C:/secret-trusted'],
  worktreeFolder: 'C:/secret-worktrees',
  updateFolder: 'C:/secret-update',
  rememberedPermissions: { 'C:/secret-remembered': { claude: 'plan' } },
  rememberedWorktrees: ['C:/secret-remembered-worktree'],
  repositoryPreferences: [{ folder: 'C:/secret-repository' }],
  allowSkippingPermissions: false,
  terminalClipboardWrites: false,
  mobile: true,
  mobileRelay: true,
  recentModels: { claude: ['secret-recent'] },
  browserProfiles: [{ id: 'psecret', name: 'secret-profile' }],
  browserProfile: 'psecret',
  otherComputers: [{ id: 'https_secret.example_443', name: 'secret-computer' }],
  // What a newer version saved, kept by this one without knowing it.
  futureToken: 'secret-unknown',
}

test('nothing private is written, whatever the settings and the workbenches hold', () => {
  const state = stateWith({
    ...PRIVATE,
    theme: 'dark',
    defaultVendor: 'custom-secretagent',
    hiddenAgents: ['codex', 'custom-secretagent'],
    sessionViews: { codex: 'terminal', 'custom-secretagent': 'chat' },
    newSessionDefaults: {
      claude: { model: 'opus', effort: 'high', permission: 'bypassPermissions' },
      codex: { model: 'C:/secret-model', effort: 'low' },
      'custom-secretagent': { model: 'secret-model' },
    },
  } as unknown as AppSettings, ['Shop'])
  const shop = state.workbenches.at(-1)!
  const full = {
    ...state,
    workbenches: state.workbenches.map((w) => (w.id === shop.id ? { ...w, recentLocalPages: ['http://localhost:1/secret-page'], layout: { kind: 'pane', id: 'p_1', sessionId: 'secret-session' } } : w)),
    sessions: [{ id: 'secret-session', vendor: 'shell', cwd: 'C:/secret-cwd', title: 'secret-title', createdAt: 0 }],
  } as unknown as AppState
  const text = settingsFileText(full, about)
  assert.doesNotMatch(text, /secret/i)
  assert.doesNotMatch(text, /permission/i)
  const { settings } = JSON.parse(text) as { settings: Record<string, unknown> }
  for (const key of Object.keys(PRIVATE)) assert.ok(!(key in settings), key)
  assert.deepEqual(Object.keys(settings).sort(), SETTINGS_FILE_KEYS.filter((k) => k !== 'defaultVendor').sort())
  assert.deepEqual(settings.newSessionDefaults, { claude: { model: 'opus', effort: 'high' }, codex: { effort: 'low' } })
  assert.deepEqual(settings.hiddenAgents, ['codex'])
})

test('a model that names a cloud account, a project or a server is left out; its effort goes', () => {
  const modelIn = (model: string) => {
    const file = JSON.parse(settingsFileText(stateWith({ newSessionDefaults: { claude: { model, effort: 'low' } } }), about)) as { settings: { newSessionDefaults: unknown } }
    return file.settings.newSessionDefaults
  }
  for (const model of ['arn:aws:bedrock:us-east-1:123456789012:x', 'projects/my-project/models/x', 'accounts/me/models/x', 'https://models.example.com/x', 'C:/models/x'])
    assert.deepEqual(modelIn(model), { claude: { effort: 'low' } }, model)
  for (const model of ['opus[1m]', 'openai/gpt-x', 'us.anthropic.claude-x-v1:0']) assert.deepEqual(modelIn(model), { claude: { model, effort: 'low' } }, model)
})

test('such a model of this computer stays when a file without it is read, unless the file has another', () => {
  const own = 'arn:aws:bedrock:us-east-1:123456789012:x'
  const here = stateWith({ newSessionDefaults: { claude: { model: own, effort: 'low', permission: 'plan' }, codex: { model: 'gpt-x' } } })
  // Its own file changes nothing, also where the model was all there was to say of the agent.
  assert.deepEqual(planSettingsFile(here, read(settingsFileText(here, about)), 'win32').changed, [])
  const only = stateWith({ newSessionDefaults: { claude: { model: own } } })
  assert.deepEqual(planSettingsFile(only, read(settingsFileText(only, about)), 'win32').changed, [])
  // Another computer's: its effort is taken, and a plain model it does not name goes back to the default.
  const next = takeSettingsFile(here, fileOf({ newSessionDefaults: { claude: { effort: 'high' } } }), 'win32')
  assert.deepEqual(next.settings?.newSessionDefaults, { claude: { model: own, effort: 'high', permission: 'plan' } })
  const other = takeSettingsFile(here, fileOf({ newSessionDefaults: { claude: { model: 'opus' } } }), 'win32')
  assert.deepEqual(other.settings?.newSessionDefaults, { claude: { model: 'opus', permission: 'plan' } })
})

test('a terminal kept from the clipboard stays so', () => {
  const state = stateWith({ terminalClipboardWrites: false })
  assert.deepEqual(takeSettingsFile(state, fileOf({ terminalClipboardWrites: null }), 'win32').settings, state.settings)
})

test('a file brings in no command, folder or loosened guard, even one written into it by hand', () => {
  const state = stateWith({ newSessionDefaults: { claude: { permission: 'plan' } } })
  const file = fileOf({ ...PRIVATE, theme: 'dark', newSessionDefaults: { claude: { model: 'opus', permission: 'bypassPermissions' } } })
  const next = takeSettingsFile(state, file, 'win32')
  assert.deepEqual(next.settings, { theme: 'dark', newSessionDefaults: { claude: { model: 'opus', permission: 'plan' } } })
  const plan = planSettingsFile(state, file, 'win32')
  assert.deepEqual(plan.changed, ['theme', 'newSessionDefaults'])
  assert.equal(plan.skipped, Object.keys(PRIVATE).length)
})

test('a round trip carries the settings, the defaults too, and leaves what the file has not', () => {
  const from = stateWith({ theme: 'dark', terminalFontSize: 15, chatWidth: 'wide', notifyFinished: 'sound', shortcutKeys: { closeTab: 'Ctrl+Shift+K' } })
  const to = stateWith({ language: 'ja', chatWidth: 'full', shell: 'pwsh', futureKey: 1 } as AppSettings)
  const next = takeSettingsFile(to, read(settingsFileText(from, about)), 'win32')
  assert.deepEqual(next.settings, { shell: 'pwsh', futureKey: 1, ...from.settings })
  // The one kept before puts it all back.
  const back = takeSettingsFile(next, read(settingsFileText(to, about, true)), 'win32')
  assert.deepEqual(back.settings, to.settings)
  assert.deepEqual(planSettingsFile(next, read(settingsFileText(from, about)), 'win32').changed, [])
  // One setting in the file changes that one only.
  assert.deepEqual(takeSettingsFile(to, fileOf({ theme: 'light' }), 'win32').settings, { ...to.settings, theme: 'light' })
})

test('the copy kept before puts back an agent added here as the default', () => {
  const settings: AppSettings = { customAgents: [{ id: 'custom-mine01', label: 'Mine', command: 'mine' }], defaultVendor: 'custom-mine01', hiddenAgents: ['custom-mine01'] }
  assert.deepEqual(parseSettings(settings), { commands: {}, ...settings })
  const before = stateWith(settings)
  const next = takeSettingsFile(before, fileOf({ defaultVendor: 'codex', hiddenAgents: ['grok'] }), 'win32')
  assert.equal(next.settings?.defaultVendor, 'codex')
  assert.deepEqual(next.settings?.hiddenAgents, ['grok', 'custom-mine01'])
  const kept = read(settingsFileText(before, about, true))
  assert.deepEqual(takeSettingsFile(next, kept, 'win32').settings, settings)
  // Where there is no such agent, it is not chosen.
  assert.equal(takeSettingsFile(stateWith({}), kept, 'win32').settings?.defaultVendor, undefined)
})

test('a value this version cannot use, and a setting it does not know, are counted and change nothing', () => {
  const state = stateWith({ theme: 'dark', terminalFontSize: 15 })
  const file = fileOf({ theme: 'sepia', terminalFontSize: 'big', fromTheFuture: true, chatWidth: 'wide' }, { version: 99 })
  const plan = planSettingsFile(state, file, 'win32')
  assert.deepEqual(plan.changed, ['chatWidth'])
  assert.equal(plan.skipped, 3)
  assert.deepEqual(plan.settings, { theme: 'dark', terminalFontSize: 15, chatWidth: 'wide' })
})

test('shortcuts are taken on the same system only', () => {
  const file = fileOf({ shortcutKeys: { closeTab: 'Ctrl+Shift+K' } })
  assert.deepEqual(planSettingsFile(stateWith({}), file, 'win32').changed, ['shortcutKeys'])
  const mac = planSettingsFile(stateWith({}), file, 'darwin')
  assert.deepEqual([mac.changed, mac.otherSystemKeys, mac.skipped], [[], true, 0])
})

test('imported terminal colors are added, and chosen with them', () => {
  const colors = { background: '#000000', foreground: '#ffffff' }
  const here = parseSettings({ terminalPalettes: { 'import:Here': colors } })
  const there = parseSettings({ terminalPalettes: { 'import:There': colors }, terminalColorTheme: 'import:There' })
  assert.ok(there.terminalColorTheme, 'the sample colors are usable')
  const next = takeSettingsFile(stateWith(here), read(settingsFileText(stateWith(there), about)), 'win32')
  assert.deepEqual(Object.keys(next.settings?.terminalPalettes ?? {}), ['import:Here', 'import:There'])
  assert.equal(next.settings?.terminalColorTheme, 'import:There')
})

test('workbenches are added with their color and group; those here stay, and a name is not added twice', () => {
  const state = stateWith({}, ['Shop'])
  const file = fileOf({}, { workbenches: [
    { name: 'Shop', color: 'red' }, { name: 'Blog', color: 'violet', group: 'Writing' }, { name: 'Blog' }, { name: ' ' }, 7,
    { name: 'App', color: 'nope', layout: { kind: 'pane', sessionId: 's_x' }, sessions: ['s_x'] },
  ] })
  const next = takeSettingsFile(state, file, 'win32')
  assert.deepEqual(next.workbenches.slice(0, state.workbenches.length), state.workbenches)
  const added = next.workbenches.slice(state.workbenches.length)
  assert.deepEqual(added.map((w) => [w.name, w.group]), [['Blog', 'Writing'], ['App', undefined]])
  assert.equal(added[0]!.color, 'violet')
  assert.ok(added[1]!.color)
  assert.doesNotMatch(JSON.stringify(added), /s_x/)
  assert.equal(next.activeWorkbenchId, state.activeWorkbenchId)
  assert.equal(next.sessions, state.sessions)
})

test('a damaged file, or one of something else, is not read', () => {
  const good = settingsFileText(stateWith({}), about)
  assert.ok(readSettingsFile(`\uFEFF${good}`))
  for (const text of ['', good.slice(0, 200), '[]', 'null', '{}', '{"theme":"dark"}', '{"format":"oyakata-settings"}', '{"format":"oyakata-settings","settings":[]}', '{"format":"other","settings":{}}'])
    assert.equal(readSettingsFile(text), null, text)
})

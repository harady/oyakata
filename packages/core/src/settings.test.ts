import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  asksTrustForTerminal,
  archivesFinishedPullRequests,
  hidesBotsSection,
  hidesDetachedWorktrees,
  chatTextSize,
  createInitialState,
  agentShown,
  setAgentShown,
  defaultVendor,
  newSessionViewFields,
  newSessionDefaults,
  unattendedDefaults,
  permissionAfterFolderPick,
  rememberPermission,
  rememberPickedPermission,
  rememberStart,
  openDraft,
  updateDraft,
  parseState,
  validBrowserProfiles,
  resolvedTheme,
  setNewSessionDefaults,
  terminalFontSize,
  terminalScrollback,
  terminalLook,
  editorWordWrap,
  TERMINAL_FONT_FAMILY_DEFAULT,
  installsUpdatesOnQuit,
  updateChannelOf,
  updateModeOf,
  compactsIdleClaude,
  continuesAfterRestart,
  continuesLimitedChats,
  suggestsPrompts,
  followUpsOf,
  sendsWithModifierEnter,
  rememberStartedOptions,
  rememberWorktree,
  worktreeRemembered,
  sendWhileWorking,
  takesMessagesInTurn,
  keepsProcessorsFree,
  lowersAgentPriority,
  themeSetting,
  updateSettings,
  languageSetting,
  parseSettings,
  repositoryPreference,
  setRepositoryPreference,
  resolvedLanguage,
  keepAwakeMode,
  shouldKeepAwake,
  keepAwakeBlocker,
  parseEnvLines,
  setVendorEnv,
  setVendorSessionView,
  newSessionView,
  vendorEnv,
  setCustomAgents,
  type AppSettings,
  type AppState,
  type Session,
} from './index.ts'

test('merge choices survive reload per repository alongside existing preferences', () => {
  const old = setRepositoryPreference(createInitialState(), '/app', { base: 'main' }, 'linux')
  const selected = setRepositoryPreference(old, '/app', { mergeMethod: 'rebase', deleteMergedIn: 'example/app' }, 'linux')
  const both = setRepositoryPreference(selected, '/docs', { mergeMethod: 'squash' }, 'linux')
  const restored = parseSettings(JSON.parse(JSON.stringify(both.settings)))
  assert.deepEqual(repositoryPreference(restored, '/app', 'linux'), { folder: '/app', base: 'main', mergeMethod: 'rebase', deleteMergedIn: 'example/app' })
  assert.equal(repositoryPreference(restored, '/docs', 'linux')?.mergeMethod, 'squash')
  assert.equal(repositoryPreference(restored, '/other', 'linux'), undefined)
  assert.deepEqual(parseSettings({ repositoryPreferences: [{ folder: '/app', base: 'main', mergeMethod: 'invalid' }] }).repositoryPreferences,
    [{ folder: '/app', base: 'main' }])
})

test('a project can set its own default agent, model and permission over the general ones', () => {
  let state = updateSettings(createInitialState(), { defaultVendor: 'codex' })
  assert.equal(defaultVendor(state.settings, '/app'), 'codex')
  state = setRepositoryPreference(state, '/app', { agent: 'claude', launch: { claude: { model: 'opus', permission: 'plan' } } }, 'linux')
  const restored = parseSettings(JSON.parse(JSON.stringify(state.settings)))
  assert.equal(defaultVendor(restored, '/app/'), 'claude')
  assert.equal(defaultVendor(restored, '/other'), 'codex')
  assert.equal(defaultVendor(restored), 'codex')
  assert.deepEqual(newSessionDefaults(restored, 'claude', '/app'), { model: 'opus', permission: 'plan' })
  assert.deepEqual(newSessionDefaults(restored, 'claude', '/other'), {})
  // Without a project's entry, or an old file without these fields, everything reads as before.
  assert.deepEqual(parseSettings({ repositoryPreferences: [{ folder: '/app', base: 'main' }] }).repositoryPreferences, [{ folder: '/app', base: 'main' }])
  assert.equal(parseSettings({ repositoryPreferences: [{ folder: '/app', agent: 'not a name!', launch: {} }] }).repositoryPreferences, undefined)
})

test('the session format defaults to chat where available and accepts explicit choices', () => {
  const terminal = updateSettings(createInitialState(), { defaultSessionView: 'terminal' })
  const settings = parseSettings(terminal.settings)
  assert.equal(settings.defaultSessionView, 'terminal')
  assert.deepEqual(newSessionViewFields(settings, 'codex'), {})
  assert.deepEqual(newSessionViewFields(settings, 'codex', 'chat'), { view: 'chat', chatOnly: true })
  assert.deepEqual(newSessionViewFields(undefined, 'claude', 'terminal'), {})
  assert.deepEqual(newSessionViewFields(undefined, 'grok'), { chatOnly: true })
  assert.deepEqual(newSessionViewFields(undefined, 'shell'), {})
  assert.equal(updateSettings(terminal, { defaultSessionView: 'chat' }).settings?.defaultSessionView, undefined)
  assert.equal(parseSettings({ defaultSessionView: 'unknown' }).defaultSessionView, undefined)
})

test('Memory Saver preserves Off and the chosen delay, with four hours as the default', () => {
  const initial = createInitialState()
  for (const browserIdleHours of [0, 1, 2, 8, 12, 24]) {
    const state = updateSettings(initial, { browserIdleHours })
    assert.equal(parseSettings(state.settings).browserIdleHours, browserIdleHours)
    assert.equal(updateSettings(state, { browserIdleHours: 4 }).settings?.browserIdleHours, undefined)
  }
  for (const browserIdleHours of [-1, 25, null, '0', 1.5, 4]) {
    assert.equal(parseSettings({ browserIdleHours }).browserIdleHours, undefined)
  }
})

test('a notification sound and volume are kept only when they differ from the computer’s own', () => {
  const chosen = updateSettings(createInitialState(), { notificationSound: 'ding', notificationVolume: 40 })
  assert.equal(chosen.settings?.notificationSound, 'ding')
  assert.equal(chosen.settings?.notificationVolume, 40)
  const reloaded = parseSettings(JSON.parse(JSON.stringify(chosen.settings)))
  assert.deepEqual([reloaded.notificationSound, reloaded.notificationVolume], ['ding', 40])
  const back = updateSettings(chosen, { notificationSound: '', notificationVolume: 100 })
  assert.equal(back.settings?.notificationSound, undefined)
  assert.equal(back.settings?.notificationVolume, undefined)
  assert.equal(parseSettings({ notificationSound: 'siren', notificationVolume: 400 }).notificationSound, undefined)
})

test('browser preferences remain opt-in and survive loading saved settings', () => {
  const original = parseSettings({ theme: 'dark' })
  assert.equal(original.browserLinksInApp, undefined)
  assert.equal(original.cleanBrowserUserAgent, undefined)
  const patch = { browserLinksInApp: true, cleanBrowserUserAgent: true }
  const initial = createInitialState()
  const enabled = updateSettings(initial, patch)
  const restored = parseSettings(JSON.parse(JSON.stringify(enabled.settings)))
  assert.equal(restored.browserLinksInApp, true)
  assert.equal(restored.cleanBrowserUserAgent, true)
  const disabled = updateSettings(enabled, { browserLinksInApp: false, cleanBrowserUserAgent: false }).settings
  // The system browser is kept too: that it was chosen is why it is not asked again.
  assert.equal(disabled?.browserLinksInApp, false)
  assert.equal(parseSettings(disabled).browserLinksInApp, false)
  assert.equal(disabled?.cleanBrowserUserAgent, undefined)
  const invalid = parseSettings({ browserLinksInApp: 'true', cleanBrowserUserAgent: 'true' })
  assert.equal(invalid.browserLinksInApp, undefined)
  assert.equal(invalid.cleanBrowserUserAgent, undefined)
})

test('existing settings keep the terminal link menu unless another click action is chosen', () => {
  assert.equal(parseSettings({ theme: 'dark' }).terminalUrlClick, undefined)
  assert.equal(parseSettings({ terminalUrlClick: 'unknown' }).terminalUrlClick, undefined)
  for (const action of ['open', 'modifier'] as const) {
    const chosen = updateSettings(createInitialState(), { terminalUrlClick: action })
    assert.equal(parseSettings(JSON.parse(JSON.stringify(chosen.settings))).terminalUrlClick, action)
    assert.equal(updateSettings(chosen, { terminalUrlClick: 'menu' }).settings?.terminalUrlClick, undefined)
  }
})

test('environment variables are read one NAME=value a line', () => {
  assert.deepEqual(parseEnvLines('# proxy\nHTTPS_PROXY = http://proxy:8080\n\nEMPTY=\nA=b=c'), { HTTPS_PROXY: 'http://proxy:8080', EMPTY: '', A: 'b=c' })
  // Not a name, no "=", or the app's own: skipped.
  assert.deepEqual(parseEnvLines('1BAD=x\nno equals\n=x\nOYAKATA_SESSION=x\noyakata_url=y'), {})
  assert.deepEqual(parseEnvLines(42), {})
})

test("each agent's environment variables are kept as written, and none for a shell", () => {
  let s = setVendorEnv(createInitialState(), 'copilot', 'GH_HOST=example.com\r\n# note')
  assert.equal(s.settings?.agentEnv?.copilot, 'GH_HOST=example.com\n# note')
  assert.deepEqual(vendorEnv(s.settings, 'copilot', null), { GH_HOST: 'example.com' })
  assert.deepEqual(vendorEnv(s.settings, 'shell', null), {})
  assert.equal(setVendorEnv(s, 'shell', 'A=b'), s)
  s = setVendorEnv(s, 'copilot', '  ')
  assert.equal(s.settings?.agentEnv, undefined)
})

test('the other agents keep their own command and variables when loaded', () => {
  const settings = parseSettings({ commands: { copilot: 'copilot --banner', shell: 'x' }, agentEnv: { kimi: 'A=b', shell: 'A=b', nobody: 'A=b', goose: 'not a variable' } })
  assert.deepEqual(settings.commands, { copilot: 'copilot --banner' })
  assert.deepEqual(settings.agentEnv, { kimi: 'A=b' })
})

test('keep awake: off by default, stored only when changed, and read back', () => {
  const fresh = createInitialState()
  assert.equal(keepAwakeMode(fresh.settings), 'off')
  const on = updateSettings(fresh, { keepAwake: 'on' })
  assert.equal(keepAwakeMode(on.settings), 'on')
  assert.equal(keepAwakeMode(parseSettings(on.settings)), 'on')
  const agent = updateSettings(on, { keepAwake: 'agent' })
  assert.equal(keepAwakeMode(parseSettings(JSON.parse(JSON.stringify(agent.settings)))), 'agent')
  const back = updateSettings(agent, { keepAwake: 'off' })
  assert.equal('keepAwake' in back.settings!, false, 'the default is not stored')
  assert.equal(keepAwakeMode(parseSettings({ keepAwake: 'always' })), 'off')
})

test('keep awake holds the computer always, only while agents work, or never', () => {
  assert.equal(shouldKeepAwake('on', 0), true)
  assert.equal(shouldKeepAwake('agent', 0), false)
  assert.equal(shouldKeepAwake('agent', 2), true)
  assert.equal(shouldKeepAwake('off', 3), false)
})

test('keep awake holds the display on Windows, where holding only the system does not stop Modern Standby', () => {
  assert.equal(keepAwakeBlocker('win32'), 'prevent-display-sleep')
  assert.equal(keepAwakeBlocker('darwin'), 'prevent-app-suspension')
  assert.equal(keepAwakeBlocker('linux'), 'prevent-app-suspension')
})

test('a fresh install follows the system theme with the default text size', () => {
  const { settings } = createInitialState()
  assert.equal(themeSetting(settings), 'system')
  assert.equal(resolvedTheme(settings, true), 'dark')
  assert.equal(resolvedTheme(settings, false), 'light')
  assert.equal(terminalFontSize(settings), 13)
  assert.equal(defaultVendor(settings), 'claude')
})

test('a chosen theme wins over the system', () => {
  const state = updateSettings(createInitialState(), { theme: 'light' })
  assert.equal(resolvedTheme(state.settings, true), 'light')
  const back = updateSettings(state, { theme: 'system' })
  assert.equal('theme' in back.settings!, false, 'the default is not stored')
})

test('terminal text size is kept within readable bounds', () => {
  let state = updateSettings(createInitialState(), { terminalFontSize: 40 })
  assert.equal(terminalFontSize(state.settings), 22)
  state = updateSettings(state, { terminalFontSize: 3 })
  assert.equal(terminalFontSize(state.settings), 10)
  state = updateSettings(state, { terminalFontSize: 15.4 })
  assert.equal(terminalFontSize(state.settings), 15)
  state = updateSettings(state, { terminalFontSize: 13 })
  assert.equal('terminalFontSize' in state.settings!, false)
})

test('new sessions start with the chosen agent and its defaults', () => {
  let state = updateSettings(createInitialState(), { defaultVendor: 'codex' })
  assert.equal(defaultVendor(state.settings), 'codex')
  state = setNewSessionDefaults(state, 'codex', { model: 'gpt-x', effort: 'high' })
  assert.deepEqual(newSessionDefaults(state.settings, 'codex'), { model: 'gpt-x', effort: 'high' })
  assert.deepEqual(newSessionDefaults(state.settings, 'claude'), {})
  state = setNewSessionDefaults(state, 'codex', { model: '' })
  assert.deepEqual(newSessionDefaults(state.settings, 'codex'), {})
  assert.equal(setNewSessionDefaults(state, 'shell', { model: 'x' }), state, 'a shell has no options')
})

test('settings survive a save and load, and broken values are dropped', () => {
  let state = updateSettings(createInitialState(), { theme: 'dark', terminalFontSize: 16, defaultVendor: 'grok' })
  state = setNewSessionDefaults(state, 'claude', { model: 'opus', permission: 'plan' })
  const loaded = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(loaded.settings, { commands: {}, ...state.settings })

  const tampered = JSON.parse(JSON.stringify(state))
  tampered.settings.theme = 'neon'
  tampered.settings.terminalFontSize = 'big'
  tampered.settings.defaultVendor = 'unknown'
  tampered.settings.newSessionDefaults = { claude: { model: '$(evil)' }, shell: { model: 'x' } }
  assert.deepEqual(parseState(tampered)!.settings, { commands: {} })
})

test('an update folder is kept, cleared when empty, and read back from disk', () => {
  let state = updateSettings(createInitialState(), { updateFolder: '  /builds/oyakata  ' })
  assert.equal(state.settings!.updateFolder, '/builds/oyakata')
  const saved = parseState(JSON.parse(JSON.stringify(state)))
  assert.equal(saved!.settings!.updateFolder, '/builds/oyakata')
  state = updateSettings(state, { updateFolder: '' })
  assert.equal('updateFolder' in state.settings!, false)
  assert.equal(updateSettings(createInitialState(), { updateFolder: 'a\nb' }).settings!.updateFolder, undefined)
})

test('a downloaded update is installed on quit unless turned off', () => {
  const fresh = createInitialState()
  assert.equal(installsUpdatesOnQuit(fresh.settings), true)
  const off = updateSettings(fresh, { installUpdatesOnQuit: false })
  assert.equal(installsUpdatesOnQuit(parseState(JSON.parse(JSON.stringify(off)))!.settings), false)
  const on = updateSettings(off, { installUpdatesOnQuit: true })
  assert.equal('installUpdatesOnQuit' in on.settings!, false, 'the default is not stored')
})

test('automatic downloads are the default for old and invalid settings', () => {
  const fresh = createInitialState()
  assert.equal(updateModeOf(fresh.settings), 'download')
  assert.equal(updateModeOf(parseState({ ...fresh, settings: { updateMode: 'other' } })!.settings), 'download')
  for (const updateMode of ['notify', 'off'] as const) {
    const saved = updateSettings(fresh, { updateMode })
    assert.equal(updateModeOf(parseState(JSON.parse(JSON.stringify(saved)))!.settings), updateMode)
    assert.equal(updateSettings(saved, { updateMode: 'download' }).settings?.updateMode, undefined)
  }
})

test('updates come from stable releases unless latest is chosen', () => {
  const fresh = createInitialState()
  assert.equal(updateChannelOf(fresh.settings), 'stable', 'settings saved before it was added read as stable')
  const latest = updateSettings(fresh, { updateChannel: 'latest' })
  assert.equal(updateChannelOf(parseState(JSON.parse(JSON.stringify(latest)))!.settings), 'latest')
  const stable = updateSettings(latest, { updateChannel: 'stable' })
  assert.equal(updateChannelOf(stable.settings), 'stable')
  assert.equal('updateChannel' in stable.settings!, false, 'the default is not stored')
  assert.equal(updateChannelOf(parseState(JSON.parse(JSON.stringify({ ...fresh, settings: { updateChannel: 'beta' } })))!.settings), 'stable')
})

test('Claude Code chats offer the next message it predicts unless turned off', () => {
  const fresh = createInitialState()
  assert.equal(suggestsPrompts(fresh.settings), true, 'settings saved before it was added read as on')
  const off = updateSettings(fresh, { claudePromptSuggestions: false })
  assert.equal(suggestsPrompts(parseState(JSON.parse(JSON.stringify(off)))!.settings), false)
  const on = updateSettings(off, { claudePromptSuggestions: true })
  assert.equal('claudePromptSuggestions' in on.settings!, false, 'the default is not stored')
})

test('a missing follow-up setting uses the running turn and each explicit choice survives a reload', () => {
  const fresh = createInitialState()
  assert.equal(followUpsOf(fresh.settings), 'steer')
  for (const choice of ['agent', 'queue', 'steer'] as const) {
    const chosen = updateSettings(fresh, { followUps: choice })
    assert.equal(parseState(JSON.parse(JSON.stringify(chosen)))!.settings!.followUps, choice)
  }
  const odd = parseState({ ...JSON.parse(JSON.stringify(fresh)), settings: { followUps: 'interrupt' } })!
  assert.equal(followUpsOf(odd.settings), 'steer', 'a value it does not know reads as the default')
})

test('Enter sends a message written while an agent works as set, Ctrl+Enter the other way', () => {
  const as = (vendor: string, followUps: 'agent' | 'queue' | 'steer', chord: boolean, status: 'working' | 'needs-approval' = 'working', appServer = vendor === 'codex') => {
    const { into, now } = sendWhileWorking({ vendor, status, appServer, followUps, chord })
    return now ? 'now' : into ? 'into' : 'wait'
  }
  // Claude Code: Enter follows the setting and Ctrl+Enter does the other, without stopping the step.
  assert.equal(as('claude', 'queue', false), 'wait')
  assert.equal(as('claude', 'queue', true), 'into')
  assert.equal(as('claude', 'steer', false), 'into')
  assert.equal(as('claude', 'steer', true), 'wait')
  // Codex: its turn takes one either way, without being stopped.
  assert.equal(as('codex', 'queue', false), 'wait')
  assert.equal(as('codex', 'queue', true), 'into')
  assert.equal(as('codex', 'steer', false), 'into')
  assert.equal(as('codex', 'steer', true), 'wait')
  // Per agent is still available: Claude Code waits and Codex goes into the turn.
  assert.equal(as('claude', 'agent', false), 'wait')
  assert.equal(as('claude', 'agent', true), 'into')
  // While Claude Code asks in its terminal, Ctrl+Enter keeps the message too: typed there, it would answer.
  assert.equal(as('claude', 'queue', true, 'needs-approval'), 'wait')
  assert.ok(takesMessagesInTurn('claude') && takesMessagesInTurn('codex') && !takesMessagesInTurn('grok'))
  assert.equal(as('codex', 'agent', false), 'into')
  assert.equal(as('codex', 'agent', true), 'wait')
  // An agent that takes one turn at a time: it always waits, and Ctrl+Enter stops the turn to send it.
  for (const followUps of ['agent', 'queue', 'steer'] as const) {
    assert.equal(as('grok', followUps, false), 'wait')
    assert.equal(as('grok', followUps, true), 'now')
  }
  // Asking for an answer: what is typed into the terminal would answer it, so it waits; Codex's app server takes it.
  for (const chord of [false, true]) {
    assert.equal(as('claude', 'steer', chord, 'needs-approval'), 'wait')
    assert.equal(as('codex', 'steer', chord, 'needs-approval', false), 'wait')
    assert.equal(as('grok', 'queue', chord, 'needs-approval'), 'wait')
  }
  assert.equal(as('codex', 'steer', false, 'needs-approval'), 'into')
})

test('agents run below normal priority unless turned off, apart from the processors', () => {
  const fresh = createInitialState()
  assert.equal(lowersAgentPriority(fresh.settings), true)
  assert.equal(lowersAgentPriority(parseSettings({ theme: 'dark' })), true)
  const off = updateSettings(fresh, { lowerAgentPriority: false })
  const read = parseState(JSON.parse(JSON.stringify(off)))!.settings
  assert.equal(lowersAgentPriority(read), false)
  assert.equal(keepsProcessorsFree(read), false, 'the other choice stays as it was')
  const on = updateSettings(off, { lowerAgentPriority: true })
  assert.equal('lowerAgentPriority' in on.settings!, false, 'the default is not stored')
})

test('processors are kept free for using the computer only when turned on', () => {
  const fresh = createInitialState()
  assert.equal(keepsProcessorsFree(fresh.settings), false)
  // Settings saved before there was a choice: off, as priority alone keeps the computer answering.
  assert.equal(keepsProcessorsFree(parseSettings({ theme: 'dark' })), false)
  const on = updateSettings(fresh, { keepProcessorsFree: true })
  const read = parseState(JSON.parse(JSON.stringify(on)))!.settings
  assert.equal(keepsProcessorsFree(read), true)
  assert.equal(lowersAgentPriority(read), true, 'the other choice stays as it was')
  const off = updateSettings(on, { keepProcessorsFree: false })
  assert.equal('keepProcessorsFree' in off.settings!, false, 'the default is not stored')
  assert.equal(keepsProcessorsFree(parseSettings({ keepProcessorsFree: 'yes' })), false, 'only true turns it on')
})

test('idle Claude Code conversations are compacted unless turned off', () => {
  const fresh = createInitialState()
  assert.equal(compactsIdleClaude(fresh.settings), true)
  const off = updateSettings(fresh, { compactIdleClaude: false })
  assert.equal(compactsIdleClaude(parseState(JSON.parse(JSON.stringify(off)))!.settings), false)
  const on = updateSettings(off, { compactIdleClaude: true })
  assert.equal('compactIdleClaude' in on.settings!, false, 'the default is not stored')
})

test('agents a restart cut off are asked to go on unless turned off', () => {
  const fresh = createInitialState()
  assert.equal(continuesAfterRestart(fresh.settings), true)
  const off = updateSettings(fresh, { continueAfterRestart: false })
  assert.equal(continuesAfterRestart(parseState(JSON.parse(JSON.stringify(off)))!.settings), false)
  const on = updateSettings(off, { continueAfterRestart: true })
  assert.equal('continueAfterRestart' in on.settings!, false, 'the default is not stored')
})

test('chats a usage limit stopped go on by themselves only when turned on', () => {
  const fresh = createInitialState()
  assert.equal(continuesLimitedChats(fresh.settings), false)
  const on = updateSettings(fresh, { continueLimitedChats: true })
  assert.equal(continuesLimitedChats(parseState(JSON.parse(JSON.stringify(on)))!.settings), true)
  assert.equal(continuesLimitedChats(parseSettings({ continueLimitedChats: 'yes' })), false, 'only true turns it on')
  assert.equal('continueLimitedChats' in (updateSettings(on, { continueLimitedChats: false }).settings ?? {}), false, 'the default is not stored')
})

test('the language follows the system until one is chosen, and only a choice is stored', () => {
  assert.equal(resolvedLanguage(undefined, 'ja-JP'), 'ja')
  assert.equal(resolvedLanguage(undefined, 'en-US'), 'en')
  assert.equal(resolvedLanguage(undefined, 'de-DE'), 'en')
  let state = updateSettings(createInitialState(), { language: 'ja' })
  assert.equal(resolvedLanguage(state.settings, 'en-US'), 'ja')
  assert.equal(languageSetting(state.settings), 'ja')
  state = updateSettings(state, { language: 'system' })
  assert.equal('language' in (state.settings ?? {}), false)
  assert.equal(parseSettings({ language: 'fr' }).language, undefined)
  assert.equal(parseSettings({ language: 'en' }).language, 'en')
})

test('the chat text size is standard unless large is chosen, and only large is stored', () => {
  let state = createInitialState()
  assert.equal(chatTextSize(state.settings), 'standard')
  state = updateSettings(state, { chatTextSize: 'large' })
  assert.equal(chatTextSize(state.settings), 'large')
  assert.equal(chatTextSize(parseState(JSON.parse(JSON.stringify(state)))!.settings), 'large')
  state = updateSettings(state, { chatTextSize: 'standard' })
  assert.equal('chatTextSize' in state.settings!, false)
  assert.equal(chatTextSize(parseState(JSON.parse(JSON.stringify({ ...state, settings: { chatTextSize: "huge" } })))!.settings), 'standard')
})

test('the shell for Shell sessions is one command line, split into the program and its arguments', async () => {
  const { parseSettings, setShellCommand, shellLaunch, splitCommandLine } = await import('./index.ts')
  assert.deepEqual(splitCommandLine('pwsh -NoLogo'), ['pwsh', '-NoLogo'])
  assert.deepEqual(splitCommandLine('"C:\\Program Files\\Git\\bin\\bash.exe"  --login -i'), ['C:\\Program Files\\Git\\bin\\bash.exe', '--login', '-i'])
  assert.deepEqual(splitCommandLine("bash -c 'echo hi there' \"\""), ['bash', '-c', 'echo hi there', ''])
  assert.deepEqual(shellLaunch({ shell: 'zsh -l' }), { file: 'zsh', args: ['-l'] })
  assert.equal(shellLaunch({}), undefined)
  assert.equal(parseSettings({ shell: '  fish  ' }).shell, 'fish')
  assert.equal(parseSettings({ shell: 'a\nb' }).shell, undefined)
  const state = createInitialState()
  assert.equal(setShellCommand(state, 'pwsh').settings?.shell, 'pwsh')
  assert.equal(setShellCommand(setShellCommand(state, 'pwsh'), '  ').settings?.shell, undefined)
})

test('a terminal keeps 5,000 lines to scroll back to unless more are chosen', () => {
  assert.equal(terminalScrollback(undefined), 5000)
  let state = updateSettings(createInitialState(), { terminalScrollback: 25000 })
  assert.equal(terminalScrollback(state.settings), 25000)
  assert.equal(parseSettings(JSON.parse(JSON.stringify(state.settings))).terminalScrollback, 25000)
  // The default is not stored, so a later change of the default reaches those who never chose.
  state = updateSettings(state, { terminalScrollback: 5000 })
  assert.equal('terminalScrollback' in (state.settings ?? {}), false)
  // Only the choices offered are kept.
  assert.equal(terminalScrollback(updateSettings(createInitialState(), { terminalScrollback: 12345 }).settings), 5000)
  assert.equal(parseSettings({ terminalScrollback: 999999 }).terminalScrollback, undefined)
})

test('an agent can be left out of the new session list, a shell never, and only those left out are kept', () => {
  const state = createInitialState()
  assert.equal(agentShown(state.settings, 'codex'), true)
  const off = setAgentShown(state, 'codex', false)
  assert.equal(agentShown(parseSettings(JSON.parse(JSON.stringify(off.settings))), 'codex'), false)
  assert.equal(agentShown(off.settings, 'claude'), true)
  assert.equal(setAgentShown(state, 'shell', false), state)
  assert.equal(parseSettings({ hiddenAgents: ['shell', 'nope', 'codex', 'codex'] }).hiddenAgents?.join(), 'codex')
  assert.equal('hiddenAgents' in (setAgentShown(off, 'codex', true).settings ?? {}), false)
})

test('the terminals’ font, line spacing, padding and cursor: kept only when not the default, and nothing unsafe taken', () => {
  const state = createInitialState()
  assert.deepEqual(terminalLook(state.settings), { fontFamily: TERMINAL_FONT_FAMILY_DEFAULT, lineHeight: 1, padding: 0, cursor: 'block', cursorBlink: true, boldBright: true })
  const set = updateSettings(state, { terminalFontFamily: ' Consolas, monospace ', terminalLineHeight: 1.2000001, terminalPadding: 7.9, terminalCursor: 'bar', terminalCursorBlink: false, terminalBoldBright: false })
  assert.deepEqual(terminalLook(set.settings), { fontFamily: 'Consolas, monospace', lineHeight: 1.2, padding: 8, cursor: 'bar', cursorBlink: false, boldBright: false })
  // Through a save.
  assert.deepEqual(terminalLook(parseSettings(JSON.parse(JSON.stringify(set.settings)))), terminalLook(set.settings))
  // Back to the defaults: none of them kept.
  const back = updateSettings(set, { terminalFontFamily: TERMINAL_FONT_FAMILY_DEFAULT, terminalLineHeight: 1, terminalPadding: 0, terminalCursor: 'block', terminalCursorBlink: true, terminalBoldBright: true })
  for (const key of ['terminalFontFamily', 'terminalLineHeight', 'terminalPadding', 'terminalCursor', 'terminalCursorBlink', 'terminalBoldBright']) assert.equal(key in (back.settings ?? {}), false, key)
  // A line spacing out of range is brought in; a font list that could end the CSS value is not taken.
  assert.equal(terminalLook(updateSettings(state, { terminalLineHeight: 9 }).settings).lineHeight, 2)
  assert.equal(terminalLook(updateSettings(state, { terminalPadding: 100 }).settings).padding, 24)
  for (const bad of ['a; color: red', 'x}', '<b>', 'a\\b', 'line\nbreak']) assert.equal(terminalLook(updateSettings(state, { terminalFontFamily: bad }).settings).fontFamily, TERMINAL_FONT_FAMILY_DEFAULT, bad)
})

test('the file editor wraps long lines unless turned off, and only off is kept', () => {
  const state = createInitialState()
  assert.equal(editorWordWrap(state.settings), true)
  const off = updateSettings(state, { editorWordWrap: false })
  assert.equal(editorWordWrap(parseSettings(JSON.parse(JSON.stringify(off.settings)))), false)
  assert.equal('editorWordWrap' in (updateSettings(off, { editorWordWrap: true }).settings ?? {}), false)
})

test('a folder is trusted by Claude Code\'s record or by the user, for it and the folders inside it', async () => {
  const { claudeTrustsFolder, folderTrustedHere, trustFolder, parseSettings } = await import('./settings.ts')
  const record = JSON.stringify({ projects: { 'C:/Work/app': { hasTrustDialogAccepted: true }, 'C:/Work/other': { hasTrustDialogAccepted: false } } })
  assert.equal(claudeTrustsFolder(record, 'C:\\Work\\app'), true)
  assert.equal(claudeTrustsFolder(record, 'c:\\work\\app\\packages\\ui'), true)
  assert.equal(claudeTrustsFolder(record, 'C:\\Work\\appendix'), false)
  assert.equal(claudeTrustsFolder(record, 'C:\\Work\\other'), false)
  assert.equal(claudeTrustsFolder(undefined, 'C:\\Work\\app'), false)
  assert.equal(claudeTrustsFolder('not json', 'C:\Work\app'), false)
  const state = trustFolder({ ...createInitialState(), }, '/home/me/repo')
  assert.equal(folderTrustedHere(state.settings, '/home/me/repo/sub'), true)
  assert.equal(folderTrustedHere(state.settings, '/home/me/repo2'), false)
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(state.settings))).trustedFolders, ['/home/me/repo'])
  assert.equal(parseSettings({}).trustedFolders, undefined)
})

test('a folder trusted through a link is kept with the place it leads to, which is trusted too', async () => {
  const { folderTrustedHere, trustedWithoutLook, trustFolder, parseSettings } = await import('./settings.ts')
  const first = trustFolder(createInitialState(), 'C:\\link\\app', 'C:\\real\\app')
  assert.deepEqual(first.settings?.trustedFolders, ['C:\\link\\app', 'C:\\real\\app'])
  assert.deepEqual(first.settings?.trustedPlaces, { 'C:\\link\\app': 'C:\\real\\app' })
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(first.settings))).trustedPlaces, first.settings?.trustedPlaces)
  assert.equal(folderTrustedHere(first.settings, 'c:/real/app/src'), true)
  // The link itself may lead elsewhere by now, so it is looked at; the place is the place.
  assert.equal(trustedWithoutLook(first.settings, 'C:\\link\\app'), false)
  assert.equal(trustedWithoutLook(first.settings, 'C:\\real\\app'), true)
  assert.equal(trustFolder(first, 'C:\\link\\app', 'C:\\real\\app'), first)
  // Its place not known, what was kept stays: it is not taken for a folder that is no link.
  assert.equal(trustFolder(first, 'C:\\link\\app'), first)
  assert.equal(trustFolder(first, 'C:\\link\\app', null), first)
  // A folder of its own by now: kept as its own place, with no question for it.
  const own = trustFolder(first, 'C:\\link\\app', 'C:\\link\\app')
  assert.deepEqual(own.settings?.trustedPlaces, { 'C:\\link\\app': 'C:\\link\\app' })
  assert.equal(trustedWithoutLook(own.settings, 'C:\\link\\app\\src'), true)
  // Asked again once it led elsewhere.
  const second = trustFolder(first, 'C:\\link\\app', 'C:\\other')
  assert.deepEqual(second.settings?.trustedPlaces, { 'C:\\link\\app': 'C:\\other' })
  // No link: as before, in whatever case it is written.
  const plain = trustFolder(createInitialState(), 'C:\\Work', 'c:\\work\\')
  assert.deepEqual(plain.settings?.trustedFolders, ['C:\\Work'])
  assert.deepEqual(plain.settings?.trustedPlaces, { 'C:\\Work': 'c:\\work\\' })
  assert.equal(trustedWithoutLook(plain.settings, 'C:\\Work'), true)
  assert.equal(trustFolder(plain, 'C:\\Work', 'c:\\work\\'), plain)
  // In one trusted already: no entry of its own.
  assert.equal(trustFolder(plain, 'C:\\Work\\app', 'C:\\Work\\app'), plain)
  // A place with no folder it belongs to is dropped.
  assert.equal(parseSettings({ trustedFolders: ['C:\\a'], trustedPlaces: { 'C:\\b': 'C:\\c', 'C:\\a': 4 } }).trustedPlaces, undefined)
})

test('where a trusted folder is is kept once, and is not trusted for that', async () => {
  const { folderTrustedHere, notePlaceOfTrusted, trustFolder } = await import('./settings.ts')
  const before = trustFolder(createInitialState(), 'C:\\link\\app')
  const noted = notePlaceOfTrusted(before, 'C:\\link\\app', 'C:\\real\\app')
  assert.deepEqual(noted.settings?.trustedPlaces, { 'C:\\link\\app': 'C:\\real\\app' })
  assert.deepEqual(noted.settings?.trustedFolders, ['C:\\link\\app'])
  assert.equal(folderTrustedHere(noted.settings, 'C:\\real\\app'), false)
  assert.equal(notePlaceOfTrusted(noted, 'C:\\link\\app', 'C:\\other'), noted)
  assert.equal(notePlaceOfTrusted(before, 'C:\\else', 'C:\\else'), before)
})

test('the Git Bash shell preset starts the path found, quoted, and falls back to the plain name', async () => {
  const { WINDOWS_SHELL_PRESETS, windowsShellCommand } = await import('./settings.ts')
  const gitBash = WINDOWS_SHELL_PRESETS.find((preset) => preset.id === 'git-bash')!
  assert.equal(windowsShellCommand(gitBash, 'C:\\Program Files\\Git\\bin\\bash.exe'), '"C:\\Program Files\\Git\\bin\\bash.exe" --login -i')
  assert.equal(windowsShellCommand(gitBash, null), 'bash.exe --login -i')
  const cmd = WINDOWS_SHELL_PRESETS.find((preset) => preset.id === 'cmd')!
  assert.equal(windowsShellCommand(cmd, 'C:\Git\bin\bash.exe'), 'cmd.exe')
})

test('agents added by the person are kept when usable and looked up like the others', async () => {
  const { allVendors, newCustomAgentId, setCustomAgents, validCustomAgents, vendorById } = await import('./index.ts')
  const kept = validCustomAgents([
    { id: 'custom-mine', label: ' Mine ', command: ' mytool --flag ' },
    { id: 'custom-mine', label: 'Twice', command: 'again' },
    { id: 'claude', label: 'Not custom', command: 'claude' },
    { id: 'custom-no-command', label: 'No command', command: '' },
    { id: 'custom-two-lines', label: 'Two lines', command: 'a\nb' },
  ])
  assert.deepEqual(kept, [{ id: 'custom-mine', label: 'Mine', command: 'mytool --flag' }])
  assert.equal(validCustomAgents([]), undefined)
  assert.equal(newCustomAgentId('My Tool!', ['custom-my-tool']), 'custom-my-tool-2')
  const parsed = parseSettings({ customAgents: kept, defaultVendor: 'custom-mine' })
  assert.deepEqual(parsed.customAgents, kept)
  assert.equal(parsed.defaultVendor, 'custom-mine')
  const added = updateSettings(createInitialState(), { customAgents: kept })
  assert.deepEqual(added.settings?.customAgents, kept)
  assert.equal(updateSettings(added, { customAgents: [] }).settings?.customAgents, undefined)
  setCustomAgents(kept)
  assert.equal(vendorById('custom-mine').command, 'mytool --flag')
  assert.equal(allVendors().at(-1)!.id, 'shell')
  assert.equal(allVendors().some((v) => v.id === 'custom-mine' && v.extra), true)
  setCustomAgents(undefined)
  assert.equal(vendorById('custom-mine').id, 'shell')
})

test('an agent added by the person opens as a chat when it has an ACP command, and only then', async () => {
  const { acpAgentArgs, acpAnnouncesOptions, acpCarriesPermission, acpCommandLine, acpSignInWords, setCustomAgents, usesAcp, validCustomAgents } = await import('./index.ts')
  const kept = validCustomAgents([
    { id: 'custom-talker', label: 'Talker', command: 'talker', acp: ' talker acp --stdio ' },
    { id: 'custom-plain', label: 'Plain', command: 'plain', acp: '  ' },
    { id: 'custom-broken', label: 'Broken', command: 'broken', acp: 'a\nb' },
    { id: 'custom-old', label: 'Old', command: 'old' },
  ])
  // A chat command that cannot be used is dropped; the agent stays, for its terminal.
  assert.deepEqual(kept, [
    { id: 'custom-talker', label: 'Talker', command: 'talker', acp: 'talker acp --stdio' },
    { id: 'custom-plain', label: 'Plain', command: 'plain' },
    { id: 'custom-broken', label: 'Broken', command: 'broken' },
    { id: 'custom-old', label: 'Old', command: 'old' },
  ])
  assert.deepEqual(parseSettings({ customAgents: kept }).customAgents, kept)
  setCustomAgents(kept)
  try {
    assert.deepEqual(acpCommandLine('custom-talker', 'talker'), { command: 'talker acp --stdio', args: [], env: {} })
    assert.deepEqual(acpAgentArgs('custom-talker'), [])
    assert.equal(usesAcp({ vendor: 'custom-talker', chatOnly: true }), true)
    assert.equal(acpAnnouncesOptions('custom-talker'), true)
    // Its own approval policy: no permission mode of the app's is carried.
    assert.equal(acpCarriesPermission('custom-talker', 'plan'), false)
    // Not signed in: the agent's own words, as the app knows nothing of how it signs in.
    assert.equal(acpSignInWords('custom-talker'), undefined)
    for (const id of ['custom-plain', 'custom-old'] as const) {
      assert.equal(acpAgentArgs(id), null)
      assert.equal(acpCommandLine(id, 'plain'), null)
      assert.equal(usesAcp({ vendor: id, chatOnly: true }), false)
      assert.equal(acpAnnouncesOptions(id), false)
    }
  } finally {
    setCustomAgents(undefined)
  }
})

test('archiving finished pull requests: off by default, stored only when on, and old settings read as off', () => {
  const fresh = createInitialState()
  assert.equal(archivesFinishedPullRequests(fresh.settings), false)
  const on = updateSettings(fresh, { archiveFinishedPullRequests: true })
  assert.equal(archivesFinishedPullRequests(on.settings), true)
  assert.equal(archivesFinishedPullRequests(parseSettings(JSON.parse(JSON.stringify(on.settings)))), true)
  const off = updateSettings(on, { archiveFinishedPullRequests: false })
  assert.equal('archiveFinishedPullRequests' in off.settings!, false, 'the default is not stored')
  assert.equal(archivesFinishedPullRequests(parseSettings({ archiveFinishedPullRequests: 'yes' })), false)
  assert.equal(archivesFinishedPullRequests(parseSettings({ terminalYenBackslash: true })), false)
})

test('browser profiles: kept apart, short, named, and the chosen one must exist', () => {
  const s0 = createInitialState()
  const two = [{ id: 'abc123', name: ' Work ' }, { id: 'def456', name: 'Personal' }, { id: 'abc123', name: 'again' }, { id: 'Bad Id', name: 'x' }, { id: 'zzz999', name: '   ' }]
  assert.deepEqual(validBrowserProfiles(two), [{ id: 'abc123', name: 'Work' }, { id: 'def456', name: 'Personal' }])
  assert.equal(validBrowserProfiles([]), undefined)
  const on = updateSettings(s0, { browserProfiles: two, browserProfile: 'def456' })
  assert.equal(on.settings!.browserProfile, 'def456')
  assert.equal(updateSettings(on, { browserProfile: 'nope' }).settings!.browserProfile, undefined, 'only a profile of the list can be chosen')
  const removed = updateSettings(on, { browserProfiles: [{ id: 'abc123', name: 'Work' }] })
  assert.equal(removed.settings!.browserProfile, undefined, 'removing the chosen profile goes back to the built-in one')
  const none = updateSettings(on, { browserProfiles: [] })
  assert.equal('browserProfiles' in none.settings!, false)
  assert.equal('browserProfile' in none.settings!, false)
  const saved = parseSettings(JSON.parse(JSON.stringify(on.settings)))
  assert.equal(saved.browserProfile, 'def456')
  assert.equal(parseSettings({ browserProfile: 'def456' }).browserProfile, undefined, 'a chosen profile without a list is dropped')
})

test('hiding detached worktrees in the sidebar: off by default, stored only when on', () => {
  const fresh = createInitialState()
  assert.equal(hidesDetachedWorktrees(fresh.settings), false)
  const on = updateSettings(fresh, { hideDetachedWorktrees: true })
  assert.equal(hidesDetachedWorktrees(on.settings), true)
  assert.equal(hidesDetachedWorktrees(parseSettings(JSON.parse(JSON.stringify(on.settings)))), true)
  assert.equal('hideDetachedWorktrees' in updateSettings(on, { hideDetachedWorktrees: false }).settings!, false)
  assert.equal(hidesDetachedWorktrees(parseSettings({ hideDetachedWorktrees: 'yes' })), false)
})

test('a permission mode started with is offered again in that folder only', () => {
  const state = createInitialState()
  const once = rememberPermission(state, 'codex', 'C:\\work\\app', 'read-only')
  assert.equal(newSessionDefaults(once.settings, 'codex', 'c:/work/app/').permission, 'read-only')
  assert.equal(newSessionDefaults(once.settings, 'codex', 'C:\\work\\other').permission, undefined)
  assert.equal(newSessionDefaults(once.settings, 'codex').permission, undefined)
  assert.equal(newSessionDefaults(once.settings, 'claude', 'C:\\work\\app').permission, undefined)
  // The same as the default for new sessions forgets it.
  const reset = rememberPermission(once, 'codex', 'C:\\work\\app', undefined)
  assert.equal(reset.settings?.rememberedPermissions, undefined)
  // A stored mode the agent does not know is dropped on reading.
  const parsed = parseState({ ...once, settings: { rememberedPermissions: { '/x': { codex: 'nonsense', claude: 'plan' } } } })
  assert.equal(newSessionDefaults(parsed?.settings, 'codex', '/x').permission, undefined)
})

test('starting with the agent\'s own default permission mode is not remembered for the folder', () => {
  const state = createInitialState()
  assert.equal(rememberPermission(state, 'codex', '/w/app', 'workspace-write').settings?.rememberedPermissions, undefined)
  // Once remembered, the agent's default forgets it again.
  const once = rememberPermission(state, 'codex', '/w/app', 'read-only')
  assert.equal(rememberPermission(once, 'codex', '/w/app', 'workspace-write').settings?.rememberedPermissions, undefined)
})

test('a permission mode picked in a running session is offered again in its folder only, Plan mode never', () => {
  const at = (cwd: string, permission: string | undefined, more: Partial<Session> = {}, settings?: AppSettings): AppState => ({
    ...createInitialState(),
    ...(settings ? { settings } : {}),
    sessions: [{ id: 's1', vendor: 'codex', cwd, title: 'One', createdAt: 1, ...(permission ? { launch: { permission } } : {}), ...more }],
  })
  const offered = (state: AppState, cwd?: string, vendor: 'codex' | 'claude' = 'codex') => newSessionDefaults(parseSettings(JSON.parse(JSON.stringify(state.settings ?? {}))), vendor, cwd).permission
  const full = rememberPickedPermission(at('C:\\work\\app', 'full-access'), 's1')
  assert.equal(offered(full, 'c:/work/app'), 'full-access')
  assert.equal(offered(full, 'C:\\work\\other'), undefined)
  assert.equal(offered(full), undefined)
  assert.equal(offered(full, 'C:\\work\\app', 'claude'), undefined)
  // Plan mode leaves what was remembered.
  const planned = at('/w/app', 'plan', { vendor: 'claude' }, { rememberedPermissions: { '/w/app': { claude: 'acceptEdits' } } })
  assert.equal(rememberPickedPermission(planned, 's1'), planned)
  // In a worktree: for the same folder of the repository too.
  const worktree = { root: '/w/app', path: '/w/app/.claude/worktrees/a', branch: 'a' }
  const inTree = rememberPickedPermission(at('/w/app/.claude/worktrees/a/web', 'full-access', { worktree }), 's1')
  assert.equal(offered(inTree, '/w/app/web'), 'full-access')
  assert.equal(offered(inTree, '/w/app/.claude/worktrees/a/web'), 'full-access')
  assert.equal(offered(inTree, '/w/app'), undefined)
  // Picked tighter than the settings' default, by name or as Default: never offered the looser one again.
  const loose: AppSettings = { newSessionDefaults: { codex: { model: 'm', permission: 'full-access' } } }
  assert.equal(offered(rememberPickedPermission(at('/w/app', 'workspace-write', {}, loose), 's1'), '/w/app'), 'workspace-write')
  const own = rememberPickedPermission(at('/w/app', undefined, {}, loose), 's1')
  assert.deepEqual(newSessionDefaults(own.settings, 'codex', '/w/app'), { model: 'm' })
  assert.equal(offered(own, '/w/app'), undefined)
  assert.equal(offered(own, '/w/other'), 'full-access')
  // The agent's usual mode is kept by name: its own settings may start it in a looser one.
  assert.equal(offered(rememberPickedPermission(at('/w/app', 'manual', { vendor: 'claude' }), 's1'), '/w/app', 'claude'), 'manual')
})

test('a mode picked in a session stays its folder\'s once the next one is started with it as offered', () => {
  const session = (permission?: string): Session => ({ id: 's1', vendor: 'codex', cwd: '/w/a', title: 'One', createdAt: 1, ...(permission ? { launch: { permission } } : {}) })
  const offered = (state: AppState, cwd?: string) => newSessionDefaults(state.settings, 'codex', cwd)
  // Picked, then started as the page offers it: other folders and the general default stay.
  const picked = rememberPickedPermission({ ...createInitialState(), sessions: [session('full-access')] }, 's1')
  const started = rememberStart(picked, 'codex', '/w/a', { ...offered(picked, '/w/a'), model: 'm' })
  assert.equal(offered(started, '/w/a').permission, 'full-access')
  assert.deepEqual(offered(started, '/w/b'), { model: 'm' })
  assert.deepEqual(offered(started), { model: 'm' })
  // A page open for the folder and shown again for another one does not take the mode along.
  const page = openDraft(started, { vendor: 'codex', cwd: '/w/a', launch: offered(started, '/w/a') }, 'd1')
  assert.equal(page.session.launch?.permission, 'full-access')
  const moved = openDraft(page.state, { vendor: 'codex', cwd: '/w/b' }, 'd2').session
  assert.deepEqual([moved.id, moved.cwd, moved.launch], ['d1', '/w/b', { model: 'm' }])
  // Shown again for its own folder (however written), it keeps the mode picked on it.
  const repicked = updateDraft(page.state, 'd1', { launch: { permission: 'read-only' } })
  for (const cwd of ['/w/a', '/w/a/']) assert.equal(openDraft(repicked, { vendor: 'codex', cwd }, 'd2').session.launch?.permission, 'read-only')
  // Another mode picked on the page is the general default too, as before.
  assert.equal(offered(rememberStart(started, 'codex', '/w/a', { permission: 'read-only' })).permission, 'read-only')
  // Back to Default (or a tighter mode), started with it, then another folder started in full access: not offered here.
  for (const mode of [undefined, 'workspace-write']) {
    const back = rememberPickedPermission({ ...started, sessions: [session(mode)] }, 's1')
    const again = rememberStart(back, 'codex', '/w/a', offered(back, '/w/a'))
    const loose = rememberStart(again, 'codex', '/w/b', { permission: 'full-access' })
    assert.equal(offered(loose).permission, 'full-access')
    assert.equal(offered(loose, '/w/a').permission, mode)
  }
})

test('a session started in Plan mode leaves the mode offered next as it was', () => {
  const offered = (state: AppState, cwd?: string) => newSessionDefaults(parseSettings(JSON.parse(JSON.stringify(state.settings ?? {}))), 'claude', cwd)
  // Nothing remembered: the next one is offered no mode, while the model is remembered as ever.
  const fresh = rememberStart(createInitialState(), 'claude', '/w/a', { model: 'opus', permission: 'plan' })
  assert.deepEqual([offered(fresh, '/w/a'), offered(fresh)], [{ model: 'opus' }, { model: 'opus' }])
  // A mode started with before, in this folder and as the general default, is offered again.
  const before = rememberStart(createInitialState(), 'claude', '/w/a', { permission: 'acceptEdits' })
  const planned = rememberStart(before, 'claude', '/w/a', { model: 'opus', permission: 'plan' })
  assert.deepEqual([offered(planned, '/w/a'), offered(planned)], [{ model: 'opus', permission: 'acceptEdits' }, { model: 'opus', permission: 'acceptEdits' }])
  // Default picked in the folder stays too.
  const own = rememberStart({ ...before, settings: { ...before.settings, rememberedPermissions: { '/w/a': { claude: 'agent-own' } } } as AppSettings }, 'claude', '/w/a', { permission: 'plan' })
  assert.equal(offered(own, '/w/a').permission, undefined)
  assert.equal(offered(own).permission, 'acceptEdits')
  // Plan mode an earlier version remembered for a folder stays there on reading: without it, a looser
  // mode started with elsewhere since would be offered. A start in another mode replaces it.
  const old = rememberStart({ ...before, settings: { ...before.settings, rememberedPermissions: { '/w/a': { claude: 'plan' } } } as AppSettings }, 'claude', '/w/b', { permission: 'bypassPermissions' })
  assert.equal(offered(old).permission, 'bypassPermissions')
  assert.equal(offered(old, '/w/a').permission, 'plan')
  assert.equal(offered(rememberStart(old, 'claude', '/w/a', { permission: 'plan' }), '/w/a').permission, 'plan')
  assert.equal(offered(rememberStart(old, 'claude', '/w/a', { permission: 'acceptEdits' }), '/w/a').permission, 'acceptEdits')
  // Chosen in the settings, it stays too.
  const chosen = setNewSessionDefaults(createInitialState(), 'claude', { permission: 'plan' })
  assert.equal(offered(rememberStart(chosen, 'claude', '/w/a', { permission: 'plan' }), '/w/a').permission, 'plan')
})

test('a strong mode remembered for the folder left does not follow to a folder with none', () => {
  const state = rememberPermission(createInitialState(), 'codex', '/w/a', 'full-access')
  const settings = state.settings
  // Moving from the remembered folder to one with none: the page returns to the standard mode.
  assert.deepEqual(permissionAfterFolderPick(settings, 'codex', '/w/a', '/w/b', 'full-access'), { permission: undefined })
  // A mode the user picked on the page stays when the folder has none.
  assert.deepEqual(permissionAfterFolderPick(settings, 'codex', '/w/b', '/w/c', 'read-only'), null)
  // A folder with a remembered mode replaces the page's.
  assert.deepEqual(permissionAfterFolderPick(settings, 'codex', '/w/b', '/w/a', 'workspace-write'), { permission: 'full-access' })
  // The folder left is the draft's own, so a mode not matching that folder is never taken as carried over.
  assert.deepEqual(permissionAfterFolderPick(settings, 'codex', '/w/b', '/w/c', 'full-access'), null)
})

test('sending with Ctrl+Enter is off unless turned on, and only the on state is stored', () => {
  const fresh = createInitialState()
  assert.equal(sendsWithModifierEnter(fresh.settings), false)
  const on = updateSettings(fresh, { sendWithModifierEnter: true })
  assert.equal(on.settings!.sendWithModifierEnter, true)
  assert.equal(sendsWithModifierEnter(parseState(JSON.parse(JSON.stringify(on)))!.settings), true)
  const off = updateSettings(on, { sendWithModifierEnter: false })
  assert.equal('sendWithModifierEnter' in (off.settings ?? {}), false)
  // Settings saved before the item existed, or holding something else, read as off.
  assert.equal(sendsWithModifierEnter(parseState({ ...JSON.parse(JSON.stringify(fresh)), settings: {} })!.settings), false)
  assert.equal(sendsWithModifierEnter(parseState({ ...JSON.parse(JSON.stringify(fresh)), settings: { sendWithModifierEnter: 'yes' } })!.settings), false)
})

test('the model, effort and permission a session started with are the next new session\'s', () => {
  const base = updateSettings(createInitialState(), {})
  const withPermission = setNewSessionDefaults(base, 'claude', { permission: 'plan', model: 'sonnet', effort: 'high' })
  // Another model with no effort: the effort of the one before does not stay.
  const second = rememberStartedOptions(withPermission, 'claude', { model: 'opus', permission: 'acceptEdits' })
  assert.deepEqual(second.settings?.newSessionDefaults?.claude, { permission: 'acceptEdits', model: 'opus' })
  // The same again changes nothing.
  assert.equal(rememberStartedOptions(second, 'claude', { model: 'opus', permission: 'acceptEdits' }), second)
  // The agent's own model and mode (none picked) clear both.
  assert.equal(rememberStartedOptions(second, 'claude', {}).settings?.newSessionDefaults?.claude, undefined)
  // A mode the agent does not know is not kept.
  assert.deepEqual(rememberStartedOptions(second, 'claude', { permission: 'nope' }).settings?.newSessionDefaults?.claude, undefined)
  // Every agent that has options remembers its mode.
  for (const [vendor, permission] of [['codex', 'read-only'], ['grok', 'plan'], ['antigravity', 'auto']] as const) {
    assert.equal(rememberStartedOptions(base, vendor, { permission }).settings?.newSessionDefaults?.[vendor]?.permission, permission)
  }
  // Another agent's defaults are not touched, and a shell has none.
  assert.equal(rememberStartedOptions(second, 'codex', undefined), second)
  assert.equal(rememberStartedOptions(second, 'shell', { model: 'x' }), second)
})

test('a pick started in a project with its own model is what that project offers next', () => {
  let state = setNewSessionDefaults(createInitialState(), 'claude', { model: 'sonnet' })
  state = setRepositoryPreference(state, '/app', { launch: { claude: { model: 'opus', effort: 'high' } } }, 'linux')
  const next = rememberStartedOptions(state, 'claude', { model: 'haiku' }, '/app/')
  assert.deepEqual(newSessionDefaults(next.settings, 'claude', '/app'), { model: 'haiku' })
  // Other folders keep the general default.
  assert.deepEqual(newSessionDefaults(next.settings, 'claude', '/other'), { model: 'sonnet' })
  // The same again changes nothing.
  assert.equal(rememberStartedOptions(next, 'claude', { model: 'haiku' }, '/app'), next)
  // Started with the agent's own model: that is what shows next, and no empty entry is left.
  const own = rememberStartedOptions(next, 'claude', {}, '/app')
  assert.deepEqual(newSessionDefaults(own.settings, 'claude', '/app'), {})
  assert.equal(own.settings?.repositoryPreferences, undefined)
  // The permission mode started with is the general default's there too.
  const asked = rememberStartedOptions(state, 'claude', { model: 'haiku', permission: 'plan' }, '/app')
  assert.deepEqual(asked.settings?.newSessionDefaults?.claude, { model: 'sonnet', permission: 'plan' })
  assert.deepEqual(newSessionDefaults(asked.settings, 'claude', '/app'), { model: 'haiku', permission: 'plan' })
  // A project without its own model or effort leaves the pick to the general default.
  const plain = setRepositoryPreference(createInitialState(), '/app', { launch: { claude: { permission: 'plan' } } }, 'linux')
  assert.deepEqual(rememberStartedOptions(plain, 'claude', { model: 'opus' }, '/app').settings?.newSessionDefaults?.claude, { model: 'opus' })
})

test('the worktree is remembered for the folder it was started in, and forgotten when one starts without', () => {
  const state = createInitialState()
  assert.equal(worktreeRemembered(state.settings, '/w/app'), false)
  const on = rememberWorktree(state, '/w/app', true)
  assert.equal(worktreeRemembered(on.settings, '/w/app'), true)
  assert.equal(worktreeRemembered(on.settings, '/w/app/'), true)
  assert.equal(worktreeRemembered(on.settings, '/w/other'), false)
  assert.equal(rememberWorktree(on, '/w/app', true), on)
  const off = rememberWorktree(on, '/w/app', false)
  assert.equal(off.settings?.rememberedWorktrees, undefined)
  assert.equal(rememberWorktree(state, '/w/app', false), state)
  // Only the newest fifty folders are kept; older saved data reads without the item, and odd values are dropped.
  let many = state
  for (let i = 0; i < 60; i++) many = rememberWorktree(many, `/w/f${i}`, true)
  assert.equal(many.settings?.rememberedWorktrees?.length, 50)
  assert.equal(worktreeRemembered(many.settings, '/w/f0'), false)
  assert.equal(worktreeRemembered(many.settings, '/w/f59'), true)
  assert.equal(parseState({ ...JSON.parse(JSON.stringify(state)), settings: {} })!.settings?.rememberedWorktrees, undefined)
  assert.deepEqual(parseState({ ...JSON.parse(JSON.stringify(state)), settings: { rememberedWorktrees: ['/a', 3, '', '/a', '/b'] } })!.settings?.rememberedWorktrees, ['/a', '/b'])
})

test('diff colors: blue and orange are kept, red and green are not saved', () => {
  const set = updateSettings(createInitialState(), { diffColors: 'blue-orange' })
  assert.equal(set.settings?.diffColors, 'blue-orange')
  assert.equal(parseSettings(JSON.parse(JSON.stringify(set.settings))).diffColors, 'blue-orange')
  assert.equal('diffColors' in (updateSettings(set, { diffColors: undefined }).settings ?? {}), false)
  assert.equal(parseSettings({ diffColors: 'pink' }).diffColors, undefined)
})

test('the built-in browser’s default zoom is one of the steps, and 100% is not kept', () => {
  const initial = createInitialState()
  const state = updateSettings(initial, { browserDefaultZoom: 1.25 })
  assert.equal(parseSettings(state.settings).browserDefaultZoom, 1.25)
  assert.equal(updateSettings(state, { browserDefaultZoom: 1 }).settings?.browserDefaultZoom, undefined)
  for (const browserDefaultZoom of [1, 0, 6, 1.2, '1.25', null]) {
    assert.equal(parseSettings({ browserDefaultZoom }).browserDefaultZoom, undefined)
  }
})

test('format on save is off until turned on, and off is not saved', () => {
  const off = updateSettings(createInitialState(), { spellCheck: false })
  assert.equal(parseSettings(JSON.parse(JSON.stringify(off.settings))).spellCheck, false)
  assert.equal('spellCheck' in (updateSettings(off, { spellCheck: true }).settings ?? {}), false, 'on unless turned off')
  const on = updateSettings(createInitialState(), { editorFormatOnSave: true })
  assert.equal(parseSettings(JSON.parse(JSON.stringify(on.settings))).editorFormatOnSave, true)
  assert.equal('editorFormatOnSave' in (updateSettings(on, { editorFormatOnSave: false }).settings ?? {}), false)
  assert.equal(parseSettings({ editorFormatOnSave: 'yes' }).editorFormatOnSave, undefined)
})

test('a project mark in letters keeps two letters or one emoji, and needs something to show', () => {
  const mark = (text: string) => parseSettings({ repositoryPreferences: [{ folder: '/app', badge: { shape: 'text', color: '#336699', text } }] }).repositoryPreferences?.[0]?.badge?.text
  assert.equal(mark('  abc '), 'ab')
  assert.equal(mark('親方'), '親方')
  assert.equal(mark('👩‍💻 dev'), '👩‍💻')
  assert.equal(mark('a🚀'), 'a')
  assert.equal(mark('   '), undefined)
})

test('one agent can start its sessions otherwise than the rest, and going back is not saved', () => {
  const all = updateSettings(createInitialState(), { defaultSessionView: 'terminal' })
  const one = setVendorSessionView(all, 'claude', 'chat')
  assert.equal(newSessionView(one.settings, 'claude'), 'chat')
  assert.equal(newSessionView(one.settings, 'codex'), 'terminal')
  assert.equal(newSessionView(one.settings, 'claude', 'terminal'), 'terminal')
  assert.equal(newSessionView(one.settings, 'shell'), 'terminal')
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(one.settings))).sessionViews, { claude: 'chat' })
  assert.equal('sessionViews' in (setVendorSessionView(one, 'claude', undefined).settings ?? {}), false)
  assert.equal(parseSettings({ sessionViews: { nobody: 'chat', codex: 'pane' } }).sessionViews, undefined)
})

test('the Bots group is hidden only when asked, and only `true` is kept', () => {
  const fresh = parseSettings(undefined)
  assert.equal(hidesBotsSection(fresh), false)
  const off = updateSettings(createInitialState(), { hideBotsSection: true })
  assert.equal(hidesBotsSection(off.settings), true)
  assert.equal('hideBotsSection' in updateSettings(off, { hideBotsSection: false }).settings!, false)
  assert.equal(hidesBotsSection(parseSettings({ hideBotsSection: 'yes' })), false)
})

test('a start nobody looks at takes the project’s options, never the mode last picked in the folder', () => {
  const session = { id: 's', vendor: 'claude', cwd: '/app', title: 'A', createdAt: 1, launch: { permission: 'bypassPermissions' } } as const
  const picked = rememberPickedPermission({ ...createInitialState(), sessions: [session] }, 's')
  assert.equal(newSessionDefaults(picked.settings, 'claude', '/app').permission, 'bypassPermissions')
  assert.deepEqual(unattendedDefaults(picked.settings, 'claude', '/app'), {})
  const own = setRepositoryPreference(picked, '/app', { agent: 'claude', launch: { claude: { effort: 'low', permission: 'plan' } } }, 'linux')
  assert.deepEqual(unattendedDefaults(own.settings, 'claude', '/app'), { effort: 'low', permission: 'plan' })
  const forbidden = updateSettings(setRepositoryPreference(picked, '/app', { agent: 'claude', launch: { claude: { permission: 'bypassPermissions' } } }, 'linux'), { allowSkippingPermissions: false })
  assert.deepEqual(unattendedDefaults(forbidden.settings, 'claude', '/app'), {})
})

test('Codex’s own record is read for the folders asked about only', async () => {
  const { codexKnowsFolder } = await import('./settings.ts')
  const record = [
    'model = "x"',
    "[projects.'c:\\work\\app']",
    'trust_level = "trusted"',
    '[projects."/home/me/no"]',
    'trust_level = "untrusted"',
    '[projects."C:\\\\work\\\\quoted"]',
    'trust_level = "trusted"',
    '[projects."/home/me/empty"]',
    '[other]',
    'trust_level = "trusted"',
  ].join('\n')
  assert.equal(codexKnowsFolder(record, ['C:\\Work\\app']), true)
  assert.equal(codexKnowsFolder(record, ['C:\\Work\\quoted']), true)
  // Said to be untrusted is known too: Codex reads nothing of such a folder's settings.
  assert.equal(codexKnowsFolder(record, ['/home/me/no']), true)
  assert.equal(codexKnowsFolder(record, ['/home/me/no'], 'trusted'), false)
  assert.equal(codexKnowsFolder(record, ['/home/me/no'], 'untrusted'), true)
  assert.equal(codexKnowsFolder(record, ['C:\\Work\\app'], 'trusted'), true)
  // Not a folder inside a recorded one: Codex does not look that far up.
  assert.equal(codexKnowsFolder(record, ['C:\\work\\app\\inner']), false)
  assert.equal(codexKnowsFolder(record, ['C:\\work\\app\\inner', 'C:\\work\\app']), true)
  assert.equal(codexKnowsFolder(record, ['/home/me/empty']), false)
  assert.equal(codexKnowsFolder(undefined, ['/home/me/no']), false)
})

test('an agent since removed from the settings is no default any more', () => {
  const settings = { defaultVendor: 'custom-mine', repositoryPreferences: [{ folder: '/w', agent: 'custom-mine' }] } as AppSettings
  setCustomAgents([{ id: 'custom-mine', label: 'Mine', command: 'mine' }])
  assert.equal(defaultVendor(settings), 'custom-mine')
  assert.equal(defaultVendor({ ...settings, defaultVendor: 'codex' }, '/w'), 'custom-mine')
  setCustomAgents([])
  assert.equal(defaultVendor(settings), 'claude')
  assert.equal(defaultVendor({ ...settings, defaultVendor: 'codex' }, '/w'), 'codex')
})

test('the folder is asked about for agents that do not ask, and for those the user added', () => {
  for (const id of ['qwen', 'opencode', 'kilo', 'goose', 'crush', 'aider', 'junie', 'auggie', 'amp', 'minimax', 'custom-mine'] as const) assert.equal(asksTrustForTerminal(id), true, id)
  for (const id of ['claude', 'codex', 'cursor', 'gemini', 'shell'] as const) assert.equal(asksTrustForTerminal(id), false, id)
})

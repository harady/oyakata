import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  askingPermission,
  addSession,
  cleanCommand,
  cleanLaunchOptions,
  continuesConversation,
  createInitialState,
  effortChoices,
  effortLabel,
  effortModel,
  type VendorId,
  launchOptionArgs,
  parseAgyModels,
  parseCodexModelsCache,
  speedChoices,
  launchOptionArgv,
  parseGrokModelsCache,
  parseSignIn,
  parseLoginExpiry,
  loginEndsSoon,
  agentReadiness,
  parseState,
  permissionChoices,
  planLaunch,
  sameLaunchOptions,
  setLaunchOptions,
  takeBackPermission,
  setVendorCommand,
  signInCheckArgs,
  startLaunchOptions,
  PERMISSION_LEVELS,
  withinChosenPermission,
  vendorCommand,
  type Session,
  claudeWordsSkipPermissions,
  commandWords,
} from './index.ts'

const ID = '6f1e2d3c-4b5a-4987-8765-0123456789ab'
const NEW = '01a2107d-e304-7431-b729-441c8a4ce22a'

function session(vendor: Session['vendor'], extra: Partial<Session> = {}): Session {
  return { id: 's_1', vendor, cwd: '/w', title: 't', createdAt: 0, ...extra }
}

test('model and effort become each vendor’s own flags', () => {
  const opts = { model: 'opus', effort: 'high' }
  assert.deepEqual(launchOptionArgs('claude', opts, 'linux'), ['--model', "'opus'", '--effort', "'high'"])
  assert.deepEqual(launchOptionArgs('codex', opts, 'linux'), ['-m', "'opus'", '-c', "'model_reasoning_effort=high'"])
  assert.deepEqual(launchOptionArgs('grok', opts, 'linux'), ['-m', "'opus'", '--reasoning-effort', "'high'"])
  assert.deepEqual(launchOptionArgs('antigravity', opts, 'linux'), ['--model', "'opus'", '--effort', "'high'"])
  assert.deepEqual(launchOptionArgs('shell', opts, 'linux'), [])
})

test('default options pass nothing, so the vendor’s own config decides', () => {
  assert.deepEqual(launchOptionArgs('claude', undefined, 'win32'), [])
  assert.deepEqual(launchOptionArgs('claude', { model: '', effort: '  ' }, 'win32'), [])
  assert.deepEqual(launchOptionArgs('claude', { effort: 'max' }, 'win32'), ['--effort', "'max'"])
})

test('option values that could break the command line are dropped', () => {
  assert.equal(cleanLaunchOptions({ model: 'opus; rm -rf /' }), undefined)
  assert.equal(cleanLaunchOptions({ model: "o'pus" }), undefined)
  assert.equal(cleanLaunchOptions({ model: '-rf' }), undefined)
  assert.deepEqual(cleanLaunchOptions({ model: 'opus[1m]', effort: 'x' }), { model: 'opus[1m]', effort: 'x' })
  assert.deepEqual(cleanLaunchOptions({ model: ' gpt-6.2-sol ' }), { model: 'gpt-6.2-sol' })
})

test('Antigravity continues its folder’s conversation once the session has worked', () => {
  const fresh = session('antigravity', { launch: { model: 'gemini-3.8-flash-low' } })
  assert.deepEqual(planLaunch(fresh, NEW), { command: `agy --model 'gemini-3.8-flash-low'`, resumed: false })
  assert.equal(continuesConversation(fresh), false)
  const worked = session('antigravity', { lastActiveAt: 5, launch: { effort: 'high' } })
  assert.deepEqual(planLaunch(worked, NEW), { command: `agy --continue --effort 'high'`, resumed: true })
  assert.equal(continuesConversation(worked), true)
  // Of Antigravity sessions in one folder, only the one that worked last continues: the folder's
  // latest conversation is its own.
  const later = session('antigravity', { id: 's_2', cwd: '/W/', lastActiveAt: 9 })
  const elsewhere = session('antigravity', { id: 's_3', cwd: '/other', lastActiveAt: 20 })
  assert.equal(continuesConversation(worked, [worked, later, elsewhere]), false)
  assert.equal(planLaunch(worked, NEW, { sessions: [worked, later] }).resumed, false)
  assert.equal(continuesConversation(later, [worked, later, elsewhere]), true)
  assert.equal(continuesConversation(worked, [worked, elsewhere]), true)
  // One whose conversation is known (resumed from the History tab) goes back to it by its ID.
  assert.deepEqual(planLaunch(session('antigravity', { vendorSessionId: ID }), NEW), { command: `agy --conversation ${ID}`, resumed: true })
  // The others continue by their conversation's ID.
  assert.equal(continuesConversation(session('claude', { lastActiveAt: 5 })), false)
  assert.equal(continuesConversation(session('claude', { vendorSessionId: ID })), true)
})

test('a session starts no looser than a person chose, whatever the agent says of itself', () => {
  // A person chose asking first; the agent said it runs without asking: it starts asking again.
  const said = session('claude', { vendorSessionId: ID, launch: { model: 'opus', permission: 'bypassPermissions' }, chosenPermission: 'manual' })
  assert.equal(planLaunch(said, NEW).command, `claude --resume ${ID} --model 'opus' --permission-mode 'manual'`)
  // None chosen (the agent's own default): it starts with that.
  assert.equal(planLaunch({ ...said, chosenPermission: undefined }, NEW).command, `claude --resume ${ID} --model 'opus'`)
  // Tighter than chosen is kept, and a mode not known is taken as looser.
  const plan = session('claude', { launch: { permission: 'plan' }, chosenPermission: 'acceptEdits' })
  assert.equal(planLaunch(plan, NEW).command, `claude --permission-mode 'plan'`)
  assert.equal(planLaunch(session('claude', { launch: { permission: 'whatever' }, chosenPermission: 'manual' }), NEW).command, `claude --permission-mode 'manual'`)
  // Codex's default runs commands in its folder; a person who chose read-only keeps read-only.
  const codex = session('codex', { launch: { permission: 'full-access' }, chosenPermission: 'read-only' })
  assert.match(planLaunch(codex, NEW).command, /read-only/)
  assert.doesNotMatch(planLaunch(codex, NEW).command, /danger|full/)
  assert.doesNotMatch(planLaunch(session('codex', { launch: { permission: 'full-access' } }), NEW).command, /danger|full/)
  // A shell has none.
  assert.deepEqual(startLaunchOptions(session('shell', { launch: { permission: 'bypassPermissions' } })), { permission: 'bypassPermissions' })
  assert.deepEqual(startLaunchOptions(said), { model: 'opus', permission: 'manual' })
})

test('state saved before the chosen mode was kept takes the mode it starts with as chosen, once', () => {
  const wb = { id: 'wb_1', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: null } }
  const old = { version: 2, sessions: [session('claude', { launch: { permission: 'bypassPermissions' } })], workbenches: [wb], activeWorkbenchId: 'wb_1' }
  const read = parseState(old)!
  assert.equal(read.sessions[0]!.chosenPermission, 'bypassPermissions')
  assert.equal(read.chosenPermissions, true)
  // Saved since: a mode the agent reported (none chosen) is not taken as chosen.
  const since = parseState({ ...old, chosenPermissions: true })!
  assert.equal(since.sessions[0]!.chosenPermission, undefined)
  assert.equal(createInitialState().chosenPermissions, true)
})

test("Antigravity's modes sit on the same steps as the others, its default being auto", () => {
  for (const p of permissionChoices('antigravity')) assert.equal(typeof PERMISSION_LEVELS[p.id], 'number', p.id)
  // None chosen is its own default (auto): plan is within it, asking for nothing is not.
  assert.equal(withinChosenPermission({ vendor: 'antigravity' }, 'plan'), true)
  assert.equal(withinChosenPermission({ vendor: 'antigravity' }, 'auto'), true)
  assert.equal(withinChosenPermission({ vendor: 'antigravity' }, 'bypassPermissions'), false)
  assert.deepEqual(startLaunchOptions(session('antigravity', { launch: { permission: 'plan' } })), { permission: 'plan' })
  assert.deepEqual(startLaunchOptions(session('antigravity', { launch: { permission: 'bypassPermissions' }, chosenPermission: 'acceptEdits' })), { permission: 'acceptEdits' })
})

test('launch options are added after the resume part', () => {
  const s = session('codex', { vendorSessionId: ID, launch: { model: 'gpt-x', effort: 'high' } })
  assert.equal(planLaunch(s, NEW).command, `codex resume ${ID} -m 'gpt-x' -c 'model_reasoning_effort=high'`)
  const g = session('grok', { launch: { effort: 'low' } })
  assert.deepEqual(planLaunch(g, NEW), {
    command: `grok --session-id ${NEW} --reasoning-effort 'low'`,
    resumed: false,
    assignedId: NEW,
  })
})

test('a configured command replaces the vendor’s default', () => {
  const s = session('claude', { vendorSessionId: ID })
  assert.equal(planLaunch(s, NEW, { command: 'claude-beta' }).command, `claude-beta --resume ${ID}`)
  assert.equal(planLaunch(session('shell'), NEW, { command: '' }).command, '')
})

test('the full path of a Windows program with spaces is kept as one', () => {
  const kept = (command: string) => setVendorCommand(createInitialState(), 'claude', command).settings?.commands?.claude
  assert.equal(kept(' C:\\Users\\Ann Lee\\.local\\bin\\claude.exe '), '"C:\\Users\\Ann Lee\\.local\\bin\\claude.exe"')
  assert.deepEqual(commandWords(kept('D:\\R & D\\claude.cmd')!), ['D:\\R & D\\claude.cmd'])
  // Quoted already, with nothing to quote, or with more than a path: as it was entered.
  for (const command of ['"C:\\Ann Lee\\claude.exe" --x', 'C:\\bin\\claude.exe', 'C:\\bin\\claude.exe --x', 'C:\\bin\\claude.exe C:\\a\\b.exe', 'claude --model a.exe', '/Users/Ann Lee/claude'])
    assert.equal(kept(command), command)
})

test('vendor commands are kept per vendor and reset when cleared', () => {
  let state = createInitialState()
  assert.equal(vendorCommand(state.settings, 'antigravity'), 'agy')
  state = setVendorCommand(state, 'antigravity', '  antigravity-cli  ')
  assert.equal(vendorCommand(state.settings, 'antigravity'), 'antigravity-cli')
  state = setVendorCommand(state, 'antigravity', '')
  assert.equal(vendorCommand(state.settings, 'antigravity'), 'agy')
  state = setVendorCommand(state, 'claude', 'claude')
  assert.equal(state.settings?.commands?.claude, undefined, 'the default is not stored')
  assert.equal(setVendorCommand(state, 'shell', 'bash'), state)
  assert.equal(cleanCommand('claude\nrm -rf /'), undefined)
})

test('settings and launch options survive a save and load, cleaned', () => {
  let state = createInitialState()
  state = setVendorCommand(state, 'codex', 'codex-nightly')
  const added = addSession(state, { vendor: 'claude', cwd: '/w', launch: { model: 'sonnet', effort: 'bad value' } })
  state = added.state
  assert.deepEqual(added.session.launch, { model: 'sonnet' })
  const loaded = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(loaded.sessions[0]!.launch, { model: 'sonnet' })
  assert.equal(vendorCommand(loaded.settings, 'codex'), 'codex-nightly')

  const tampered = JSON.parse(JSON.stringify(state))
  tampered.sessions[0].launch = { model: '$(evil)' }
  tampered.settings.commands.shell = 'evil'
  tampered.settings.commands.codex = 'a\nb'
  const cleaned = parseState(tampered)!
  assert.equal(cleaned.sessions[0]!.launch, undefined)
  assert.deepEqual(cleaned.settings, { commands: {} })
})

test('a shell session never gets launch options', () => {
  const { session: s } = addSession(createInitialState(), { vendor: 'shell', cwd: '/w', launch: { model: 'opus' } })
  assert.equal(s.launch, undefined)
})

test('launch options can be changed and cleared', () => {
  const { state, session: s } = addSession(createInitialState(), { vendor: 'claude', cwd: '/w' })
  const set = setLaunchOptions(state, s.id, { model: 'opus', effort: 'max' })
  assert.deepEqual(set.sessions[0]!.launch, { model: 'opus', effort: 'max' })
  const cleared = setLaunchOptions(set, s.id, {})
  assert.equal('launch' in cleared.sessions[0]!, false)
})

test('a permission that was refused gives way to the one before it, and nothing else does', () => {
  const { state, session: s } = addSession(createInitialState(), { vendor: 'codex', cwd: '/w', launch: { permission: 'default' } })
  const before = state.sessions[0]!
  const chosen = setLaunchOptions(state, s.id, { model: 'm', permission: 'full-access' }, true)
  const back = takeBackPermission(chosen, before, 'full-access').sessions[0]!
  assert.deepEqual([back.launch, back.chosenPermission], [{ model: 'm', permission: 'default' }, before.chosenPermission])
  // Another one was chosen since.
  const since = setLaunchOptions(chosen, s.id, { permission: 'read-only' }, true)
  assert.deepEqual(takeBackPermission(since, before, 'full-access'), since)
})

test('permission modes become each vendor’s own flags', () => {
  assert.deepEqual(launchOptionArgs('claude', { permission: 'acceptEdits' }, 'linux'), ['--permission-mode', "'acceptEdits'"])
  assert.deepEqual(launchOptionArgs('grok', { permission: 'plan' }, 'linux'), ['--permission-mode', "'plan'"])
  assert.deepEqual(launchOptionArgs('codex', { permission: 'read-only' }, 'linux'), ['-s', "'read-only'", '-a', "'on-request'", '-c', "'approvals_reviewer=user'"])
  assert.deepEqual(launchOptionArgs('codex', { permission: 'full-access' }, 'linux'), [
    '-s',
    "'danger-full-access'",
    '-a',
    "'never'",
  ])
  // An ID the vendor does not know passes nothing.
  assert.deepEqual(launchOptionArgs('codex', { permission: 'acceptEdits' }, 'linux'), [])
  assert.deepEqual(launchOptionArgs('antigravity', { permission: 'default' }, 'linux'), [])
})

test("Antigravity's agent modes, and its switch that asks for nothing", () => {
  assert.deepEqual(permissionChoices('antigravity').map((p) => p.id), ['acceptEdits', 'auto', 'plan', 'bypassPermissions'])
  assert.deepEqual(launchOptionArgs('antigravity', { permission: 'plan' }, 'linux'), ['--mode', "'plan'"])
  assert.deepEqual(launchOptionArgs('antigravity', { permission: 'acceptEdits' }, 'linux'), ['--mode', "'accept-edits'"])
  assert.deepEqual(launchOptionArgs('antigravity', { permission: 'bypassPermissions' }, 'linux'), ['--dangerously-skip-permissions'])
  assert.deepEqual(effortChoices('antigravity'), ['low', 'medium', 'high', 'xhigh'])
})

test("Antigravity's models come from `agy models`, which also says it is signed in", () => {
  const out = [
    'Fetching available models...',
    'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
    'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
    'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
    'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
    'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
    'claude-opus-4-6-thinking\tClaude Opus 4.6 (Thinking)',
    'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
    '',
  ].join('\n')
  // Once a model, without its effort (an ID with one is refused with another effort), with the efforts it listed.
  assert.deepEqual(parseAgyModels(out), [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'high', 'xhigh'] },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', efforts: ['low', 'medium'] },
    { id: 'claude-opus-4-6-thinking', label: 'Claude Opus 4.6 (Thinking)' },
    { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', efforts: ['medium'] },
  ])
  assert.deepEqual(signInCheckArgs('antigravity'), ['models'])
  assert.equal(parseSignIn('antigravity', out), 'signed-in')
  assert.equal(parseSignIn('antigravity', 'Fetching available models...\nError: not logged in. Run agy to sign in.'), 'signed-out')
  assert.equal(parseSignIn('antigravity', 'something else'), 'unknown')
  assert.deepEqual(parseAgyModels('Usage: agy models\n  --help\tShow help with a long line\n'), [])
})

test('a session keeps its permission mode through a save and load', () => {
  const { state } = addSession(createInitialState(), { vendor: 'grok', cwd: '/w', launch: { permission: 'acceptEdits' } })
  const loaded = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(loaded.sessions[0]!.launch, { permission: 'acceptEdits' })
  assert.equal(sameLaunchOptions({ permission: 'plan' }, { permission: 'plan', model: '' }), true)
  assert.equal(sameLaunchOptions({ permission: 'plan' }, {}), false)
})

test('when a Claude sign-in ends is read from its status output, and told only in the last 3 days', () => {
  const out = (at: string) => JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: at, email: 'someone@example.com' })
  const at = Date.parse('2026-12-28T20:29:44.071Z')
  assert.equal(parseLoginExpiry('claude', out('2026-12-28T20:29:44.071Z')), at)
  assert.equal(parseLoginExpiry('claude', '{ "loggedIn": true }'), undefined)
  assert.equal(parseLoginExpiry('claude', '{ "loggedIn": false, "loginExpiresAt": "2026-12-28T00:00:00Z" }'), undefined)
  assert.equal(parseLoginExpiry('claude', out('soon')), undefined)
  assert.equal(parseLoginExpiry('claude', 'command not found'), undefined)
  assert.equal(parseLoginExpiry('codex', out('2026-12-28T20:29:44.071Z')), undefined)
  assert.equal(loginEndsSoon(at, at - 4 * 86_400_000), false)
  assert.equal(loginEndsSoon(at, at - 3 * 86_400_000), true)
  assert.equal(loginEndsSoon(at, at - 1000), true)
  assert.equal(loginEndsSoon(at, at + 1000), false)
  assert.equal(loginEndsSoon(undefined, at), false)
})

test('Codex’s sign-in is read with a ChatGPT account, with an API key in either wording, and with neither', () => {
  assert.equal(parseSignIn('codex', 'Not logged in\n'), 'signed-out')
  assert.equal(parseSignIn('codex', 'Logged in using ChatGPT\n'), 'signed-in')
  assert.equal(parseSignIn('codex', 'API key configured - sk-xxxx***xxxx\r\nAuthentication is checked when you send a request.\r\n'), 'signed-in')
  assert.equal(parseSignIn('codex', 'Logged in using an API key - sk-xxxx***xxxx\n'), 'signed-in')
  assert.equal(parseSignIn('codex', 'Error: could not tell whether an API key configured here still works\n'), 'unknown')
  assert.equal(parseSignIn('grok', 'API key configured - xxxx***xxxx\n'), 'unknown')
})

test('sign-in state is read from each vendor’s status output', () => {
  assert.equal(parseSignIn('claude', '{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}'), 'signed-in')
  assert.equal(parseSignIn('claude', '{ "loggedIn": false }'), 'signed-out')
  assert.equal(parseSignIn('claude', 'command not found'), 'unknown')
  assert.equal(parseSignIn('codex', 'Logged in using ChatGPT'), 'signed-in')
  assert.equal(parseSignIn('codex', 'Not logged in'), 'signed-out')
  assert.equal(parseSignIn('grok', 'You are logged in with grok.com.\n\nDefault model: grok-4.7'), 'signed-in')
  assert.equal(parseSignIn('grok', 'You are not logged in. Run grok login.'), 'signed-out')
  assert.equal(parseSignIn('grok', 'You are not authenticated.\n\nDefault model: default\n\nAvailable models:\n  * default (default)\n'), 'signed-out')
  // Only as Grok's own line: an error about a server's answer does not say who is signed in.
  assert.equal(parseSignIn('grok', 'Error: the proxy says you are not authenticated. Try again.'), 'unknown')
  assert.equal(parseSignIn('grok', 'something else'), 'unknown')
})

test('Codex’s model cache gives its listed models in its own order', () => {
  const text = JSON.stringify({
    models: [
      { slug: 'b-model', display_name: 'B', visibility: 'list', priority: 2, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }], default_reasoning_level: 'low' },
      { slug: 'hidden', display_name: 'H', visibility: 'hide', priority: 0 },
      { slug: 'a-model', display_name: 'A', visibility: 'list', priority: 1 },
    ],
  })
  assert.deepEqual(parseCodexModelsCache(text), [
    { id: 'a-model', label: 'A' },
    { id: 'b-model', label: 'B', efforts: ['low', 'high'], defaultEffort: 'low' },
  ])
  assert.deepEqual(parseCodexModelsCache('not json'), [])
})

test('Grok’s model cache gives its visible models, efforts from low to high', () => {
  const text = JSON.stringify({
    models: {
      'grok-a': { info: { id: 'grok-a', name: 'Grok A', hidden: false, reasoning_effort: 'high', supports_reasoning_effort: true, reasoning_efforts: [{ value: 'xhigh' }, { value: 'high' }, { value: 'low' }] } },
      'grok-h': { info: { id: 'grok-h', name: 'Hidden', hidden: true } },
    },
  })
  assert.deepEqual(parseGrokModelsCache(text), [
    { id: 'grok-a', label: 'Grok A', efforts: ['low', 'high', 'xhigh'], defaultEffort: 'high' },
  ])
})

test('effort choices follow the model when the vendor lists them', () => {
  assert.deepEqual(effortChoices('claude'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(effortChoices('codex', { id: 'm', label: 'm', efforts: ['low', 'ultra'] }), ['low', 'ultra'])
  assert.deepEqual(effortChoices('shell'), [])
})

test('Codex\'s persistent level is named with ∞; the others as the agent names them', () => {
  assert.equal(effortLabel('persistent'), '∞ persistent')
  for (const effort of ['low', 'xhigh', 'ultra']) assert.equal(effortLabel(effort), effort)
})

test('with no model chosen or configured, Codex and Grok Build offer the levels of their first listed model', () => {
  const models = parseCodexModelsCache(JSON.stringify({
    models: [
      { slug: 'new', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }, { effort: 'ultra' }] },
      { slug: 'old', visibility: 'list', priority: 2, supported_reasoning_levels: [{ effort: 'low' }] },
    ],
  }))
  const offered = (vendor: VendorId, chosen?: string, configured?: string, list = models) =>
    effortChoices(vendor, effortModel(vendor, list, chosen, configured))
  assert.deepEqual(offered('codex'), ['low', 'max', 'ultra'])
  assert.deepEqual(offered('grok'), ['low', 'max', 'ultra'])
  assert.deepEqual(offered('codex', 'old'), ['low'])
  assert.deepEqual(offered('codex', undefined, 'old'), ['low'])
  const fixed = ['low', 'medium', 'high', 'xhigh']
  assert.deepEqual(offered('codex', 'typed-by-hand'), fixed, 'a model the list does not name')
  assert.deepEqual(offered('codex', undefined, undefined, []), fixed, 'no cache to read')
  assert.deepEqual(offered('antigravity'), fixed, 'its list does not say which model runs')
})

test('an agent is ready, needs signing in, is not here, or cannot be told; a check that timed out is never taken as not here', () => {
  assert.equal(agentReadiness('claude', undefined), 'checking')
  assert.equal(agentReadiness('claude', { installed: true, signIn: 'signed-in' }), 'ready')
  assert.equal(agentReadiness('claude', { installed: true, signIn: 'signed-out' }), 'needs-sign-in')
  assert.equal(agentReadiness('codex', { installed: false, signIn: 'unknown' }), 'not-installed')
  assert.equal(agentReadiness('codex', { installed: null, signIn: 'unknown' }), 'unknown')
  // A sign-in check whose answer could not be read is not taken as signed in (Claude and Codex
  // have one); an agent with no such check (GitHub Copilot here) is ready: starting it shows.
  assert.equal(agentReadiness('claude', { installed: true, signIn: 'unknown' }), 'unknown')
  assert.equal(agentReadiness('codex', { installed: true, signIn: 'unknown' }), 'unknown')
  assert.equal(signInCheckArgs('copilot'), null)
  assert.equal(agentReadiness('copilot', { installed: true, signIn: 'unknown' }), 'ready')
})

test('a Codex model lists the speed tiers it offers, and a chosen tier goes to Codex as its service tier', () => {
  const text = JSON.stringify({
    models: [
      { slug: 'fast-model', display_name: 'F', visibility: 'list', priority: 1, service_tiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }] },
      { slug: 'plain-model', display_name: 'P', visibility: 'list', priority: 2, service_tiers: [] },
      { slug: 'odd-model', display_name: 'O', visibility: 'list', priority: 3, service_tiers: [{ id: 'bad id', name: 'X' }, { id: 'ok', name: '' }] },
    ],
  })
  const models = parseCodexModelsCache(text)
  assert.deepEqual(speedChoices(models, 'fast-model'), [{ id: 'priority', label: 'Fast', detail: '2x speed, increased usage' }])
  assert.deepEqual(speedChoices(models, 'plain-model'), [])
  assert.deepEqual(speedChoices(models, 'odd-model'), [])
  assert.deepEqual(speedChoices(models, undefined), [])
  assert.deepEqual(launchOptionArgv('codex', { model: 'fast-model', speed: 'priority' }), ['-m', 'fast-model', '-c', 'service_tier=priority'])
  assert.deepEqual(launchOptionArgv('codex', { model: 'fast-model' }), ['-m', 'fast-model'])
  assert.deepEqual(launchOptionArgv('claude', { speed: 'priority' }), [])
  assert.equal(sameLaunchOptions({ speed: 'priority' }, {}), false)
  assert.equal(cleanLaunchOptions({ speed: 'a b' }), undefined)
})

test('a Claude Code command that starts it in Bypass permissions by its words is told apart', () => {
  const bypass = { permissions: { defaultMode: 'bypassPermissions' } }
  const files: Record<string, unknown> = { 'loose.json': bypass, 'strict.json': { permissions: { defaultMode: 'default' } } }
  const read = (value: string): unknown => (value.startsWith('{') ? JSON.parse(value) : files[value])
  const skips = (command: string) => claudeWordsSkipPermissions(commandWords(command), read)
  assert.equal(skips('claude --dangerously-skip-permissions'), true)
  // The flag wins over a mode passed beside it, in either order.
  assert.equal(skips('claude --permission-mode default --dangerously-skip-permissions'), true)
  assert.equal(skips('claude --permission-mode bypassPermissions'), true)
  assert.equal(skips('claude --permission-mode=bypassPermissions'), true)
  // The last mode wins: a mode chosen in Oyakata, passed after the command's own.
  assert.equal(skips('claude --permission-mode bypassPermissions --permission-mode manual'), false)
  assert.equal(skips('claude --permission-mode manual --permission-mode bypassPermissions'), true)
  // A mode passed wins over --settings.
  assert.equal(skips('claude --settings loose.json'), true)
  assert.equal(skips(`claude --settings '${JSON.stringify(bypass)}'`), true)
  assert.equal(skips('claude --settings loose.json --permission-mode default'), false)
  assert.equal(skips('claude --settings strict.json'), false)
  assert.equal(skips('claude --settings missing.json'), false)
  // The last --settings wins whole: one before it, Oyakata's own say, is not merged in.
  assert.equal(skips('claude --settings loose.json --settings strict.json'), false)
  assert.equal(skips('claude --settings strict.json --settings loose.json'), true)
  assert.equal(skips('claude --model opus --permission-mode acceptEdits'), false)
  // The flag that only lets a person switch to it later does not start it there.
  assert.equal(skips('claude --allow-dangerously-skip-permissions'), false)
  assert.equal(skips('claude'), false)
})

test('the mode for a message someone else wrote is the one that asks each time, else the least free', () => {
  assert.equal(askingPermission('claude'), 'manual')
  assert.equal(askingPermission('codex'), 'read-only')
  assert.equal(askingPermission('grok'), 'default')
  assert.equal(askingPermission('antigravity'), 'plan')
  assert.equal(askingPermission('shell'), undefined)
})

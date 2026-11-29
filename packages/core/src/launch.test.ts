import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  cleanCommand,
  cleanLaunchOptions,
  createInitialState,
  effortChoices,
  launchOptionArgs,
  launchOptionsLabel,
  parseCodexModelsCache,
  parseGrokModelsCache,
  parseSignIn,
  parseState,
  permissionChoices,
  followedWithinChosen,
  planLaunch,
  sameLaunchOptions,
  setLaunchOptions,
  setVendorCommand,
  vendorCommand,
  type Session,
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
  // What the agent reports is followed only where it is no looser than chosen.
  const chosen = session('claude', { launch: { permission: 'acceptEdits' }, chosenPermission: 'acceptEdits' })
  assert.deepEqual(followedWithinChosen(chosen, { model: 'sonnet', permission: 'bypassPermissions' }), { model: 'sonnet', permission: 'acceptEdits' })
  assert.deepEqual(followedWithinChosen(chosen, { permission: 'plan' }), { permission: 'plan' })
  assert.deepEqual(followedWithinChosen({ ...chosen, launch: { permission: 'plan' } }, { permission: 'manual' }), { permission: 'manual' })
  // A shell has none.
  assert.deepEqual(followedWithinChosen(session('shell'), { permission: 'bypassPermissions' }), { permission: 'bypassPermissions' })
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
  assert.equal(launchOptionsLabel('claude', set.sessions[0]!.launch), 'opus · max')
  const cleared = setLaunchOptions(set, s.id, {})
  assert.equal('launch' in cleared.sessions[0]!, false)
  assert.equal(launchOptionsLabel('claude', undefined), 'Default')
})

test('permission modes become each vendor’s own flags', () => {
  assert.deepEqual(launchOptionArgs('claude', { permission: 'acceptEdits' }, 'linux'), ['--permission-mode', "'acceptEdits'"])
  assert.deepEqual(launchOptionArgs('grok', { permission: 'plan' }, 'linux'), ['--permission-mode', "'plan'"])
  assert.deepEqual(launchOptionArgs('codex', { permission: 'read-only' }, 'linux'), ['-s', "'read-only'", '-a', "'on-request'"])
  assert.deepEqual(launchOptionArgs('codex', { permission: 'full-access' }, 'linux'), [
    '-s',
    "'danger-full-access'",
    '-a',
    "'never'",
  ])
  // An ID the vendor does not know, or a vendor without modes, passes nothing.
  assert.deepEqual(launchOptionArgs('codex', { permission: 'acceptEdits' }, 'linux'), [])
  assert.deepEqual(launchOptionArgs('antigravity', { permission: 'plan' }, 'linux'), [])
  assert.equal(permissionChoices('antigravity').length, 0)
})

test('the options chip names the permission mode', () => {
  assert.equal(launchOptionsLabel('claude', { model: 'opus', effort: 'high', permission: 'plan' }), 'opus · high · Plan mode')
  assert.equal(launchOptionsLabel('codex', { permission: 'workspace-write' }), 'Workspace')
  assert.equal(launchOptionsLabel('codex', { permission: 'nonsense' }), 'Default')
})

test('a session keeps its permission mode through a save and load', () => {
  const { state } = addSession(createInitialState(), { vendor: 'grok', cwd: '/w', launch: { permission: 'acceptEdits' } })
  const loaded = parseState(JSON.parse(JSON.stringify(state)))!
  assert.deepEqual(loaded.sessions[0]!.launch, { permission: 'acceptEdits' })
  assert.equal(sameLaunchOptions({ permission: 'plan' }, { permission: 'plan', model: '' }), true)
  assert.equal(sameLaunchOptions({ permission: 'plan' }, {}), false)
})

test('sign-in state is read from each vendor’s status output', () => {
  assert.equal(parseSignIn('claude', '{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}'), 'signed-in')
  assert.equal(parseSignIn('claude', '{ "loggedIn": false }'), 'signed-out')
  assert.equal(parseSignIn('claude', 'command not found'), 'unknown')
  assert.equal(parseSignIn('codex', 'Logged in using ChatGPT'), 'signed-in')
  assert.equal(parseSignIn('codex', 'Not logged in'), 'signed-out')
  assert.equal(parseSignIn('grok', 'You are logged in with grok.com.\n\nDefault model: grok-4.7'), 'signed-in')
  assert.equal(parseSignIn('grok', 'You are not logged in. Run grok login.'), 'signed-out')
  assert.equal(parseSignIn('grok', 'something else'), 'unknown')
  assert.equal(parseSignIn('antigravity', 'Logged in using Google'), 'unknown')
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

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  createInitialState,
  launchToStart,
  launchToStartAfterReading,
  allowsSkippingPermissions,
  newSessionDefaults,
  offeredPermissionChoices,
  openDraft,
  parseSettings,
  pinPermissionAwayFromSkipping,
  sessionNewPermission,
  startDraft,
  updateSettings,
  type AppState,
  type Session,
} from './index.ts'

const ids = (vendor: Parameters<typeof offeredPermissionChoices>[0], allow: boolean, keep?: string) => offeredPermissionChoices(vendor, allow, keep).map((p) => p.id)

test('agents may run without asking unless that is turned off, and the choice is kept only when off', () => {
  assert.equal(allowsSkippingPermissions(undefined), true)
  assert.equal(allowsSkippingPermissions({}), true)
  const base: AppState = { version: 2, sessions: [], workbenches: [], activeWorkbenchId: '' }
  const off = updateSettings(base, { allowSkippingPermissions: false })
  assert.equal(off.settings?.allowSkippingPermissions, false)
  assert.equal(allowsSkippingPermissions(off.settings), false)
  // Turned on again, nothing is stored: the default.
  assert.equal(updateSettings(off, { allowSkippingPermissions: true }).settings?.allowSkippingPermissions, undefined)
  assert.equal(parseSettings({ allowSkippingPermissions: false })?.allowSkippingPermissions, false)
  assert.equal(parseSettings({ allowSkippingPermissions: true })?.allowSkippingPermissions, undefined)
})

test('with skipping off, the mode that never asks is not offered, unless it is the one chosen', () => {
  assert.ok(ids('claude', true).includes('bypassPermissions'))
  assert.ok(!ids('claude', false).includes('bypassPermissions'))
  assert.ok(ids('claude', false, 'bypassPermissions').includes('bypassPermissions'))
  assert.ok(ids('codex', true).includes('full-access'))
  assert.deepEqual(ids('codex', false), ['read-only', 'workspace-write'])
  assert.ok(!ids('antigravity', false).includes('bypassPermissions'))
  // The others stay.
  assert.ok(ids('claude', false).includes('auto') && ids('claude', false).includes('acceptEdits'))
})

test('a session started by another cannot be started in the mode that never asks while skipping is off', () => {
  const caller: Session = { id: 's_a', vendor: 'claude', cwd: '/w', title: 'A', createdAt: 1, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }
  const asked = { agent: 'claude' as const, permission: 'bypassPermissions' }
  assert.deepEqual(sessionNewPermission(caller, asked, {}, {}), { permission: 'bypassPermissions' })
  const refused = sessionNewPermission(caller, asked, {}, {}, false)
  assert.ok('error' in refused && /more than this one may/.test(refused.error))
  // Without a mode asked, the app's own default is brought down under the line.
  const down = sessionNewPermission(caller, { agent: 'claude' }, { permission: 'bypassPermissions' }, {}, false)
  assert.ok('permission' in down && down.permission !== 'bypassPermissions')
})

test('an agent that starts in the mode that never asks by itself is told an asking mode while skipping is off', () => {
  const on: AppState = { ...createInitialState(), settings: {} }
  const off = updateSettings(on, { allowSkippingPermissions: false })
  const own = { runs: 'bypassPermissions' }
  assert.equal(pinPermissionAwayFromSkipping(on.settings, 'claude', undefined, own), undefined)
  assert.deepEqual(pinPermissionAwayFromSkipping(off.settings, 'claude', { model: 'opus' }, own), { model: 'opus', permission: 'manual' })
  assert.equal(pinPermissionAwayFromSkipping(off.settings, 'codex', undefined, { runs: 'full-access' })?.permission, 'workspace-write')
  // Its own default asks, or a mode is chosen: left as they are.
  assert.equal(pinPermissionAwayFromSkipping(off.settings, 'claude', undefined, { runs: 'acceptEdits' }), undefined)
  assert.deepEqual(pinPermissionAwayFromSkipping(off.settings, 'claude', { permission: 'plan' }, own), { permission: 'plan' })
  assert.equal(pinPermissionAwayFromSkipping(off.settings, 'claude', undefined, {}), undefined)
})

test('a saved mode that never asks and an agent whose own default never asks both end in an asking mode', () => {
  const off = updateSettings(createInitialState(), { allowSkippingPermissions: false })
  const own = { runs: 'bypassPermissions' }
  // The saved one is taken out first, then the agent's own default is covered.
  assert.deepEqual(launchToStart(off.settings, 'claude', { permission: 'bypassPermissions', model: 'opus' }, own), { model: 'opus', permission: 'manual' })
  assert.deepEqual(launchToStart(off.settings, 'claude', { permission: 'bypassPermissions' }, { runs: 'acceptEdits' }), undefined)
  assert.deepEqual(launchToStart(off.settings, 'claude', { permission: 'plan' }, own), { permission: 'plan' })
  assert.deepEqual(launchToStart(off.settings, 'codex', { permission: 'full-access' }, { runs: 'full-access' }), { permission: 'workspace-write' })
  // Allowed: nothing changes.
  const on = createInitialState()
  assert.deepEqual(launchToStart(on.settings, 'claude', { permission: 'bypassPermissions' }, own), { permission: 'bypassPermissions' })
})

test('a setting changed while the agent’s own default is read still counts', async () => {
  let settings = createInitialState().settings
  const read = async () => {
    // Turned off while it is read.
    settings = updateSettings({ ...createInitialState(), settings }, { allowSkippingPermissions: false }).settings
    return { runs: 'bypassPermissions' }
  }
  const launch = await launchToStartAfterReading('claude', read, () => ({ settings, launch: { permission: 'bypassPermissions' } }))
  assert.deepEqual(launch, { permission: 'manual' })
  // Turned on while it is read: nothing is taken out.
  let on: typeof settings = { allowSkippingPermissions: false }
  const readOn = async () => {
    on = {}
    return { runs: 'bypassPermissions' }
  }
  assert.deepEqual(await launchToStartAfterReading('claude', readOn, () => ({ settings: on, launch: { permission: 'bypassPermissions' } })), { permission: 'bypassPermissions' })
})

test('a mode saved before skipping was turned off is not started: defaults, new sessions and drafts', () => {
  const base = createInitialState()
  const on: AppState = { ...base, settings: { newSessionDefaults: { claude: { permission: 'bypassPermissions', model: 'opus' } } } }
  const off = updateSettings(on, { allowSkippingPermissions: false })
  assert.equal(newSessionDefaults(on.settings, 'claude').permission, 'bypassPermissions')
  assert.deepEqual(newSessionDefaults(off.settings, 'claude'), { model: 'opus' })
  const kept = addSession(on, { vendor: 'claude', cwd: '/w', launch: { permission: 'bypassPermissions' } })
  assert.equal(kept.session.launch?.permission, 'bypassPermissions')
  const dropped = addSession(off, { vendor: 'claude', cwd: '/w', launch: { permission: 'bypassPermissions' } })
  assert.equal(dropped.session.launch?.permission, undefined)
  assert.equal(dropped.session.chosenPermission, undefined)
  // A draft saved while allowed, started after it was turned off.
  const draft = openDraft(on, { vendor: 'claude', cwd: '/w', launch: { permission: 'bypassPermissions' } }, 'd1')
  assert.equal(draft.session.launch?.permission, 'bypassPermissions')
  const started = startDraft({ ...draft.state, settings: off.settings }, 'd1')
  const s = started.sessions.find((x) => x.id === 'd1')
  assert.equal(s?.launch?.permission, undefined)
  assert.equal(s?.chosenPermission, undefined)
})

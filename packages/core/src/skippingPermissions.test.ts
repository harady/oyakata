import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowsSkippingPermissions, offeredPermissionChoices, parseSettings, sessionNewPermission, updateSettings, type AppState, type Session } from './index.ts'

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

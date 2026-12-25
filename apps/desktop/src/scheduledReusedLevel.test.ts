// Whether the session a task goes on in may do more now is told against what the task itself would start with:
// the app's defaults for the agent count, as they do when it is started, and a session on another machine is looked at too.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const held = { session: undefined as Partial<Session> | undefined, state: { settings: {} as Record<string, unknown> } }
Object.assign(globalThis, { heldForTest: held })
loadAsBuilt({
  './agentCheck': 'export const defaultPermission = async () => ({})',
  './appState': 'export const sessionById = () => globalThis.heldForTest.session; export const savedSettings = () => globalThis.heldForTest.state.settings',
  './sessionLimits': 'export const limitHolds = () => false; export const limitSeen = () => undefined',
})
const { reusedLooser } = await import('./main/scheduledChats.ts')

const looser = (cwd: string, mode: string | undefined, task: { permission?: string } | undefined, settings: Record<string, unknown> = {}) => {
  held.session = { id: 's_1', vendor: 'claude', cwd, title: '', ...(mode ? { launch: { permission: mode }, chosenPermission: mode } : {}) }
  held.state = { settings }
  return reusedLooser('s_1', { vendor: 'claude', ...(task ? { launch: task } : {}) })
}

for (const cwd of ['C:\\work\\one', 'ssh://box/home/me/one']) {
  test(`${cwd}: the mode the app's defaults gave it is no looser; one the person set since is`, async () => {
    const defaults = { newSessionDefaults: { claude: { permission: 'acceptEdits' } } }
    assert.equal(await looser(cwd, 'acceptEdits', undefined, defaults), false)
    assert.equal(await looser(cwd, 'bypassPermissions', undefined, defaults), true)
    assert.equal(await looser(cwd, 'manual', undefined), false)
    assert.equal(await looser(cwd, 'acceptEdits', undefined), true)
  })

  test(`${cwd}: the task's own mode comes before the defaults`, async () => {
    const defaults = { newSessionDefaults: { claude: { permission: 'acceptEdits' } } }
    assert.equal(await looser(cwd, 'acceptEdits', { permission: 'manual' }, defaults), true)
    assert.equal(await looser(cwd, 'acceptEdits', { permission: 'acceptEdits' }), false)
  })
}

test('a session of another account is not gone on in, so its mode does not count', async () => {
  const second = { name: 'Second', folder: 'C:\\work\\second' }
  held.session = { id: 's_1', vendor: 'claude', cwd: 'C:\\work\\one', title: '', launch: { permission: 'acceptEdits' }, chosenPermission: 'acceptEdits' }
  held.state = { settings: {} }
  assert.equal(await reusedLooser('s_1', { vendor: 'claude', account: second }), false)
  held.session = { ...held.session, account: second }
  assert.equal(await reusedLooser('s_1', { vendor: 'claude', account: second }), true)
  assert.equal(await reusedLooser('s_1', { vendor: 'claude' }), false)
})

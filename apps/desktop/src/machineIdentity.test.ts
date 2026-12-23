// What is trusted on a machine does not carry over to another one that answers to its name
// (src/main/machineIdentity.ts, and forgetTrustOn in core).

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createInitialState, folderTrustedHere, forgetTrustOn, trustFolder } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-machines-'))
after(() => rmSync(dir, { recursive: true, force: true }))
loadAsBuilt({ electron: `export const app = { getPath: () => ${JSON.stringify(dir)} }` })
const { noteMachineIdentity, startMachineIdentities, timesReplaced } = await import('./main/machineIdentity.ts')
const { forgetCommandsOn } = await import('./main/repoSetup.ts')

const file = join(dir, 'machines-known.json')

test('another machine by the same name is told, over a restart too, and one never seen before is not', () => {
  const told: string[] = []
  startMachineIdentities(file, (name) => told.push(name))
  noteMachineIdentity('ssh:box', 'one')
  noteMachineIdentity('ssh:other', 'its own')
  noteMachineIdentity('ssh:box', 'one')
  assert.equal(told.length, 0)
  assert.equal(timesReplaced('ssh:box'), 0)

  startMachineIdentities(file, (name) => told.push(name))
  noteMachineIdentity('ssh:box', 'two')
  assert.deepEqual(told, ['ssh:box'])
  assert.equal(timesReplaced('ssh:box'), 1)
  noteMachineIdentity('ssh:box', 'two')
  // It had a word, and this one can keep none: another. After that nothing is known of it.
  noteMachineIdentity('ssh:box', null)
  noteMachineIdentity('ssh:box', null)
  noteMachineIdentity('ssh:box', 'three')
  assert.deepEqual(told, ['ssh:box', 'ssh:box'])
  assert.equal(timesReplaced('ssh:other'), 0)
})

test('only what was trusted on that machine is forgotten', () => {
  const state = ['/work', 'ssh://box/work', 'ssh://box2/work', 'wsl://box/work'].reduce((s, folder) => trustFolder(s, folder), createInitialState())
  const now = forgetTrustOn(state, 'ssh:box')
  assert.deepEqual(['/work', 'ssh://box/work', 'ssh://box2/work', 'wsl://box/work'].map((folder) => folderTrustedHere(now.settings, folder)), [true, false, true, true])
  assert.equal(forgetTrustOn(now, 'ssh:box'), now)
  // Whichever way its name is written.
  assert.equal(folderTrustedHere(forgetTrustOn(trustFolder(createInitialState(), 'ssh://Box/work'), 'ssh:box').settings, 'ssh://Box/work'), false)
  assert.equal('trustedFolders' in (forgetTrustOn(trustFolder(createInitialState(), 'ssh://box/work'), 'ssh:box').settings ?? {}), false)
})

test('the commands allowed in repositories there are asked about again, and those elsewhere are not', () => {
  const setups = join(dir, 'repo-setups-allowed.json')
  const archives = join(dir, 'repo-archives-allowed.json')
  writeFileSync(setups, JSON.stringify({ 'ssh://box/home/me/app': 'a', 'ssh://boxer/home/me/app': 'b', '/home/me/app': 'c', 'wsl://box/home/me/app': 'd' }))
  // The key of a repository on a machine with Windows is in small letters.
  writeFileSync(archives, JSON.stringify({ 'ssh://box/c:/work/app': 'a' }))
  forgetCommandsOn('ssh:Box')
  assert.deepEqual(Object.values(JSON.parse(readFileSync(setups, 'utf8'))), ['b', 'c', 'd'])
  assert.deepEqual(JSON.parse(readFileSync(archives, 'utf8')), {})
})

test('after another machine answers to the name, only the sessions started on it speak there', async () => {
  const { farSessionCurrent, noteStartedThere } = await import('./main/machineIdentity.ts')
  startMachineIdentities(join(dir, 'machines-current.json'), () => {})
  noteMachineIdentity('ssh:dev', 'first')
  // Taken up from the host there, and started there by the app.
  noteStartedThere('s_started', timesReplaced('ssh:dev'))
  assert.equal(farSessionCurrent('s_taken', 'ssh:dev'), true)
  assert.equal(farSessionCurrent('s_started', 'ssh:dev'), true)
  noteMachineIdentity('ssh:dev', 'second')
  // The host of the one that took the name may say it runs them: neither speaks there now.
  assert.equal(farSessionCurrent('s_taken', 'ssh:dev'), false)
  assert.equal(farSessionCurrent('s_started', 'ssh:dev'), false)
  noteStartedThere('s_new', timesReplaced('ssh:dev'))
  assert.equal(farSessionCurrent('s_new', 'ssh:dev'), true)
  // Another machine's name is its own.
  assert.equal(farSessionCurrent('s_taken', 'ssh:other-box'), true)
})

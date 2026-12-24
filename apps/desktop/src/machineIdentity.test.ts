// What is trusted on a machine does not carry over to another one that answers to its name
// (src/main/machineIdentity.ts, and forgetTrustOn in core).

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

const words = (at: string) => JSON.parse(readFileSync(at, 'utf8')) as Record<string, unknown>

test('the words are read from the copy before, and a name not in it is told once', () => {
  const at = join(dir, 'machines-copy.json')
  const told: string[] = []
  writeFileSync(`${at}.bak`, JSON.stringify({ 'ssh:box': 'one' }))
  writeFileSync(at, '{"ssh:box":"one","ssh:la')
  startMachineIdentities(at, (name) => told.push(name) > 0)
  noteMachineIdentity('ssh:box', 'one')
  assert.deepEqual(told, [])
  noteMachineIdentity('ssh:later', 'its own')
  assert.deepEqual(told, ['ssh:later'])
  assert.equal(timesReplaced('ssh:later'), 1)
})

test('with no copy, each name is told once and never again, over a restart too', () => {
  const at = join(dir, 'machines-none.json')
  const told: string[] = []
  const start = () => startMachineIdentities(at, (name) => told.push(name) > 0)
  writeFileSync(at, '')
  start()
  // Kept at once, for a start before any machine is reached.
  assert.deepEqual(words(at), { settledSince: [] })
  noteMachineIdentity('ssh:box', 'one')
  noteMachineIdentity('ssh:box', 'one')
  noteMachineIdentity('ssh:mute', null)
  start()
  for (const [name, word] of [['ssh:box', 'one'], ['ssh:mute', null], ['ssh:far', 'two'], ['ssh:far', 'two']] as const) noteMachineIdentity(name, word)
  start()
  noteMachineIdentity('ssh:far', 'two')
  assert.deepEqual(told, ['ssh:box', 'ssh:mute', 'ssh:far'])
})

test('a file that could not be read is left as it is', () => {
  const at = join(dir, 'machines-held.json')
  // A folder in the file's place: there, and not readable as a file, on every system.
  mkdirSync(at)
  startMachineIdentities(at, () => {})
  rmSync(at, { recursive: true })
  writeFileSync(at, JSON.stringify({ 'ssh:box': 'one' }))
  noteMachineIdentity('ssh:box', 'two')
  assert.equal(timesReplaced('ssh:box'), 1)
  assert.deepEqual(words(at), { 'ssh:box': 'one' })
})

test('what could not all be written is told again at the next start', () => {
  const at = join(dir, 'machines-owed.json')
  const told: string[] = []
  let written = false
  const start = () => startMachineIdentities(at, (name) => { told.push(name); return written })
  writeFileSync(at, JSON.stringify({ 'ssh:box': 'one' }))
  start()
  noteMachineIdentity('ssh:box', 'two')
  noteMachineIdentity('ssh:box', 'two')
  assert.deepEqual(told, ['ssh:box'])
  written = true
  start()
  noteMachineIdentity('ssh:box', 'two')
  start()
  noteMachineIdentity('ssh:box', 'two')
  assert.deepEqual(told, ['ssh:box', 'ssh:box'])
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
  assert.equal(forgetCommandsOn('ssh:Box'), true)
  assert.deepEqual(Object.values(JSON.parse(readFileSync(setups, 'utf8'))), ['b', 'c', 'd'])
  assert.deepEqual(JSON.parse(readFileSync(archives, 'utf8')), {})
  // One that cannot be read is not said to be done.
  renameSync(archives, `${archives}.away`)
  mkdirSync(archives)
  assert.equal(forgetCommandsOn('ssh:box'), false)
  rmSync(archives, { recursive: true })
  assert.equal(forgetCommandsOn('ssh:box'), true)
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

test('a session that started anew by itself on the machine that took the name does not show the person works there', async () => {
  const { noteStartedThere, workedOnNow } = await import('./main/machineIdentity.ts')
  const start = () => startMachineIdentities(join(dir, 'machines-worked.json'), () => {}, () => ['s_old', 's_shell'])
  start()
  noteMachineIdentity('ssh:dev', 'first')
  assert.equal(workedOnNow({ id: 's_old' }, 'ssh:dev'), true)
  // One that has just started, a shell: not asked for, but there is no other machine by its name.
  noteStartedThere('s_shell', 0, false)
  assert.equal(workedOnNow({ id: 's_shell' }, 'ssh:dev'), true)
  noteMachineIdentity('ssh:dev', 'second')
  assert.equal(workedOnNow({ id: 's_old' }, 'ssh:dev'), false)
  noteStartedThere('s_shell', 1, false)
  assert.equal(workedOnNow({ id: 's_shell' }, 'ssh:dev'), false)
  // One made since, and one started on the person's word.
  noteStartedThere('s_new', 1, false)
  assert.equal(workedOnNow({ id: 's_new' }, 'ssh:dev'), true)
  noteStartedThere('s_old', 1)
  assert.equal(workedOnNow({ id: 's_old' }, 'ssh:dev'), true)
  // The app started again: the same.
  start()
  assert.deepEqual(['s_shell', 's_new', 's_old'].map((id) => workedOnNow({ id }, 'ssh:dev')), [false, true, true])
  // Started on the person's word by then, it counts; and still does after another start of the app.
  noteStartedThere('s_shell', 0)
  start()
  assert.equal(workedOnNow({ id: 's_shell' }, 'ssh:dev'), true)
})

test('one that started anew by itself is kept beside the names told since, and with its file lost its machine is told first', async () => {
  const { noteStartedThere, workedOnNow } = await import('./main/machineIdentity.ts')
  const at = join(dir, 'machines-anew.json')
  const told: string[] = []
  const start = () => startMachineIdentities(at, (name) => told.push(name) > 0, () => ['s_1'])
  writeFileSync(at, '')
  start()
  noteMachineIdentity('ssh:box', 'one')
  noteStartedThere('s_1', timesReplaced('ssh:box'), false)
  assert.deepEqual([words(at).sessionsStartedAnew, words(at).settledSince], [['s_1'], ['ssh:box']])
  start()
  noteMachineIdentity('ssh:box', 'one')
  assert.equal(workedOnNow({ id: 's_1' }, 'ssh:box'), false)
  assert.deepEqual(told, ['ssh:box'])
  for (const lost of [at, `${at}.bak`]) rmSync(lost, { force: true })
  writeFileSync(at, '{')
  start()
  noteMachineIdentity('ssh:box', 'one')
  assert.deepEqual([told.length, workedOnNow({ id: 's_1' }, 'ssh:box')], [2, false])
})

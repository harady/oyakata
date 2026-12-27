// When Codex on another machine is asked for its models (src/main/farCodexModels.ts), by a stand-in for that machine.

import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import type { StartPiped } from './shared/pipedProgram.ts'

const there = { connected: true, asked: [] as string[], folders: [] as string[], answer: null as string | null, ms: 0 }
const start: StartPiped = (args, on) => {
  there.asked.push(args.join(' '))
  setTimeout(() => {
    if (there.answer !== null) on.output(there.answer)
    on.ended(there.answer === null ? 1 : 0)
  }, there.ms)
  return { write: () => {}, end: () => {}, stop: () => {} }
}
Object.assign(globalThis, { there, start })
loadAsBuilt({
  electron: 'export const app = {}',
  './machineReady': `export const machineEnv = async () => (there.connected ? { HOME: '/home/me' } : Promise.reject(new Error('not reached')))
export const machineSystem = () => 'linux'
export const machineSide = async (machine, command, cwd) => (there.folders.push(cwd), start)`,
  './farConversations': 'export const machineName = (m) => `${m.kind}:${m.name}`',
  './changes': 'export const folderOk = () => true',
  './folderTrust': "export const folderTrusted = () => true, TRUST_FIRST = ''",
  './sideProgram': 'export const sideProgramHere = () => start',
})
const { codexModelsThere } = await import('./main/farCodexModels.ts')
const listOf = (...slugs: string[]) => JSON.stringify({ models: slugs.map((slug) => ({ slug, display_name: slug.toUpperCase(), visibility: 'list' })) })
const ask = (name: string, force = false) => codexModelsThere({ kind: 'ssh', name }, 'codex', force)
const ids = (said: Awaited<ReturnType<typeof ask>>) => said.models.map((m) => m.id).join()
mock.timers.enable({ apis: ['Date'] })

test('Codex there is asked once for its models, and again only when the list is old', async () => {
  Object.assign(there, { asked: [], answer: listOf('one', 'two') })
  assert.equal(ids(await ask('a')), 'one,two')
  assert.equal(ids(await ask('a')), 'one,two')
  assert.deepEqual(there.asked, ['debug models'])
  assert.deepEqual([...new Set(there.folders)], ['/home/me'])
  there.answer = listOf('three')
  mock.timers.tick(16 * 60_000)
  assert.deepEqual([ids(await ask('a')), (await ask('a')).renewing], ['one,two', true])
  await new Promise((done) => setTimeout(done, 20))
  const said = await ask('a')
  assert.deepEqual([ids(said), said.renewing, there.asked.length], ['three', undefined, 2])
  there.answer = listOf('four')
  assert.equal(ids(await ask('a', true)), 'four')
})

test('a machine that is not connected is asked nothing, and is once it is', async () => {
  Object.assign(there, { asked: [], connected: false, answer: listOf('one') })
  assert.deepEqual(await ask('b'), { models: [] })
  assert.equal(there.asked.length, 0)
  there.connected = true
  assert.equal(ids(await ask('b')), 'one')
})

test('a list that takes a while is told of as on its way', async () => {
  Object.assign(there, { answer: listOf('one'), ms: 500 })
  assert.deepEqual(await ask('c'), { models: [], renewing: true })
  await new Promise((done) => setTimeout(done, 300))
  assert.equal(ids(await ask('c')), 'one')
  there.ms = 0
})

test('one that could not be had is not asked for again at once', async () => {
  Object.assign(there, { asked: [], answer: null })
  assert.deepEqual(await ask('d'), { models: [] })
  there.answer = listOf('one')
  assert.deepEqual([await ask('d'), there.asked.length], [{ models: [] }, 1])
  mock.timers.tick(61_000)
  assert.equal((await ask('d')).renewing, true)
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(ids(await ask('d')), 'one')
})

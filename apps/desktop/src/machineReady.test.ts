// What is asked of another machine each time it is connected to (src/main/machineReady.ts). The
// connection and the answers are stand-ins: no machine is reached.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

interface Said {
  env: Record<string, string>
  word: string | null
}
const there = {
  connection: null as object | null,
  /** What the machine answers when asked next. */
  answer: (async () => ({ env: {}, word: null })) as (before: Said | null) => Promise<Said>,
  asked: 0,
  /** What was asked of the host there to keep: the sessions the app has. */
  kept: [] as string[][],
}
;(globalThis as unknown as { there: typeof there }).there = there

const dir = mkdtempSync(join(tmpdir(), 'oyakata-ready-'))
after(() => rmSync(dir, { recursive: true, force: true }))
// Where the app is built, which the module names files by.
;(globalThis as unknown as { __dirname: string }).__dirname = dir
const none = (...names: string[]): string => names.map((name) => `export const ${name} = () => {}`).join('\n')
loadAsBuilt({
  electron: `export const app = { getPath: () => ${JSON.stringify(dir)} }; export const net = {}`,
  './sessionHost': `export const machineConnection = () => there.connection
export const connectToMachine = async () => { there.connection ??= {}; return { ok: true } }
export const keepOnlyOnMachine = (machine, ids) => { there.kept.push(ids) }`,
  './farParts': `export class FarError extends Error {}
export const farId = () => 'app'
export const prepareFar = async () => ({ system: 'linux', helper: ['helper'], data: 'data', connect: [], fingerprint: '' })`,
  './farSession': `export const farEnv = (start, far, before) => { there.asked++; return there.answer(before) }
${none('farProgram', 'farProgramProblem', 'keepFarFilesOf', 'putFarFiles')}
export const tidyFar = async () => {}`,
  './appState': `export const stateNamingSessions = () => ({ sessions: [{ id: 's_here', cwd: '/work' }] })`,
  './chatWatch': none('setStartFarWorker', 'chatMachineReached'),
  './farChat': none('startFarChat'),
  './farFolder': none('farFoldersReached', 'setStartFarFolder', 'startFarFolder'),
  './farConversations': 'export const machineName = (m) => `${m.kind}:${m.name}`',
  './mainContext': 'export const movingSessions = new Map()',
  './machineStart': none('startOn', 'startQuietlyOn'),
  './sideProgram': none('sideProgramThere'),
})
const { machineEnv, machineSaidWho, readyMachine } = await import('./main/machineReady.ts')
const { startMachineIdentities, timesReplaced } = await import('./main/machineIdentity.ts')

const box = { kind: 'ssh', name: 'box' } as const
const says = (note: string, word: string) => async (): Promise<Said> => ({ env: { NOTE: note }, word })

test('a machine is asked once for each connection, and what starts later has what it says then', async () => {
  const told: string[] = []
  startMachineIdentities(join(dir, 'machines-known.json'), (name) => told.push(name))
  there.answer = says('first', 'one')
  await readyMachine(box)
  assert.equal((await machineEnv(box)).NOTE, 'first')
  assert.equal(await machineSaidWho('ssh:box'), true)
  there.answer = says('second', 'one')
  await readyMachine(box)
  assert.equal((await machineEnv(box)).NOTE, 'first')
  assert.equal(there.asked, 1)

  there.connection = null
  await readyMachine(box)
  assert.equal((await machineEnv(box)).NOTE, 'second')
  assert.equal(there.asked, 2)
  assert.equal(told.length, 0)

  // Another machine by the same name.
  there.connection = null
  there.answer = says('third', 'two')
  await readyMachine(box)
  await machineEnv(box)
  assert.deepEqual(told, ['ssh:box'])
  assert.equal(timesReplaced('ssh:box'), 1)
})

test('what it said before is passed on, and one that does not answer is asked again', async () => {
  there.connection = null
  let before: Said | null = null
  there.answer = async (said) => {
    before = said
    throw new Error('no answer')
  }
  await readyMachine(box)
  const waiting = machineSaidWho('ssh:box')
  await assert.rejects(machineEnv(box))
  assert.equal(await waiting, false)
  assert.equal((before as Said | null)?.env.NOTE, 'third')
  assert.equal(await machineSaidWho('ssh:box'), false)

  const asked = there.asked
  there.answer = says('fourth', 'two')
  await readyMachine(box)
  assert.equal((await machineEnv(box)).NOTE, 'fourth')
  assert.equal(there.asked, asked + 1)
  assert.equal(await machineSaidWho('ssh:box'), true)
  assert.equal(await machineSaidWho('ssh:never'), false)
  // Connected to anew, and not asked yet: what the one before said does not count.
  there.connection = {}
  assert.equal(await machineSaidWho('ssh:box'), false)
})

test('what the app no longer has is ended there once the machine has said it is the same one', async () => {
  const settled = () => new Promise((done) => setImmediate(done))
  const reach = async (word: string): Promise<number[]> => {
    there.connection = null
    there.kept = []
    let say = (): void => {}
    there.answer = () => new Promise((done) => (say = () => done({ env: {}, word })))
    await readyMachine(box)
    await settled()
    const before = there.kept.length
    say()
    await machineEnv(box)
    await settled()
    return [before, there.kept.length]
  }
  assert.deepEqual(await reach('two'), [0, 1])
  assert.deepEqual(there.kept, [['s_here']])
  assert.deepEqual(await reach('three'), [0, 0])
})

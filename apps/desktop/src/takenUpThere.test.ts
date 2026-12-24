// What a session on another machine does when the host there runs it still (src/main/startOnMachine.ts):
// taken up, once that machine has said who it is. The machine and its host are stand-ins, as is all
// else the modules that start it name that this does not go by.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { FOLDER_NOT_TRUSTED, placeText, type VendorId } from '@oyakata/core'
import type { SpawnRequest } from './shared/api.ts'
import { loadAsBuilt } from './mainImports.ts'

const there = {
  /** Says who the machine is, as its answer to what its environment is comes. */
  answer: (): void => {},
  /** What was asked of the host there, in order. */
  did: [] as string[],
  /** Whether the host there runs one for the session. */
  runs: true,
}
;(globalThis as unknown as { there: typeof there }).there = there

const dir = mkdtempSync(join(tmpdir(), 'oyakata-taken-up-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** Each module they import here, with nothing done by what they name of it. */
const REAL = ['./startOnMachine', './startParts', './machineIdentity', './machineSessions', './farConversations', './mainContext']
const named = new Map<string, Set<string>>()
for (const file of ['sessionRuntime', 'startOnMachine', 'startParts']) {
  const source = readFileSync(new URL(`./main/${file}.ts`, import.meta.url), 'utf8')
  for (const [, names, from] of source.matchAll(/^import \{ (.+) \} from '(\.[^']+)'$/gm)) {
    if (REAL.includes(from!)) continue
    const all = named.get(from!) ?? new Set()
    for (const name of names!.split(', ')) if (!name.startsWith('type ')) all.add(name)
    named.set(from!, all)
  }
}
const idle = Object.fromEntries([...named].map(([from, names]) => [from, [...names].map((name) => `export const ${name} = () => {}`).join('\n')]))
const besides = (from: string, own: Record<string, string>): string =>
  Object.entries(own).reduce((all, [name, is]) => all.replace(`export const ${name} = () => {}`, `export const ${name} = ${is}`), idle[from]!)
const terminal = `(name) => {
  let ended = () => {}
  return { onData() {}, onStatus() {}, onExit: (f) => { ended = f }, kill() { there.did.push('ended'); ended({}) } }
}`
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './appState': besides('./appState', { savedSettings: '() => ({})', noteGoOnTurn: `(id, done) => { there.did.push('waits no longer: ' + done) }` }),
  './folderTrust': besides('./folderTrust', { terminalTrusted: 'async () => false' }),
  './machineReady': besides('./machineReady', {
    readyMachine: 'async () => ({ ok: true })',
    machineEnv: `async () => { await null; there.did.push('asked who'); there.answer(); return {} }`,
    machineSaidWho: 'async () => true',
    machineProgram: `async (machine, words) => ({ file: words[0], args: [] })`,
    machineSystem: `() => 'linux'`,
  }),
  './farWorktrees': besides('./farWorktrees', { missingFarFolders: 'async () => []' }),
  './sessionHost': `const terminal = ${terminal}
${besides('./sessionHost', {
  adoptOnMachine: `() => { there.did.push('taken up'); return terminal() }`,
  runsOnMachine: '() => there.runs',
  spawnOnMachine: `async () => { there.did.push('started'); return terminal() }`,
})}`,
})
const { createSessionRuntime } = await import('./main/sessionRuntime.ts')
const { farSessionCurrent, meantFor, noteMachineIdentity, startMachineIdentities } = await import('./main/machineIdentity.ts')
const onMachine = new Map<string, string[]>()
/** As the app starts: what it keeps in its file is all it knows. */
const startAgain = () => startMachineIdentities(join(dir, 'machines-known.json'), () => {}, (name) => onMachine.get(name) ?? [])
startAgain()
const { startStream, startTerminal } = createSessionRuntime()

/** A session the person trusts the folder of, on a machine known as `one`, which says it is `word` once it is reached. */
async function start(vendor: VendorId, chat: boolean, word: string | Error, runs = true, known?: string) {
  const name = known ?? `${vendor}-${chat ? 'chat' : 'terminal'}-${word instanceof Error ? 'silent' : word}-${runs}`
  if (!known) noteMachineIdentity(`ssh:${name}`, 'one')
  there.answer = () => {
    if (word instanceof Error) throw word
    noteMachineIdentity(`ssh:${name}`, word)
  }
  there.did = []
  there.runs = runs
  const req: SpawnRequest = { sessionId: name, vendor, cwd: placeText({ kind: 'ssh', name }, '/work'), command: vendor === 'shell' ? '' : vendor, cols: 80, rows: 24, folderTrusted: true, ...(chat ? { stream: {} } : {}) }
  const answer = await (chat ? startStream : startTerminal)(req)
  return { name, answer, asked: there.did.includes('asked who'), did: there.did.filter((what) => what !== 'asked who') }
}

// Codex's terminal asks by itself: this one is of an agent whose folder the app asks about. A chat over ACP
// is not taken up halfway: what runs there is ended, and it starts again.
const CASES: [VendorId, boolean, string[]][] = [
  ['claude', true, ['taken up']],
  ['codex', true, ['taken up']],
  ['goose', false, ['taken up']],
  ['grok', true, ['taken up', 'ended', 'started']],
]
for (const [vendor, chat, did] of CASES) {
  const what = `${vendor}, ${chat ? 'a chat' : 'a terminal'}`
  test(`${what}: on the same machine it goes on without the person being asked`, async () => {
    const got = await start(vendor, chat, 'one')
    assert.equal(got.answer.ok, true, JSON.stringify(got.answer))
    assert.deepEqual(got.did, did)
  })
  test(`${what}: with another machine answering to its name, the person is asked first`, async () => {
    const got = await start(vendor, chat, 'two')
    assert.deepEqual(got.answer, { ok: false, error: FOLDER_NOT_TRUSTED })
    assert.deepEqual(got.did, [])
  })
}

for (const [vendor, chat] of CASES) {
  test(`${vendor}, ${chat ? 'a chat' : 'a terminal'}: trusted on another machine by its name, it is of that one from then on`, async () => {
    const name = `${vendor}-${chat}-trusted`
    const on = `ssh:${name}`
    noteMachineIdentity(on, 'one')
    onMachine.set(on, [name])
    noteMachineIdentity(on, 'two')
    startAgain()
    assert.equal(farSessionCurrent(name, on), false)
    assert.equal((await start(vendor, chat, 'two', true, name)).answer.ok, true)
    startAgain()
    assert.equal(farSessionCurrent(name, on), true)
  })
}

// A shell, and an agent that asks about the folder by itself: the app does not ask, so nothing said it may be taken up.
for (const vendor of ['claude', 'codex', 'shell'] as const) {
  test(`${vendor}, a terminal: on the same machine it goes on, and what waited for it is for it`, async () => {
    const got = await start(vendor, false, 'one')
    assert.equal(got.answer.ok, true, JSON.stringify(got.answer))
    assert.deepEqual([got.asked, got.did], [true, ['taken up']])
    assert.equal(meantFor(got.name, `ssh:${got.name}`, 0, true), 'this')
  })
  test(`${vendor}, a terminal: with another machine answering to its name, it starts anew, and what waited is not for it`, async () => {
    const before = Date.now()
    const got = await start(vendor, false, 'two')
    assert.equal(got.answer.ok, true, JSON.stringify(got.answer))
    assert.deepEqual(got.did, ['started', 'waits no longer: true'])
    const on = `ssh:${got.name}`
    assert.equal(farSessionCurrent(got.name, on), true)
    assert.equal(meantFor(got.name, on, before, true), 'another')
    // Said to it since is.
    assert.equal(meantFor(got.name, on, Date.now() + 1, true), 'this')
  })
  test(`${vendor}, a terminal: not opened till the app was started again, it starts anew all the same`, async () => {
    const name = `${vendor}-later`
    const before = Date.now()
    startAgain()
    noteMachineIdentity(`ssh:${name}`, 'one')
    onMachine.set(`ssh:${name}`, [name])
    noteMachineIdentity(`ssh:${name}`, 'two')
    startAgain()
    const got = await start(vendor, false, 'two', true, name)
    assert.equal(got.answer.ok, true, JSON.stringify(got.answer))
    assert.deepEqual(got.did, ['started', 'waits no longer: true'])
    assert.equal(meantFor(name, `ssh:${name}`, before, true), 'another')
    // Started there now, it is taken up from then on.
    startAgain()
    assert.deepEqual((await start(vendor, false, 'two', true, name)).did, ['taken up'])
  })
  test(`${vendor}, a terminal: a machine that does not say who it is is not taken for another`, async () => {
    const got = await start(vendor, false, new Error('It did not answer'))
    assert.deepEqual(got.answer, { ok: false, error: 'It did not answer' })
    assert.deepEqual(got.did, [])
  })
  test(`${vendor}, a terminal: with none running there it starts without waiting for the machine`, async () => {
    const before = Date.now()
    const got = await start(vendor, false, 'two', false)
    assert.equal(got.answer.ok, true, JSON.stringify(got.answer))
    assert.deepEqual([got.asked, got.did], [false, ['started']])
    // What waited goes only once it has said who it is.
    const on = `ssh:${got.name}`
    assert.equal(meantFor(got.name, on, before, false), 'unknown')
    assert.equal(meantFor(got.name, on, before, true), 'this')
    noteMachineIdentity(on, 'two')
    assert.equal(meantFor(got.name, on, before, true), 'another')
  })
}

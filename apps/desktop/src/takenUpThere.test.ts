// What a session on another machine does when the host there runs it still (src/main/sessionRuntime.ts):
// taken up, once that machine has said who it is. The machine and its host are stand-ins, as is all
// else the module names that this does not go by.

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
}
;(globalThis as unknown as { there: typeof there }).there = there

const dir = mkdtempSync(join(tmpdir(), 'oyakata-taken-up-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** Each module it imports here, with nothing done by what it names. */
const REAL = ['./machineIdentity', './machineSessions', './farConversations', './mainContext']
const source = readFileSync(new URL('./main/sessionRuntime.ts', import.meta.url), 'utf8')
const idle = Object.fromEntries(
  [...source.matchAll(/^import \{ (.+) \} from '(\.[^']+)'$/gm)]
    .filter(([, , from]) => !REAL.includes(from!))
    .map(([, names, from]) => [from!, names!.split(', ').filter((name) => !name.startsWith('type ')).map((name) => `export const ${name} = () => {}`).join('\n')]),
)
const besides = (from: string, own: Record<string, string>): string =>
  Object.entries(own).reduce((all, [name, is]) => all.replace(`export const ${name} = () => {}`, `export const ${name} = ${is}`), idle[from]!)
const terminal = `(name) => {
  let ended = () => {}
  return { onData() {}, onStatus() {}, onExit: (f) => { ended = f }, kill() { there.did.push('ended'); ended({}) } }
}`
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './appState': besides('./appState', { savedSettings: '() => ({})' }),
  './folderTrust': besides('./folderTrust', { terminalTrusted: 'async () => false' }),
  './machineReady': besides('./machineReady', {
    readyMachine: 'async () => ({ ok: true })',
    machineEnv: 'async () => { await null; there.answer(); return {} }',
    machineProgram: `async (machine, words) => ({ file: words[0], args: [] })`,
    machineSystem: `() => 'linux'`,
  }),
  './farWorktrees': besides('./farWorktrees', { missingFarFolders: 'async () => []' }),
  './sessionHost': `const terminal = ${terminal}
${besides('./sessionHost', {
  adoptOnMachine: `() => { there.did.push('taken up'); return terminal() }`,
  spawnOnMachine: `async () => { there.did.push('started'); return terminal() }`,
})}`,
})
const { createSessionRuntime } = await import('./main/sessionRuntime.ts')
const { noteMachineIdentity, startMachineIdentities } = await import('./main/machineIdentity.ts')
startMachineIdentities(join(dir, 'machines-known.json'), () => {})
const { startStream, startTerminal } = createSessionRuntime()

/** A session the person trusts the folder of, on a machine known as `one`, which says it is `word` once it is reached. */
async function start(vendor: VendorId, chat: boolean, word: string) {
  const name = `${vendor}-${chat ? 'chat' : 'terminal'}-${word}`
  noteMachineIdentity(`ssh:${name}`, 'one')
  there.answer = () => noteMachineIdentity(`ssh:${name}`, word)
  there.did = []
  const req: SpawnRequest = { sessionId: name, vendor, cwd: placeText({ kind: 'ssh', name }, '/work'), command: vendor, cols: 80, rows: 24, folderTrusted: true, ...(chat ? { stream: {} } : {}) }
  const answer = await (chat ? startStream : startTerminal)(req)
  return { answer, did: there.did }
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

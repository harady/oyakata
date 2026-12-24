// Starts of a session that do not come about leave nothing behind, and one whose files cannot be
// written still starts (src/main/sessionRuntime.ts, startOnMachine.ts). All else is a stand-in.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { placeText, type VendorId } from '@oyakata/core'
import type { SpawnReply, SpawnRequest } from './shared/api.ts'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const seen = {
  /** What was done, in order. */
  did: [] as string[],
  /** Settles once the settings files of an earlier run of the app are cleared away. */
  cleared: Promise.resolve(),
  /** Whether what is started fails to. */
  fails: false,
  /** The arguments the last one was started with. */
  args: [] as string[],
}
;(globalThis as unknown as { seen: typeof seen }).seen = seen

const dir = mkdtempSync(join(tmpdir(), 'oyakata-starts-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const { idle, besides } = idleImports(['sessionRuntime', 'startOnMachine', 'startParts'], ['./startOnMachine', './startParts', './machineIdentity', './machineSessions', './farConversations', './mainContext'])
const spawn = `async (...given) => {
  if (seen.fails) throw new Error('It did not start')
  seen.did.push('started')
  seen.args = given.find((one) => one?.args)?.args ?? []
  return { onData() {}, onStatus() {}, onExit() {}, kill() { seen.did.push('ended') } }
}`
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './appState': besides('./appState', { savedSettings: '() => ({})' }),
  './folderTrust': besides('./folderTrust', { folderTrusted: 'async () => true', terminalTrusted: 'async () => true' }),
  './pipeCommand': besides('./pipeCommand', { pipeCommand: '(file, env, { args }) => ({ file, args })' }),
  './givenFolders': besides('./givenFolders', { giveFolders: '() => []' }),
  './shellLaunch': besides('./shellLaunch', { withoutShell: 'async () => null', shellFor: `() => ({ file: 'sh', args: [] })` }),
  './sessionHooks': besides('./sessionHooks', {
    lastContext: 'new Map()',
    lastStatusLine: 'new Map()',
    hookSetup: '{ get oldSettingsCleared() { return seen.cleared } }',
    withStatusHooks: `(req) => { seen.did.push('wrote settings'); return { command: req.command, statusSource: 'hooks' } }`,
    withAgentGuide: '(command) => command',
    userEnv: '() => ({})',
    withFarCodexHooks: `(command) => ({ command, statusSource: 'hooks' })`,
  }),
  './machineReady': besides('./machineReady', {
    readyMachine: 'async () => ({ ok: true })',
    machineEnv: 'async () => ({})',
    machineProgram: 'async (machine, words) => ({ file: words[0], args: [] })',
    machineSystem: `() => 'linux'`,
    machineHelper: `() => ['/opt/node', '/opt/host.cjs']`,
    putMachineFiles: `async (machine, id) => { if (id === 'full') throw new Error('No space left on device'); return '/files' }`,
  }),
  '../host/hookServer': besides('../host/hookServer', { hookEndpoints: `() => ({ headerEndpointFor: () => 'http://127.0.0.1:1/hook', headerTokenFor: () => 't', cliEndpoint: () => 'http://127.0.0.1:1/cli' })` }),
  './farWorktrees': besides('./farWorktrees', { missingFarFolders: 'async () => []' }),
  './sessionHost': besides('./sessionHost', { spawnPipe: spawn, spawnTerminal: spawn, spawnOnMachine: spawn, machineHookKeys: `() => ({ port: 1, token: 't', byHeader: true })` }),
})
const { createSessionRuntime, killSession } = await import('./main/sessionRuntime.ts')
const { codexSessions } = await import('./main/mainContext.ts')
const { startStream, startTerminal } = createSessionRuntime()

const far = (name: string): string => placeText({ kind: 'ssh', name }, '/work')
function run(sessionId: string, vendor: VendorId, stream?: SpawnRequest['stream'], cwd = dir): Promise<SpawnReply> {
  seen.did = []
  const req: SpawnRequest = { sessionId, vendor, cwd, command: vendor, cols: 80, rows: 24, folderTrusted: true, ...(stream ? { stream } : {}) }
  return (stream ? startStream : startTerminal)(req)
}

for (const [vendor, chat] of [['claude', false], ['claude', true], ['codex', true], ['grok', true]] as const) {
  test(`${vendor}, ${chat ? 'a chat' : 'a terminal'}: stopped while the old settings are cleared away, it does not start`, async () => {
    let clear = (): void => {}
    seen.cleared = new Promise((done) => (clear = done))
    const id = `${vendor}-${chat}`
    const reply = run(id, vendor, chat ? {} : undefined)
    await new Promise((done) => setTimeout(done, 5))
    killSession(id)
    clear()
    seen.cleared = Promise.resolve()
    assert.deepEqual(await reply, { ok: false, error: 'Stopped before it started' })
    assert.deepEqual(seen.did, [])
  })
}

test('a conversation that cannot be forked over ACP is refused before its agent is started', async () => {
  assert.deepEqual(await run('fork', 'grok', { fork: '../elsewhere' }), { ok: false, error: 'Invalid conversation to fork' })
  assert.deepEqual(seen.did, [])
})

test('a Codex terminal that did not start on another machine is not kept as one that asks', async () => {
  seen.fails = true
  const reply = await run('failed', 'codex', undefined, far('failed'))
  seen.fails = false
  assert.deepEqual(reply, { ok: false, error: 'It did not start' })
  assert.equal(codexSessions.has('failed'), false)
})

test('a Claude Code chat on another machine starts without its settings where they cannot be written', async () => {
  assert.deepEqual(await run('room', 'claude', {}, far('room')), { ok: true, statusSource: 'hooks' })
  assert.equal(seen.args.includes('--settings'), true)
  assert.deepEqual(await run('full', 'claude', {}, far('full')), { ok: true, statusSource: 'activity' })
  assert.equal(seen.args.includes('--settings'), false)
})

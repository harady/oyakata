// Whether an update taken with nobody there would leave a session that cannot be opened: the numbers the
// session hosts say, on other machines too (sessionsGoOnWith in src/main/sessionHost.ts). The hosts are stand-ins.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { Duplex } from 'node:stream'
import { test } from 'node:test'
import ts from 'typescript'
import { loadAsBuilt } from './mainImports.ts'
import { HOST_RENEWAL } from './shared/hostRenewal.ts'

loadAsBuilt({
  electron: "export const app = { getPath: () => '', getVersion: () => '0', isPackaged: false, on() {} }; export const BrowserWindow = {}",
  'node-pty': 'export const spawn = () => {}',
  './machineHost': 'export const openMachineHost = async () => globalThis.hostThere',
  './wslHold': 'export const holdOpen = () => {}',
})
// Its classes take their fields as parameters, which is more than leaving the types out.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/main/sessionHost.ts')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})
const { connectToMachine, leaveMachineHosts, rejoinMachineHosts, sessionsGoOnWith } = await import('./main/sessionHost.ts')

/** A machine is reached whose host says `renewal`, and runs this many sessions; what it gives cuts it off. */
async function reach(name: string, renewal: unknown, sessions: number): Promise<() => Promise<void>> {
  const stream = new Duplex({ read() {}, write(_piece, _encoding, done) { done() } })
  stream.setEncoding('utf8')
  const terminals = Array.from({ length: sessions }, (_, i) => ({ id: `${name}-${i}`, pid: i + 1 }))
  Object.assign(globalThis, { hostThere: { stream, hello: { terminals, renewal, keepsStatus: true, reads: true }, run: { ended: new Promise(() => {}), stop() {} } } })
  assert.deepEqual(await connectToMachine({ kind: 'ssh', name }, [], { fingerprint: '', taken: (all) => all } as Parameters<typeof connectToMachine>[2]), { ok: true })
  return async () => {
    stream.destroy()
    await new Promise((done) => setTimeout(done, 20))
  }
}
const NEXT = HOST_RENEWAL + 1

test('a version that raises the number waits for the sessions of every machine', async () => {
  assert.equal(sessionsGoOnWith(NEXT, []), true)
  const cutIdle = await reach('idle', HOST_RENEWAL, 0)
  assert.equal(sessionsGoOnWith(NEXT, ['ssh:idle']), true)
  const cutBusy = await reach('busy', HOST_RENEWAL, 1)
  assert.equal(sessionsGoOnWith(NEXT, ['ssh:idle', 'ssh:busy']), false)
  assert.equal(sessionsGoOnWith(HOST_RENEWAL, ['ssh:idle', 'ssh:busy']), true)
  await cutBusy()
  const cutNew = await reach('busy', NEXT, 1)
  assert.equal(sessionsGoOnWith(NEXT, ['ssh:idle', 'ssh:busy']), true)
  await cutNew()
  await cutIdle()
})

test('a number that is not known is waited for', async () => {
  const cut = await reach('silent', undefined, 1)
  assert.equal(sessionsGoOnWith(HOST_RENEWAL, ['ssh:silent']), false)
  await cut()
  const known = await reach('known', HOST_RENEWAL, 1)
  // The version does not say its own.
  assert.equal(sessionsGoOnWith(null, ['ssh:known']), false)
  await known()
})

test('what runs on a machine that is not connected is not known, which counts only when the number is raised', () => {
  assert.equal(sessionsGoOnWith(HOST_RENEWAL, ['ssh:away']), true)
  assert.equal(sessionsGoOnWith(NEXT, ['ssh:away']), false)
  assert.equal(sessionsGoOnWith(null, ['wsl:Away']), false)
})

// Last: it leaves the machines and comes back to them.
test('a machine is reached again when the restart it was left for did not begin', async () => {
  leaveMachineHosts()
  const quitting = await connectToMachine({ kind: 'ssh', name: 'later' }, [], { fingerprint: '', taken: (all) => all } as Parameters<typeof connectToMachine>[2])
  assert.equal(quitting.ok, false)
  rejoinMachineHosts()
  const cut = await reach('later', HOST_RENEWAL, 0)
  await cut()
})

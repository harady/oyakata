// The agents whose pace is kept (src/main/agentPace.ts) go with the session host that ran them: their
// process IDs may be another program's after that. The host is a stand-in at the end of a pipe.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { Duplex } from 'node:stream'
import { test } from 'node:test'
import ts from 'typescript'
import { AgentPace } from './main/agentPace.ts'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt({
  electron: "export const app = { getPath: () => '', getVersion: () => '0', isPackaged: false, on() {} }; export const BrowserWindow = {}",
  'node-pty': 'export const spawn = () => {}',
  './machineHost': 'export const openMachineHost = async () => null',
  './wslHold': 'export const holdOpen = () => {}',
})
// Its classes take their fields as parameters, which is more than leaving the types out.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('/main/sessionHost.ts')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: `${outputText}\nexport { HostConnection }`, shortCircuit: true }
  },
})
const host = (await import('./main/sessionHost.ts')) as typeof import('./main/sessionHost.ts') & {
  HostConnection: new (socket: Duplex, found: object[], hooks: null, keepsStatus: boolean, shellAfter: boolean, reads: boolean, onClose: () => void, machine?: string | null) => {
    adopt(id: string, source: 'hooks'): unknown
    readonly whenClosed: Promise<void>
  }
}

function connected(machine: string | null, pids: number[]) {
  const socket = new Duplex({ read() {}, write: (_piece, _encoding, done) => done() })
  socket.setEncoding('utf8')
  const connection = new host.HostConnection(socket, pids.map((pid) => ({ id: `s_${pid}`, pid })), null, true, true, true, () => {}, machine)
  for (const pid of pids) connection.adopt(`s_${pid}`, 'hooks')
  return { socket, connection }
}

test('agents that ended with their session host are not set again, and those of another machine never are', async () => {
  const set: number[][] = []
  const pace = new AgentPace(async (pids) => void set.push(pids), { later() {}, every: () => () => {} })
  host.onAgentRuns((pid, runs) => (runs ? pace.started(pid) : pace.ended(pid)))
  const here = connected(null, [10, 11])
  // Another machine's process IDs say nothing of this computer's: its host going leaves these as they are.
  const there = connected('ssh:box', [11, 12])
  there.socket.destroy()
  await there.connection.whenClosed
  pace.lookAtAll()
  await pace.settled()
  assert.deepEqual(set.at(-1), [10, 11])
  const before = set.length
  here.socket.destroy()
  await here.connection.whenClosed
  pace.lookAtAll()
  await pace.settled()
  assert.equal(set.length, before)
})

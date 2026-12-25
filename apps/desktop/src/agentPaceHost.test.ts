// The agents whose pace is kept (src/main/agentPace.ts), as a session host tells of them: from their
// start, or as the app takes them up, until they end or the host goes. Their process IDs may be another
// program's after that. The host is a stand-in at the end of a pipe.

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
    adopt(id: string, source: 'hooks' | 'none'): unknown
    spawn(id: string, spawn: object, kind: 'terminal' | 'pipe'): Promise<{ pid: number }>
    readonly whenClosed: Promise<void>
  }
}

/** A host that says it runs `found`, all of them taken up. Asked to start one, it says it did, as `nextPid`. */
function connected(machine: string | null, found: { pid: number; [more: string]: unknown }[], nextPid = 0) {
  const socket: Duplex = new Duplex({
    read() {},
    write: (piece, _encoding, done) => {
      for (const line of String(piece).split('\n').filter(Boolean)) {
        const m = JSON.parse(line) as { t: string; rid: number }
        if (m.t === 'spawn') socket.push(`${JSON.stringify({ t: 'spawned', rid: m.rid, ok: true, pid: nextPid })}\n`)
      }
      done()
    },
  })
  socket.setEncoding('utf8')
  const connection = new host.HostConnection(socket, found.map((t) => ({ id: `s_${t.pid}`, status: 'waiting', source: 'hooks', agentEnded: false, ...t })), null, true, true, true, () => {}, machine)
  for (const { pid } of found) connection.adopt(`s_${pid}`, 'hooks')
  return { socket, connection }
}

function told() {
  const said: string[] = []
  host.onAgentRuns((pid, runs) => void said.push(`${pid} ${runs ? 'runs' : 'ended'}`))
  return said
}

test('of what the app takes up, only agents that run still are told of', () => {
  const said = told()
  connected(null, [
    { pid: 10 },
    // It ended without a shell behind it, and one came in its place: the ID is still the agent's.
    { pid: 11, status: 'exited' },
    // It ended in the shell it was run in.
    { pid: 12, status: 'exited', agentEnded: true },
    { pid: 13, status: 'running', source: 'none' },
    { pid: 14, status: 'working', source: 'activity' },
    // A host that does not say how its sessions are cannot tell that one has ended.
    { pid: 15, status: undefined, source: undefined },
  ])
  assert.deepEqual(said, ['10 runs', '14 runs'])
})

test('an agent is told of as it starts, also one run in a shell; a plain shell is not', async () => {
  const start = async (kind: 'terminal' | 'pipe', spawn: object) => {
    const said = told()
    await connected(null, [], 20).connection.spawn('s_new', { file: 'x', args: [], env: {}, cwd: '.', cols: 80, rows: 24, ...spawn }, kind)
    return said
  }
  assert.deepEqual(await start('terminal', { statusSource: 'hooks', then: { file: 'powershell.exe', args: [] } }), ['20 runs'])
  assert.deepEqual(await start('terminal', { statusSource: 'activity' }), ['20 runs'])
  assert.deepEqual(await start('pipe', { statusSource: 'hooks' }), ['20 runs'])
  assert.deepEqual(await start('terminal', { statusSource: 'none' }), [])
})

test('agents that ended with their session host are not set again, and those of another machine never are', async () => {
  const set: number[][] = []
  const pace = new AgentPace(async (agents) => void set.push(agents.map(({ pid }) => pid)), { later() {}, every: () => () => {}, now: () => 0 })
  host.onAgentRuns((pid, runs) => (runs ? pace.started(pid) : pace.ended(pid)))
  const here = connected(null, [{ pid: 10 }, { pid: 11 }])
  // Another machine's process IDs say nothing of this computer's: its host going leaves these as they are.
  const there = connected('ssh:box', [{ pid: 11 }, { pid: 12 }])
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

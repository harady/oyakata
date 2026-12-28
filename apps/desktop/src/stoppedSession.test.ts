// Stop in the Resource manager leaves the conversation in its tab. Starting the app with that
// tab again must not ask the agent to carry on with work the person stopped.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { idleImports, loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-stopped-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const exits: (() => void)[] = []
let working = () => {}
const terminal = {
  onData() {},
  onStatus(report: (status: { status: 'working'; source: 'hooks' }) => void) {
    working = () => report({ status: 'working', source: 'hooks' })
  },
  onExit(done: (event: { exitCode: number }) => void) { exits.push(() => done({ exitCode: 0 })) },
  kill() {},
}
Object.assign(globalThis, { terminal })
const { idle, besides } = idleImports(['sessionRuntime', 'appState'], ['./appState', './mainContext', './fileInPlace', './latestFile'])
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './sessionHooks': besides('./sessionHooks', { AGENT_VENDORS: 'new Set(["claude"])', lastContext: 'new Map()', lastStatusLine: 'new Map()' }),
  './sessionHost': besides('./sessionHost', { adoptTerminal: 'async () => ({ terminal, source: "hooks" })' }),
  './startOnMachine': besides('./startOnMachine', { createStartsOnMachine: '() => ({})' }),
  './startParts': besides('./startParts', { stopsFromNow: '() => ({ ends: () => false })' }),
})
const { cutOffNow, noteCutOffWithHost, noteRanOn, noteWorking, waitsToGoOn, workingNow, workingWriteOnItsWay } = await import('./main/appState.ts')
const { createSessionRuntime, endSession } = await import('./main/sessionRuntime.ts')
const { statuses } = await import('./main/mainContext.ts')

test('only work interrupted by quitting is kept after stopping sessions in the Resource manager', async () => {
  const file = join(dir, 'working-sessions.json')
  writeFileSync(file, JSON.stringify([{ waits: 'pending' }]))
  // The host has reported these sessions before a window has taken them up.
  for (const [id, status] of [['busy', 'working'], ['ask', 'needs-approval'], ['tasks', 'background'], ['pending', 'running'], ['other', 'working']] as const) {
    statuses.set(id, { status, source: 'hooks' })
    noteWorking(id, status)
  }
  assert.equal(waitsToGoOn('pending'), 'turn')
  for (const id of ['busy', 'ask', 'tasks', 'pending']) assert.equal(await endSession(id), true)
  await workingWriteOnItsWay()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['other'])
  assert.equal(waitsToGoOn('pending'), null)
})

test('one cut off with its session host is to go on till it gets to work, also after its end and its new start are told', () => {
  for (const id of ['chat', 'tasks-too']) noteWorking(id, 'working')
  noteWorking('tasks-too', 'background')
  noteCutOffWithHost(['chat'], ['tasks-too'])
  // What is said of each then: that it ended with the host, and that it waits in the new one.
  for (const status of ['exited', 'running', 'waiting'] as const) {
    for (const id of ['chat', 'tasks-too']) {
      noteWorking(id, status)
      noteRanOn(id)
    }
  }
  assert.deepEqual(cutOffNow().filter((s) => s.host), [{ sessionId: 'chat', background: false, host: true }, { sessionId: 'tasks-too', background: true, host: true }])
  // A message of the person's, say.
  noteWorking('chat', 'working')
  noteWorking('chat', 'waiting')
  assert.deepEqual(cutOffNow().filter((s) => s.host).map((s) => s.sessionId), ['tasks-too'])
})

test('a late working status after Stop and before exit cannot put the session back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sessionId = 'late'
  const { adoptSession } = createSessionRuntime()
  const reply = await adoptSession({ sessionId, vendor: 'claude', cwd: dir, command: '', cols: 80, rows: 24, adopt: true })
  assert.ok(reply.ok)
  working()
  assert.ok(workingNow.has(sessionId))
  const stopped = endSession(sessionId)
  working()
  for (const exit of exits) exit()
  assert.ok(await stopped)
  assert.ok(!workingNow.has(sessionId))
  await workingWriteOnItsWay()
  assert.ok(!JSON.parse(readFileSync(join(dir, 'working-sessions.json'), 'utf8')).includes(sessionId))
})

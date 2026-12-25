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
const { idle, besides } = idleImports(['sessionRuntime', 'appState'], ['./appState', './mainContext', './fileInPlace'])
loadAsBuilt({
  ...idle,
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './sessionHooks': besides('./sessionHooks', { lastContext: 'new Map()', lastStatusLine: 'new Map()' }),
})
const { noteWorking, waitsToGoOn } = await import('./main/appState.ts')
const { endSession } = await import('./main/sessionRuntime.ts')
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
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['other'])
  assert.equal(waitsToGoOn('pending'), null)
})

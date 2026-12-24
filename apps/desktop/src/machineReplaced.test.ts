// What the person said of a machine is asked about again once another answers to its name
// (src/main/machineReplaced.ts), in the files themselves and over a restart.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createInitialState, trustFolder } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const root = mkdtempSync(join(tmpdir(), 'oyakata-replaced-'))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const at = globalThis as unknown as { dataFolder: string }
loadAsBuilt({
  electron: `export const app = { getVersion: () => '0', getPath: () => globalThis.dataFolder }`,
  './mobile': 'export const mobileChanged = () => {}',
  './telemetry': 'export const noteAgentsWorking = () => {}',
  './keepAwake': 'export const setWorkingForKeepAwake = () => {}',
  './farPorts': 'export const keepPortsTo = () => {}',
})

const box = 'ssh://box/work'
const spare = 'ssh://spare/work'
const read = (file: string) => JSON.parse(readFileSync(join(at.dataFolder, file), 'utf8'))
const trusted = (file = 'state.json') => read(file).settings.trustedFolders ?? []

/** A data folder where both machines are trusted, and the app started on it. */
async function start(name: string, unread?: string) {
  at.dataFolder = join(root, name)
  mkdirSync(at.dataFolder)
  const files: Record<string, unknown> = {
    'state.json': [box, spare].reduce((s, folder) => trustFolder(s, folder), createInitialState()),
    'repo-setups-allowed.json': { [box]: 'a', [spare]: 'b' },
    'repositories-agreed.json': { [box]: 'example/app', [spare]: 'example/app' },
    'machines-known.json': { 'ssh:box': 'one', 'ssh:spare': 'its own' },
  }
  const write = (file: string) => writeFileSync(join(at.dataFolder, file), JSON.stringify(files[file]))
  for (const file of Object.keys(files)) if (file !== unread) write(file)
  // A folder in a file's place: there, and not readable as a file, on every system.
  if (unread) mkdirSync(join(at.dataFolder, unread))
  const { appState } = await import('./main/appState.ts')
  const { startFarRepositories } = await import('./main/farRepositories.ts')
  const { startMachineIdentities, noteMachineIdentity } = await import('./main/machineIdentity.ts')
  const { machineReplaced } = await import('./main/machineReplaced.ts')
  appState()
  startFarRepositories(join(at.dataFolder, 'repositories-agreed.json'))
  startMachineIdentities(join(at.dataFolder, 'machines-known.json'), machineReplaced)
  if (unread) {
    rmSync(join(at.dataFolder, unread), { recursive: true })
    write(unread)
  }
  return { reached: (word: string) => noteMachineIdentity('ssh:box', word) }
}

const unreadFile = process.env.OYAKATA_TEST_UNREAD

if (!unreadFile) {
  test('what was said of that machine is gone from every file, and from the copy of the state, and the other keeps its own', async () => {
    const { reached } = await start('whole')
    reached('one')
    assert.deepEqual(trusted(), [box, spare])
    reached('two')
    assert.deepEqual(trusted(), [spare])
    assert.deepEqual(trusted('state.json.bak'), [spare])
    assert.deepEqual(read('repo-setups-allowed.json'), { [spare]: 'b' })
    assert.deepEqual(read('repositories-agreed.json'), { [spare]: 'example/app' })
    assert.deepEqual(read('machines-known.json')['ssh:box'], 'two')
  })

  // The state is read once for each start of the app: in a process of its own.
  test('while the state could not be read, the machine is not kept as the one known', async () => {
    const { spawnSync } = await import('node:child_process')
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', import.meta.filename], { env: { ...env, OYAKATA_TEST_UNREAD: 'state.json' }, encoding: 'utf8', windowsHide: true })
    assert.equal(run.status, 0, run.stdout)
    assert.match(run.stdout, /pass 1\b/)
  })
} else {
  test('unread state', async () => {
    const { reached } = await start('unread', unreadFile)
    reached('two')
    assert.deepEqual(trusted(), [box, spare], 'the file is left as it is')
    assert.equal(read('machines-known.json')['ssh:box'], 'one')
    assert.deepEqual(read('repo-setups-allowed.json'), { [spare]: 'b' })
  })
}

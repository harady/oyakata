// The lists of what the app made, and of the turns cut off, outlive a file that cannot be read or is damaged as the app starts.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-lists-')))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
loadAsBuilt({
  electron: `export const app = { getVersion: () => '0', getPath: () => ${JSON.stringify(dir)} }`,
  './mobile': 'export const mobileChanged = () => {}',
  './telemetry': 'export const noteAgentsWorking = () => {}',
  './keepAwake': 'export const setWorkingForKeepAwake = () => {}',
  './farPorts': 'export const keepPortsTo = () => {}',
})
const { madeWorktree, startMadeWorktrees } = await import('./main/worktrees.ts')
const { madeFarWorktree, startFarWorktrees } = await import('./main/farWorktrees.ts')
const { makeFolder, startMadeFolders } = await import('./main/madeFolders.ts')
const { appState, cutOffNow, keepState } = await import('./main/appState.ts')

const tree = { root: dir, path: join(dir, 'beside', 'mine'), branch: 'mine' }
const farTree = { root: 'ssh://box/work', path: 'ssh://box/beside/mine', branch: 'mine', mark: 'm' }
const lists = [
  { name: 'worktrees-made.json', one: tree, start: startMadeWorktrees, known: () => !!madeWorktree(tree.root, tree.path, tree.branch) },
  { name: 'worktrees-made-elsewhere.json', one: farTree, start: startFarWorktrees, known: () => !!madeFarWorktree(farTree.root, farTree.path, farTree.branch) },
]

for (const { name, one, start, known } of lists) {
  test(`${name}: a damaged one is read from the copy before it`, () => {
    const file = join(dir, `damaged-${name}`)
    writeFileSync(`${file}.bak`, JSON.stringify([one]))
    writeFileSync(file, JSON.stringify([one]).slice(0, -5))
    start(file)
    assert.equal(known(), true)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [one])
  })
}

test('a list that could not be read is not written over by what is made next', async () => {
  const file = join(dir, 'folders-made.json')
  startMadeFolders(file)
  const first = await makeFolder(join(dir, 'scratch'))
  // A folder in the file's place: there, and not readable as a file, on every system.
  renameSync(file, `${file}.away`)
  mkdirSync(file)
  startMadeFolders(file)
  rmSync(file, { recursive: true })
  renameSync(`${file}.away`, file)
  await makeFolder(join(dir, 'scratch'))
  assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as { path: string }[]).map((m) => m.path), [first])
})

test('the turns cut off are kept while the saved state could not be read, though the page then names no session', () => {
  const file = join(dir, 'working-sessions.json')
  writeFileSync(file, JSON.stringify(['s_one', 's_two']))
  mkdirSync(join(dir, 'state.json'))
  assert.equal(appState(), null)
  keepState({ version: 2, sessions: [], workbenches: [{ id: 'wb', name: 'Main', layout: null }], activeWorkbenchId: 'wb', settings: {} } as unknown as AppState)
  assert.deepEqual(cutOffNow().map((s) => s.sessionId), ['s_one', 's_two'])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['s_one', 's_two'])
})

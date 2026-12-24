// Which sessions wait for their new worktree's setup command outlives the page they wait in.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { keepSetup, parseSetup, startWorktreeSetups, takeSetup } from './main/worktreeSetups.ts'
import type { KeptSetup } from './shared/api.ts'

const folder = mkdtempSync(join(tmpdir(), 'oyakata-setups-'))
const file = join(folder, 'worktree-setups.json')
after(() => rmSync(folder, { recursive: true, force: true }))

const gone = new Set<number>()
const startApp = (listed: string[] | null = ['a', 'b']) => startWorktreeSetups(file, (id) => gone.has(id), listed && new Set(listed))
const saved = () => readFileSync(file, 'utf8')
const tree = { root: '/app', path: '/trees/docs', branch: 'docs' }
const running: KeptSetup = { state: 'running', shellId: 'shell', waiting: true, launch: { file: '/bin/sh', args: ['-c', 'make setup'], worktree: tree } }
const asking: KeptSetup = { state: 'asking', shellId: '', waiting: true, tree, from: '/app/docs' }

beforeEach(() => {
  gone.clear()
  rmSync(file, { force: true })
  startApp()
})

test('after the app was closed, a session waits as it did', () => {
  keepSetup('a', 1, running)
  keepSetup('b', 1, asking)
  gone.add(1)
  startApp()
  assert.deepEqual(takeSetup('a', 2), running)
  assert.deepEqual(takeSetup('b', 2), asking)
  assert.equal(takeSetup('c', 2), null)
  // Done: nothing of it stays.
  keepSetup('a', 2, null)
  keepSetup('b', 2, null)
  assert.equal(saved(), '{}')
  assert.equal(takeSetup('a', 2), null)
})

test('a session waiting in one window is not started in another, until that window is gone', () => {
  keepSetup('a', 1, running)
  assert.equal(takeSetup('a', 2), 'elsewhere')
  // Nor does the other one's word count.
  keepSetup('a', 2, null)
  assert.equal(takeSetup('a', 2), 'elsewhere')
  gone.add(1)
  assert.deepEqual(takeSetup('a', 2), running)
  assert.equal(takeSetup('a', 3), 'elsewhere')
  // Its agent started without waiting: another window may show it.
  keepSetup('a', 2, { ...running, waiting: false })
  assert.equal(takeSetup('a', 3), null)
  // The page loaded again has nothing of it.
  assert.deepEqual(takeSetup('a', 2), { ...running, waiting: false })
})

test('what was kept for a session no longer there goes, unless the sessions could not be read', () => {
  keepSetup('a', 1, running)
  keepSetup('b', 1, asking)
  startApp(null)
  assert.deepEqual(takeSetup('b', 2), asking)
  startApp(['a'])
  assert.equal(takeSetup('b', 2), null)
  assert.deepEqual(Object.keys(JSON.parse(saved())), ['a'])
})

test('only what can be run again or asked about is taken from a page or the file', () => {
  assert.deepEqual(parseSetup({ ...running, command: 'shown', extra: 1 }), running)
  for (const bad of [null, [], {}, { ...running, launch: undefined }, { ...running, state: 'done' }, { ...running, waiting: 1 }, { ...running, launch: { ...running.launch, args: [1] } }, { ...asking, tree: { root: '/app' } }]) {
    assert.equal(parseSetup(bad), null)
  }
  for (const damaged of ['{"a":', '[]', '{"a":7}']) {
    writeFileSync(file, damaged)
    startApp()
    assert.equal(takeSetup('a', 1), null)
  }
})

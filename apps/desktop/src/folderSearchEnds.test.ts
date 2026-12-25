// A search of a project's files that is ended ends its git too, with a stand-in for git that does
// not finish by itself.

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

type Run = { started?: (stop: () => void) => void }
const stands = globalThis as { git?: unknown }
/** What was asked of git; a search is over only once it is stopped. */
let asked: string[] = []
let stopped = 0
let searching = () => {}
stands.git = (args: string[], run: Run = {}) => {
  asked.push(args[0]!)
  if (args[0] !== 'grep') return Promise.resolve({ ok: true, out: '', err: '' })
  return new Promise((done) => {
    run.started?.(() => {
      stopped++
      done({ ok: false, out: 'found/before.ts\0', err: '', stopped: true })
    })
    searching()
  })
}

loadAsBuilt({
  './changes': 'export const folderOk = () => true',
  './worktrees': "export const GIT_LEFT_OUT = '', git = (folder, args, timeout, input, run) => globalThis.git(args, run)",
})
const { filesWithText } = await import('./main/folderSearch.ts')

test('ended while git looks, git is stopped, and what it had found is not said', async () => {
  const end = new AbortController()
  const began = new Promise<void>((done) => (searching = done))
  const found = filesWithText(import.meta.dirname, 'words', { until: end.signal })
  await began
  assert.equal(stopped, 0)
  end.abort()
  assert.deepEqual(await found, { files: [], looked: true })
  assert.equal(stopped, 1)
})

test('ended before git looks, it is not sent to look', async () => {
  asked = []
  assert.deepEqual(await filesWithText(import.meta.dirname, 'words', { until: AbortSignal.abort() }), { files: [], looked: true })
  assert.ok(!asked.includes('grep'), asked.join())
})

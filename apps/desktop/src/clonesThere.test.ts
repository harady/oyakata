import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { cloneForApp, cloneProgressOf, stopClone, stopClones } from './main/clonesThere.ts'
import type { CloneStart } from './main/gitClone.ts'
import { removeFolderSync } from './main/removeFolder.ts'

const base = mkdtempSync(join(tmpdir(), 'oyakata-clones-'))
after(() => removeFolderSync(base, 5))
const into = (name: string) => { const at = join(base, name); mkdirSync(at); return at }
const address = 'https://github.com/owner/app.git'

/** A git that says how far it is, and goes on until it is told to end. */
function going() {
  let end: (code: number | null) => void = () => {}
  const start: CloneStart = (args) => ({
    onOutput: (listener) => listener('Receiving objects:  42% (42/100)\r'),
    onEnd: (listener) => {
      end = listener
      writeFileSync(join(args.at(-1)!, 'part'), 'x')
    },
    kill: () => setImmediate(() => end(null)),
  })
  return { start, finish: () => end(0) }
}

test('a clone is known by its word: how far it is, and its end', async () => {
  const at = into('done')
  const git = going()
  const done = cloneForApp(at, address, 'one', git.start)
  assert.equal(cloneProgressOf('one')?.percent, 42)
  assert.equal(cloneProgressOf('two'), null)
  assert.equal((await cloneForApp(at, address, 'one', git.start)).ok, false)
  stopClone('two')
  git.finish()
  assert.deepEqual(await done, { ok: true, folder: join(at, 'app') })
  assert.equal(cloneProgressOf('one'), null)
})

test('stopped, by its word or as the app is gone, what it made is taken away', async () => {
  for (const stop of [() => stopClone('one'), () => void stopClones()]) {
    const at = into(`stopped-${stop.toString().length}`)
    const done = cloneForApp(at, address, 'one', going().start)
    assert.ok(existsSync(join(at, 'app', 'part')))
    stop()
    const end = await done
    assert.equal(end.ok, false)
    assert.ok(!end.ok && end.cancelled)
    assert.equal(existsSync(join(at, 'app')), false)
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileHidden, spawnHidden } from './shared/hiddenChild.ts'

// A program that ends at once, without reading its input: writing to it after fails (EPIPE), and
// that must not end the app.
const quick = ['-e', 'process.exit(0)']

test('writing to a program that has ended does not end the app', async () => {
  const uncaught: unknown[] = []
  const take = (err: unknown) => uncaught.push(err)
  process.on('uncaughtException', take)
  try {
    const child = spawnHidden(process.execPath, quick, { stdio: ['pipe', 'ignore', 'ignore'] })
    await new Promise((r) => child.on('exit', r))
    child.stdin?.write('x'.repeat(256 * 1024))
    child.stdin?.end('more')
    const run = execFileHidden(process.execPath, quick, {}, () => {})
    await new Promise((r) => run.on('exit', r))
    run.stdin?.end('y'.repeat(256 * 1024))
    await new Promise((r) => setTimeout(r, 300))
    assert.deepEqual(uncaught, [])
  } finally {
    process.off('uncaughtException', take)
  }
})

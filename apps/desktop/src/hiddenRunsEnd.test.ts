// As the app quits, the commands it runs out of sight are stopped and waited for, so that none ends
// while the app is taken down, which aborted it now and then on Windows.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endPseudoconsoles, runHidden } from './main/hiddenRun.ts'

const windows = process.platform === 'win32'

/** A command that goes on for a minute, once it runs. */
const running = () => {
  const run = runHidden(windows ? 'ping -n 60 127.0.0.1' : "sh -c 'echo on; sleep 60'")
  const ended = new Promise<number | null>((done) => run.onExit(done))
  return new Promise<{ run: typeof run; ended: typeof ended }>((ready) => run.onData(() => ready({ run, ended })))
}

test('elsewhere there is nothing to wait for, and nothing is stopped by it', { skip: windows, timeout: 30_000 }, async () => {
  const { run, ended } = await running()
  let over = false
  void ended.then(() => (over = true))
  assert.equal(endPseudoconsoles(2_000), null)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(over, false)
  run.kill()
  await ended
})

test('on Windows they are ended, no longer waited for than said, and no more are started', { skip: !windows, timeout: 60_000 }, async () => {
  const all = await Promise.all([running(), running(), running()])
  // One stopped just before, as a question still waiting is, is waited for too.
  all[0].run.kill()
  let began = performance.now()
  const none = endPseudoconsoles(0)
  assert.ok(none, 'those not told to have ended are waited for')
  await none
  assert.ok(performance.now() - began < 1_000, 'no longer than said')
  began = performance.now()
  await endPseudoconsoles(20_000)
  assert.ok(performance.now() - began < 15_000, 'until they have ended')
  assert.equal(endPseudoconsoles(20_000), null, 'none is left')
  const late = runHidden('ping -n 60 127.0.0.1')
  assert.equal(await new Promise((done) => late.onExit(done)), null, 'one asked for now ends at once')
  assert.equal(endPseudoconsoles(20_000), null)
})

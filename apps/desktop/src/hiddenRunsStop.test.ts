// As the app quits, what it reads once (a usage reading, a version) is stopped with the commands it
// runs out of sight, and one started while it goes on quitting is stopped as it starts: none stays
// after the app (on Linux, one did, and held the app's end up).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnHidden } from './shared/hiddenChild.ts'
import { endsWithApp, runHidden, stopHiddenRuns } from './main/hiddenRun.ts'

const windows = process.platform === 'win32'

/** A program that goes on for a minute, and says when it runs. */
const goingOn = (detached: boolean) => {
  const child = spawnHidden(process.execPath, ['-e', "console.log('on'); setTimeout(() => {}, 60_000)"], { detached, stdio: ['ignore', 'pipe', 'ignore'] })
  const ended = new Promise<void>((done) => child.once('close', () => done()))
  const running = new Promise<void>((ready) => child.stdout!.once('data', () => ready()))
  return { child, ended, running }
}

test('what the app reads once is stopped as it quits, and what starts after that at once', { timeout: 60_000 }, async () => {
  const alone = goingOn(false)
  const group = goingOn(!windows)
  endsWithApp(alone.child, false)
  endsWithApp(group.child, !windows)
  await Promise.all([alone.running, group.running])
  stopHiddenRuns()
  await Promise.all([alone.ended, group.ended])
  const late = goingOn(false)
  endsWithApp(late.child, false)
  await late.ended
  if (!windows) {
    const run = runHidden("sh -c 'echo on; sleep 60'")
    assert.equal(await new Promise((done) => run.onExit(done)), null, 'a command asked for now ends at once')
  }
})

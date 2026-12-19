import { test } from 'node:test'
import assert from 'node:assert/strict'
import { holdQuit, quitHeld } from './main/quitHold.ts'

test('quitting waits for one thing at a time, and goes on once', async () => {
  const went: string[] = []
  let end: () => void = () => {}
  const first = new Promise<void>((done) => (end = done))
  holdQuit(first, () => went.push(quitHeld() ? 'held' : 'restart to update'))
  // A second quit, with less to wait for, does not go past it.
  holdQuit(Promise.resolve(), () => went.push('quit'))
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(quitHeld())
  assert.equal(went.length, 0)
  end()
  await first
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(went.join(), 'restart to update')
  assert.equal(quitHeld(), false)
  // What failed is over too.
  holdQuit(Promise.reject(new Error('gone')), () => went.push('quit'))
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(went.join(), 'restart to update,quit')
})

// The chat worker that stops over and over (src/main/chatWatch.ts): given a rest, and started again
// after it. The worker is a stand-in, as is the one on another machine.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

interface Started { stop: (why: string) => void; say: (message: unknown) => void; posted: { kind: string }[] }
const started: Started[] = []
Object.assign(globalThis, { __dirname: '', startedWorkers: started })
loadAsBuilt({
  'node:worker_threads': `export class Worker {
    constructor() { this.on_ = {}; this.one = { posted: [], stop: (why) => this.on_.error(new Error(why)), say: (m) => this.on_.message(m) }; globalThis.startedWorkers.push(this.one) }
    on(name, listener) { this.on_[name] = listener }
    unref() {}
    terminate() {}
    postMessage(m) { this.one.posted.push(m) }
  }`,
  './farChat': `export const farChatLink = (_program, _machine, on) => {
    const one = { posted: [], stop: (why) => on.stopped(why), say: (m) => on.message(m) }
    globalThis.startedWorkers.push(one)
    return { post: (m) => one.posted.push(m), stop: () => {} }
  }`,
})
const { chatMachineReached, setStartFarWorker, unwatchAllChats, watchChat } = await import('./main/chatWatch.ts')

const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
const MINUTE = 60_000
const follows = (one: Started) => one.posted.some((m) => m.kind === 'watch')
const last = () => started.at(-1)!

beforeEach(() => {
  unwatchAllChats()
  started.length = 0
})

test('a chat worker that stopped over and over rests, longer each time, and then reads on', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const got: unknown[] = []
  watchChat('page:s1', 'claude', id, (entries) => got.push(entries))
  for (let i = 0; i < 4; i++) {
    last().stop('out of memory')
    t.mock.timers.tick(1000)
  }
  last().stop('out of memory')
  assert.equal(started.length, 5)
  t.mock.timers.tick(MINUTE - 1)
  // Nor does a chat shown meanwhile start it.
  watchChat('page:s2', 'claude', id, () => {})
  assert.equal(started.length, 5)
  t.mock.timers.tick(1)
  assert.equal(started.length, 6)
  // Still not well: twice as long, and no longer than ten minutes.
  for (const minutes of [2, 4, 8, 10, 10]) {
    const before: number = started.length
    last().stop('out of memory')
    t.mock.timers.tick(minutes * MINUTE - 1)
    assert.equal(started.length, before)
    t.mock.timers.tick(1)
    assert.equal(started.length, before + 1)
  }
  assert.ok(follows(last()))
  const watch = last().posted.find((m) => m.kind === 'watch') as unknown as { key: string; gen: number }
  assert.equal(watch.key, 'page:s1')
  last().say({ kind: 'read', key: watch.key, gen: watch.gen, entries: ['one'], reset: true, at: 10, caughtUp: true })
  assert.deepEqual(got, [['one']])
  // Well again: the next stop counts from none.
  const before = started.length
  last().stop('gone')
  t.mock.timers.tick(1000)
  assert.equal(started.length, before + 1)
})

test('one on another machine rests the same, and a machine reached anew ends the rest', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const box = { kind: 'ssh', name: 'box' } as const
  setStartFarWorker(() => ({}) as never)
  watchChat('page:s1', 'claude', id, () => {}, 0, () => 'ssh://box/home/me/app')
  for (let i = 0; i < 5; i++) {
    last().stop('exit code 1')
    t.mock.timers.tick(1000)
  }
  assert.equal(started.length, 5)
  chatMachineReached(box)
  assert.equal(started.length, 6)
  // The rest it ended does not start a second one.
  t.mock.timers.tick(10 * MINUTE)
  assert.equal(started.length, 6)
})

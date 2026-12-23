import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whenStarted } from './main/cliWhenStarted.ts'

const state = (p: Promise<void>): Promise<'through' | 'waiting'> => Promise.race([p.then(() => 'through' as const), new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 30))])

test('a request with nothing starting is taken at once', async () => {
  assert.equal(await state(whenStarted(undefined)), 'through')
})

test('a request that comes while its session starts waits for that start, then is taken', async () => {
  let finish!: () => void
  const start = new Promise<void>((r) => (finish = r))
  const waited = whenStarted(start, 5_000)
  assert.equal(await state(waited), 'waiting')
  finish()
  assert.equal(await state(waited), 'through')
})

test('a start that fails lets it through too, to be refused as before', async () => {
  let fail!: (e: Error) => void
  const start = new Promise<void>((_r, j) => (fail = j))
  const waited = whenStarted(start, 5_000)
  fail(new Error('no'))
  assert.equal(await state(waited), 'through')
})

test('a start that is not through in time does not hold it for good', async () => {
  const waited = whenStarted(new Promise(() => {}), 20)
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(await state(waited), 'through')
})

test('a request read together with the word that its session started is taken once the session is the app’s', async () => {
  // As the app does: its start waits for the host's word, then makes the session its own.
  const runs = new Set<string>()
  let started!: () => void
  const word = new Promise<void>((r) => (started = r))
  const start = (async () => {
    await word
    runs.add('s_far')
  })()
  // One read: the word that it started, then, at once, the agent's request.
  started()
  const takenAtOnce = runs.has('s_far')
  const takenOnceStarted = await whenStarted(runs.has('s_far') ? undefined : start, 5_000).then(() => runs.has('s_far'))
  assert.equal(takenAtOnce, false, 'taken at once, it is not the app’s yet')
  assert.equal(takenOnceStarted, true)
})

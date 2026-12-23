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

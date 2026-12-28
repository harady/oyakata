import assert from 'node:assert/strict'
import { test } from 'node:test'
import { takeLongestCall, timed, timeRequests } from './shared/slowCalls.ts'

const busy = (ms: number): void => {
  const from = performance.now()
  while (performance.now() - from < ms);
}

test('keeps the longest of the calls since it was last asked, one that throws too', () => {
  takeLongestCall()
  assert.equal(timed('short', () => 1), 1)
  assert.throws(() => timed('long', () => { busy(30); throw new Error('no') }))
  timed('middle', () => busy(10))
  const call = takeLongestCall()
  assert.equal(call?.what, 'long')
  assert.ok(call.ms >= 29)
  assert.equal(takeLongestCall(), null)
})

test('times a request under its channel, giving its arguments and answer as they are', async () => {
  takeLongestCall()
  const handlers = new Map<string, (event: string, a: number) => unknown>()
  const ipc = { handle: (channel: string, listener: (event: string, a: number) => unknown) => { handlers.set(channel, listener) } }
  timeRequests(ipc)
  ipc.handle('one:thing', async (event, a) => `${event} ${a}`)
  assert.equal(await handlers.get('one:thing')!('from', 2), 'from 2')
  assert.equal(takeLongestCall()?.what, 'one:thing')
})

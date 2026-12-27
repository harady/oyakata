import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ResetCreditAnswer } from '../shared/api'
import { ATTEMPT_KEPT_MS, resetAttempts } from './resetAttempts.ts'

/** A stand-in for Codex: each ask is noted, and answered when the test says. */
function standIn() {
  const asks: { key: string; again: boolean; account: string | undefined }[] = []
  const answers: ((a: ResetCreditAnswer) => void)[] = []
  let clock = 0
  let keys = 0
  const use = resetAttempts(
    (key, again, account) => {
      asks.push({ key, again, account })
      return new Promise((resolve) => answers.push(resolve))
    },
    () => clock,
    () => `key-${++keys}`,
  )
  return { use, asks, answer: (a: ResetCreditAnswer) => answers.shift()!(a), later: (ms: number) => (clock += ms) }
}

test('pressed twice while it is on its way, a reset is asked for once', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex')
  const second = codex.use(undefined, 'codex')
  assert.equal(codex.asks.length, 1)
  codex.answer('reset')
  assert.equal(await first, 'reset')
  assert.equal(await second, 'reset')
})

test('tried again after no answer came, it is the same attempt, with the same key', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex')
  codex.answer('failed')
  assert.equal(await first, 'failed')
  const again = codex.use(undefined, 'codex')
  assert.deepEqual(codex.asks.map((a) => [a.key, a.again]), [['key-1', false], ['key-1', true]])
  codex.answer('alreadyRedeemed')
  assert.equal(await again, 'alreadyRedeemed')
  // Answered: the next press is a new attempt.
  const next = codex.use(undefined, 'codex')
  assert.deepEqual(codex.asks.at(-1), { key: 'key-2', again: false, account: undefined })
  codex.answer('nothingToReset')
  await next
})

test('an attempt Codex was never asked to spend is not tried again as itself', async () => {
  const keys: string[] = []
  let n = 0
  const use = resetAttempts(async (key) => {
    keys.push(key)
    return 'notAsked'
  }, Date.now, () => `key-${++n}`)
  assert.equal(await use(undefined, 'codex'), 'failed')
  await use(undefined, 'codex')
  assert.deepEqual(keys, ['key-1', 'key-2'])
})

test('a stand-in that throws counts as no answer', async () => {
  const use = resetAttempts(() => Promise.reject(new Error('gone')))
  assert.equal(await use(undefined, 'codex'), 'failed')
})

test('an attempt with no answer is tried again as itself only for a while', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex')
  codex.answer('failed')
  await first
  codex.later(ATTEMPT_KEPT_MS)
  const later = codex.use(undefined, 'codex')
  assert.deepEqual(codex.asks.at(-1), { key: 'key-2', again: false, account: undefined })
  codex.answer('reset')
  await later
})

test('each account has its own attempt: one is never taken for another', async () => {
  const codex = standIn()
  const usual = codex.use(undefined, 'codex')
  const work = codex.use('C:/accounts/work', 'codex')
  assert.deepEqual(codex.asks.map((a) => [a.key, a.account]), [['key-1', undefined], ['key-2', 'C:/accounts/work']])
  codex.answer('reset')
  codex.answer('failed')
  assert.equal(await usual, 'reset')
  assert.equal(await work, 'failed')
  // The usual account's next press is new; the other's tries its own attempt again.
  void codex.use(undefined, 'codex')
  void codex.use('C:/accounts/work', 'codex')
  assert.deepEqual(codex.asks.slice(2).map((a) => [a.key, a.again, a.account]), [['key-3', false, undefined], ['key-2', true, 'C:/accounts/work']])
})

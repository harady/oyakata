import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ResetCreditAnswer } from '../shared/api'
import { resetAttempts, type KeptAttempts } from './resetAttempts.ts'

type Said = ResetCreditAnswer | 'notAsked'

/**
 * A stand-in for Codex: each ask is noted, and answered when the test says. Seen the way a double
 * spend would show: two asks Codex could each spend, with different keys, for one press.
 */
function standIn(kept?: { now: KeptAttempts; saved: KeptAttempts[] }) {
  const asks: { key: string; again: boolean; account: string | undefined; who: string }[] = []
  const answers: ((a: Said) => void)[] = []
  const askings: (() => void)[] = []
  let keys = 0
  const use = resetAttempts(
    (key, again, account, _command, who, asking) => {
      asks.push({ key, again, account, who })
      askings.push(asking)
      return new Promise((resolve) => answers.push(resolve))
    },
    () => `key-${++keys}`,
    kept && { load: () => kept.now, save: (all) => { kept.now = all; kept.saved.push(all) } },
  )
  return { use, asks, answer: (a: Said) => answers.shift()!(a), asking: () => askings.at(-1)!() }
}

test('pressed twice while it is on its way, a reset is asked for once', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  const second = codex.use(undefined, 'codex', 'A')
  assert.equal(codex.asks.length, 1)
  codex.answer('reset')
  assert.equal(await first, 'reset')
  assert.equal(await second, 'reset')
})

test('tried again after no answer came, it is the same attempt, with the same key', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  codex.answer('failed')
  assert.equal(await first, 'failed')
  const again = codex.use(undefined, 'codex', 'A')
  assert.deepEqual(codex.asks.map((a) => [a.key, a.again]), [['key-1', false], ['key-1', true]])
  codex.answer('alreadyRedeemed')
  assert.equal(await again, 'alreadyRedeemed')
  // Answered: the next press is a new attempt.
  const next = codex.use(undefined, 'codex', 'A')
  assert.deepEqual(codex.asks.at(-1), { key: 'key-2', again: false, account: undefined, who: 'A' })
  codex.answer('nothingToReset')
  await next
})

test('an attempt asked once is kept however long it waits for its answer', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  codex.answer('failed')
  await first
  // Read again: tried again much later, it is still that attempt.
  const later = codex.use(undefined, 'codex', 'A')
  assert.deepEqual(codex.asks.map((a) => a.key), ['key-1', 'key-1'])
  codex.answer('reset')
  await later
})

test('an attempt asked once is kept when a try again could not ask, or found another account', async () => {
  const codex = standIn()
  const said: ResetCreditAnswer[] = []
  // Offline the second time: its usage could not be read, so Codex was not asked then.
  for (const answer of ['failed', 'notAsked', 'otherAccount', 'reset'] as const) {
    const press = codex.use(undefined, 'codex', 'A')
    codex.answer(answer)
    said.push(await press)
  }
  assert.deepEqual(said, ['failed', 'failed', 'otherAccount', 'reset'])
  assert.deepEqual(codex.asks.map((a) => [a.key, a.again]), [['key-1', false], ['key-1', true], ['key-1', true], ['key-1', true]])
})

test('an attempt Codex was never asked to spend is not tried again as itself', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  codex.answer('notAsked')
  // It says so: the usage could not be read, and none was used.
  assert.equal(await first, 'notRead')
  const second = codex.use(undefined, 'codex', 'A')
  codex.answer('otherAccount')
  await second
  void codex.use(undefined, 'codex', 'A')
  assert.deepEqual(codex.asks.map((a) => [a.key, a.again]), [['key-1', false], ['key-2', false], ['key-3', false]])
})

test('an attempt is tried again only for the account it was asked for, never for another in the same folder', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  codex.answer('failed')
  await first
  // Another account signed in with the same folder: its press is its own attempt, checked as a first one.
  const other = codex.use(undefined, 'codex', 'B')
  assert.deepEqual(codex.asks.at(-1), { key: 'key-2', again: false, account: undefined, who: 'B' })
  codex.answer('reset')
  await other
  // The first account back: its own attempt, still waiting for its answer.
  void codex.use(undefined, 'codex', 'A')
  assert.deepEqual(codex.asks.at(-1), { key: 'key-1', again: true, account: undefined, who: 'A' })
})

test('a press for another account while one is on its way is not that one', async () => {
  const codex = standIn()
  const a = codex.use(undefined, 'codex', 'A')
  const b = codex.use(undefined, 'codex', 'B')
  assert.deepEqual(codex.asks.map((x) => [x.key, x.who]), [['key-1', 'A'], ['key-2', 'B']])
  codex.answer('reset')
  codex.answer('reset')
  await Promise.all([a, b])
})

test('each account folder has its own attempt: one is never taken for another', async () => {
  const codex = standIn()
  const usual = codex.use(undefined, 'codex', 'A')
  const work = codex.use('C:/accounts/work', 'codex', 'A')
  assert.deepEqual(codex.asks.map((a) => [a.key, a.account]), [['key-1', undefined], ['key-2', 'C:/accounts/work']])
  codex.answer('reset')
  codex.answer('failed')
  assert.equal(await usual, 'reset')
  assert.equal(await work, 'failed')
  void codex.use(undefined, 'codex', 'A')
  void codex.use('C:/accounts/work', 'codex', 'A')
  assert.deepEqual(codex.asks.slice(2).map((a) => [a.key, a.again, a.account]), [['key-3', false, undefined], ['key-2', true, 'C:/accounts/work']])
})

test('an attempt waiting for its answer outlasts the app', async () => {
  const kept = { now: {} as KeptAttempts, saved: [] as KeptAttempts[] }
  const before = standIn(kept)
  const first = before.use(undefined, 'codex', 'A')
  before.answer('failed')
  await first
  assert.equal(Object.keys(kept.now).length, 1)
  // Started again: the same attempt.
  const after = standIn(kept)
  const again = after.use(undefined, 'codex', 'A')
  assert.deepEqual(after.asks[0], { key: 'key-1', again: true, account: undefined, who: 'A' })
  after.answer('reset')
  await again
  assert.deepEqual(kept.now, {})
})

test('a stand-in that throws counts as no answer, and keeps its attempt', async () => {
  let n = 0
  const keys: string[] = []
  const use = resetAttempts((key) => {
    keys.push(key)
    return n++ ? Promise.resolve('reset') : Promise.reject(new Error('gone'))
  }, () => `key-${keys.length + 1}`)
  assert.equal(await use(undefined, 'codex', 'A'), 'failed')
  assert.equal(await use(undefined, 'codex', 'A'), 'reset')
  assert.deepEqual(keys, ['key-1', 'key-1'])
})

test('an attempt is kept from just before Codex is asked, should the app end before the answer', () => {
  const kept = { now: {} as KeptAttempts, saved: [] as KeptAttempts[] }
  const before = standIn(kept)
  void before.use(undefined, 'codex', 'A')
  assert.deepEqual(kept.now, {})
  before.asking()
  assert.deepEqual(Object.values(kept.now), [{ key: 'key-1', who: 'A' }])
  // The app ended there, with no answer: started again, the press is the same attempt.
  const after = standIn(kept)
  void after.use(undefined, 'codex', 'A')
  assert.deepEqual(after.asks[0], { key: 'key-1', again: true, account: undefined, who: 'A' })
})

test('a try again goes on only with an attempt of that account, and starts none', async () => {
  const codex = standIn()
  const first = codex.use(undefined, 'codex', 'A')
  codex.answer('failed')
  await first
  // Another account signed in since: its try again is not one, and asks nothing.
  assert.equal(await codex.use(undefined, 'codex', 'B', true), 'otherAccount')
  assert.equal(codex.asks.length, 1)
  // The one it was for goes on with its own.
  const again = codex.use(undefined, 'codex', 'A', true)
  assert.deepEqual(codex.asks[1], { key: 'key-1', again: true, account: undefined, who: 'A' })
  codex.answer('reset')
  assert.equal(await again, 'reset')
  // Answered: a try again now has nothing to go on with.
  assert.equal(await codex.use(undefined, 'codex', 'A', true), 'otherAccount')
  assert.equal(codex.asks.length, 2)
})

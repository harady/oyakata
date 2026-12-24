import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { VendorUsage } from '@oyakata/core'
import { usageAsker, usageRestores, type AskedVendor } from './main/usageSources.ts'

const MINUTE = 60_000

/** An asker over stand-in readers that answer when told to, on a clock set by hand. */
function bench(t: { mock: { method: (object: DateConstructor, name: 'now', value: () => number) => unknown } }) {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const asked: AskedVendor[] = []
  const answers: (() => void)[] = []
  const kept = new Map<AskedVendor, number>()
  let signedOut = false
  const reader = (vendor: AskedVendor, reading: boolean) => ({
    read: () => {
      asked.push(vendor)
      return new Promise<VendorUsage | null>((resolve) => answers.push(() => resolve(reading ? { vendor, state: 'ok', windows: [], readAt: now } : null)))
    },
  })
  const ask = usageAsker(
    { antigravity: { ...reader('antigravity', false), waitsForPress: () => signedOut }, claude: reader('claude', false), codex: reader('codex', true), copilot: reader('copilot', true), grok: reader('grok', true) },
    (vendor) => kept.get(vendor),
    (reading) => kept.set(reading.vendor as AskedVendor, reading.readAt),
  )
  return {
    ask,
    asked,
    answer: async (run: Promise<void> | undefined) => {
      for (const done of answers.splice(0)) done()
      await run
    },
    later: (ms: number) => (now += ms),
    signOut: () => (signedOut = true),
  }
}

const front = () => true

test('each vendor is asked again when its last one is old enough for the reason', async (t) => {
  const b = bench(t)
  await b.answer(b.ask('codex', 'codex', 'onItsOwn', front))
  b.later(9_000)
  assert.equal(b.ask('codex', 'codex', 'onPress', front), undefined)
  b.later(2_000)
  assert.equal(b.ask('codex', 'codex', 'onItsOwn', front), undefined)
  await b.answer(b.ask('codex', 'codex', 'onPress', front))
  b.later(MINUTE)
  await b.answer(b.ask('codex', 'codex', 'afterTurn', front))
  b.later(5 * MINUTE)
  await b.answer(b.ask('codex', 'codex', 'onItsOwn', front))
  assert.equal(b.asked.length, 4)
  assert.equal(b.ask('grok', 'grok', 'afterTurn', front), undefined)
})

test('another window finishing installation checks is not a manual refresh', async (t) => {
  const b = bench(t)
  const restored = usageRestores()
  const read = async (vendor: 'grok' | 'antigravity', command?: string, hidden = false) => {
    const pressed = restored(vendor, hidden, command)
    if (command) await b.answer(b.ask(vendor, command, pressed ? 'onPress' : 'onItsOwn', front))
  }
  b.signOut()
  await read('grok', 'grok')
  await read('antigravity', 'agy')
  b.later(MINUTE)
  await read('grok')
  await read('antigravity')
  await read('grok', 'grok')
  await read('antigravity', 'agy')
  assert.deepEqual(b.asked, ['grok'])
  for (const vendor of ['grok', 'antigravity'] as const) {
    await read(vendor, undefined, true)
    await read(vendor)
    await read(vendor, vendor)
    assert.equal(restored(vendor, false, vendor), false)
  }
  assert.deepEqual(b.asked, ['grok', 'grok', 'antigravity'])
})

test('one reading is under way at a time, and later askers share it', async (t) => {
  const b = bench(t)
  const first = b.ask('grok', 'grok', 'onItsOwn', front)
  assert.equal(b.ask('grok', 'grok', 'onPress', front), first)
  await b.answer(first)
  assert.deepEqual(b.asked, ['grok'])
})

test('Antigravity counts from the last try, only in front, and waits for a press once signed out', async (t) => {
  const b = bench(t)
  assert.equal(b.ask('antigravity', 'agy', 'onPress', () => false), undefined)
  await b.answer(b.ask('antigravity', 'agy', 'onItsOwn', front))
  b.later(14 * MINUTE)
  assert.equal(b.ask('antigravity', 'agy', 'onItsOwn', front), undefined)
  // Another command has had no try yet.
  await b.answer(b.ask('antigravity', 'other', 'onItsOwn', front))
  b.later(20 * MINUTE)
  b.signOut()
  assert.equal(b.ask('antigravity', 'other', 'onItsOwn', front), undefined)
  await b.answer(b.ask('antigravity', 'other', 'onPress', front))
  assert.equal(b.asked.length, 3)
})

test('Claude counts from the last try, only in front, even when a try leaves nothing to keep', async (t) => {
  const b = bench(t)
  assert.equal(b.ask('claude', 'claude', 'onItsOwn', () => false), undefined)
  await b.answer(b.ask('claude', 'claude', 'onItsOwn', front))
  b.later(14 * MINUTE)
  assert.equal(b.ask('claude', 'claude', 'onItsOwn', front), undefined)
  // A press asks again once the last try is five minutes old, a try that kept nothing included.
  assert.ok(b.ask('claude', 'claude', 'onPress', front))
  assert.equal(b.asked.length, 2)
})

test('each account of an agent is asked, timed and kept on its own', async (t) => {
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const asked: (string | undefined)[] = []
  const kept: VendorUsage[] = []
  const reader = { read: async (_command: string, _inFront: () => boolean, account?: string): Promise<VendorUsage | null> => (asked.push(account), { vendor: 'codex', state: 'ok', windows: [], readAt: now }) }
  const ask = usageAsker({ antigravity: reader, claude: reader, codex: reader, copilot: reader, grok: reader }, (_vendor, account) => kept.findLast((r) => r.account === account)?.readAt, (r) => kept.push(r))
  await Promise.all([ask('codex', 'codex', 'onItsOwn', front), ask('codex', 'codex', 'onItsOwn', front, '/work')])
  assert.deepEqual(asked, [undefined, '/work'])
  assert.deepEqual(kept.map((r) => r.account), [undefined, '/work'])
  now += 2 * MINUTE
  // A turn of one account asks for that one only.
  await ask('codex', 'codex', 'afterTurn', front, '/work')
  now += 4 * MINUTE
  assert.equal(ask('codex', 'codex', 'onItsOwn', front, '/work'), undefined)
  await ask('codex', 'codex', 'onItsOwn', front)
  assert.deepEqual(asked, [undefined, '/work', '/work', undefined])
})

// A turn a bot was given that ends with an error counts as a failed wake, and its scheduled task's
// run says so; one stopped by the person, or at a usage limit, counts neither way.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot, ClaudeStreamEvent } from '@oyakata/core'

let runs = 0
type End = Partial<Extract<ClaudeStreamEvent, { kind: 'turn-end' }>>
const NOT_SIGNED_IN: End = { isError: true, error: 'Not logged in · Please run /login' }

async function start(give: () => void = () => {}) {
  const run = ++runs
  const items = (await import(`./main/items.ts?turns=${run}`)) as typeof import('./main/items.ts')
  const wakes = (await import(`./main/botWakes.ts?turns=${run}`)) as typeof import('./main/botWakes.ts')
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-turn-failures-'))
  let bot = { id: 'bot_a', name: 'Scout', vendor: 'claude', homeSessionId: 's_home', limits: { wakesPerDay: 100, usagePercent: 80, workers: 3 } } as unknown as Bot
  const failedRuns: unknown[] = []
  const given = { count: 0, goes: true, online: true }
  items.startItems(dir, () => false)
  wakes.startBotWakes(dir, {
    bots: () => [bot],
    online: () => given.online,
    status: () => (given.count ? 'waiting' : undefined),
    session: (id) => (id === 's_work' ? { title: 'Scout · Work' } : undefined),
    context: () => undefined,
    usage: () => undefined,
    items: items.allItems,
    itemsGiven: items.keptItemsGiven,
    newSessionId: () => 's_work',
    send: async () => (given.goes && given.count++, give(), given.goes),
    delegate: () => {},
    start: async () => (given.count++, give(), { ok: true, sent: true }),
    inUse: () => true,
    setWorkSession: (_, id) => void (bot = { ...bot, workSessionId: id } as Bot),
    pause: () => void (bot = { ...bot, paused: true } as Bot),
    runFailed: (r, why) => void failedRuns.push([r, why]),
    look: async () => false,
    stopLooking: () => {},
    changed: () => {},
  })
  const end = (e: End = {}) => wakes.botTurnEvent('s_work', { kind: 'turn-end', isError: false, interrupted: false, subtype: 'success', ...e })
  /** Something comes in and is given; the turn is not ended yet. */
  const wake = async (at?: number) => {
    const before = given.count
    wakes.tellBot('bot_a', { kind: 'schedule', fromTitle: 'Morning look', text: 'Look.', ...(at ? { run: { taskId: 't1', at } } : {}) })
    await wakes.tick(Date.now() + 10 * 60_000)
    await new Promise((r) => setTimeout(r, 10))
    if (given.goes) assert.equal(given.count, before + 1, 'it was given')
  }
  return { wakes, wake, end, given, failedRuns, bot: () => bot, info: () => wakes.botWakeInfo(bot), stop: () => wakes.stopBotWakes(), dir }
}

test('three turns in a row that fail pause the bot, saying why, and each run is told', async () => {
  const app = await start()
  for (const at of [11, 12]) {
    await app.wake(at)
    app.end(NOT_SIGNED_IN)
  }
  assert.ok(!app.bot().paused, 'two are not enough')
  await app.wake(13)
  app.end(NOT_SIGNED_IN)
  assert.equal(app.bot().paused, true)
  assert.equal(app.info().failed, NOT_SIGNED_IN.error)
  assert.deepEqual(app.failedRuns, [11, 12, 13].map((at) => [{ taskId: 't1', at }, NOT_SIGNED_IN.error]))
  app.stop()
})

test('a turn that fails before it is known to have gone counts, and keeps its reason', async () => {
  const now: { end?: () => void } = {}
  const app = await start(() => now.end?.())
  now.end = () => app.end(NOT_SIGNED_IN)
  for (let i = 0; i < 3; i++) await app.wake()
  assert.equal(app.bot().paused, true)
  assert.equal(app.info().failed, NOT_SIGNED_IN.error)
  app.stop()
})

test('one that went through counts the failed ones from none again', async () => {
  const app = await start()
  for (const e of [NOT_SIGNED_IN, NOT_SIGNED_IN, {}, NOT_SIGNED_IN, NOT_SIGNED_IN]) {
    await app.wake()
    app.end(e)
  }
  assert.ok(!app.bot().paused)
  app.stop()
})

test('without a network it is not woken: what comes in is kept, and given once there is one', async () => {
  const app = await start()
  app.given.online = false
  for (let i = 0; i < 4; i++) {
    app.wakes.tellBot('bot_a', { kind: 'schedule', fromTitle: 'Morning look', text: 'Look.' })
    await app.wakes.tick(Date.now() + 10 * 60_000)
    await new Promise((r) => setTimeout(r, 10))
    // Had it been given, its turn would have failed.
    if (app.given.count) app.end({ isError: true, error: 'API Error: Connection error.' })
  }
  assert.deepEqual([app.given.count, app.bot().paused, app.info().kept, app.info().wakes], [0, undefined, 4, 0])
  app.given.online = true
  await app.wakes.tick(Date.now() + 10 * 60_000)
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual([app.given.count, app.info().kept], [1, 0])
  app.stop()
})

test('one stopped by the person or at a usage limit counts neither way', async () => {
  const app = await start()
  const rejected = () => app.wakes.botTurnEvent('s_work', { kind: 'rate-limit', status: 'rejected', windows: [] })
  await app.wake(1)
  app.end({ interrupted: true })
  await app.wake(2)
  app.end({ isError: true, limited: true })
  await app.wake(3)
  rejected()
  app.end({ isError: true })
  await app.wake(4)
  app.end({ isError: true })
  assert.deepEqual(app.failedRuns, [])
  // The limit said earlier does not hide a sign-in that ran out since.
  for (let i = 0; i < 2; i++) {
    await app.wake()
    app.wakes.botTurnEvent('s_work', { kind: 'sign-in-failed' })
    app.end(NOT_SIGNED_IN)
  }
  assert.ok(!app.bot().paused)
  await app.wake()
  app.end({ interrupted: true })
  await app.wake()
  app.end(NOT_SIGNED_IN)
  assert.equal(app.bot().paused, true, 'nor do they count from none again')
  app.stop()
})

test('a turn the bot was not given, or whose agent stopped, does not count', async () => {
  const app = await start()
  for (let i = 0; i < 4; i++) app.end(NOT_SIGNED_IN)
  await app.wake(1)
  app.wakes.botWakesStatusChanged('s_work', 'exited')
  app.end(NOT_SIGNED_IN)
  // Nor one that did not go after all.
  app.given.goes = false
  await app.wake(2)
  app.end(NOT_SIGNED_IN)
  assert.deepEqual(app.failedRuns, [])
  app.stop()
})

test('in a terminal, its agent’s hooks say how the turn ended', async () => {
  const app = await start()
  await app.wake(1)
  app.wakes.botTurnHook('s_work', { name: 'StopFailure', error: 'rate_limit' })
  // Stopped by the person: no hook says so.
  await app.wake(2)
  await app.wake(3)
  app.wakes.botTurnHook('s_work', { name: 'StopFailure', error: 'authentication_failed' })
  assert.deepEqual(app.failedRuns, [[{ taskId: 't1', at: 3 }, 'authentication_failed']])
  app.stop()
})

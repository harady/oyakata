// A turn a bot was given that ends with an error counts as a failed wake, and its scheduled task's
// run says so; one stopped by the person, or at a usage limit, counts neither way. What a usage limit
// stopped is kept, and given again once it is lifted; stopped twice, the bot is paused.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot, ClaudeStreamEvent, VendorUsage } from '@oyakata/core'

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
  const atLimit: [number, string][] = []
  const texts: string[] = []
  let usage: VendorUsage | undefined
  const given = { count: 0, goes: true, online: true }
  items.startItems(dir, () => false)
  wakes.startBotWakes(dir, {
    bots: () => [bot],
    online: () => given.online,
    status: () => (given.count ? 'waiting' : undefined),
    session: (id) => (id === 's_work' ? { title: 'Scout · Work' } : undefined),
    context: () => undefined,
    usage: () => usage,
    items: items.allItems,
    itemsGiven: items.keptItemsGiven,
    newSessionId: () => 's_work',
    send: async (_, text) => (given.goes && (given.count++, texts.push(text)), give(), given.goes),
    delegate: () => {},
    start: async (_bot, _work, text) => (given.count++, texts.push(text), give(), { ok: true, sent: true }),
    inUse: () => true,
    setWorkSession: (_, id) => void (bot = { ...bot, workSessionId: id } as Bot),
    pause: () => void (bot = { ...bot, paused: true } as Bot),
    runFailed: (r, why) => void failedRuns.push([r, why]),
    runAtLimit: (r, status) => void atLimit.push([r.at, status]),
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
  /** The turn is stopped by the 5-hour limit, which resets then. */
  const limit = (resetsAt: number) => {
    wakes.botTurnEvent('s_work', { kind: 'rate-limit', status: 'rejected', window: 'five_hour', resetsAt, windows: [] })
    end({ isError: true })
  }
  const tick = async (at: number) => {
    await wakes.tick(at)
    await new Promise((r) => setTimeout(r, 10))
  }
  const unpause = () => {
    bot = { ...bot, paused: undefined } as Bot
    wakes.botUnpaused(bot.id)
  }
  return { wakes, wake, end, limit, tick, unpause, texts, runs: atLimit, setUsage: (u: VendorUsage | undefined) => void (usage = u), given, failedRuns, bot: () => bot, info: () => wakes.botWakeInfo(bot), stop: () => wakes.stopBotWakes(), dir }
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
  await app.wake(1)
  app.end({ interrupted: true })
  await app.wake(2)
  app.limit(Date.now() - 60_000)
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
  // Stopped by the person: no hook says so.
  await app.wake(2)
  await app.wake(3)
  app.wakes.botTurnHook('s_work', { name: 'StopFailure', error: 'authentication_failed' })
  assert.deepEqual(app.failedRuns, [[{ taskId: 't1', at: 3 }, 'authentication_failed']])
  await app.wake(4)
  app.wakes.botTurnHook('s_work', { name: 'StopFailure', error: 'rate_limit' })
  assert.deepEqual([app.failedRuns.length, app.runs, app.info().kept, app.info().stop?.kind], [1, [[4, 'limited']], 1, 'usage'])
  app.stop()
})

const HOUR = 60 * 60_000

test('what a usage limit stopped is given again once it is lifted, and its run says so meanwhile', async () => {
  const app = await start()
  const reset = Date.now() + 3 * HOUR
  await app.wake(1)
  app.limit(reset)
  assert.deepEqual([app.info().kept, app.info().stop], [1, { kind: 'usage', percent: 100, label: '', until: reset }])
  assert.deepEqual(app.runs, [[1, 'limited']])
  await app.tick(reset)
  assert.equal(app.given.count, 1, 'not before it is lifted')
  await app.tick(reset + 60_000)
  assert.equal(app.given.count, 2)
  assert.match(app.texts[1]!, /some of it may be done already/)
  assert.match(app.texts[1]!, /\(stopped by the usage limit\):\n   Look\./)
  assert.doesNotMatch(app.texts[0]!, /usage limit/)
  app.end()
  assert.deepEqual([app.runs.at(-1), app.info().kept, app.info().stop], [[1, 'completed'], 0, null])
  await app.tick(reset + HOUR)
  assert.equal(app.given.count, 2, 'and once only')
  app.stop()
})

test('one stopped before it is known to have gone is kept once', async () => {
  const now: { end?: () => void } = {}
  const app = await start(() => now.end?.())
  now.end = () => app.limit(Date.now() + HOUR)
  await app.wake(1)
  assert.deepEqual([app.info().kept, app.info().stop?.kind], [1, 'usage'])
  app.stop()
})

test('one that did not go after all is kept once, and waits no longer than it did', async () => {
  const app = await start(() => app.limit(Date.now() + HOUR))
  app.given.goes = false
  await app.wake(1)
  // Its first wake starts the work conversation, which goes; from then on it is typed in.
  const kept = app.info().kept
  await app.tick(Date.now() + 2 * HOUR)
  assert.deepEqual([kept, app.info().kept, app.given.count], [1, 1, 1])
  app.stop()
})

test('a turn of the person’s in the work conversation goes on as any chat’s does, not as the bot’s', async () => {
  const app = await start()
  // Nothing of the bot's was stopped.
  app.limit(Date.now() + HOUR)
  assert.deepEqual([app.info().goesOnAtLimit, app.info().kept, app.info().stop], [undefined, 0, null])
  await app.wake(1)
  assert.equal(app.info().goesOnAtLimit, true, 'from when it is given')
  app.end()
  assert.equal(app.info().goesOnAtLimit, undefined)
  await app.wake(2)
  app.limit(Date.now() + HOUR)
  assert.deepEqual([app.info().goesOnAtLimit, app.info().kept], [true, 1])
  // Theirs, stopped after it: what the bot was given is still kept for it.
  app.limit(Date.now() + HOUR)
  assert.deepEqual([app.info().goesOnAtLimit, app.info().kept, app.info().stop?.kind], [undefined, 1, 'usage'])
  assert.equal(JSON.parse(readFileSync(join(app.dir, 'bot-wakes.json'), 'utf8')).bots.bot_a.limitTheirs, true)
  await app.tick(Date.now() + 2 * HOUR)
  assert.equal(app.info().goesOnAtLimit, true, 'given again, it is the bot’s once more')
  app.limit(Date.now() + 3 * HOUR)
  assert.equal(app.info().goesOnAtLimit, true)
  app.stop()
})

test('the same work stopped twice pauses the bot and is still kept; let go on, it is given again', async () => {
  const app = await start()
  await app.wake(1)
  app.limit(Date.now() + HOUR)
  await app.tick(Date.now() + 2 * HOUR)
  app.limit(Date.now() + HOUR)
  assert.deepEqual([app.bot().paused, app.info().failedAtLimit, app.info().kept, app.given.count], [true, true, 1, 2])
  await app.tick(Date.now() + 3 * HOUR)
  assert.equal(app.given.count, 2)
  app.unpause()
  assert.equal(app.info().failedAtLimit, undefined)
  await app.tick(Date.now() + 3 * HOUR)
  assert.equal(app.given.count, 3)
  app.limit(Date.now() + HOUR)
  assert.ok(!app.bot().paused, 'counted from none')
  app.stop()
})

test('with room again before the reset it is given early; refused then, it waits for the reset and does not count', async () => {
  const app = await start()
  const reset = Date.now() + 3 * HOUR
  await app.wake(1)
  app.limit(reset)
  await new Promise((r) => setTimeout(r, 5))
  app.setUsage({ vendor: 'claude', state: 'ok', readAt: Date.now(), windows: [{ label: '5h', usedPercent: 3, resetsAt: reset }] } as unknown as VendorUsage)
  await app.tick(Date.now() + HOUR)
  assert.equal(app.given.count, 2)
  app.limit(reset)
  await app.tick(Date.now() + HOUR)
  assert.deepEqual([app.given.count, app.bot().paused, app.info().stop?.kind], [2, undefined, 'usage'])
  app.setUsage(undefined)
  await app.tick(reset + 60_000)
  assert.equal(app.given.count, 3)
  app.stop()
})

test('days of the same task held by the limit are given once, as the newest run', async () => {
  const app = await start()
  await app.wake(1)
  app.limit(Date.now() + 72 * HOUR)
  for (const at of [2, 3]) app.wakes.tellBot('bot_a', { kind: 'schedule', fromTitle: 'Morning look', text: 'Look.', run: { taskId: 't1', at } })
  app.wakes.tellBot('bot_a', { kind: 'mail', from: 's_x', text: 'The build is green.' })
  await app.tick(Date.now() + HOUR)
  assert.equal(app.info().kept, 2)
  assert.deepEqual(app.runs, [[1, 'limited'], [1, 'skipped-limit'], [2, 'skipped-limit']])
  await app.tick(Date.now() + 73 * HOUR)
  assert.equal(app.texts[1]!.match(/Look\./g)?.length, 1)
  assert.match(app.texts[1]!, /some of it may be done already/)
  app.end()
  assert.deepEqual(app.runs.at(-1), [3, 'completed'])
  app.stop()
})

test('what is kept for a limit is still there after the app starts again', async () => {
  const app = await start()
  const reset = Date.now() + HOUR
  await app.wake(1)
  app.limit(reset)
  const saved = JSON.parse(readFileSync(join(app.dir, 'bot-wakes.json'), 'utf8')).bots.bot_a
  assert.deepEqual([saved.limit.resetsAt, saved.limit.window, saved.inbox[0].limited, saved.inbox[0].run.at], [reset, 'five_hour', 1, 1])
  app.stop()
})

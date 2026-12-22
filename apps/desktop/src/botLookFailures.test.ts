// A bot whose looks keep failing stops looking around, and says so once in Your turn; its other wakes go on.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '@oyakata/core'

const hour = 3_600_000
let runs = 0

async function start(look: (n: number) => boolean | string | null) {
  const run = ++runs
  const items = (await import(`./main/items.ts?look=${run}`)) as typeof import('./main/items.ts')
  const wakes = (await import(`./main/botWakes.ts?look=${run}`)) as typeof import('./main/botWakes.ts')
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-look-failures-'))
  const everyHour = Array.from({ length: 24 }, (_, h) => h)
  let bot = { id: 'bot_a', name: 'Scout', vendor: 'claude', homeSessionId: 's_home', limits: { wakesPerDay: 100, usagePercent: 80, workers: 3 }, lookAround: { hours: everyHour, weekdaysOnly: false, focus: '' } } as unknown as Bot
  let looks = 0
  items.startItems(dir, () => false)
  wakes.startBotWakes(dir, {
    bots: () => [bot],
    status: () => undefined,
    session: () => undefined,
    context: () => undefined,
    usage: () => undefined,
    items: items.allItems,
    itemsGiven: items.keptItemsGiven,
    newSessionId: () => 's_work',
    send: async () => true,
    delegate: () => {},
    start: async () => ({ ok: true, sent: true }),
    inUse: () => false,
    setWorkSession: () => {},
    pause: () => {},
    look: async () => look(++looks),
    stopLooking: () => {
      const { lookAround: _off, ...rest } = bot
      bot = rest as Bot
    },
    changed: () => {},
  })
  const base = Math.floor(Date.now() / hour) * hour + 30 * 60_000
  /** The tick of the n-th hour from now, with what the look it starts does settled. */
  const tickHour = async (n: number) => {
    await wakes.tick(base + n * hour)
    await new Promise((r) => setTimeout(r, 10))
  }
  return { wakes, tickHour, bot: () => bot, looksMade: () => looks, end: () => wakes.stopBotWakes(), turnOn: () => {
    bot = { ...bot, lookAround: { hours: everyHour, weekdaysOnly: false, focus: '' } } as Bot
    wakes.lookAroundTurnedOn(bot.id)
  } }
}

test('ten looks that fail in a row stop it looking around, and Your turn says why', async () => {
  const app = await start(() => 'Its agent could not be started.')
  for (let n = 0; n < 9; n++) await app.tickHour(n)
  assert.equal(app.looksMade(), 9)
  assert.ok(app.bot().lookAround, 'nine failures are not enough')
  assert.equal(app.wakes.botWakeInfo(app.bot()).lookFailed, undefined)
  await app.tickHour(9)
  assert.equal(app.looksMade(), 10)
  assert.equal(app.bot().lookAround, undefined, 'it stopped looking around')
  const info = app.wakes.botWakeInfo(app.bot())
  assert.equal(info.lookFailed, 'Its agent could not be started.')
  assert.equal(typeof info.lookFailedAt, 'number')
  assert.deepEqual(info.lookWas, { hours: Array.from({ length: 24 }, (_, h) => h), weekdaysOnly: false, focus: '' }, 'what it looked at is kept, for its settings')
  assert.equal(info.stop, null, 'it is not stopped: its other wakes go on')
  // Kept paused in Your turn it leaves, once.
  app.wakes.lookFailureSeen(app.bot().id, info.lookFailedAt! + 1)
  assert.equal(app.wakes.botWakeInfo(app.bot()).lookFailedSeen, undefined, 'only the stop it showed')
  app.wakes.lookFailureSeen(app.bot().id, info.lookFailedAt!)
  assert.equal(app.wakes.botWakeInfo(app.bot()).lookFailedSeen, true)
  app.end()
})

test('a look that went through counts the failed ones from none again', async () => {
  const app = await start((n) => (n === 6 ? true : 'Its agent could not be started.'))
  for (let n = 0; n < 15; n++) await app.tickHour(n)
  assert.ok(app.bot().lookAround, 'fifteen looks, but never ten failed in a row')
  assert.equal(app.wakes.botWakeInfo(app.bot()).lookFailed, undefined)
  app.end()
})

test('turned on again, it counts from none, and Your turn forgets the stop', async () => {
  const app = await start(() => 'Its agent could not be started.')
  for (let n = 0; n < 10; n++) await app.tickHour(n)
  assert.ok(app.wakes.botWakeInfo(app.bot()).lookFailed)
  app.turnOn()
  assert.equal(app.wakes.botWakeInfo(app.bot()).lookFailed, undefined)
  for (let n = 10; n < 19; n++) await app.tickHour(n)
  assert.ok(app.bot().lookAround, 'nine more failures: not yet')
  app.end()
})

test('a look cut short (the app going) is neither a failure nor a success', async () => {
  // Nine failed, one cut short, then one more failed: ten failed in a row, none lost, none forgiven.
  const app = await start((n) => (n === 5 ? null : 'Its agent could not be started.'))
  for (let n = 0; n < 10; n++) await app.tickHour(n)
  assert.ok(app.bot().lookAround, 'nine failed and one cut short: not yet')
  await app.tickHour(10)
  assert.equal(app.bot().lookAround, undefined, 'the tenth failed one stops it')
  app.end()
})

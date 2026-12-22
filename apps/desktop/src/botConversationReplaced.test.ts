// A bot's work conversation is replaced on a new day, but not while something it started goes on in
// the background, a message is on its way into it or it is shown: the last one is stopped then, and
// that would end with it. Come to be so while the new one is made ready, the last one stays the bot's.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot, SessionStatus } from '@oyakata/core'
import { botTakes, botWakeInfo, startBotWakes, stopBotWakes, tick, toldFor, type BotWakeParts } from './main/botWakes.ts'

const HOUR = 3_600_000

test('on a new day a new work conversation is started, once the last is not in use', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-replaced-'))
  writeFileSync(join(dir, 'bot-wakes.json'), JSON.stringify({ version: 1, bots: { bot_a: { inbox: [], wakes: [], failures: 0, workStartedAt: Date.now() - 24 * HOUR } } }))
  const bot = { id: 'bot_a', name: 'Scout', vendor: 'claude', homeSessionId: 's_home', workSessionId: 's_work', limits: { wakesPerDay: 30, usagePercent: 80, workers: 3 } } as unknown as Bot
  let status: SessionStatus = 'background'
  let inUse = false
  let started: Awaited<ReturnType<BotWakeParts['start']>> = { ok: true, sent: true }
  let paused = false
  let went: string[] = []
  startBotWakes(dir, {
    bots: () => [bot],
    status: () => status,
    session: (id) => (id === 's_work' ? { title: 'Scout · Work' } : undefined),
    context: () => undefined,
    usage: () => undefined,
    items: () => [],
    itemsGiven: () => {},
    newSessionId: () => 's_next',
    send: async (id) => {
      went.push(`into ${id}`)
      return true
    },
    delegate: () => {},
    start: async (_bot, work) => {
      went.push(`started ${work.sessionId} for ${work.previous}`)
      // What the last one asks to be told of meanwhile is the bot's, as before and after.
      assert.deepEqual(['s_work', 's_next', 's_home', 's_x'].map(toldFor), ['bot_a', 'bot_a', 'bot_a', 's_x'])
      return started
    },
    inUse: () => inUse,
    setWorkSession: (_id, sessionId) => {
      ;(bot as { workSessionId?: string }).workSessionId = sessionId
    },
    pause: () => {
      paused = true
    },
    look: async () => false,
    stopLooking: () => {},
    changed: () => {},
  } as BotWakeParts)
  const look = async () => {
    went = []
    await tick(Date.now() + HOUR)
    await new Promise((r) => setTimeout(r, 20))
  }
  const giveOne = async () => {
    botTakes('s_home', { kind: 'mail', from: 's_x', fromTitle: 'X', text: 'Hello' })
    await look()
  }
  await giveOne()
  assert.deepEqual(went, ['into s_work'], 'its work in the background goes on')
  status = 'waiting'
  inUse = true
  await giveOne()
  assert.deepEqual(went, ['into s_work'], 'shown, or a message on its way into it')
  // In use by the time the new one was ready: the last stays the bot's, the wake is kept, and none failed.
  inUse = false
  started = { ok: false, error: 'In use', inUse: true }
  await giveOne()
  for (let i = 0; i < 4; i++) await look()
  assert.deepEqual(went, ['started s_next for s_work'])
  assert.equal(bot.workSessionId, 's_work')
  assert.equal(toldFor('s_work'), 'bot_a')
  assert.equal(toldFor('s_next'), 's_next')
  assert.equal(botWakeInfo(bot).kept, 1)
  assert.equal(paused, false)
  // Not started in time, nothing made: the last stays the bot's too, though that one failed.
  started = { ok: false, error: 'The window did not start it in time' }
  await look()
  assert.equal(bot.workSessionId, 's_work')
  assert.equal(botWakeInfo(bot).kept, 1)
  started = { ok: true, sent: true }
  await look()
  assert.deepEqual(went, ['started s_next for s_work'])
  assert.equal(bot.workSessionId, 's_next')
  assert.equal(botWakeInfo(bot).kept, 0)
  stopBotWakes()
  rmSync(dir, { recursive: true, force: true })
})

// A bot's work conversation is replaced on a new day, but not while something it started goes on in
// the background: the last one is stopped then, and that would end with it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot, SessionStatus } from '@oyakata/core'
import { botTakes, startBotWakes, stopBotWakes, tick, type BotWakeParts } from './main/botWakes.ts'

const HOUR = 3_600_000

test('on a new day a new work conversation is started, once nothing of the last goes on in the background', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-replaced-'))
  writeFileSync(join(dir, 'bot-wakes.json'), JSON.stringify({ version: 1, bots: { bot_a: { inbox: [], wakes: [], failures: 0, workStartedAt: Date.now() - 24 * HOUR } } }))
  const bot = { id: 'bot_a', name: 'Scout', vendor: 'claude', homeSessionId: 's_home', workSessionId: 's_work', limits: { wakesPerDay: 30, usagePercent: 80, workers: 3 } } as unknown as Bot
  let status: SessionStatus = 'background'
  const went: string[] = []
  startBotWakes(dir, {
    bots: () => [bot],
    status: () => status,
    session: () => ({ title: 'Scout · Work' }),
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
      return { ok: true, sent: true }
    },
    setWorkSession: () => {},
    pause: () => {},
    look: async () => false,
    changed: () => {},
  } as BotWakeParts)
  const giveOne = async () => {
    botTakes('s_home', { kind: 'mail', from: 's_x', fromTitle: 'X', text: 'Hello' })
    await tick(Date.now() + HOUR)
    await new Promise((r) => setTimeout(r, 20))
  }
  await giveOne()
  assert.deepEqual(went, ['into s_work'])
  status = 'waiting'
  await giveOne()
  assert.deepEqual(went, ['into s_work', 'started s_next for s_work'])
  stopBotWakes()
  rmSync(dir, { recursive: true, force: true })
})

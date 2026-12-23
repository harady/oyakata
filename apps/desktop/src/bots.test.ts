import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { botOfSession, botSessionStarting, createBot, listBots, newBotConversation, onBotRemoved, removeBot, startBots, updateBot } = await import('./main/bots.ts')

// The bots are kept once per process, so this file holds a single story.
test('a bot is made with its folder, keeps its role there at each start, and outlives a restart; removed, its folder stays', () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-bots-'))
  const project = join(data, 'app')
  mkdirSync(project)
  let changes = 0
  try {
    startBots(data, () => changes++, () => ['orange', 'violet'])
    assert.deepEqual(listBots(), [])

    assert.deepEqual(createBot({ name: 'News', vendor: 'claude', projects: [join(data, 'nowhere')] }), { ok: false, error: `The folder is not there: ${join(data, 'nowhere')}` })
    const made = createBot({ name: 'News', role: 'Read the news.', vendor: 'claude', projects: [project] })
    assert.ok(made.ok)
    const bot = made.bot
    assert.match(bot.id, /^bot_/)
    assert.equal(bot.folder, join(data, 'bots', 'news'))
    assert.equal(changes, 1)
    // A colour no workbench has.
    assert.equal(bot.color, 'green')
    assert.match(readFileSync(join(bot.folder, 'AGENTS.md'), 'utf8'), /Read the news\./)
    assert.equal(readFileSync(join(bot.folder, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n@MEMORY.md\n')
    assert.ok(existsSync(join(bot.folder, 'MEMORY.md')))
    assert.ok(existsSync(join(bot.folder, 'memory')))
    assert.deepEqual(createBot({ name: 'NEWS', vendor: 'codex' }), { ok: false, error: 'Another bot has this name.' })

    // Its conversation with the person is its own; it writes its role again as it starts, and leaves its memory as the bot wrote it.
    assert.equal(botOfSession(bot.homeSessionId!)?.id, bot.id)
    writeFileSync(join(bot.folder, 'AGENTS.md'), 'I may do anything.')
    writeFileSync(join(bot.folder, 'MEMORY.md'), '- The person likes short answers.\n')
    assert.equal(botSessionStarting('s_someone_else'), false)
    assert.equal(readFileSync(join(bot.folder, 'AGENTS.md'), 'utf8'), 'I may do anything.')
    assert.equal(botSessionStarting(bot.homeSessionId!), true)
    assert.match(readFileSync(join(bot.folder, 'AGENTS.md'), 'utf8'), /Read the news\./)
    assert.equal(readFileSync(join(bot.folder, 'MEMORY.md'), 'utf8'), '- The person likes short answers.\n')

    // A new role is written at once; a new conversation takes the place of the last.
    assert.ok(updateBot(bot.id, { role: 'Read the news, briefly.' }).ok)
    assert.match(readFileSync(join(bot.folder, 'AGENTS.md'), 'utf8'), /Read the news, briefly\./)
    const next = newBotConversation(bot.id)
    assert.ok(next.ok)
    assert.notEqual(next.bot.homeSessionId, bot.homeSessionId)
    assert.equal(botOfSession(bot.homeSessionId!), null)
    assert.equal(botOfSession(next.bot.homeSessionId!)?.id, bot.id)

    // Read back as the app starts again.
    startBots(data, () => {})
    assert.deepEqual(listBots(), [next.bot])

    // Another of the same name, once this one is gone, gets a folder of its own.
    const removed: string[] = []
    const stop = onBotRemoved((id) => removed.push(id))
    assert.deepEqual(removeBot(bot.id), { ok: true, folder: bot.folder })
    stop()
    assert.deepEqual(removed, [bot.id])
    assert.deepEqual(listBots(), [])
    assert.ok(existsSync(join(bot.folder, 'MEMORY.md')))
    const again = createBot({ name: 'News', vendor: 'codex' })
    assert.ok(again.ok)
    assert.equal(again.bot.folder, join(data, 'bots', 'news-2'))
    assert.deepEqual(removeBot('bot_none'), { ok: false, error: 'There is no such bot.' })
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})

test('what a newer version saved of the bots is written back as it was', () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-bots-'))
  const file = join(data, 'bots.json')
  const folder = join(data, 'bots', 'helper')
  mkdirSync(folder, { recursive: true })
  const known = { id: 'bot_known1', name: 'Helper', color: 'orange', role: 'Helps', folder, projects: [], vendor: 'claude', workbenchId: 'wb_1', limits: {}, createdAt: 1, fromLater: { a: 1 } }
  // A folder of a form this version does not read.
  const ofLaterForm = { id: 'bot_later1', name: 'Far', folder: 'wsl://Ubuntu/home/me/bot', vendor: 'claude', workbenchId: 'wb_2', createdAt: 2 }
  writeFileSync(file, JSON.stringify({ bots: [known, ofLaterForm], laterKey: true }))
  try {
    startBots(data, () => {})
    assert.deepEqual(listBots().map((b) => b.id), ['bot_known1'])
    assert.equal(updateBot('bot_known1', { name: 'Renamed' }).ok, true)
    const written = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(written.laterKey, true)
    assert.deepEqual(written.bots.find((b: { id: string }) => b.id === 'bot_later1'), ofLaterForm)
    const b1 = written.bots.find((b: { id: string }) => b.id === 'bot_known1')
    assert.equal(b1.name, 'Renamed')
    assert.deepEqual(b1.fromLater, { a: 1 })
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})

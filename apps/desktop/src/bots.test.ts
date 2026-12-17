import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botOfSession, botSessionStarting, createBot, isBotFolder, listBots, newBotConversation, onBotRemoved, removeBot, startBots, updateBot } from './main/bots.ts'

// The bots are kept once per process, so this file holds a single story.
test('a bot is made with its folder, keeps its role there at each start, and outlives a restart; removed, its folder stays', () => {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-bots-'))
  const project = join(data, 'app')
  mkdirSync(project)
  let changes = 0
  try {
    startBots(data, () => changes++)
    assert.deepEqual(listBots(), [])

    assert.deepEqual(createBot({ name: 'News', vendor: 'claude', projects: [join(data, 'nowhere')] }), { ok: false, error: `The folder is not there: ${join(data, 'nowhere')}` })
    const made = createBot({ name: 'News', role: 'Read the news.', vendor: 'claude', projects: [project] })
    assert.ok(made.ok)
    const bot = made.bot
    assert.match(bot.id, /^bot_/)
    assert.equal(bot.folder, join(data, 'bots', 'news'))
    assert.equal(changes, 1)
    assert.match(readFileSync(join(bot.folder, 'AGENTS.md'), 'utf8'), /Read the news\./)
    assert.equal(readFileSync(join(bot.folder, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n@MEMORY.md\n')
    assert.ok(existsSync(join(bot.folder, 'MEMORY.md')))
    assert.ok(existsSync(join(bot.folder, 'memory')))
    assert.ok(isBotFolder(bot.folder))
    assert.ok(isBotFolder(`${bot.folder}/`))
    assert.equal(isBotFolder(project), false)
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
    assert.equal(isBotFolder(bot.folder), false)
    const again = createBot({ name: 'News', vendor: 'codex' })
    assert.ok(again.ok)
    assert.equal(again.bot.folder, join(data, 'bots', 'news-2'))
    assert.deepEqual(removeBot('bot_none'), { ok: false, error: 'There is no such bot.' })
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})

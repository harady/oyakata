import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { botFolderNow, withBotFoldersNow } = await import('./main/botFolders.ts')
const { botSessionStarting, listBots, startBots, updateBot } = await import('./main/bots.ts')

const base = mkdtempSync(join(tmpdir(), 'oyakata-bot-folders-'))
after(() => rmSync(base, { recursive: true, force: true }))

const data = join(base, 'new', 'data')
const root = join(data, 'bots')
const here = join(root, 'helper')
/** Where the data folder was on the computer it came from. */
const before = join(base, 'old', 'data', 'bots', 'helper')
mkdirSync(join(here, 'memory'), { recursive: true })
writeFileSync(join(here, 'MEMORY.md'), '- The person likes short answers.\n')

test('a bot’s folder that is not there is the one of its name that came with the data', () => {
  assert.equal(botFolderNow(before, root), here)
  assert.equal(botFolderNow('C:\\Users\\old\\AppData\\Roaming\\Oyakata\\bots\\helper', root), here)
  assert.equal(botFolderNow('/Users/old/Library/Application Support/Oyakata/bots/helper', root), here)
})

test('it is left as kept while it is there, and when none came with the data', () => {
  const there = join(base, 'other', 'bots', 'helper')
  mkdirSync(there, { recursive: true })
  assert.equal(botFolderNow(there, root), there)
  assert.equal(botFolderNow(here, root), here)
  const none = join(base, 'old', 'data', 'bots', 'news')
  assert.equal(botFolderNow(none, root), none)
  const notABots = join(base, 'old', 'work', 'helper')
  assert.equal(botFolderNow(notABots, root), notABots)
  const up = `${join(base, 'old', 'bots')}/..`
  assert.equal(botFolderNow(up, root), up)
})

const record = { id: 'bot_known1', name: 'Helper', color: 'orange', role: 'Helps', folder: before, projects: [], vendor: 'claude', workbenchId: 'wb_1', homeSessionId: 's_home', limits: {}, createdAt: 1 }

test('its conversations are in that folder too, those put away with them; others stay where they are', () => {
  const elsewhere = join(base, 'old', 'work')
  const state = { version: 2, sessions: [{ id: 's_home', cwd: before }, { id: 's_earlier', cwd: before, archived: true }, { id: 's_other', cwd: elsewhere }, null] }
  assert.equal(withBotFoldersNow(state, data), state, 'no bots kept')
  writeFileSync(join(data, 'bots.json'), JSON.stringify({ bots: [record] }))
  assert.deepEqual(withBotFoldersNow(state, data), { version: 2, sessions: [{ id: 's_home', cwd: here }, { id: 's_earlier', cwd: here, archived: true }, { id: 's_other', cwd: elsewhere }, null] })
  // The record was saved with its folder as it is now, the state not yet.
  writeFileSync(join(data, 'bots.json'), JSON.stringify({ bots: [{ ...record, folder: here }] }))
  assert.deepEqual((withBotFoldersNow(state, data) as typeof state).sessions[0], { id: 's_home', cwd: here })
  const right = { sessions: [{ id: 's_home', cwd: here }] }
  assert.equal(withBotFoldersNow(right, data), right)
  assert.equal(withBotFoldersNow(null, data), null)
})

test('a bot goes on with its memory, and nothing is made where its folder was', () => {
  writeFileSync(join(data, 'bots.json'), JSON.stringify({ bots: [record] }))
  startBots(data, () => {})
  assert.equal(listBots()[0]?.folder, here)
  assert.equal(botSessionStarting('s_home'), true)
  assert.match(readFileSync(join(here, 'AGENTS.md'), 'utf8'), /Helps/)
  assert.equal(readFileSync(join(here, 'MEMORY.md'), 'utf8'), '- The person likes short answers.\n')
  assert.equal(existsSync(join(base, 'old')), false)
  assert.ok(updateBot('bot_known1', { role: 'Helps more' }).ok)
  assert.equal(JSON.parse(readFileSync(join(data, 'bots.json'), 'utf8')).bots[0].folder, here)
})

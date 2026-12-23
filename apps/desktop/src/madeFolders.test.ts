// The folder made for a session with no project is not asked about, and no other folder is taken for it. In a temporary folder.

import { strict as assert } from 'node:assert'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { createBot, startBots, botSessionStarting } = await import('./main/bots.ts')
const { makeFolder, startMadeFolders, startedInMadeFolder, startsInMadeFolder } = await import('./main/madeFolders.ts')
const { folderTrusted, repositoryTrusted } = await import('./main/folderTrust.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-made-')))
after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const list = join(base, 'folders-made.json')
const root = join(base, 'Oyakata', 'scratch')
const env = { CLAUDE_CONFIG_DIR: join(base, 'claude'), CODEX_HOME: join(base, 'codex') }
const trusted = (folder: string) => folderTrusted({ commands: {} }, 'claude', folder, env)
beforeEach(() => {
  delete process.env.OYAKATA_TRUST_ALL_FOLDERS
  startMadeFolders(list)
})

test('the empty folder the app made starts without a question, and stays so with what is made in it', async () => {
  const folder = await makeFolder(root)
  assert.equal(await trusted(folder), false, 'not before an agent is started in it')
  assert.equal(startsInMadeFolder(folder), true)
  writeFileSync(join(folder, 'made-by-the-agent.txt'), 'x')
  assert.equal(startsInMadeFolder(folder), true)
  assert.equal(await trusted(folder), true)
  assert.equal(await repositoryTrusted(folder), true)
  // Also when the app is started again.
  startMadeFolders(list)
  assert.equal(startedInMadeFolder(folder), true)
})

test('only that folder: not those around it, beside it or in it', async () => {
  const folder = await makeFolder(root)
  assert.equal(startsInMadeFolder(folder), true)
  const inside = join(folder, 'cloned')
  const beside = join(root, '2026-01-01-0a0b0c0d')
  for (const other of [inside, beside]) mkdirSync(other)
  for (const other of [inside, beside, root, dirname(root)]) {
    assert.equal(startsInMadeFolder(other), false, other)
    assert.equal(await trusted(other), false, other)
    assert.equal(await repositoryTrusted(other), false, other)
  }
})

test('one with files put in it before the first start is asked about', async () => {
  const folder = await makeFolder(root)
  writeFileSync(join(folder, 'put-here.txt'), 'x')
  assert.equal(startsInMadeFolder(folder), false)
  assert.equal(await trusted(folder), false)
})

test('one deleted and made again, or another put in its place, is asked about', async () => {
  const folder = await makeFolder(root)
  assert.equal(startsInMadeFolder(folder), true)
  assert.equal(await repositoryTrusted(folder), true)
  rmSync(folder, { recursive: true })
  assert.equal(startsInMadeFolder(folder), false, 'none is there')
  mkdirSync(folder)
  assert.equal(startsInMadeFolder(folder), false, 'made again, empty')
  assert.equal(await trusted(folder), false)
  assert.equal(await repositoryTrusted(folder), false)

  const moved = await makeFolder(root)
  assert.equal(startsInMadeFolder(moved), true)
  const elsewhere = join(base, 'moved')
  renameSync(moved, elsewhere)
  assert.equal(await trusted(elsewhere), false, 'moved')
  cpSync(elsewhere, moved, { recursive: true })
  assert.equal(await trusted(moved), false, 'a copy in its place')
  rmSync(moved, { recursive: true })
  symlinkSync(elsewhere, moved, 'junction')
  assert.equal(await trusted(moved), false, 'a link in its place')
})

test('one inside a repository is asked about', async () => {
  const repository = join(base, 'home')
  mkdirSync(join(repository, '.git'), { recursive: true })
  assert.equal(startsInMadeFolder(await makeFolder(join(repository, 'Oyakata', 'scratch'))), false)
})

test('a bot’s folder, with only what the app wrote in it, starts without a question', async () => {
  startBots(base, () => {})
  const make = (name: string) => {
    const made = createBot({ name, vendor: 'claude' })
    assert.ok(made.ok)
    return made.bot
  }
  const { folder, homeSessionId } = make('News')
  assert.equal(await trusted(folder), false, 'not before it is started')
  // As a conversation of it starts, the app writes its files again.
  assert.equal(botSessionStarting(homeSessionId!), true)
  assert.equal(startsInMadeFolder(folder), true)
  writeFileSync(join(folder, 'memory', 'topics.md'), 'x')
  startMadeFolders(list)
  assert.equal(startsInMadeFolder(folder), true, 'and later, with what the bot kept')
  assert.equal(startsInMadeFolder(join(folder, 'memory')), false, 'only that folder')
  assert.equal(startsInMadeFolder(dirname(folder)), false)

  // Something of another's in it before its first start.
  const settings = make('Settings').folder
  mkdirSync(join(settings, '.claude'))
  assert.equal(startsInMadeFolder(settings), false)
  const memory = make('Memory').folder
  writeFileSync(join(memory, 'memory', 'put-here.md'), 'x')
  assert.equal(startsInMadeFolder(memory), false)
  const linked = make('Linked').folder
  rmSync(join(linked, 'memory'), { recursive: true })
  symlinkSync(join(folder, 'memory'), join(linked, 'memory'), 'junction')
  assert.equal(startsInMadeFolder(linked), false)

  // Another folder in its place, with the same files; and one of a bot made before the app kept these.
  const replaced = make('Replaced').folder
  cpSync(replaced, join(base, 'copy'), { recursive: true })
  rmSync(replaced, { recursive: true })
  cpSync(join(base, 'copy'), replaced, { recursive: true })
  assert.equal(startsInMadeFolder(replaced), false)
  const earlier = make('Earlier').folder
  writeFileSync(list, '[]')
  startMadeFolders(list)
  assert.equal(startsInMadeFolder(earlier), false)
})

test('only the app’s own list is written', async () => {
  const folder = await makeFolder(root)
  assert.equal(startsInMadeFolder(folder), true)
  assert.ok(readFileSync(list, 'utf8').includes('"started": true'))
  assert.equal(existsSync(env.CLAUDE_CONFIG_DIR), false)
  assert.equal(existsSync(env.CODEX_HOME), false)
  // Folders that went are taken off it.
  rmSync(folder, { recursive: true })
  await makeFolder(root)
  startMadeFolders(list)
  assert.equal(readFileSync(list, 'utf8').includes(JSON.stringify(folder).slice(1, -1)), false)
})

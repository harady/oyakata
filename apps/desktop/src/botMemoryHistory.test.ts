import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { startBots, createBot } = await import('./main/bots.ts')
const { keepHistory, hasBotMemoryHistory, botMemoryHistory, restoreBotMemory } = await import('./main/botMemoryHistory.ts')

function setup(t: TestContext) {
  const data = mkdtempSync(join(tmpdir(), 'oyakata-memory-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  startBots(data, () => {})
  const made = createBot({ name: 'Notes', vendor: 'claude', role: 'Keep notes.', projects: [data] })
  assert.ok(made.ok)
  const { id, folder } = made.bot
  const memory = join(folder, 'MEMORY.md')
  const dir = join(folder, 'memory', '.history')
  writeFileSync(memory, 'today')
  return { data, id, folder, memory, dir }
}

test('history is newest first, bounded and reversible even with a clock set back', async (t) => {
  const { id, folder, memory, dir } = setup(t)
  assert.equal(await hasBotMemoryHistory(id), false)
  assert.deepEqual(await botMemoryHistory(id), { current: 'today', versions: [] })
  const at = Date.UTC(2099, 0, 1)
  for (let i = 0; i < 12; i++) assert.ok(await keepHistory(folder, String(i), at))
  writeFileSync(join(dir, 'notes.md'), 'private')
  assert.equal(await hasBotMemoryHistory(id), true)
  const h = await botMemoryHistory(id)
  assert.ok(h)
  assert.deepEqual(h.versions.map((v) => v.text), ['11', '10', '9', '8', '7', '6', '5', '4', '3', '2'])
  const old = h.versions[9]!
  assert.ok(await restoreBotMemory(id, old.at, old.text, h.current))
  assert.equal(readFileSync(memory, 'utf8'), '2')
  const saved = await botMemoryHistory(id)
  assert.ok(saved)
  assert.equal(saved.versions.length, 10)
  const latest = saved.versions[0]!
  assert.equal(latest.text, 'today')
  assert.ok(await restoreBotMemory(id, latest.at, latest.text, saved.current))
  assert.equal(readFileSync(memory, 'utf8'), 'today')
  assert.equal(readFileSync(join(dir, 'notes.md'), 'utf8'), 'private')
})

test('a running bot or a second window changing the memory invalidates the preview', async (t) => {
  const { id, folder, memory } = setup(t)
  const at = Date.now()
  assert.ok(await keepHistory(folder, 'before', at))
  assert.equal(await restoreBotMemory(id, at, 'changed preview', 'today'), false)
  assert.equal(await restoreBotMemory('unknown', at, 'before', 'today'), false)
  writeFileSync(memory, 'today plus a new note')
  assert.equal(await restoreBotMemory(id, at, 'before', 'today'), false)
  assert.equal(readFileSync(memory, 'utf8'), 'today plus a new note')
  assert.equal((await botMemoryHistory(id))?.versions.length, 1)
})

test('a bot brought from another computer restores in the folder that came with it', async (t) => {
  const { data, id, folder, memory } = setup(t)
  const at = Date.now()
  assert.ok(await keepHistory(folder, 'on the other computer', at))
  const file = join(data, 'bots.json')
  const records = JSON.parse(readFileSync(file, 'utf8'))
  records.bots[0].folder = join(data, 'old', 'bots', 'notes')
  writeFileSync(file, JSON.stringify(records))
  startBots(data, () => {})
  assert.ok(await restoreBotMemory(id, at, 'on the other computer', 'today'))
  assert.equal(readFileSync(memory, 'utf8'), 'on the other computer')
})

test('a linked history folder can neither supply a version nor receive a backup', async (t) => {
  const { id, data, folder, dir, memory } = setup(t)
  const elsewhere = join(data, 'elsewhere')
  mkdirSync(elsewhere)
  symlinkSync(elsewhere, dir, process.platform === 'win32' ? 'junction' : 'dir')
  const at = Date.UTC(2026, 0, 1)
  writeFileSync(join(elsewhere, 'MEMORY-2026-01-01T00-00-00-000Z.md'), 'elsewhere')
  assert.equal(await botMemoryHistory(id), null)
  assert.equal(await keepHistory(folder, 'today', at), false)
  assert.equal(await restoreBotMemory(id, at, 'elsewhere', 'today'), false)
  assert.equal(readFileSync(memory, 'utf8'), 'today')
})

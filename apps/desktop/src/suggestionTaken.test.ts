// A suggestion the person took up, from the click to its bot being given it: the item and what the
// bots have been given are two files, and either may fail to be saved, or the app may go meanwhile.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '@oyakata/core'

const day = 24 * 3_600_000
let runs = 0

/** The app started on `dir`, as after a restart: its modules afresh. */
async function start(dir: string, bot: Partial<Bot> = {}, send: () => Promise<{ ok: true; sent: boolean } | { ok: false; error: string }> = async () => ({ ok: true, sent: true })) {
  const run = ++runs
  const items = (await import(`./main/items.ts?run=${run}`)) as typeof import('./main/items.ts')
  const wakes = (await import(`./main/botWakes.ts?run=${run}`)) as typeof import('./main/botWakes.ts')
  const given: string[] = []
  const bots = [{ id: 'bot_a', name: 'Scout', vendor: 'claude', homeSessionId: 's_home', limits: { wakesPerDay: 30, usagePercent: 80, workers: 3 }, ...bot }] as unknown as Bot[]
  items.startItems(dir, () => false)
  wakes.startBotWakes(dir, {
    bots: () => bots,
    status: () => undefined,
    session: () => undefined,
    context: () => undefined,
    usage: () => undefined,
    items: items.allItems,
    itemsGiven: items.keptItemsGiven,
    newSessionId: () => 's_work',
    send: async () => true,
    delegate: () => {},
    start: async (_bot, _work, text) => {
      given.push(text)
      return send()
    },
    inUse: () => false,
    setWorkSession: () => {},
    pause: () => {},
    look: async () => false,
    stopLooking: () => {},
    changed: () => {},
  })
  return { items, wakes, given, bots, end: () => wakes.stopBotWakes() }
}

/** A data folder with one suggestion in it. */
async function suggested(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-suggestion-'))
  const app = await start(dir)
  assert.ok(app.items.changeKeptItem(0, { kind: 'suggest', title: 'Tidy', why: 'Old.', ask: 'Tidy the notes.' }, { lookAround: 'bot_a' }).ok)
  app.end()
  return dir
}

const take = (app: Awaited<ReturnType<typeof start>>) => app.items.changeSavedItem(1, { kind: 'take' }, 'person')
const later = () => Date.now() + 3_600_000
const settled = () => new Promise((r) => setTimeout(r, 20))
/** In the way of a file being put in place: every save of it fails. */
function block(dir: string, name: string): () => void {
  const path = join(dir, name)
  let was: string | null = null
  try {
    was = readFileSync(path, 'utf8')
  } catch {
    // Not there yet.
  }
  rmSync(path, { force: true })
  mkdirSync(join(path, 'in-the-way'), { recursive: true })
  return () => {
    rmSync(path, { recursive: true, force: true })
    if (was !== null) writeFileSync(path, was)
  }
}

test('taken up, it is owed its bot until it is given it, through a restart, and given once', async () => {
  const dir = await suggested()
  let app = await start(dir)
  assert.ok(take(app).ok)
  assert.equal(app.wakes.botWakeInfo(app.bots[0]!).kept, 1)
  app.end()
  app = await start(dir)
  await app.wakes.tick(later())
  await settled()
  assert.equal(app.given.length, 1)
  assert.match(app.given[0]!, /took up your suggestion, item 1 "Tidy"\. Do it now:\n   Tidy the notes\./)
  app.end()
  app = await start(dir)
  await app.wakes.tick(later())
  await settled()
  assert.equal(app.given.length, 0)
  app.end()
  rmSync(dir, { recursive: true, force: true })
})

test('not saved, it is not taken up: the person is told, and nothing is given', async () => {
  const dir = await suggested()
  const app = await start(dir)
  const back = block(dir, 'items.json')
  const result = take(app)
  assert.deepEqual(result, { ok: false, error: 'It could not be saved.' })
  assert.ok(app.items.allItems()[0]!.suggested)
  await app.wakes.tick(later())
  await settled()
  assert.equal(app.given.length, 0)
  back()
  assert.ok(take(app).ok)
  app.end()
  rmSync(dir, { recursive: true, force: true })
})

test('given, with either file not saved: not given again after a restart', async () => {
  for (const name of ['items.json', 'bot-wakes.json']) {
    const dir = await suggested()
    let app = await start(dir)
    assert.ok(take(app).ok)
    const back = block(dir, name)
    await app.wakes.tick(later())
    await settled()
    assert.equal(app.given.length, 1)
    app.end()
    back()
    app = await start(dir)
    await app.wakes.tick(later())
    await settled()
    assert.equal(app.given.length, 0, `${name} not saved`)
    assert.equal(app.items.allItems()[0]!.owed, undefined)
    app.end()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('given while the app goes, it is kept as given; not given, it is still owed', async () => {
  for (const sent of [true, false]) {
    const dir = await suggested()
    let done: () => void = () => {}
    let app = await start(dir, {}, () => new Promise((resolve) => (done = () => resolve({ ok: true, sent }))))
    assert.ok(take(app).ok)
    await app.wakes.tick(later())
    app.end()
    done()
    await settled()
    app = await start(dir)
    await app.wakes.tick(later())
    await settled()
    assert.equal(app.given.length, sent ? 0 : 1)
    app.end()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('however much comes in for a paused bot, what the person took up is not pushed out', async () => {
  const dir = await suggested()
  let app = await start(dir, { paused: true })
  assert.ok(take(app).ok)
  for (let i = 0; i < 305; i++) app.wakes.botTakes('s_home', { kind: 'mail', from: 's_x', fromTitle: 'X', text: `Message ${i}` })
  app.end()
  app = await start(dir)
  await app.wakes.tick(Date.now() + day)
  await settled()
  assert.match(app.given[0]!, /took up your suggestion/)
  app.end()
  rmSync(dir, { recursive: true, force: true })
})

test('closed before it was given, it is owed no more', async () => {
  const dir = await suggested()
  const app = await start(dir)
  assert.ok(take(app).ok)
  assert.ok(app.items.changeKeptItem(1, { kind: 'cancel', reason: 'No' }, 'person').ok)
  await app.wakes.tick(later())
  await settled()
  assert.equal(app.given.length, 0)
  app.end()
  rmSync(dir, { recursive: true, force: true })
})

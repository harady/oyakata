// End-to-end check that usage counts stop when they are turned off: the switch in Settings,
// DO_NOT_TRACK=1 and OYAKATA_TELEMETRY_DISABLED=1 each send nothing, and turning the switch back on
// sends again. What is sent is also read for anything but the documented fields.
//
//   pnpm build && node e2e/telemetry-off.e2e.mjs      (on a CI runner only; see below)
//
// A test run (OYAKATA_HIDDEN, OYAKATA_USER_DATA) never collects, so it cannot show that turning
// collection off matters. This one makes a build that carries a stand-in project token and runs it
// as a packaged app (ELECTRON_FORCE_IS_PACKAGED), in a data folder given as --user-data-dir. Its
// requests are caught in the main process before they leave: a small preload replaces `fetch` and
// Electron's `net.fetch` to the receiver with a recorder that answers "taken" and writes what it was given to a file.
//
// The window is shown (hidden runs never collect), so this runs only where nobody is at the
// computer: a CI runner, or OYAKATA_E2E_SHOWS_WINDOWS=1 to say so.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

if (process.env.GITHUB_ACTIONS !== 'true' && process.env.OYAKATA_E2E_SHOWS_WINDOWS !== '1') {
  console.log('SKIP telemetry-off: it shows windows and runs as a packaged app; it runs on a CI runner')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
// As the app gives it: the Mac's temporary folder is reached through a link.
const root = realpathSync(tempFolder())
const TOKEN = 'e2e-stand-in-token'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (test, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await test()) return true
  return false
}

// A build of its own that is given the stand-in as its project token, the way a release is given the
// real one. It sits inside the app's folder so it finds the same node_modules; it is removed at the end.
const copy = join(appDir, `.e2e-telemetry-${process.pid}`)
rmSync(copy, { recursive: true, force: true })
mkdirSync(copy)
cpSync(join(appDir, 'package.json'), join(copy, 'package.json'))
const built = spawnSync(process.execPath, [join(appDir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--outDir', join(copy, 'out')], {
  cwd: appDir, env: { ...process.env, OYAKATA_POSTHOG_PROJECT_TOKEN: TOKEN }, encoding: 'utf8', timeout: 300_000,
})
const main = join(copy, 'out', 'main', 'index.js')
const carries = built.status === 0 && existsSync(main) && readFileSync(main, 'utf8').includes(TOKEN)
check('a build carries the project token it is given', carries, carries ? '' : `${built.error ?? ''} ${built.stderr ?? ''}`.trim().slice(-600))
if (!carries) {
  // Without it nothing is ever sent, so the checks that nothing is sent would pass for no reason.
  rmSync(copy, { recursive: true, force: true })
  process.exit(1)
}
// Records what is sent to the receiver and answers it as taken; anything else goes on as it was.
const hook = join(root, 'record-sends.cjs')
writeFileSync(hook, `
const { appendFileSync } = require('node:fs')
const log = process.env.E2E_SENT_LOG
// The app sends through Electron's net.fetch (it follows the proxy the computer names); fetch is
// caught too, so a send that went back to it would still be seen.
const recording = (real) => async (input, init) => {
  const url = String(input && input.url ? input.url : input)
  if (/posthog/i.test(url)) {
    appendFileSync(log, JSON.stringify({ url, body: String(init && init.body) }) + '\\n')
    return new Response('{"status":1}', { status: 200 })
  }
  return real(input, init)
}
globalThis.fetch = recording(globalThis.fetch)
const { net } = require('electron')
net.fetch = recording(net.fetch.bind(net))
for (const name of ['http', 'https']) {
  const module = require('node:' + name)
  for (const method of ['request', 'get']) {
    const original = module[method]
    module[method] = function (...args) {
      const first = args[0]
      const host = typeof first === 'string' ? first : first && (first.hostname || first.host || first.href)
      if (/posthog/i.test(String(host))) {
        appendFileSync(log, JSON.stringify({ url: String(host), body: 'sent outside fetch' }) + '\\n')
        throw new Error('the stand-in receiver takes requests through fetch only')
      }
      return original.apply(this, args)
    }
  }
}
`)

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const writeState = (user, project, preference) => {
  mkdirSync(user, { recursive: true })
  writeFileSync(join(user, 'state.json'), JSON.stringify({
    version: 2,
    ...(preference === undefined ? {} : { shareUsageCounts: preference }),
    sessions: [{ id: 's_shell', vendor: 'shell', cwd: project, title: 'Shell', createdAt: 0 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
    activeWorkbenchId: 'wb_main',
  }))
}
const SEEDED_ID = '11111111-1111-4111-8111-111111111111'
// Yesterday's counts, waiting to be sent once a day is over.
const writeCounts = (user) => writeFileSync(join(user, 'telemetry-counts.json'), JSON.stringify({
  id: SEEDED_ID, rows: [[day(-1), '0.0.1', 'app_started', 3]], said: [[day(-1), '0.0.1', 'setup_step', 'installed']], step: 'installed',
}))

let n = 0
/** A fresh data folder; `state` seeds a used installation (its switch as given), `counts` leaves yesterday's behind. */
function room({ state = false, preference, counts = false } = {}) {
  const base = join(root, `room-${++n}`)
  const project = join(base, 'project')
  const user = join(base, 'user')
  mkdirSync(project, { recursive: true })
  mkdirSync(user, { recursive: true })
  for (const dir of ['claude-home', 'codex-home', 'grok-home', 'antigravity-home', 'local']) mkdirSync(join(base, dir))
  if (state) writeState(user, project, preference)
  if (counts) writeCounts(user)
  const log = join(base, 'sent.jsonl')
  writeFileSync(log, '')
  const sent = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const events = () => sent().flatMap((request) => {
    try { return JSON.parse(request.body).batch ?? [] } catch { return [] }
  })
  return { base, user, log, sent, events, counts: join(user, 'telemetry-counts.json') }
}

async function start(r, env = {}) {
  const environment = { ...process.env }
  // What makes a run a test run or a development one: none of it applies here.
  for (const key of ['CI', 'GITHUB_ACTIONS', 'NODE_ENV', 'NODE_TEST_CONTEXT', 'DO_NOT_TRACK', 'OYAKATA_TELEMETRY_DISABLED', 'OYAKATA_HIDDEN', 'OYAKATA_USER_DATA']) delete environment[key]
  const app = await electron.launch({
    executablePath: electronPath,
    args: ['-r', hook, copy, `--user-data-dir=${r.user}`],
    env: {
      ...environment,
      ELECTRON_FORCE_IS_PACKAGED: '1',
      E2E_SENT_LOG: r.log,
      OYAKATA_LANGUAGE: 'en',
      // Nothing to update from, and nothing of this computer's agents.
      OYAKATA_UPDATE_URL: 'http://127.0.0.1:9',
      LOCALAPPDATA: join(r.base, 'local'),
      CLAUDE_CONFIG_DIR: join(r.base, 'claude-home'),
      CODEX_HOME: join(r.base, 'codex-home'),
      GROK_HOME: join(r.base, 'grok-home'),
      OYAKATA_ANTIGRAVITY_HOME: join(r.base, 'antigravity-home'),
      ...env,
    },
  })
  // Before anything else is done: it must be in the data folder made for it, never a real one.
  const folder = await app.evaluate(({ app }) => app.getPath('userData'))
  if (resolve(folder) !== resolve(r.user)) {
    await closeApp(app, 'wrong data folder')
    throw new Error(`the app used ${folder}, not ${r.user}`)
  }
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'Settings' }).waitFor()
  return { app, page }
}

/** A person doing something in the window, which is what the hourly sign of use waits for. */
const act = async (page) => {
  await page.mouse.click(40, 40)
  await page.keyboard.press('Shift')
}
// DailyCounts.active sends on the first input of a new UTC hour. Cross that boundary
// between the two inputs and wait for the main process to handle the second one.
// Exercise the same path with collection on so a missing input cannot pass unnoticed.
async function actAcrossHours(app, page) {
  await act(page)
  await app.evaluate(({ BrowserWindow }) => {
    const timers = process.getBuiltinModule('node:test').mock.timers
    timers.enable({ apis: ['Date'], now: Date.now() + 3_600_000 })
    BrowserWindow.getAllWindows()[0].webContents.on('input-event', (_, input) => {
      if (input.type === 'mouseDown') globalThis.clickedNextHour = true
    })
  })
  await act(page)
  check('the main process saw the click in the next hour', await until(() => app.evaluate(() => globalThis.clickedNextHour)))
}
const setSwitch = async (page, on) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.waitFor()
  await modal.getByRole('searchbox', { name: 'Search settings' }).fill('privacy')
  await modal.getByRole('button', { name: 'Share usage data General' }).click()
  const box = modal.getByRole('checkbox', { name: 'Share usage data' })
  if (on) await box.check()
  else await box.uncheck()
  await page.keyboard.press('Escape')
}

const FIELDS = new Set(['distinct_id', 'day', 'version', 'os', '$process_person_profile'])
function readable(events, r) {
  const allowed = ['first_start', 'setup_progress', 'in_use', 'usage_day']
  const strings = JSON.stringify(events)
  const secrets = [r.base, userInfo().username, hostname(), '@', 'C:\\\\', '/home/'].filter((s) => s && s.length > 1)
  const leaked = secrets.filter((s) => strings.toLowerCase().includes(s.toLowerCase().replaceAll('\\', '\\\\')) || strings.toLowerCase().includes(s.toLowerCase()))
  const unknown = events.filter((e) => !allowed.includes(e.event)).map((e) => e.event)
  // How far setup has come is one of the listed words, on the one record that says it.
  const word = (e, k) => e.event === 'setup_progress' && k === 'setup_step' && ['agent_found', 'session_started', 'message_sent'].includes(e.properties[k])
  const plain = events.filter((e) => e.event !== 'usage_day').flatMap((e) => Object.keys(e.properties).filter((k) => !FIELDS.has(k) && !word(e, k)))
  return { leaked, unknown, plain }
}

try {
  // 1. A new installation, switch left on: it says so, and says it is in use.
  {
    const r = room()
    const { app, page } = await start(r)
    check('on: a new installation sends', await until(() => r.events().length >= 2), JSON.stringify(r.events().map((e) => e.event)))
    const names = r.events().map((e) => e.event)
    check('on: it says first start and in use', names.includes('first_start') && names.includes('in_use'), names.join(','))
    check('on: every request carries the build token', r.sent().every((q) => JSON.parse(q.body).api_key === TOKEN))
    const found = readable(r.events(), r)
    check('on: only documented events and fields, nothing of this computer', !found.leaked.length && !found.unknown.length && !found.plain.length, JSON.stringify(found))
    check('on: the counts file holds a random id', existsSync(r.counts) && /^[\da-f-]{36}$/.test(JSON.parse(readFileSync(r.counts, 'utf8')).id))
    await actAcrossHours(app, page)
    check('on: input in the next hour sends another sign of use', r.events().filter((e) => e.event === 'in_use').length === 2)
    await closeApp(app, 'on')
  }

  // 2. A used installation with yesterday waiting: the day goes out, with only counters and words.
  {
    const r = room({ state: true, counts: true })
    const { app } = await start(r)
    check('on: yesterday is sent', await until(() => r.events().some((e) => e.event === 'usage_day')), JSON.stringify(r.events().map((e) => e.event)))
    const day1 = r.events().find((e) => e.event === 'usage_day')
    check('on: the day carries the id and its counters', day1?.properties.distinct_id === SEEDED_ID && day1.properties.app_started === 3 && day1.properties.setup_step === 'installed', JSON.stringify(day1))
    check('on: a used installation does not say first start', !r.events().some((e) => e.event === 'first_start'))
    await closeApp(app, 'day')
  }

  // 3. The switch cleared: nothing leaves, even when a person does things, and the counts are gone.
  {
    const r = room({ state: true, preference: false, counts: true })
    const { app, page } = await start(r)
    await actAcrossHours(app, page)
    check('off (saved): nothing is sent', r.sent().length === 0, JSON.stringify(r.sent()))
    check('off (saved): the stored counts are deleted', !existsSync(r.counts))
    await closeApp(app, 'off')
    check('off (saved): nothing is sent as it closes either', r.sent().length === 0 && !existsSync(r.counts))
  }

  // 4 and 5. The environment: a new installation and a used one with counts waiting.
  for (const [name, env] of [['DO_NOT_TRACK=1', { DO_NOT_TRACK: '1' }], ['OYAKATA_TELEMETRY_DISABLED=1', { OYAKATA_TELEMETRY_DISABLED: '1' }]]) {
    for (const [kind, seed] of [['new installation', {}], ['used installation with counts', { state: true, counts: true }]]) {
      const r = room(seed)
      const { app, page } = await start(r, env)
      await actAcrossHours(app, page)
      check(`${name}, ${kind}: nothing is sent`, r.sent().length === 0, JSON.stringify(r.sent()))
      if (!seed.counts) check(`${name}, ${kind}: no counts are kept`, !existsSync(r.counts))
      await closeApp(app, name)
      check(`${name}, ${kind}: nothing is sent as it closes either`, r.sent().length === 0)
    }
  }

  // 6. Turned off while running, then on again.
  {
    const r = room({ state: true })
    const { app, page } = await start(r)
    check('live: sending while it is on', await until(() => r.events().some((e) => e.event === 'in_use')))
    const before = r.sent().length
    await setSwitch(page, false)
    check('live: clearing the switch deletes the counts', await until(() => !existsSync(r.counts)))
    await actAcrossHours(app, page)
    check('live: nothing more is sent once it is off', r.sent().length === before, `${r.sent().length} vs ${before}`)
    await setSwitch(page, true)
    check('live: setting it on again sends again, under a new id', await until(() => r.sent().length > before && existsSync(r.counts)))
    const id = existsSync(r.counts) ? JSON.parse(readFileSync(r.counts, 'utf8')).id : ''
    check('live: the new id is not the old one', id !== '' && r.events().slice(before).every((e) => e.properties?.distinct_id === id) && !r.events().slice(before).some((e) => e.event === 'first_start'),
      JSON.stringify(r.events().slice(before).map((e) => e.event)))
    await closeApp(app, 'live')
  }
} finally {
  rmSync(copy, { recursive: true, force: true })
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')

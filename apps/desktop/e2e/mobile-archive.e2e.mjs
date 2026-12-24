// End-to-end check of putting several sessions away from the phone's page: a long press on a row
// starts picking, a tap adds or takes one off, Archive puts the picked ones away (after asking), and
// Undo brings them back. A tap with nothing picked still opens the session.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-archive.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const RECENT = Date.now() - 3_600_000
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(shotsDir, { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const session = (id, title, n) => ({ id, vendor: 'shell', cwd: work, title, createdAt: n, lastActiveAt: RECENT - n })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_a', 'Alpha', 1), session('s_b', 'Bravo', 2), session('s_c', 'Charlie', 3)],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port) },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  const asked = []
  phone.on('dialog', (d) => {
    asked.push(d.message())
    void d.accept()
  })
  const titles = async () => (await phone.locator('.phone-session .ps-title').allInnerTexts()).join(',')
  const longPress = async (title) => {
    const box = await phone.locator('.phone-session', { hasText: title }).boundingBox()
    await phone.mouse.move(box.x + 40, box.y + box.height / 2)
    await phone.mouse.down()
    await new Promise((r) => setTimeout(r, 800))
    await phone.mouse.up()
  }
  check('the phone lists the three sessions', await until(async () => (await titles()) === 'Alpha,Bravo,Charlie'), await titles())
  const bar = phone.locator('.phone-pickbar')
  check('nothing is picked at first', (await bar.count()) === 0)

  await longPress('Alpha')
  check('a long press starts picking, with that session picked', await until(async () => (await bar.getByText('1 selected').count()) === 1) && (await phone.locator('.phone-session.picked').count()) === 1)
  check('and does not open the session', (await phone.locator('.phone-chat').count()) === 0)
  await phone.locator('.phone-session', { hasText: 'Bravo' }).click()
  check('a tap adds another', await until(async () => (await bar.getByText('2 selected').count()) === 1))
  await phone.locator('.phone-session', { hasText: 'Bravo' }).click()
  check('a tap on a picked one takes it off', await until(async () => (await bar.getByText('1 selected').count()) === 1))
  await phone.locator('.phone-session', { hasText: 'Bravo' }).click()
  await bar.getByRole('button', { name: 'Cancel' }).click()
  check('Cancel leaves picking, the sessions stay', await until(async () => (await bar.count()) === 0) && (await titles()) === 'Alpha,Bravo,Charlie')

  await longPress('Alpha')
  await phone.locator('.phone-session', { hasText: 'Bravo' }).click()
  await phone.screenshot({ path: join(shotsDir, 'mobile-archive-1-picked.png') }).catch(() => {})
  await bar.getByRole('button', { name: 'Archive' }).click()
  check('Archive asks first', asked.length === 1 && /2 selected sessions/.test(asked[0]), asked.join('|'))
  check('the picked sessions leave the list', await until(async () => (await titles()) === 'Charlie'), await titles())
  check('the computer lists them as archived', await until(async () => (await page.locator('section.project.archived').count()) === 1))
  const undo = phone.locator('.phone-pickbar', { hasText: 'Archived 2 sessions' })
  check('with an Undo that stays for a while', await until(async () => (await undo.count()) === 1))

  await undo.getByRole('button', { name: 'Undo' }).click()
  check('Undo brings them back', await until(async () => (await titles()) === 'Alpha,Bravo,Charlie'), await titles())
  check('and the computer has them out of Archived', await until(async () => (await page.locator('section.project.archived').count()) === 0))

  // The browser sends no click when the press ends off the row: the next tap counts all the same.
  const row = await phone.locator('.phone-session', { hasText: 'Alpha' }).boundingBox()
  await phone.mouse.move(row.x + 40, row.y + row.height / 2)
  await phone.mouse.down()
  await until(async () => (await bar.getByText('1 selected').count()) === 1)
  await phone.mouse.move(row.x + 40, 700)
  await phone.mouse.up()
  await phone.locator('.phone-session', { hasText: 'Bravo' }).click()
  check('a tap after a long press that ended off the row adds another too', await until(async () => (await bar.getByText('2 selected').count()) === 1))
  await bar.getByRole('button', { name: 'Cancel' }).click()
  await until(async () => (await bar.count()) === 0)

  await phone.locator('.phone-session', { hasText: 'Charlie' }).click()
  check('a tap with nothing picked still opens the session', await until(async () => (await phone.locator('.phone-chat').count()) === 1))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

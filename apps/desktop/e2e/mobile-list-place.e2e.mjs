// End-to-end check of where the phone's page is when one comes back to a list: the session list after
// a chat or Settings, and a session's folder after a folder in it. The same row is at the same height,
// also when the list changed meanwhile.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-list-place.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP. The sessions and the folder are made for the test.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const RECENT = Date.now() - 3_600_000
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const work = join(userData, 'work')
const two = (n) => String(n).padStart(2, '0')
for (let n = 1; n <= 40; n++) {
  mkdirSync(join(work, `part-${two(n)}`), { recursive: true })
  writeFileSync(join(work, `part-${two(n)}`, 'note.txt'), 'a note\n')
}
const session = (n) => ({ id: `s_${two(n)}`, vendor: 'shell', cwd: work, title: `Session ${two(n)}`, createdAt: n, lastActiveAt: RECENT - n * 1000 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: Array.from({ length: 30 }, (_, i) => session(i + 1)),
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
  await until(async () => (await phone.locator('.phone-session').count()) === 30)

  /** The height on the screen of the row that says `words`. */
  const topOf = (rows, words) => phone.locator(rows, { hasText: words }).first().evaluate((el) => Math.round(el.getBoundingClientRect().top))
  /** The words of the row at the middle of the screen. */
  const middle = (rows, name) => phone.evaluate(([rows, name]) => {
    const row = [...document.querySelectorAll(rows)].find((el) => el.getBoundingClientRect().top >= window.innerHeight / 2)
    return row?.querySelector(name)?.textContent
  }, [rows, name])
  const near = (a, b) => Math.abs(a - b) <= 2
  const scrollList = () => phone.evaluate(() => window.scrollTo(0, 700))

  await scrollList()
  let words = await middle('.phone-session', '.ps-title')
  let top = await topOf('.phone-session', words)
  await phone.locator('.phone-session', { hasText: words }).click()
  await phone.locator('.phone-chat').waitFor()
  await phone.goBack().catch(() => {})
  await phone.locator('.phone-sessions').first().waitFor()
  check('back from a chat, the list is where it was', await until(async () => near(await topOf('.phone-session', words), top), 3000), `${top} -> ${await topOf('.phone-session', words)}`)

  await scrollList()
  words = await middle('.phone-session', '.ps-title')
  top = await topOf('.phone-session', words)
  // Pressed where it is: the head stays at the top, and a click that first scrolls it into view would move the list.
  await phone.locator('.phone-gear').evaluate((b) => b.click())
  await until(async () => (await phone.locator('.phone-sessions').count()) === 0)
  await phone.goBack().catch(() => {})
  await phone.locator('.phone-sessions').first().waitFor()
  check('and so back from Settings', await until(async () => near(await topOf('.phone-session', words), top), 3000), `${top} -> ${await topOf('.phone-session', words)}`)

  // A session above the one looked at leaves the list while a chat is open.
  await scrollList()
  words = await middle('.phone-session', '.ps-title')
  top = await topOf('.phone-session', words)
  await phone.locator('.phone-session', { hasText: words }).click()
  await phone.locator('.phone-chat').waitFor()
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  await fetch(`${base}/api/act`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_01', act: { kind: 'archive' } }) })
  await new Promise((r) => setTimeout(r, 1500))
  await phone.goBack().catch(() => {})
  await phone.locator('.phone-sessions').first().waitFor()
  check('with a row above it gone, the row looked at is still there', await until(async () => (await phone.locator('.phone-session').count()) === 29 && near(await topOf('.phone-session', words), top), 3000), `${top} -> ${await topOf('.phone-session', words)}, ${await phone.locator('.phone-session').count()} rows`)

  // A session's folder.
  await phone.evaluate(() => window.scrollTo(0, 0))
  await phone.locator('.phone-session', { hasText: 'Session 02' }).click()
  await phone.locator('.phone-files-line').click()
  const files = phone.getByRole('dialog', { name: 'Files' })
  await until(async () => (await files.locator('.phone-file').count()) === 40)
  await files.locator('.phone-files').evaluate((el) => { el.scrollTop = 900 })
  words = await middle('.phone-over .phone-file', '.phone-file-path')
  top = await topOf('.phone-over .phone-file', words)
  await files.locator('.phone-file', { hasText: words }).click()
  const inside = phone.getByRole('dialog', { name: words })
  await until(async () => (await inside.locator('.phone-file').count()) === 1)
  await phone.goBack().catch(() => {})
  await until(async () => (await files.locator('.phone-file').count()) === 40)
  check('back from a folder, the folder above is where it was', await until(async () => near(await topOf('.phone-over .phone-file', words), top), 3000), `${top} -> ${await topOf('.phone-over .phone-file', words)}`)

  // Opened again from the chat, the files begin at the top.
  await files.getByRole('button', { name: 'Back' }).click()
  await until(async () => (await files.count()) === 0)
  await phone.locator('.phone-files-line').click()
  await until(async () => (await files.locator('.phone-file').count()) === 40)
  check('opened again, the files begin at the top', (await files.locator('.phone-files').evaluate((el) => el.scrollTop)) === 0)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

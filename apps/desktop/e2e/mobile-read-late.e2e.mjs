// End-to-end check of "Mark as read" on the phone answered late: a session that waits again and is
// picked again before the computer answers stays the one open in "Your turn".
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-read-late.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const RECENT = Date.now() - 3_600_000
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
// Two finished turns not yet seen; no pane shows them, so no agent is started.
const waiting = (id, title, lastActiveAt) => ({ id, vendor: 'claude', cwd: work, title, createdAt: 1, lastActiveAt, unread: true, personReply: true, yourTurnAt: lastActiveAt })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [waiting('s_a', 'Alpha', RECENT), waiting('s_b', 'Bravo', RECENT + 10)],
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: join(userData, 'claude') },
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
  const turns = phone.locator('.phone-turns')
  const bravo = turns.locator('li', { hasText: 'Bravo' })
  const said = () => turns.innerText().catch(() => 'no list')
  check('two sessions wait, the older one open', await until(async () => (await turns.locator('.turn-pick').count()) === 2 && (await bravo.getAttribute('class')) !== 'open', 40_000), await said())
  await bravo.locator('.turn-pick').click()
  // The computer's answer to "Mark as read" is held until Bravo waits again and is picked again.
  await phone.evaluate(() => {
    const real = window.fetch
    let open
    const late = new Promise((r) => (open = r))
    window.lateRead = { open, asked: false, answered: false }
    window.fetch = async (url, init) => {
      const res = await real(url, init)
      if (!String(url).includes('/api/read')) return res
      window.lateRead.asked = true
      await late
      window.lateRead.answered = true
      return res
    }
  })
  // A tap just after the rows have changed is not taken: it may have been aimed at another row.
  await phone.waitForTimeout(600)
  await bravo.getByRole('button', { name: 'Mark as read' }).click()
  check('marked as read, it leaves the list', await until(async () => (await phone.evaluate(() => window.lateRead.asked)) && (await bravo.count()) === 0), await said())
  await page.evaluate(() => window.oyakata.setUnread('s_b', true))
  check('unread again, it waits again', await until(async () => (await bravo.count()) === 1), await said())
  await bravo.locator('.turn-pick').click()
  await phone.evaluate(() => window.lateRead.open())
  await until(() => phone.evaluate(() => window.lateRead.answered))
  await phone.waitForTimeout(700)
  check('picked again before the answer to "Mark as read", its row stays open', (await bravo.getAttribute('class')) === 'open', await said())
} finally {
  if (!(await closeApp(app))) failed++
}

console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)

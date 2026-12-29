// Settings → Phone where Tailscale cannot serve yet: it says what to do next with a link to the
// guide, looks at Tailscale again when the window is back, and, while the phone page is open, has
// the setting that keeps the computer from sleeping. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/settings-phone.e2e.mjs
//
// Runs hidden. The real Tailscale is never asked: a test run is given one (OYAKATA_TEST_TAILSCALE).

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
}))
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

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
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: false }) },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  const open = modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' })
  const awake = modal.locator('[data-setting="keep-awake"]')
  check('while the phone page is off, keeping awake is not asked about', (await awake.count()) === 0)
  await open.check()
  check('once it is on, the setting that keeps the computer awake is there', await until(async () => (await awake.count()) === 1))
  const guide = modal.getByRole('link', { name: 'How to set it up' })
  check('without Tailscale, it says so', await until(async () => (await modal.innerText()).includes('Tailscale is not installed.')))
  check('with a link to the guide', (await guide.getAttribute('href')) === 'https://github.com/harady/oyakata/blob/main/docs/phone.md#what-you-need')
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, 'settings-phone-no-tailscale.png'), Buffer.from(png, 'base64'))

  await awake.getByRole('radio', { name: 'On', exact: true }).click()
  check('chosen here, it is the one setting of the app', await until(async () => saved().settings?.keepAwake === 'on'), String(saved().settings?.keepAwake))
  await modal.locator('.settings-nav').getByRole('button', { name: 'General' }).click()
  check('General shows the same choice', (await awake.getByRole('radio', { name: 'On', exact: true }).getAttribute('aria-checked')) === 'true')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()

  // Installed meanwhile: the window coming back is enough.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('mobile:tailscale')
    ipcMain.handle('mobile:tailscale', () => ({ installed: true, running: false }))
  })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('back at the window, Tailscale is looked at again', await until(async () => (await modal.innerText()).includes('Tailscale is not running')))
  check('and the link stays while it cannot serve', (await guide.count()) === 1)
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('mobile:tailscale')
    ipcMain.handle('mobile:tailscale', () => ({ installed: true, running: true, httpsReady: true, host: 'desk.example.ts.net' }))
  })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('once it can serve, the button is there and the link is gone', await until(async () => (await modal.getByRole('button', { name: 'Serve over Tailscale' }).count()) === 1 && (await guide.count()) === 0))
  await open.uncheck()
  check('turned off, the row goes', await until(async () => (await awake.count()) === 0))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

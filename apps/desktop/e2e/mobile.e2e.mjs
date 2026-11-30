// End-to-end check of Oyakata on a phone: the page is closed until Settings → Phone opens it; it
// is served on this computer only; a phone pairs once with the code in a QR code and lists the
// sessions as they are in the app, following each change; requests without its token, or through
// Tailscale from anyone but the computer's owner, are refused; a phone removed is let in no more.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The real Tailscale is never asked nor changed: a test run is
// given one that says it runs (OYAKATA_TEST_TAILSCALE). The phone is a window of the phone's size
// with no bridge to the app, which opens the page over HTTP, as a phone's browser does.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'web')
mkdirSync(work)
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_build', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, lastActiveAt: 30, unread: true },
      { id: 's_docs', vendor: 'shell', cwd: work, title: 'Docs', createdAt: 2, lastActiveAt: 20 },
      { id: 's_old', vendor: 'shell', cwd: work, title: 'Old', createdAt: 3, archived: true },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
  }),
)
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
/** A request as a phone (or anyone) sends it: its status, or 0 when nothing answers. */
const ask = async (path, init = {}) => {
  try {
    const res = await fetch(base + path, init)
    return { status: res.status, body: await res.text() }
  } catch {
    return { status: 0, body: '' }
  }
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  check('closed until it is opened: nothing answers on its port', (await ask('/')).status === 0)

  // Settings → Phone: open it, serve it over Tailscale, show a pairing code.
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('opened, the phone’s page is served on this computer', await until(async () => (await ask('/')).status === 200))
  check('and kept on for the next start', saved().settings?.mobile === true || (await until(async () => saved().settings?.mobile === true)))
  check('nothing but its page is served from its folder', (await ask('/index.html')).status === 404 && (await ask('/assets/../../main/index.js')).status === 404)
  check('the sessions are refused without a phone’s token', (await ask('/api/sessions')).status === 401)
  await modal.getByRole('button', { name: 'Serve over Tailscale' }).click()
  check('served over Tailscale, it says where', await until(async () => (await modal.locator('.mobile-url').innerText()) === 'https://desk.example.ts.net/'))
  await modal.getByRole('button', { name: 'Show a pairing code' }).click()
  const qr = modal.locator('.mobile-qr')
  await qr.waitFor()
  const qrText = await qr.getAttribute('data-text')
  const code = /#pair=([A-Za-z0-9_-]+)$/.exec(qrText ?? '')?.[1]
  check('a pairing code is shown as a QR code for the address Tailscale serves', !!code && qrText.startsWith('https://desk.example.ts.net/#pair='), qrText ?? '')
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-1-settings.png'), Buffer.from(png, 'base64'))
  }
  check('a wrong code pairs nothing', (await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'not-the-code-at-all', name: 'Someone' }) })).status === 403)

  // The phone: a window of its size, with no bridge to the app, opens the address with the code.
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.waitForLoadState('domcontentloaded')
  check('the phone pairs, and lists the sessions not put away', await until(async () => (await phone.locator('.phone-session').count()) === 2), String(await phone.locator('.phone-session').count()))
  const rows = async () => (await phone.locator('.phone-session .ps-title').allInnerTexts()).join(',')
  check('last active first', (await rows()) === 'Build,Docs', await rows())
  check('with what is unread', (await phone.locator('.phone-session.unread .ps-title').allInnerTexts()).join(',') === 'Build')
  check('the code is taken out of the address', !(await phone.evaluate(() => location.hash)).includes('pair'))
  check('the code works once', (await ask('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Again' }) })).status === 403)
  check('the computer lists the phone paired', await until(async () => (await modal.locator('.mobile-devices li').count()) === 1))
  {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'mobile-2-phone-list.png'), Buffer.from(png, 'base64'))
  }

  // It follows the app: a session renamed there is renamed on the phone.
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .session', { hasText: 'Docs' }).click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Rename…' }).click()
  const rename = page.locator('.sidebar input')
  await rename.fill('Docs renamed')
  await rename.press('Enter')
  check('a change in the app shows on the phone', await until(async () => (await rows()).includes('Docs renamed')), await rows())

  // Its token, and who may use it through Tailscale.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const withToken = (extra = {}) => ({ headers: { authorization: `Bearer ${token}`, ...extra } })
  check('with the phone’s token, the sessions are given', (await ask('/api/sessions', withToken())).status === 200)
  check('through Tailscale, from the computer’s owner, too', (await ask('/api/sessions', withToken({ 'tailscale-user-login': 'Owner@Example.com' }))).status === 200)
  check('but not from anyone else in the tailnet, token or not', (await ask('/api/sessions', withToken({ 'tailscale-user-login': 'guest@example.com' }))).status === 403)

  // Removed on the computer, the phone is let in no more.
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await modal.locator('.mobile-devices li').getByRole('button', { name: 'Remove' }).click()
  check('a phone removed is let in no more', await until(async () => (await ask('/api/sessions', withToken())).status === 401))
  check('and says it is not paired', await until(async () => (await phone.locator('.phone-note').innerText()).includes('not paired'), 20_000))

  // Closed again: nothing answers.
  await modal.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).uncheck()
  check('closed, nothing answers on its port', await until(async () => (await ask('/')).status === 0))
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

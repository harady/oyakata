// End-to-end check of committing from the phone's page: the changes screen offers to commit all of
// what is not committed, as one commit with the words the person wrote. It is committed only if the
// list is still what the phone was shown, and not when a changed file looks like a secret.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-commit.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP. The repository is made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const RECENT = Date.now() - 3_600_000
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const repo = join(userData, 'repo')
mkdirSync(repo, { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim()
git('init', '-q', '-b', 'main')
git('config', 'user.name', 'Test')
git('config', 'user.email', 'test@example.com')
git('config', 'commit.gpgsign', 'false')
writeFileSync(join(repo, 'README.md'), '# Repo\n')
git('add', 'README.md')
git('commit', '-q', '-m', 'first')
writeFileSync(join(repo, 'README.md'), '# Repo\n\nA changed line.\n')
writeFileSync(join(repo, 'notes.txt'), 'a new file\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_repo', vendor: 'shell', cwd: repo, title: 'Repo work', createdAt: 1, lastActiveAt: RECENT }],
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
const until = async (fn, timeout = 15_000) => {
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
  phone.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)))
  await phone.locator('.phone-session', { hasText: 'Repo work' }).click()
  await phone.locator('.phone-changes').waitFor()
  const screen = phone.getByRole('dialog', { name: 'Changes' })
  check('the changes screen opens', await until(async () => {
    if (await screen.count()) return true
    await phone.locator('.phone-changes').click({ timeout: 2000 }).catch(() => {})
    return (await screen.count()) > 0
  }, 30_000), (await phone.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300))
  check('the screen lists the two changed files', await until(async () => (await screen.locator('.phone-file').count()) === 2))

  // A commit with a stamp of another list is refused, and nothing is committed.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const post = async (body) => (await fetch(`${base}/api/commit`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
  const stale = await post({ session: 's_repo', message: 'stale', stamp: 'abc' })
  check('a list that is not the one shown is not committed', stale.ok === false && stale.why === 'changed' && git('log', '--format=%s').split('\n').length === 1, JSON.stringify(stale))

  // The same number of lines with other words in them is another list: a commit of the old stamp is refused.
  const shown = await (await fetch(`${base}/api/changes?session=s_repo`, { headers: { authorization: `Bearer ${token}` } })).json()
  writeFileSync(join(repo, 'notes.txt'), 'a NEW file\n')
  const rewritten = await post({ session: 's_repo', message: 'rewritten', stamp: shown.changes.stamp })
  check('a file rewritten with as many lines is not committed under the old stamp', rewritten.ok === false && rewritten.why === 'changed' && git('log', '--format=%s').split('\n').length === 1, JSON.stringify(rewritten))
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await new Promise((r) => setTimeout(r, 1500))
  await screen.getByRole('button', { name: 'Commit all changes' }).click()
  const box = screen.getByRole('textbox', { name: 'Commit message' })
  const send = screen.getByRole('button', { name: 'Commit', exact: true })
  check('a box for the words opens', await until(async () => (await box.count()) === 1), (await screen.innerText()).slice(0, 300))
  // The keyboard comes up over half the screen.
  const tall = (height) => app.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500).setSize(375, height), height)
  await box.focus()
  await tall(330)
  await phone.waitForFunction(() => innerHeight <= 330)
  const seen = () => send.evaluate((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })
  check('with the keyboard up, the button to commit is in sight with the words', await until(seen), await send.evaluate((b) => `${b.getBoundingClientRect().bottom} of ${innerHeight}`))
  await tall(844)
  await phone.waitForFunction(() => innerHeight > 330)
  check('with no words it cannot be sent', await send.isDisabled({ timeout: 3000 }).catch(() => false))
  // The header scrolls away with the form and must not move the button as a tap takes focus.
  const viewport = await phone.context().newCDPSession(phone)
  await viewport.send('Emulation.setDeviceMetricsOverride', { width: 866, height: 71, deviceScaleFactor: 1, mobile: false })
  await phone.waitForFunction(() => innerHeight === 71)
  await box.fill('Change the readme and add notes')
  check('the whole commit message box is in sight while typing', await until(() => box.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return rect.top >= -1 && rect.bottom <= innerHeight + 1 && rect.height >= 40
  })), await box.boundingBox())
  await viewport.send('Emulation.setDeviceMetricsOverride', { width: 866, height: 127, deviceScaleFactor: 1, mobile: false })
  await phone.waitForFunction(() => innerHeight === 127)
  await send.scrollIntoViewIfNeeded()
  check('the message still has focus before pressing Commit', await box.evaluate((el) => el === document.activeElement))
  await send.click()
  check('a single press commits the message', await until(async () => git('log', '-1', '--format=%s') === 'Change the readme and add notes'), git('log', '--format=%s'))
  await viewport.send('Emulation.clearDeviceMetricsOverride')
  await viewport.detach()
  await phone.waitForFunction(() => innerHeight > 330)
  check('as one commit of both files', git('show', '--name-only', '--format=', 'HEAD').split('\n').sort().join(',') === 'README.md,notes.txt')
  check('and nothing is left uncommitted', git('status', '--porcelain') === '')
  check('the screen says so, and that there is nowhere to push it', await until(async () => (await screen.getByRole('status').innerText()).includes('There is nowhere to push it')))
  // With nothing left to commit, the box that made it goes: what it said stays, the list read again.
  await until(async () => (await screen.locator('.phone-commit').count()) === 0)
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await screen.getByRole('button', { name: 'Refresh' }).innerText()) === 'Refresh')
  check('and still says so once the list is read again', (await screen.getByRole('status').innerText().catch(() => '')).includes('There is nowhere to push it'))

  // A secret among the changes is never committed from a phone.
  writeFileSync(join(repo, '.env'), 'TOKEN=do-not-commit\n')
  writeFileSync(join(repo, 'more.txt'), 'more\n')
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await screen.locator('.phone-file').count()) === 2)
  await screen.getByRole('button', { name: 'Commit all changes' }).click()
  await screen.getByRole('textbox', { name: 'Commit message' }).fill('with a secret')
  await screen.getByRole('button', { name: 'Commit', exact: true }).click()
  check('it says to commit on the computer', await until(async () => (await screen.getByRole('status').innerText()).includes('looks like a secret or a key')))
  check('and commits nothing', git('log', '--format=%s').split('\n').length === 2)

  // The commit made, but its answer lost on the way: the screen does not say it failed.
  rmSync(join(repo, '.env'))
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await screen.locator('.phone-file').count()) === 1)
  let arrives = true
  await phone.route('**/api/commit', async (route) => {
    if (arrives) await route.fetch()
    await route.abort()
  })
  await phone.route('**/api/changes*', (route) => route.abort())
  // The box that refused is still open: closed, and opened again.
  await screen.getByRole('button', { name: 'Cancel' }).click()
  await screen.getByRole('button', { name: 'Commit all changes' }).click()
  await screen.getByRole('textbox', { name: 'Commit message' }).fill('Add more')
  await screen.getByRole('button', { name: 'Commit', exact: true }).click()
  check('a commit whose answer is lost is made', await until(async () => git('log', '-1', '--format=%s') === 'Add more'), git('log', '--format=%s'))
  const statuses = async () => (await screen.getByRole('status').allInnerTexts()).join(' ')
  await until(async () => (await statuses()).includes('not known'))
  const lost = await statuses()
  check('and the screen says it is not known whether it was, not that it failed', lost.includes('not known whether the commit was made') && !lost.includes('could not make'), lost)
  await phone.unroute('**/api/changes*')
  await screen.getByRole('button', { name: 'Refresh' }).click()
  check('connected again, the computer says that it was made', await until(async () => (await statuses()).startsWith('Committed.') && !(await statuses()).includes('not known')), await statuses())

  // One that never arrived, its changes gone another way: that is no commit.
  writeFileSync(join(repo, 'notes.txt'), 'something else\n')
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await screen.getByRole('button', { name: 'Commit all changes' }).click()
  await screen.getByRole('textbox', { name: 'Commit message' }).fill('Never made')
  arrives = false
  await screen.getByRole('button', { name: 'Commit', exact: true }).click()
  await until(async () => (await statuses()).includes('not known'))
  git('checkout', '-q', '--', 'notes.txt')
  await screen.getByRole('button', { name: 'Refresh' }).click()
  await until(async () => (await screen.locator('.phone-commit').count()) === 0)
  check('changes gone without a commit are not said to be committed', (await statuses()).includes('not known') && !(await statuses()).includes('Committed.'), await statuses())
  await phone.unroute('**/api/commit')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

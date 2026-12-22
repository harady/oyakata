// End-to-end check of a session's folder on the phone's page, to read only: a line above its chat
// opens the folder; folders come first, a folder opens, a file opens as text (a long one from its
// start) or as a picture. Secrets (an environment file, a key, a folder of keys) are neither listed
// nor read, and nothing outside the session's folder is, however it is asked for. The chat stays as
// it was under it.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-files.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs: the phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP. The folder is made for the test.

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
mkdirSync(join(work, 'src'), { recursive: true })
mkdirSync(join(work, '.ssh'), { recursive: true })
writeFileSync(join(work, 'README.md'), '# Work\n\nA line to read.\n')
writeFileSync(join(work, 'src', 'main.ts'), 'export const answer = 42\n')
writeFileSync(join(work, '.env'), 'TOKEN=do-not-show\n')
writeFileSync(join(work, '.env.example'), 'TOKEN=\n')
writeFileSync(join(work, '.ssh', 'config'), 'Host secret\n')
writeFileSync(join(work, 'server.pem'), 'not for a phone\n')
writeFileSync(join(work, 'long.txt'), 'a line of the long file\n'.repeat(20_000))
// A 1×1 picture.
writeFileSync(join(work, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'))
writeFileSync(join(userData, 'outside.txt'), 'outside the folder')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work folder', createdAt: 1, lastActiveAt: RECENT }],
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
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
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
  await phone.locator('.phone-session', { hasText: 'Work folder' }).click()
  await phone.locator('.phone-chat').waitFor()

  const bar = phone.locator('.phone-changes', { hasText: 'Files' })
  check('above the chat, a line opens the files', await until(async () => (await bar.count()) === 1))
  await bar.click()
  const list = phone.getByRole('dialog', { name: 'Files' })
  const rows = async () => (await list.locator('.phone-file').allInnerTexts()).map((r) => r.replace(/[\s›]+/g, ' ').trim())
  check('folders come first, then files', await until(async () => (await rows()).length > 0) && (await rows())[0] === 'src' && (await rows()).join('|') === 'src|.env.example|dot.png|long.txt|README.md', (await rows()).join('|'))
  check('an environment file, a key and a folder of keys are not listed', !(await list.innerText()).match(/\.env\b(?!\.example)|\.ssh|server\.pem/))
  await shot('mobile-files-1-folder.png')

  await list.locator('.phone-file', { hasText: 'src' }).click()
  const src = phone.getByRole('dialog', { name: 'src' })
  check('a folder opens', await until(async () => (await src.locator('.phone-file').count()) === 1))
  await src.locator('.phone-file', { hasText: 'main.ts' }).click()
  const main = phone.getByRole('dialog', { name: 'main.ts' })
  check('a file opens as text', await until(async () => (await main.locator('.phone-text').innerText()).includes('export const answer = 42')))
  check('nothing to edit, save or send', (await main.getByRole('button').allInnerTexts()).every((b) => /^(‹|Back)?$/.test(b.trim())) && (await main.locator('textarea, input, [contenteditable]').count()) === 0)
  await shot('mobile-files-2-text.png')

  await phone.goBack().catch(() => {})
  check('back goes to the folder it was opened from', await until(async () => (await main.count()) === 0 && (await src.count()) === 1))
  await phone.goBack().catch(() => {})
  check('and back again to the top', await until(async () => (await src.count()) === 0 && (await rows())[0] === 'src'))

  await list.locator('.phone-file', { hasText: 'long.txt' }).click()
  const long = phone.getByRole('dialog', { name: 'long.txt' })
  check('a long file shows its start, and says so', await until(async () => (await long.locator('.phone-note').innerText()).includes('Only the start of this file is shown.')) && (await long.locator('.phone-text').innerText()).startsWith('a line of the long file'))
  check('and not all of it was sent', (await long.locator('.phone-text').innerText()).length < 20_000 * 24)
  await long.getByRole('button', { name: 'Back' }).click()
  await until(async () => (await long.count()) === 0)

  await list.locator('.phone-file', { hasText: 'dot.png' }).click()
  const dot = phone.getByRole('dialog', { name: 'dot.png' })
  check('a picture opens as a picture', await until(async () => (await dot.locator('img.phone-image').evaluate((img) => img.complete && img.naturalWidth === 1))))
  await dot.getByRole('button', { name: 'Back' }).click()
  await until(async () => (await dot.count()) === 0)
  await list.getByRole('button', { name: 'Back' }).click()
  check('back once more is the chat', await until(async () => (await list.count()) === 0 && (await phone.locator('.phone-chat').count()) === 1))
  check('which can be used again', await phone.evaluate(() => !document.getElementById('root').inert))

  // What the page never asks for, asked all the same.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const ask = async (kind, query, headers = { authorization: `Bearer ${token}` }) => {
    const res = await fetch(`${base}/api/read-${kind}?${query}`, { headers })
    return { status: res.status, body: await res.text() }
  }
  check('without a phone’s token nothing is read', (await ask('file', 'session=s_work&path=README.md', {})).status === 401 && (await ask('folder', 'session=s_work', {})).status === 401)
  const env = await ask('file', 'session=s_work&path=.env')
  check('a secret is not read, nor is it said to be there', env.status === 400 && !env.body.includes('do-not-show'), env.body.slice(0, 80))
  check('nor one in a folder of keys', (await ask('file', `session=s_work&path=${encodeURIComponent('.ssh/config')}`)).status === 400 && (await ask('folder', 'session=s_work&path=.ssh')).status === 400)
  for (const path of ['../outside.txt', '..\\outside.txt', join(userData, 'outside.txt'), '/etc/passwd', 'C:/Windows/win.ini']) {
    const answer = await ask('file', `session=s_work&path=${encodeURIComponent(path)}`)
    check(`outside the folder is not read (${path})`, answer.status === 400 && !answer.body.includes('outside the folder'), answer.body.slice(0, 80))
  }
  check('a folder up the tree is not listed', (await ask('folder', `session=s_work&path=${encodeURIComponent('..')}`)).status === 400)
  const none = await ask('file', 'session=s_none&path=README.md')
  check('a session that is not there has nothing', none.status === 200 && JSON.parse(none.body).file.why === 'missing', none.body.slice(0, 80))
  const ok = await ask('file', 'session=s_work&path=README.md')
  check('a file asked for properly is read', ok.status === 200 && JSON.parse(ok.body).file.text.includes('A line to read.'), ok.body.slice(0, 80))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

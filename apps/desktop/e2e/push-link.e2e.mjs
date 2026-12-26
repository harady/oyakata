// A push to a server that names the page to start a merge request on, as GitLab does: it can be opened from the
// Changes panel and from the phone, and no other address the server prints can. The server is a bare repository
// here that a stand-in `ssh` leads to. Hidden like layout.e2e.mjs; nothing goes out.
//
//   pnpm build && node e2e/push-link.e2e.mjs
//
// Linux and macOS only: on Windows a script cannot stand in for `ssh`. The addresses are looked at in unit tests there too.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

if (process.platform === 'win32') {
  console.log('skipped: on Windows a script cannot stand in for ssh')
  process.exit(0)
}
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder()
const bin = join(data, 'bin')
const bare = join(data, 'team', 'app.git')
mkdirSync(bin)
mkdirSync(bare, { recursive: true })
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\ncase "$last" in git-*) cd '${data}' && exec sh -c "$last";; esac\nexit 255\n`, { mode: 0o755 })
// Opened on a Mac, the app takes its PATH from the person's shell, whose startup files put the system's own first.
const home = join(data, 'home')
mkdirSync(home)
for (const file of ['.bash_profile', '.zprofile']) writeFileSync(join(home, file), `PATH='${bin}':$PATH\n`)
const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH }
const repo = join(data, 'app')
mkdirSync(repo)
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
git('init', '-q', '--bare', '-b', 'main', bare)
git('init', '-q', '-b', 'main')
for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git('config', key, value)
const commit = (words) => {
  writeFileSync(join(repo, 'README.md'), words + '\n')
  git('add', 'README.md')
  git('commit', '-qm', words)
}
commit('First')
git('remote', 'add', 'origin', 'git@gitlab.example.com:team/app.git')
git('push', '-q', '-u', 'origin', 'main')
git('remote', 'set-head', 'origin', 'main')
git('switch', '-qc', 'next')
commit('List the next run')
const PAGE = 'https://gitlab.example.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=next'
const answers = (...lines) => writeFileSync(join(bare, 'hooks', 'post-receive'), `#!/bin/sh\n${lines.map((l) => `echo '${l}'`).join('\n')}\n`, { mode: 0o755 })
const port = 20000 + Math.floor(Math.random() * 20000)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's_app', vendor: 'shell', cwd: repo, title: 'App work', createdAt: 1, lastActiveAt: Date.now() }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_app' } }],
  activeWorkbenchId: 'wb', settings: { mobile: true },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve(fn()).catch(() => false)) return true
  return false
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port) } })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('.sidebar')
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.getByRole('complementary', { name: 'Files, changes and history' })
  const push = async () => {
    await side.getByRole('button', { name: 'Push…', exact: true }).click()
    await page.getByRole('dialog', { name: 'Push branch to origin' }).getByRole('button', { name: 'Push to origin' }).click()
    await side.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  }
  const open = side.getByRole('button', { name: /^Open on / })
  answers('Maintenance tonight: https://gitlab.example.com/help', 'See https://elsewhere.example.com/team/app/-/merge_requests/new', '', 'To create a merge request for next, visit:', `  ${PAGE}`, '')
  await push()
  check('the page the server named can be opened', await until(async () => (await open.count()) === 1 && (await open.innerText()) === 'Open on gitlab.example.com' && (await open.getAttribute('title')) === PAGE), await side.innerText())
  await page.screenshot({ path: join(shots, 'push-link-desktop.png'), timeout: 10_000 }).catch(() => {})
  await open.click()
  const out = () => app.evaluate(() => globalThis.oyakataTestOpened)
  check('and it opens in the browser', await until(async () => (await out()) === PAGE), JSON.stringify(await out()))

  // On another branch, as switched to in a terminal, nothing of that push is left; back on its own it is there.
  const look = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const pushed = side.getByText('Branch pushed to origin.', { exact: true })
  git('switch', '-qc', 'other')
  await look()
  check('on another branch the page of the one before is gone', await until(async () => (await side.innerText()).includes('other') && !(await open.count()) && !(await pushed.count())), await side.innerText())
  commit('Something else')
  await look()
  await side.locator('[data-publish-next="push"]').waitFor()
  answers('To create a merge request for other, visit:', `  ${PAGE.replace(/next$/, 'other')}`)
  await push()
  check('and a push of that one has its own', await until(async () => (await open.getAttribute('title', { timeout: 1000 })) === PAGE.replace(/next$/, 'other')), await side.innerText())
  git('switch', '-q', 'next')
  await look()
  check('which is gone in turn', await until(async () => !(await open.count()) && !(await pushed.count())), await side.innerText())

  answers('See https://elsewhere.example.com/team/app/-/merge_requests/new')
  commit('Order the runs')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await side.locator('[data-publish-next="push"]').waitFor()
  await push()
  await new Promise((r) => setTimeout(r, 1000))
  check('a second push that names no page of its host offers none, nor the one before', (await open.count()) === 0)

  answers('To create a merge request for next, visit:', `  ${PAGE}`)
  commit('Say when it is late')
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const coming = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await coming
  phone.setDefaultTimeout(20_000)
  await phone.locator('.phone-session', { hasText: 'App work' }).click()
  const list = phone.getByRole('dialog', { name: 'Changes' })
  await until(async () => (await list.count()) > 0 || (await phone.locator('.phone-changes').click({ timeout: 2000 }), false), 30_000)
  await list.getByRole('button', { name: 'Push…' }).click()
  const sheet = phone.getByRole('dialog', { name: 'Push', exact: true })
  await sheet.getByRole('button', { name: 'Push 1 commit' }).click()
  const link = sheet.getByRole('link', { name: 'Open on gitlab.example.com' })
  check('on the phone, too', await until(async () => (await link.getAttribute('href', { timeout: 1000 })) === PAGE), await sheet.innerText())
  await phone.screenshot({ path: join(shots, 'push-link-phone.png'), timeout: 10_000 }).catch(() => {})
} catch (err) {
  check('the check ran to its end', false, String(err))
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)

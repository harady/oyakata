// End-to-end check of pushing from the phone's page: what is not pushed is said, where it goes and
// which commits is shown before the press, and only that is sent. Origin is a folder made for the
// test. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-push.e2e.mjs
//
// Runs hidden like mobile-commit.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const shotsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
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
const origin = join(userData, 'web-origin')
git('init', '-q', '--bare', '-b', 'main', origin)
git('remote', 'add', 'origin', origin)
git('push', '-q', 'origin', 'main')
git('switch', '-q', '-c', 'feature/next-run')
const commit = (file, subject) => {
  writeFileSync(join(repo, file), subject + '\n')
  git('add', '--', file)
  git('commit', '-q', '-m', subject)
}
commit('list.txt', 'List the next run')
commit('order.txt', 'Order the runs by time')
/** What origin has of a branch. */
const there = (branch = 'feature/next-run') => git('ls-remote', 'origin', 'refs/heads/' + branch).split('\t')[0]
const head = () => git('rev-parse', 'HEAD')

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
  phone.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)))
  await phone.locator('.phone-session', { hasText: 'Repo work' }).click()
  await phone.locator('.phone-changes').waitFor()
  const list = phone.getByRole('dialog', { name: 'Changes' })
  const sheet = phone.getByRole('dialog', { name: 'Push', exact: true })
  await until(async () => {
    if (await list.count()) return true
    await phone.locator('.phone-changes').click({ timeout: 2000 }).catch(() => {})
    return (await list.count()) > 0
  }, 30_000)
  const said = async () => (await sheet.innerText().catch(() => '')).replace(/\s+/g, ' ')
  const says = (words) => until(async () => (await said()).includes(words))
  const refresh = async () => {
    await list.getByRole('button', { name: 'Refresh' }).click()
    await until(async () => (await list.getByRole('button', { name: 'Refresh' }).innerText()) === 'Refresh')
  }
  const open = async () => {
    await until(async () => (await list.getByRole('button', { name: 'Push…' }).count()) === 1)
    await list.getByRole('button', { name: 'Push…' }).click()
    await sheet.waitFor()
  }

  check('the changes say how many commits are not pushed', await until(async () => (await list.innerText()).includes('Commits not pushed: 2')), (await list.innerText()).slice(0, 300))
  await shot('phone-push-1-list.png')
  await open()
  check('before anything goes, it shows where to, the branch and each commit', (await says('Order the runs by time')) && (await said()).includes('web-origin') && (await said()).includes('feature/next-run') && (await said()).includes('List the next run'), await said())
  check('and not where the folder is on the computer', !(await said()).includes(origin))
  check('looking sends nothing', there() === '')
  await shot('phone-push-2-look.png')

  // An agent commits while the person looks.
  commit('docs.txt', 'Say it in the docs')
  await sheet.getByRole('button', { name: 'Push 2 commits' }).click()
  check('a commit made meanwhile is not sent unseen', (await says('changed after you looked. Nothing was sent.')) && there() === '', await said())
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  await sheet.getByRole('button', { name: 'Push 3 commits' }).click()
  check('read again, and pushed', (await says('Pushed 3 commits.')) && there() === head(), await said())
  await shot('phone-push-3-sent.png')
  await sheet.getByRole('button', { name: 'Back to changes' }).click()
  check('back on the list, there is nothing to push', await until(async () => (await sheet.count()) === 0 && (await list.count()) === 1 && (await list.getByRole('button', { name: 'Push…' }).count()) === 0))

  // Pushed on the computer while the list still offers it.
  commit('more.txt', 'Say more')
  await refresh()
  await until(async () => (await list.getByRole('button', { name: 'Push…' }).count()) === 1)
  git('push', '-q', 'origin', 'HEAD')
  await list.getByRole('button', { name: 'Push…' }).click()
  check('with nothing left to push it says so, and leads back', (await says('There is nothing to push.')) && (await sheet.locator('.phone-to-push').getByRole('button').allInnerTexts()).join('|') === 'Back to changes', await said())
  await shot('phone-push-3-nothing.png')
  await sheet.getByRole('button', { name: 'Back to changes' }).click()
  await until(async () => (await sheet.count()) === 0)

  // Committed on the phone: the next step is right there, and still asks first.
  writeFileSync(join(repo, 'list.txt'), 'List every run\n')
  await refresh()
  await list.getByRole('button', { name: 'Commit all changes' }).click()
  await list.getByRole('textbox', { name: 'Commit message' }).fill('List every run')
  await list.getByRole('button', { name: 'Commit', exact: true }).click()
  check('after a commit, Push… is offered under it, once', await until(async () => (await list.getByRole('status').innerText().catch(() => '')) === 'Committed.' && (await list.getByRole('button', { name: 'Push…' }).count()) === 1), (await list.innerText()).slice(0, 400))
  // Its answer is lost, though it arrived.
  await phone.route('**/api/git-push', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await open()
  await sheet.getByRole('button', { name: 'Push 1 commit' }).click()
  check('with no answer it says it does not know', await says('It is not known whether the push arrived.'), await said())
  await shot('phone-push-4-unknown.png')
  await sheet.getByRole('button', { name: 'Check whether it arrived' }).click()
  check('asked, origin says it arrived', (await says('Pushed 1 commit.')) && there() === head(), await said())
  await phone.unroute('**/api/git-push')
  await sheet.getByRole('button', { name: 'Back to changes' }).click()

  // The connection breaks before it reaches the computer.
  commit('more.txt', 'Add more')
  await refresh()
  const before = there()
  await phone.route('**/api/git-push', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await open()
  await sheet.getByRole('button', { name: 'Push 1 commit' }).click()
  await says('It is not known whether the push arrived.')
  await phone.unroute('**/api/git-push')
  await sheet.getByRole('button', { name: 'Check whether it arrived' }).click()
  check('one that did not arrive is said to be so, and can be sent', (await says('The commits did not reach origin.')) && there() === before, await said())
  await sheet.getByRole('button', { name: 'Push 1 commit' }).click()
  check('and goes when pressed again', (await says('Pushed 1 commit.')) && there() === head(), await said())
  await sheet.getByRole('button', { name: 'Back to changes' }).click()

  // Origin and this branch have gone separate ways.
  git('commit', '-q', '--amend', '-m', 'Add more, in other words')
  await refresh()
  await open()
  check('with other commits on origin there is no button to push', (await says('Origin has other commits. Nothing was sent.')) && (await sheet.getByRole('button', { name: /^Push/ }).count()) === 0, await said())
  await phone.goBack()
  check('the phone’s back leaves the push, not the changes', await until(async () => (await sheet.count()) === 0 && (await list.count()) === 1))
  git('reset', '-q', '--hard', 'origin/feature/next-run')

  commit('.env', 'Settings')
  await refresh()
  await open()
  check('a file that looks like a secret is left for the computer', (await says('looks like a secret or a key. Push on the computer.')) && (await sheet.getByRole('button', { name: /^Push/ }).count()) === 0, await said())
  await sheet.getByRole('button', { name: 'Back to changes' }).click()
  git('reset', '-q', '--hard', 'origin/feature/next-run')

  git('switch', '-q', 'main')
  commit('hotfix.txt', 'Fix it now')
  await refresh()
  await open()
  check('on the default branch it says it goes straight in, and the button names it', (await says('main is the default branch. This goes straight in, without a pull request.')) && (await sheet.getByRole('button', { name: 'Push 1 commit to main' }).count()) === 1, await said())
  await shot('phone-push-5-default.png')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  check('cancelled, nothing went', (await until(async () => (await sheet.count()) === 0)) && there('main') !== head())

  // The same in Japanese, whose words are longer on a narrow screen.
  await page.evaluate(() => window.oyakata.setLanguage('ja'))
  git('switch', '-q', 'feature/next-run')
  commit('ja-1.txt', '次に動く時刻を一覧に出す')
  commit('ja-2.txt', '時刻の並びを直す')
  writeFileSync(join(repo, 'list.txt'), 'Not committed\n')
  const inJapanese = async () => {
    await phone.reload()
    await phone.locator('.phone-session', { hasText: 'Repo work' }).click()
    await phone.locator('.phone-changes').click()
    await phone.getByRole('button', { name: 'プッシュ…' }).click()
    return phone.getByRole('dialog', { name: 'プッシュ', exact: true })
  }
  let ja = await inJapanese()
  const jaSays = (words) => until(async () => (await ja.innerText()).includes(words))
  check('in Japanese it says what goes, and what is not committed and stays', (await jaSays('2 件のコミットをプッシュ')) && (await jaSays('コミットしていない変更 1 件は送りません。')), await ja.innerText().catch(() => 'none'))
  await shot('phone-push-6-ja-look.png')
  await phone.route('**/api/git-push', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await ja.getByRole('button', { name: '2 件のコミットをプッシュ' }).click()
  check('and that it does not know', await jaSays('プッシュできたか分かりません。'))
  await shot('phone-push-7-ja-unknown.png')
  await phone.unroute('**/api/git-push')
  git('checkout', '-q', '--', 'list.txt')
  git('switch', '-q', 'main')
  ja = await inJapanese()
  check('and that main is the default branch', await jaSays('main はデフォルトのブランチです。'), await ja.innerText().catch(() => 'none'))
  await shot('phone-push-8-ja-default.png')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

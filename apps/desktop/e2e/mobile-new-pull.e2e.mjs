// End-to-end check of making a pull request from the phone's page: offered once the branch is on
// origin and has none, it says where, from what into what and as whom; the session's agent can write
// its words; it is made once; one that is not as it was shown is not made; and with no answer the
// screen says that it is not known and offers to look. GitHub is a stand-in; nothing is written to it.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/mobile-new-pull.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const ONLINE = 'https://github.com/example/web.git'
// Pushed to a folder; from then on origin is said to be on GitHub, which is stood in for.
const hook = join(repo, '.git', 'hooks', 'pre-push')
writeFileSync(hook, '#!/bin/sh\ngit remote set-url origin ' + ONLINE + '\n')
chmodSync(hook, 0o755)
const head = () => git('rev-parse', 'HEAD')

const pulls = join(userData, 'pulls.json')
writeFileSync(pulls, '[]')
const github = join(userData, 'create.json')
const holds = (more = {}) => writeFileSync(github, JSON.stringify({ login: 'dana', repo: 'example/web', base: 'main', published: head(), url: 'https://github.com/example/web/pull/12', ...more }))
holds()
const writes = () => existsSync(github + '.writes') ? readFileSync(github + '.writes', 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : []

// The agent: run once for the words, it gives these, and notes the folder of its account; as the session's own it waits.
const agent = join(userData, 'agent.mjs')
const second = join(userData, 'second')
mkdirSync(second)
const home = join(userData, 'home.txt')
writeFileSync(agent, `import { readFileSync, writeFileSync } from 'node:fs'
if (!process.argv.includes('-p')) setInterval(() => {}, 1000)
else {
  readFileSync(0, 'utf8')
  writeFileSync(${JSON.stringify(home)}, process.env.CLAUDE_CONFIG_DIR ?? '')
  process.stdout.write('Show when each run is next\\n\\nEach row says when it runs next.\\n')
}
`)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_repo', vendor: 'claude', cwd: repo, title: 'Repo work', createdAt: 1, lastActiveAt: RECENT, account: { name: 'Second', folder: second }, worktree: { root: repo, path: repo, branch: 'feature/next-run' } }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: `node "${agent}"` } },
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
  env: { ...process.env, CLAUDE_CONFIG_DIR: userData, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', OYAKATA_MOBILE_PORT: String(port),
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_CREATE_PR: github },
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
  const pushing = phone.getByRole('dialog', { name: 'Push', exact: true })
  const sheet = phone.getByRole('dialog', { name: 'Create pull request' })
  await until(async () => {
    if (await list.count()) return true
    await phone.locator('.phone-changes').click({ timeout: 2000 }).catch(() => {})
    return (await list.count()) > 0
  }, 30_000)
  const said = async () => (await sheet.innerText().catch(() => '')).replace(/\s+/g, ' ')
  const says = (words) => until(async () => (await said()).includes(words))
  const buttons = async () => (await sheet.locator('.phone-pull').getByRole('button').allInnerTexts()).join('|')
  const title = sheet.getByRole('textbox', { name: 'Pull request title' })
  const body = sheet.getByRole('textbox', { name: 'Pull request description' })
  const offer = list.getByRole('button', { name: 'Create pull request…' })
  const open = async () => {
    await offer.click()
    await title.waitFor()
  }
  const refresh = async () => {
    await list.getByRole('button', { name: 'Refresh' }).click()
    await until(async () => (await list.getByRole('button', { name: 'Refresh' }).innerText()) === 'Refresh')
  }

  await until(async () => (await list.getByRole('button', { name: 'Push…' }).count()) === 1)
  check('with commits not pushed, pushing is offered and no pull request', (await offer.count()) === 0, (await list.innerText()).slice(0, 300))
  await list.getByRole('button', { name: 'Push…' }).click()
  await pushing.getByRole('button', { name: 'Push 1 commit' }).click()
  const next = pushing.getByRole('button', { name: 'Create pull request…' })
  check('right after the push it is offered', await until(async () => (await next.count()) === 1), await pushing.innerText())
  await shot('mobile-new-pull-1-pushed.png')
  await next.click()
  check('it says where, from which branch into which, and as whom', (await says('example/web')) && (await said()).includes('feature/next-run → main') && (await said()).includes('as @dana using gh'), await said())
  check('the title is there to change, and nothing is made by looking', (await title.inputValue()) === 'feature/next-run' && writes().length === 0)
  check('it is no draft at first', (await buttons()) === 'Generate with AI|Create pull request|Cancel' && !(await sheet.getByRole('checkbox').isChecked()), await buttons())
  await shot('mobile-new-pull-2-look.png')
  // A short screen, or one the keyboard leaves little of: the fields keep their height, and the rest scrolls.
  const tall = (height) => app.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500).setSize(390, height), height)
  await tall(520)
  await phone.waitForFunction(() => innerHeight <= 520)
  const fields = await sheet.locator('.phone-pull-field').evaluateAll((all) => all.map((f) => [f.clientHeight, f.scrollHeight, f.lastElementChild.clientHeight]))
  check('on a short screen no field is squeezed over the next', fields.length === 2 && fields.every(([has, needs]) => has >= needs) && fields[1][2] >= 80, JSON.stringify(fields))
  await shot('mobile-new-pull-2-short.png')
  await tall(844)
  await phone.waitForFunction(() => innerHeight > 520)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  check('one step back are the changes, which offer it too', await until(async () => (await sheet.count()) === 0 && (await pushing.count()) === 0 && (await offer.count()) === 1), (await list.innerText()).slice(0, 300))
  await shot('mobile-new-pull-3-list.png')

  await open()
  await sheet.getByRole('button', { name: 'Generate with AI' }).click()
  check('the session’s agent writes the words, and posts nothing', (await until(async () => (await title.inputValue()) === 'Show when each run is next', 30_000)) && (await body.inputValue()) === 'Each row says when it runs next.' && writes().length === 0, await said())
  check('with the account of the session', readFileSync(home, 'utf8') === second)
  await title.fill('')
  check('with no title there is nothing to press', await sheet.getByRole('button', { name: 'Create pull request' }).isDisabled())
  await title.fill('Show the next run')
  await sheet.getByRole('checkbox', { name: 'Create as draft' }).check()
  check('chosen, the button says it is a draft', (await buttons()).includes('|Create draft pull request|'), await buttons())
  await shot('mobile-new-pull-4-draft.png')
  await sheet.getByRole('checkbox', { name: 'Create as draft' }).uncheck()

  // The phone's back button can leave a pending creation. Its reply must spare a newer title.
  let pendingCreation
  await phone.route('**/api/new-pull', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    pendingCreation = route
  })
  await sheet.getByRole('button', { name: 'Create pull request' }).click()
  await until(async () => !!pendingCreation)
  await phone.evaluate(() => history.back())
  await sheet.waitFor({ state: 'hidden' })
  await open()
  await title.fill('Another title')
  await pendingCreation.fulfill({ json: { ok: true } })
  await phone.unroute('**/api/new-pull')
  await phone.evaluate(() => history.back())
  await sheet.waitFor({ state: 'hidden' })
  await open()
  check('the earlier creation left the newer title in place', await title.inputValue() === 'Another title')
  await title.fill('Show the next run')

  // An agent commits, and the account changes, while the person looks.
  commit('docs.txt', 'Say it in the docs')
  await sheet.getByRole('button', { name: 'Create pull request' }).click()
  check('a commit made meanwhile stops it', (await says('The commits changed after you looked.')) && writes().length === 0 && (await buttons()) === 'Read how it is now|Cancel', await said())
  await shot('mobile-new-pull-5-changed.png')
  git('reset', '-q', '--hard', 'HEAD~1')
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  await title.waitFor()
  check('read again, what was written is still there', (await title.inputValue()) === 'Show the next run' && (await body.inputValue()) === 'Each row says when it runs next.')
  holds({ login: 'someone-else' })
  await sheet.getByRole('button', { name: 'Create pull request' }).click()
  check('another account stops it', (await says('The GitHub account changed after you looked.')) && writes().length === 0, await said())
  holds()
  await sheet.getByRole('button', { name: 'Read how it is now' }).click()
  await title.waitFor()

  // The connection breaks before it reaches the computer.
  await phone.route('**/api/new-pull', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await sheet.getByRole('button', { name: 'Create pull request' }).click()
  check('with no answer it says it does not know, and there is no button to make it', (await says('It is not known whether the pull request was made.')) && (await buttons()) === 'Check how it stands', await said())
  await shot('mobile-new-pull-6-unknown.png')
  await phone.unroute('**/api/new-pull')
  await sheet.getByRole('button', { name: 'Check how it stands' }).click()
  check('one that was not made is said to be so', (await says('The pull request was not made. You can try again.')) && (await title.inputValue()) === 'Show the next run', await said())

  // GitHub gives no answer to the computer, and is not to be read either: then it had made it.
  holds({ reply: 'lost' })
  await sheet.getByRole('button', { name: 'Create pull request' }).click()
  await says('GitHub did not answer.')
  check('asked for once', writes().length === 1)
  // Another one than ours.
  holds({ open: { number: 11, title: 'By an agent', html_url: 'https://github.com/example/web/pull/11' } })
  await sheet.getByRole('button', { name: 'Check how it stands' }).click()
  check('one that is there already is shown, with no button to make another', (await says('This branch already has an open pull request. #11 By an agent')) && (await buttons()) === 'Back to the changes', await said())
  await shot('mobile-new-pull-7-there.png')
  await sheet.getByRole('button', { name: 'Back to the changes' }).click()
  check('the changes show it, and offer no other', await until(async () => (await list.getByText('By an agent').count()) === 1 && (await offer.count()) === 0), (await list.innerText()).slice(0, 300))

  // The list has had that one, then it is gone, and this one is made: pressed twice, made once.
  writeFileSync(pulls, JSON.stringify([{ number: 11, title: 'By an agent', url: 'https://github.com/example/web/pull/11', state: 'CLOSED', isDraft: false,
    headRefName: 'feature/next-run', updatedAt: '2026-12-01T00:00:00Z' }]))
  await page.evaluate((root) => window.oyakata.pullRequests([root]), repo)
  writeFileSync(pulls, '[{}]')
  await page.evaluate((root) => window.oyakata.pullRequests([root]), repo)
  holds({ reply: 'hold' })
  await refresh()
  await until(async () => (await offer.count()) === 1)
  await open()
  check('what was written waited meanwhile', (await title.inputValue()) === 'Show the next run', await title.inputValue())
  await sheet.locator('.phone-pull .phone-start').dblclick()
  await until(async () => writes().length > 1)
  check('while it is made nothing can be pressed', (await sheet.locator('.phone-pull button:enabled').count()) === 0, await buttons())
  writeFileSync(github + '.ready', '')
  check('made, the changes say so over it', await until(async () => (await sheet.count()) === 0 && (await list.getByRole('status').innerText()) === 'Pull request created.' && (await list.innerText()).includes('Show the next run')), (await list.innerText()).slice(0, 300))
  check('once, with the words written on the phone', writes().length === 2 && writes()[1].title === 'Show the next run' && writes()[1].body === 'Each row says when it runs next.' && writes()[1].head === 'feature/next-run' && !('draft' in writes()[1]), JSON.stringify(writes()))
  await shot('mobile-new-pull-8-made.png')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

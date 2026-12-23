// End-to-end check of starting a session from a pull request on the items' page that no session works
// on: the New session page opens set to a worktree on its branch, and nothing is fetched or started
// until the person starts it. A repository nobody trusted is asked about first, and a pull request from
// a fork is asked about by itself, also in a trusted repository.
//
//   pnpm build && node e2e/pull-request-start-session.e2e.mjs
//
// The remote is a folder and gh is stood in for by files; the agent is a stand-in for Claude Code that
// writes down what is typed to it.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const data = tempFolder()
const file = (name, value) => {
  const path = join(data, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })

// A repository with a session on one branch; its remote has another pull request's branch, and one from
// a fork, kept there only as the pull request's ref.
const remote = join(data, 'origin.git')
git(data, 'init', '-q', '--bare', '-b', 'main', remote)
const app = join(data, 'app')
mkdirSync(app)
git(app, 'init', '-q', '-b', 'main')
git(app, 'commit', '-q', '--allow-empty', '-m', 'first')
git(app, 'remote', 'add', 'origin', remote)
git(app, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/app.git')
const other = join(data, 'other')
git(data, 'clone', '-q', app, other)
for (const [branch, name, ref] of [['review-me', 'REVIEW.md', 'refs/heads/feature/review-me'], ['forked', 'FORK.md', 'refs/pull/8/head']]) {
  git(other, 'switch', '-q', '-c', branch, 'origin/main')
  writeFileSync(join(other, name), 'written by someone else\n')
  git(other, 'add', name)
  git(other, 'commit', '-q', '-m', name)
  git(other, 'push', '-q', remote, `HEAD:${ref}`)
}
const mine = join(data, 'app-mine')
git(app, 'worktree', 'add', '-q', '-b', 'mine', mine)

// A title anyone can write, with marks nobody sees (one turns the text after it round), and how it is to be shown.
const STRANGE = 'From a \u202estranger\u200b'
const SEEN = 'From a \\u{202e}stranger\\u{200b}'
const LONG = 'サインインの画面の説明を直し、長い題名が狭い所でどう折り返すかも見られるようにする'
const url = (n) => `https://github.com/example/app/pull/${n}`
const listed = (number, headRefName, title, isCrossRepository = false) => ({ headRefName, number, state: 'OPEN', isDraft: false, url: url(number), updatedAt: '2026-11-30T00:00:00Z', title, isCrossRepository })
const pulls = file('pulls.json', { app: [listed(5, 'mine', 'My own'), listed(7, 'feature/review-me', 'Review me'), listed(8, 'main', STRANGE, true)] })
const pulled = () => ({
  7: { number: 7, title: 'Review me', state: 'OPEN', isDraft: false, url: url(7), headRefName: 'feature/review-me', isCrossRepository: false },
  9: { number: 9, title: LONG, state: 'OPEN', isDraft: false, url: url(9), headRefName: 'words', headRefOid: 'c'.repeat(40), isCrossRepository: true, author: { login: 'cal' } },
  8: { number: 8, title: STRANGE, state: 'OPEN', isDraft: false, url: url(8), headRefName: 'main', headRefOid: git(other, 'rev-parse', 'forked').trim(), isCrossRepository: true, author: { login: 'cal' } },
})
const view = file('view.json', pulled())
const node = (number, title, login) => ({ number, title, url: url(number), state: 'OPEN', isDraft: false, updatedAt: new Date(Date.now() - number * 60_000).toISOString(), author: { login }, mergeable: 'MERGEABLE', reviewDecision: null,
  statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } })
const personal = file('personal.json', { data: { mine: { nodes: [node(5, 'My own', 'me')] }, asked: { nodes: [node(7, 'Review me', 'bea'), node(8, STRANGE, 'cal'), node(9, LONG, 'cal')] } } })

const typed = join(data, 'typed.txt')
const agent = file('stand-in-claude.mjs', `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
process.stdout.write('stand-in agent ready\\r\\n> ')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typed)}, d))
`)
mkdirSync(join(data, 'claude-home'))
file('state.json', {
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_mine', vendor: 'claude', cwd: mine, title: 'Own work', createdAt: 1, view: 'terminal', launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions', existingWorktree: { root: app, path: mine, branch: 'mine' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_mine', tabs: ['s_mine'] } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${agent}'` } },
})

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const sessions = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).sessions
const started = () => sessions().filter((s) => !s.draft && s.id !== 's_mine')
const branches = () => git(app, 'branch', '--format=%(refname:short)').trim().split(/\r?\n/).sort().join(' ')

// Without what lets checks start agents anywhere: whether a folder is trusted is asked here.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const launch = (language = 'en') => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: {
    ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, CLAUDE_CONFIG_DIR: join(data, 'claude-home'), CODEX_HOME: join(data, 'codex-home'),
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_VIEW: view, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}), OYAKATA_E2E_PERSONAL_PULL_REQUESTS: personal,
  },
})
let running = await launch()
const shot = async (name) => writeFileSync(join(shotsDir, name), Buffer.from(await running.evaluate(async ({ BrowserWindow }) => {
  const wc = BrowserWindow.getAllWindows()[0].webContents
  wc.invalidate()
  await new Promise((r) => setTimeout(r, 400))
  return (await wc.capturePage()).toPNG().toString('base64')
}), 'base64'))

try {
  let page = await running.firstWindow()
  const openRow = async (n) => {
    await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click({ timeout: 40_000 })
    const tab = page.locator('.items-page').getByRole('radio', { name: /^Pull requests/ })
    if (await tab.count()) await tab.click()
    const row = page.locator('.items-row', { hasText: `#${n}` })
    await row.waitFor({ timeout: 30_000 })
    if ((await row.locator('.items-pick').getAttribute('aria-expanded')) !== 'true') await row.locator('.items-pick').click()
    return row
  }
  const start = (row) => row.getByRole('button', { name: 'Start session' })
  const draft = () => page.locator('.new-page')
  const message = () => draft().locator('.composer-box textarea')
  const says = async (text) => until(async () => (await message().inputValue().catch(() => '')).includes(text))
  const inTerminal = () => draft().getByRole('button', { name: /Start in the terminal/ }).click()

  const own = await openRow(5)
  check('one a session works on opens that session, and starts no other', (await own.getByRole('button', { name: 'Open session' }).count()) === 1 && (await start(own).count()) === 0)

  const review = await openRow(7)
  await shot('pull-request-start-session.png')
  await start(review).click()
  check('one of no session opens the New session page with a first message about it', await says(url(7)), await message().inputValue().catch(() => 'no page'))
  const note = () => draft().locator('.composer-note[role="note"]', { hasText: '#7' })
  check('it says it starts on the branch of that pull request, with its title', await note().waitFor({ timeout: 10_000 }).then(() => true, () => false) && (await note().innerText()).includes('Review me'), await draft().innerText())
  check('the title, which others wrote, is not in the message', !(await message().inputValue()).includes('Review me'))
  check('in a new worktree', (await draft().locator('.worktree-chip').innerText()).includes('New worktree'))
  await shot('pull-request-start-session-page.png')
  check('nothing is fetched or started yet', branches() === 'main mine' && started().length === 0, branches())
  await message().fill(`Look at ${url(7)} for me`)

  await start(await openRow(8)).click()
  check('another one takes a page of its own', await says(url(8)) && await until(() => sessions().filter((s) => s.draft).length === 2), String(sessions().filter((s) => s.draft).length))

  // The app closed and opened again: the page is still for its pull request.
  await closeApp(running)
  running = await launch()
  page = await running.firstWindow()
  await start(await openRow(7)).click()
  check('after the app is opened again, its page is as it was left', await says('Look at') && await note().waitFor({ timeout: 10_000 }).then(() => true, () => false), await draft().innerText())

  const question = (name) => draft().getByRole('alertdialog', { name })
  await inTerminal()
  check('a repository nobody trusted is asked about first', await question('Trust this folder?').waitFor({ timeout: 15_000 }).then(() => true, () => false) && branches() === 'main mine', branches())
  await question('Trust this folder?').getByRole('button', { name: 'Trust this folder' }).click()
  const on = (branch) => started().find((s) => (s.worktreeOnBranch ?? s.worktree)?.branch === branch)
  check('trusted, it starts in a worktree on the pull request’s branch', await until(() => !!on('feature/review-me'), 40_000) && existsSync(join(on('feature/review-me').cwd, 'REVIEW.md')), JSON.stringify(started()))
  check('and is given the message', await until(() => existsSync(typed) && readFileSync(typed, 'utf8').includes('for me'), 20_000))

  // From a fork: the repository is trusted by now, what a stranger wrote is not.
  await start(await openRow(8)).click()
  await says(url(8))
  await inTerminal()
  const said = await draft().locator('.composer-note[role="note"]').innerText()
  check('marks in a title that would not be seen are spelled out', said.includes(SEEN), said)
  const fork = question('Trust this pull request?')
  check('one from a fork is asked about by itself, though the repository is trusted', await fork.waitFor({ timeout: 15_000 }).then(() => true, () => false) && (await fork.innerText()).includes(`${SEEN} · @cal`), await draft().innerText().catch(() => 'no page'))
  check('before anything of it is here', !branches().includes('pr-8') && !on('pr-8'), branches())
  const sidebar = await page.locator('.sidebar').innerText()
  check('the sidebar says that it is asked, not that it failed', sidebar.includes('Trust this pull request?') && !sidebar.includes('failed'), sidebar)
  await shot('pull-request-start-session-fork.png')
  await start(await openRow(8)).click()
  check('asked for again meanwhile, the same page is shown with its question', await fork.waitFor({ timeout: 10_000 }).then(() => true, () => false) && (await page.locator('.pane .tab-title', { hasText: 'New session' }).count()) === 1)
  // Pushed to while the question is there: what was asked about is not what would be fetched.
  const asked = git(other, 'rev-parse', '--short=7', 'forked').trim()
  check('the question names the commit', (await fork.innerText()).includes(asked), await fork.innerText())
  writeFileSync(join(other, 'LATER.md'), 'pushed after the question\n')
  git(other, 'add', 'LATER.md')
  git(other, 'commit', '-q', '-m', 'later')
  git(other, 'push', '-q', remote, 'HEAD:refs/pull/8/head')
  file('view.json', pulled())
  await fork.getByRole('button', { name: 'Trust this pull request' }).click()
  check('pushed to since, it is asked about again', await until(async () => (await fork.innerText().catch(() => '')).includes('It has changed since you answered.')) && !(await fork.innerText()).includes(asked) && !branches().includes('pr-8'), await draft().innerText().catch(() => 'no page'))
  await shot('pull-request-start-session-changed.png')
  await fork.getByRole('button', { name: 'Trust this pull request' }).click()
  check('trusted, it starts on a local branch of its number', await until(() => !!on('pr-8'), 40_000) && existsSync(join(on('pr-8').cwd, 'FORK.md')), JSON.stringify(started()))

  const again = await openRow(8)
  await page.locator('.items-page').getByRole('button', { name: 'Refresh' }).click()
  check('and the list knows the session works on it', await until(async () => (await again.getByRole('button', { name: 'Open session' }).count()) === 1 && (await start(again).count()) === 0), await again.innerText())
  // In Japanese too: the button, the page and the question.
  await closeApp(running)
  running = await launch('ja')
  page = await running.firstWindow()
  await page.locator('.sidebar .side-nav', { hasText: '案件' }).click({ timeout: 40_000 })
  await page.locator('.items-page').getByRole('radio', { name: /^プルリクエスト/ }).click({ timeout: 5000 }).catch(() => {})
  const ninth = page.locator('.items-row', { hasText: '#9' })
  await ninth.locator('.items-pick').click({ timeout: 30_000 })
  await shot('pull-request-start-session-ja.png')
  await ninth.getByRole('button', { name: 'セッションを開始' }).click()
  await says(url(9))
  await draft().locator('.composer-note[role="note"]', { hasText: '#9' }).waitFor({ timeout: 10_000 }).catch(() => {})
  await shot('pull-request-start-session-page-ja.png')
  await draft().getByRole('button', { name: /ターミナルで開始/ }).click()
  check('in Japanese, one from a fork is asked about too', await question('このプルリクエストを信頼しますか？').waitFor({ timeout: 15_000 }).then(() => true, () => false), await draft().innerText())
  await shot('pull-request-start-session-fork-ja.png')
} finally {
  await closeApp(running).catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

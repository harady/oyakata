// The pull requests on the items' page for someone who works in ordinary folders, without worktrees: the
// repositories of those folders count too, one opens in the app, and none is said to be there only when
// all could be read.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder()
const file = (name, value) => {
  writeFileSync(join(data, name), JSON.stringify(value))
  return join(data, name)
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true })
// One on its default branch, one with a branch of its own checked out, and one that is not on GitHub.
for (const name of ['docs', 'site', 'local']) {
  mkdirSync(join(data, name))
  git(join(data, name), 'init', '-q', '-b', 'main')
  git(join(data, name), 'commit', '-q', '--allow-empty', '-m', 'first')
  if (name !== 'local') git(join(data, name), 'remote', 'add', 'origin', `https://github.com/example/${name}.git`)
}
// A fork: what asks for a review is where it was made from.
git(join(data, 'docs'), 'remote', 'set-url', 'origin', 'https://github.com/me/docs.git')
git(join(data, 'docs'), 'remote', 'add', 'upstream', 'https://github.com/example/docs.git')
git(join(data, 'site'), 'switch', '-q', '-c', 'fix/menu')

const url = (repo, n) => `https://github.com/example/${repo}/pull/${n}`
const pulls = file('pulls.json', { site: [{ number: 4, title: 'Close the menu with Esc', url: url('site', 4), state: 'OPEN', isDraft: false, headRefName: 'fix/menu', headRepositoryOwner: { login: 'example' }, updatedAt: '2026-12-01T00:00:00Z' }] })
const node = (repo, number, title, login, more = {}) => ({ number, title, url: url(repo, number), state: 'OPEN', isDraft: false, updatedAt: new Date(Date.now() - number * 60_000).toISOString(), author: { login }, mergeable: 'MERGEABLE', reviewDecision: null,
  statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] } }, ...more })
const answer = (asked) => ({ data: { mine: { nodes: asked ? [node('site', 4, 'Close the menu with Esc', 'me')] : [] }, asked: { nodes: asked ? [node('docs', 9, 'Explain the settings', 'bea', { reviewDecision: 'REVIEW_REQUIRED' })] : [] } } })
const personal = file('personal.json', answer(true))
const sessions = [
  { id: 's_docs', vendor: 'shell', cwd: join(data, 'docs'), title: 'Docs', createdAt: 1 },
  { id: 's_site', vendor: 'shell', cwd: join(data, 'site'), title: 'Menu work', createdAt: 2 },
  { id: 's_local', vendor: 'shell', cwd: join(data, 'local'), title: 'Notes', createdAt: 3 },
]
const start = (list) => file('state.json', { version: 2, sessions: list, workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_docs', tabs: ['s_docs'] } }], activeWorkbenchId: 'wb' })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const env = { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PERSONAL_PULL_REQUESTS: personal, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}),
  OYAKATA_E2E_PULL_REQUEST_VIEW: file('view.json', { 9: { description: 'What each setting does.', comments: [], reviews: [] } }),
  OYAKATA_E2E_PULL_REQUEST_REVIEW: file('review.json', { answer: { data: { viewer: { login: 'me' }, repository: { pullRequest: { headRefOid: 'a'.repeat(40), state: 'OPEN', author: { login: 'bea' }, reviews: { nodes: [] } } } } } }) }
const launch = async () => {
  const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click({ timeout: 40_000 })
  const list = page.locator('.items-page')
  if (await list.getByRole('radio', { name: /^Pull requests/ }).getAttribute('aria-checked') !== 'true') await list.getByRole('radio', { name: /^Pull requests/ }).click()
  return { app, page, list }
}

start(sessions)
let { app, page, list } = await launch()
try {
  const row = (n) => list.locator('.items-row', { hasText: `#${n}` })
  check('what asks for a review in a repository of an ordinary folder is listed', await until(async () => /docs #9 Explain the settings Asks for your review/.test((await row(9).allInnerTexts()).join(' ').replace(/\s+/g, ' '))), await list.innerText())
  check('the one of the branch checked out in a folder is that session’s', /Menu work/.test(await row(4).innerText()), await row(4).innerText())
  check('nothing is said to be unread: a repository that is not on GitHub has none', !(await list.innerText()).includes('Could not be read'), await list.innerText())
  await row(9).locator('.items-pick').click()
  const names = (n) => row(n).locator('.items-actions button').allInnerTexts()
  check('one of no session can be read here, or worked on', JSON.stringify(await names(9)) === JSON.stringify(['Show pull request', 'Open on GitHub', 'Start session']), JSON.stringify(await names(9)))
  await captureWindow(app, join(shots, 'items-plain-folders.png'))
  await row(9).getByRole('button', { name: 'Show pull request' }).click()
  const view = page.getByRole('dialog', { name: 'Pull request #9' })
  check('it opens in the app, with what it is about', await until(async () => (await view.innerText().catch(() => '')).includes('What each setting does.')), await view.innerText().catch(() => 'not shown'))
  check('and can be reviewed there', await view.getByRole('button', { name: 'Write a review' }).isEnabled())
  await captureWindow(app, join(shots, 'items-plain-folders-view.png'))
  await view.getByRole('button', { name: 'Close', exact: true }).first().click()
  check('closed, the list is there as it was', (await view.count()) === 0 && (await row(9).locator('.items-actions').count()) === 1)
  await row(4).locator('.items-pick').click()
  check('one with a session goes to it, and needs no other', (await names(4)).includes('Open session') && !(await names(4)).includes('Start session'), JSON.stringify(await names(4)))

  // Reviewed from here, it no longer waits for the person: the list says so at once, under the view.
  await row(9).locator('.items-pick').click()
  await row(9).getByRole('button', { name: 'Show pull request' }).click()
  await view.getByRole('button', { name: 'Write a review' }).click()
  await view.getByRole('textbox', { name: 'What you think of the whole' }).fill('Clear now')
  const submit = view.locator('.pr-review').getByRole('button', { name: 'Submit review' })
  await until(() => submit.isEnabled())
  writeFileSync(personal, JSON.stringify(answer(false)))
  await submit.click()
  await view.locator('.pr-review-sent').waitFor()
  check('one reviewed from here leaves the list, and its view stays', await until(async () => (await row(9).count()) === 0) && (await view.count()) === 1, await list.innerText())
  await view.getByRole('button', { name: 'Close', exact: true }).first().click()
  await closeApp(app)

  // A session in a folder on a machine that is not connected: what is there is not known.
  writeFileSync(personal, JSON.stringify(answer(false)))
  start([sessions[0], { id: 's_far', vendor: 'shell', cwd: 'ssh://no-such-machine.invalid/home/me/far-api', title: 'Far', createdAt: 4 }])
  ;({ app, page, list } = await launch())
  check('a repository on a machine that is not connected is said not to be read', await until(async () => (await list.innerText()).includes('Could not be read: far-api')), await list.innerText())
  check('and then it is not said that there are none', !(await list.innerText()).includes('No open pull requests.'), await list.innerText())
  await captureWindow(app, join(shots, 'items-plain-folders-unread.png'))
} finally {
  await closeApp(app).catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

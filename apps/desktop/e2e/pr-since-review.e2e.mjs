// After commits came on top of the ones a person reviewed, the files of a pull request can be narrowed
// to what is new since then: without what another branch brought in, with comments only on lines of
// the pull request, and with all of it when the branch was written anew.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const repo = join(data, 'app')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'first')
const tree = join(data, 'loader')
git('worktree', 'add', '-q', '-b', 'feature/loader', tree)

const pulls = file('prs.json', [{ number: 7, title: 'Fix the loader', url: 'https://github.com/example/app/pull/7', state: 'OPEN', isDraft: false, headRefName: 'feature/loader', updatedAt: '2026-12-01T00:00:00Z' }])
const [OLD, HEAD] = ['b'.repeat(40), 'a'.repeat(40)]
const source = (name, patch) => ({ filename: name, status: 'modified', additions: 1, deletions: 1, sha: '1'.repeat(40), contents_url: `https://api.github.com/repos/example/app/contents/x?ref=${HEAD}`, patch })
const files = [1, 2, 3].map((n) => source(`src/part${n}.ts`, `@@ -1,3 +1,3 @@\n const a = 1\n-const b = ${n}\n+const b = ${n}0\n export { a, b }`))
// The second hunk is of lines the merge brought in: the pull request does not show them.
const newer = [source('src/part2.ts', '@@ -1,2 +1,3 @@\n+const a = 1\n-const b = 15\n+const b = 20\n export { a, b }\n@@ -39,2 +40,2 @@\n const y = 1\n-const z = 1\n+const z = 2'), source('from-main.ts', '@@ -1 +1 @@\n-a\n+b'), source('put-back.ts', '@@ -1 +1 @@\n-tried\n+as it was')]
// As the pull request stood when it was reviewed: it changed one more file, put back since.
const before = { files: ['src/part1.ts', 'src/part2.ts', 'put-back.ts'].map((name) => source(name, '@@ -1 +1 @@\n-a\n+b')) }
const between = (o = {}) => ({ status: 'ahead', total_commits: 2, commits: [{ parents: [{}] }, { parents: [{}, {}] }], files: newer, ...o })
const setParts = (compare) => file('parts.json', { commits: [], files, compare: { [`base...${OLD}`]: before, [`${OLD}...${HEAD}`]: compare } })
const parts = setParts(between())
const reviewed = (oid, login = 'me') => ({ databaseId: 1, state: 'COMMENTED', body: 'Nearly', author: { login }, commit: { oid }, comments: { totalCount: 0, nodes: [] } })
const setReviews = (...nodes) => file('review.json', { answer: { data: { viewer: { login: 'me' }, repository: { pullRequest: { headRefOid: HEAD, state: 'OPEN', author: { login: 'bea' }, reviews: { nodes } } } } } })
const review = setReviews(reviewed(HEAD))
file('state.json', { version: 2,
  sessions: [{ id: 's_loader', vendor: 'shell', cwd: tree, title: 'Loader work', createdAt: 1, existingWorktree: { root: repo, path: tree, branch: 'feature/loader' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_loader', tabs: ['s_loader'] } }], activeWorkbenchId: 'wb' })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const env = { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: '',
  OYAKATA_E2E_PULL_REQUEST_VIEW: file('view.json', { 7: { comments: [], reviews: [] } }), OYAKATA_E2E_PULL_REQUEST_PARTS: parts, OYAKATA_E2E_PULL_REQUEST_REVIEW: review }
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  const row = page.locator('.sidebar .session', { hasText: 'Loader work' })
  await row.locator('.s-pr').waitFor({ timeout: 40_000 })
  const dialog = page.locator('.pr-activity')
  const open = async () => {
    await row.click({ button: 'right' })
    await page.getByText('Open pull request #7', { exact: true }).click()
    await dialog.getByRole('tab', { name: 'Files changed' }).click()
    await dialog.locator('.pr-files').waitFor()
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
  const names = async () => (await dialog.locator('.pr-files .pr-file-path').allInnerTexts()).join()
  const all = dialog.getByRole('button', { name: 'All changes' }), since = dialog.getByRole('button', { name: 'Since your last review' })
  const until = async (fn) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
    return false
  }
  const EVERY = 'src/part1.ts,src/part2.ts,src/part3.ts'

  await open()
  await page.waitForTimeout(1500)
  check('with the latest commit reviewed, there is nothing to choose', (await since.count()) === 0 && (await names()) === EVERY, await names())
  await close()
  setReviews(reviewed(OLD, 'bea'))
  await open()
  await page.waitForTimeout(1500)
  check('a review of someone else is not the person’s own', (await since.count()) === 0)
  await close()

  setReviews(reviewed(OLD))
  await open()
  await since.waitFor()
  check('all changes show first', (await all.getAttribute('aria-pressed')) === 'true' && (await names()) === EVERY, await names())
  await since.click()
  check('only the files changed since the review show, without those a merge brought in', await until(async () => (await names()) === 'src/part2.ts,put-back.ts'), await names())
  check('and it is said that a merge may show in the ones left', (await dialog.innerText()).includes('may come from another branch merged after your review'))
  await dialog.locator('.pr-file-row').first().click()
  const words = await dialog.locator('.pr-files li').first().innerText()
  check('with what changed in them since', words.includes('const b = 15') && words.includes('const z = 2'), words.replace(/\s+/g, ' '))
  const can = await dialog.locator('.diff-note-add').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
  check('a comment can be left only on lines the pull request shows', can.join() === 'Comment on line 1,Comment on line 2,Comment on line 3', can.join())
  await captureWindow(app, join(shots, 'pr-since-review.png'))
  await dialog.getByRole('button', { name: 'Comment on line 2' }).click()
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Why twenty?')
  await dialog.locator('.diff-note.editing').getByRole('button', { name: 'Add to the review' }).click()
  await dialog.getByRole('checkbox', { name: 'Mark src/part2.ts as viewed' }).click()
  await all.click()
  const viewed = async () => (await dialog.locator('.pr-files li.viewed .pr-file-path').allInnerTexts()).join()
  check('viewed there, the rest of the file is not said to be viewed', (await viewed()) === '' && (await names()) === EVERY, await viewed())
  await since.click()
  await dialog.locator('.pr-files').waitFor()
  check('and there it still is', await until(async () => (await viewed()) === 'src/part2.ts'), await viewed())
  await dialog.getByRole('checkbox', { name: 'Remove the viewed mark from src/part2.ts' }).click()
  await all.click()
  await dialog.getByRole('checkbox', { name: 'Mark src/part2.ts as viewed' }).click()
  await since.click()
  check('viewed as a whole, it is viewed there too', await until(async () => (await viewed()) === 'src/part2.ts'), await viewed())
  await all.click()
  await dialog.locator('.pr-file-row', { hasText: 'part2.ts' }).click()
  check('a comment left there shows in the whole', (await dialog.locator('.diff-line .diff-note').innerText()).includes('Why twenty?'))

  await dialog.getByRole('button', { name: /^Write a review/ }).click()
  const submit = dialog.locator('.pr-review').getByRole('button', { name: 'Submit review' })
  await until(() => submit.isEnabled())
  await submit.click()
  await dialog.locator('.pr-review-sent').waitFor()
  const [note] = JSON.parse(readFileSync(review + '.writes', 'utf8').trim().split('\n').at(-1)).comments
  check('the comment goes to its line in the latest commit', note.path === 'src/part2.ts' && note.line === 2 && note.side === 'RIGHT' && JSON.parse(readFileSync(review + '.writes', 'utf8').trim().split('\n').at(-1)).commit_id === HEAD, JSON.stringify(note))
  check('with a new review sent, there is nothing to choose any more', await until(async () => (await since.count()) === 0))
  await close()

  // The branch was written anew: the commit reviewed is on another line of history.
  setReviews(reviewed(OLD))
  setParts(between({ status: 'diverged' }))
  await open()
  await since.click()
  await dialog.getByText('The commit you reviewed is no longer in this branch').waitFor()
  check('a branch written anew shows all of it, and says why', await until(async () => (await names()) === EVERY), await names())
  await captureWindow(app, join(shots, 'pr-since-review-rewritten.png'))
} finally {
  await closeApp(app).catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

// End-to-end check of the pull request of a session in an ordinary folder (no worktree): the mark is
// that of the branch checked out there and changes with it, someone else's of the same name is never
// shown, its menu closes and merges it, and nothing in the folder is touched by that.
//
//   pnpm build && pnpm e2e pr-plain-folder
//
// Runs hidden like layout.e2e.mjs. GitHub is stood in for by files; nothing is sent anywhere.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const repo = join(userData, 'app')
mkdirSync(join(repo, 'src'), { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'src', 'cart.js'), 'export const total = 1\n')
git('add', 'src/cart.js')
git('commit', '-q', '-m', 'first')
git('remote', 'add', 'origin', 'https://github.com/example/app.git')
for (const branch of ['feature/discount', 'fix/typo', 'patch-1']) git('branch', branch)
git('switch', '-q', 'feature/discount')

const pull = (number, headRefName, login, title) => ({ number, title, url: `https://github.com/example/app/pull/${number}`, state: 'OPEN', isDraft: false, headRefName, headRepositoryOwner: { login }, updatedAt: '2026-12-01T00:00:00Z' })
const pulls = join(userData, 'prs.json')
writeFileSync(pulls, JSON.stringify([
  pull(12, 'feature/discount', 'example', 'Count the discount'),
  pull(15, 'fix/typo', 'example', 'Fix a typo'),
  // From forks of others, whose branches happen to have the names of ours.
  pull(20, 'patch-1', 'stranger', 'Somebody’s patch'),
  pull(21, 'main', 'stranger', 'Somebody’s main'),
]))
const checks = join(userData, 'checks.json')
const run = (name, bucket) => ({ bucket, name, state: bucket === 'pass' ? 'SUCCESS' : 'FAILURE', link: 'https://github.com/example/app/actions/runs/11/job/1', workflow: 'CI' })
writeFileSync(checks, JSON.stringify({ 12: [run('test', 'pass')], 15: [run('test', 'fail')] }))
const land = join(userData, 'land.json')
writeFileSync(land, JSON.stringify({
  login: 'me', repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false },
  pull: { number: 15, state: 'open', merged: false, draft: false, title: 'Fix a typo', mergeable_state: 'clean', head: { sha: 'c'.repeat(40) }, user: { login: 'me' } },
  requested: { users: [] }, assignees: [],
}))
const landWrites = () => existsSync(land + '.writes') ? readFileSync(land + '.writes', 'utf8').trim().split('\n') : []
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_cart', vendor: 'shell', cwd: repo, title: 'Cart work', createdAt: 1 },
    { id: 's_deep', vendor: 'shell', cwd: join(repo, 'src'), title: 'Deeper work', createdAt: 2 },
    { id: 's_notes', vendor: 'shell', cwd: userData, title: 'Notes', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_cart', tabs: ['s_cart'] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true
  return false
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pulls,
    OYAKATA_E2E_PULL_REQUEST_CHECKS: checks, OYAKATA_E2E_PULL_REQUEST_LAND: land },
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  const row = (title) => page.locator('.sidebar .session', { hasText: title })
  // Read in one step: a mark counted first may be gone by the time its text is asked for.
  const mark = async (title) => ((await row(title).locator('.s-pr').allInnerTexts())[0] ?? '').trim()
  await row('Cart work').locator('.s-pr').waitFor({ timeout: 30_000 })
  check('a session in an ordinary folder shows the pull request of the branch there', (await mark('Cart work')).includes('#12'), await mark('Cart work'))
  check('and so does one deeper in the same repository', await until(async () => (await mark('Deeper work')).includes('#12')), await mark('Deeper work'))
  check('with how its checks stand', await until(async () => (await row('Cart work').locator('.s-checks').count()) === 1))
  check('one outside a repository shows none', (await mark('Notes')) === '')
  const menu = page.getByRole('menu', { name: 'Session' })
  await row('Cart work').click({ button: 'right' })
  const has = (label) => menu.getByText(label, { exact: true }).count()
  const github = () => menu.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
  await github()
  check('its menu offers what a worktree’s does',
    (await has('Open pull request #12')) === 1 && (await has('Open on GitHub')) === 1 && (await has('Request review…')) === 1 && (await has('Merge pull request…')) === 0 && (await has('Close pull request…')) === 1)
  check('but not to have it fixed by itself', (await has('Auto-fix')) === 0)
  await captureWindow(app, join(shotsDir, 'pr-plain-folder-menu.png'))
  await page.keyboard.press('Escape')

  git('switch', '-q', 'fix/typo')
  check('the mark changes with the branch, switched outside the app', await until(async () => (await mark('Cart work')).includes('#15') && (await mark('Deeper work')).includes('#15')), await mark('Cart work'))
  await captureWindow(app, join(shotsDir, 'pr-plain-folder.png'))
  git('switch', '-q', 'patch-1')
  check('someone else’s from a branch of the same name is not shown', await until(async () => (await mark('Cart work')) === ''), await mark('Cart work'))
  git('switch', '-q', 'main')
  await page.waitForTimeout(6_000)
  check('and none on the default branch', (await mark('Cart work')) === '', await mark('Cart work'))

  git('switch', '-q', 'fix/typo')
  // Work not committed yet, which merging must leave alone.
  writeFileSync(join(repo, 'src', 'cart.js'), 'export const total = 2\n')
  const before = [git('status', '--porcelain', '--branch'), git('for-each-ref'), git('rev-parse', 'HEAD')].join('\n')
  await until(async () => (await mark('Cart work')).includes('#15'))
  await row('Cart work').click({ button: 'right' })
  await menu.getByText('Open pull request #15', { exact: true }).click()
  const screen = page.locator('dialog.pr-activity')
  await screen.getByRole('button', { name: 'Merge pull request…' }).click()
  const merge = page.getByRole('dialog').filter({ hasText: '#15' })
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  check('it is merged from there', await until(() => landWrites().length === 1), String(landWrites()))
  if (await merge.count()) await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await screen.waitFor({ state: 'detached' })
  await row('Cart work').click({ button: 'right' })
  await github()
  check('and then shows as merged', await until(async () => (await has('Merged')) === 1) && (await has('Close pull request…')) === 0)
  await page.keyboard.press('Escape')
  check('with the folder, its files and its branches as they were',
    [git('status', '--porcelain', '--branch'), git('for-each-ref'), git('rev-parse', 'HEAD')].join('\n') === before && readFileSync(join(repo, 'src', 'cart.js'), 'utf8') === 'export const total = 2\n')
  check('and the sessions still in the list', (await row('Cart work').count()) === 1 && (await row('Deeper work').count()) === 1)
} finally {
  await closeApp(app)
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

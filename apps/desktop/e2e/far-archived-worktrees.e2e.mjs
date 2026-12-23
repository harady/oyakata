// End-to-end check of cleaning up archived sessions' worktrees on another machine: none is connected
// to for it, what is in one keeps it, only the chosen ones go, a cut connection says which are left,
// and the session of one that went can have it made again. Hidden like layout.e2e.mjs.
//
// The other machine is this one, with another home folder, behind a stand-in for `ssh` that runs
// what it is given in a shell here (as for far-folder.e2e.mjs), so it is checked on Linux only.
// Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-archived-worktrees

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform !== 'linux') {
  console.log('skipped: it needs Linux')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-archived-'))
const home = join(root, 'home')
const there = join(root, 'there')
const bin = join(root, 'bin')
const repo = join(there, 'work', 'app')
const down = join(root, 'down')
for (const folder of [join(home, '.ssh'), bin, repo]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host dev-box\n  User me\n')
writeFileSync(join(bin, 'ssh'), `#!/bin/sh\nfor last; do :; done\nif [ -e '${down}' ]; then echo "ssh: connect to host dev-box port 22: Network is unreachable" >&2; exit 255; fi\nexport HOME='${there}'\ncd && exec /bin/sh -c "$last"\n`, { mode: 0o755 })

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n')
git(repo, 'add', '.')
git(repo, 'commit', '-q', '-m', 'first')
git(root, 'init', '-q', '--bare', 'remote')
git(repo, 'remote', 'add', 'origin', join(root, 'remote'))
git(repo, 'push', '-q', 'origin', 'main')
const place = (path) => `ssh://dev-box${path}`
const NAMES = ['went-in', 'second', 'third', 'changed', 'ahead', 'not-ours']
const trees = Object.fromEntries(NAMES.map((name) => {
  const path = join(repo, '.claude', 'worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path, 'main')
  // As the app marks one it makes there; the last has another's mark.
  writeFileSync(join(git(path, 'rev-parse', '--absolute-git-dir'), 'oyakata-worktree'), name === 'not-ours' ? 'other\n' : `mark-${name}\n`)
  return [name, path]
}))
writeFileSync(join(trees.changed, 'draft.txt'), 'mine\n')
git(trees.ahead, 'commit', '-q', '--allow-empty', '-m', 'only here')
const branches = () => git(repo, 'branch', '--format=%(refname:short)').split('\n')

const long = Date.now() - 40 * 24 * 60 * 60 * 1000
writeFileSync(join(userData, 'worktrees-made-elsewhere.json'), JSON.stringify(NAMES.map((name) => ({ root: place(repo), path: place(trees[name]), branch: `worktree-${name}`, mark: `mark-${name}` }))))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: NAMES.map((name) => ({ id: `s_${name}`, vendor: 'shell', cwd: place(trees[name]), title: name, createdAt: 1, archived: true, archivedAt: long, worktree: { root: place(repo), path: place(trees[name]), branch: `worktree-${name}` } })),
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place(repo)] },
}))
const mergedHeads = join(root, 'merged-heads.json')
writeFileSync(mergedHeads, JSON.stringify({ 'worktree-went-in': [git(trees['went-in'], 'rev-parse', 'HEAD')] }))
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_MERGED_HEADS: mergedHeads }

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
/** What runs on that machine for the app. */
const running = (word = '') => readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map(Number).filter((pid) => {
  try {
    const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return line.includes(`${there}/.oyakata/`) && line.includes(word)
  } catch {
    return false
  }
})
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })

let app = await launch()
try {
  // The app's parts are put there first, as when the worktrees were made.
  let page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane')
  const put = await page.evaluate(() => window.oyakata.connectMachine({ kind: 'ssh', name: 'dev-box' }, true))
  check('the machine is connected to once', put.ok, JSON.stringify(put))
  check('the app closes by itself', await closeApp(app, 'first'))
  await until(() => running().length === 0)

  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane')
  const shot = (name) => captureWindow(app, join(shotsDir, `far-archived-${name}.png`)).catch(() => {})
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Clean up archived worktrees…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Clean up archived worktrees' })
  const text = () => dialog.innerText()
  const apart = dialog.getByText('Not connected to dev-box. Archived worktrees there: 6.')
  check('a machine that is not connected is named, with how many are there', await until(() => apart.isVisible(), 30_000), await text())
  check('and is not connected to by itself', running().length === 0, running().join())
  await shot('apart')
  const connect = dialog.getByRole('button', { name: 'Connect', exact: true })
  await connect.click()
  const choose = (name) => dialog.getByRole('checkbox', { name: new RegExp(`^${name} `) })
  check('connected to, those that can go are listed', await until(async () => (await choose('went-in').count()) === 1, 60_000) && (await dialog.getByRole('checkbox').count()) === 3, await text())
  check('each with its machine, branch and path there', (await text()).includes(`dev-box · worktree-second · ${trees.second}`), await text())
  check('and whether its branch goes too', (await dialog.getByText('Its pull request was merged: the branch is deleted too.').count()) === 1, await text())
  await dialog.getByText('Kept: 3', { exact: true }).click()
  check('what is in the others keeps them, and what the app did not make', /Has changes not committed · dev-box · worktree-changed/.test(await text()) && /Has commits not pushed to a remote · dev-box · worktree-ahead/.test(await text()) && /Could not be checked safely · dev-box · worktree-not-ours/.test(await text()), await text())
  await shot('listed')

  const remove = dialog.getByRole('button', { name: 'Remove selected worktrees' })
  await choose('went-in').check()
  await remove.click()
  check('the chosen one goes, with its branch', (await until(() => dialog.getByText('Removed: 1. Kept: 0.').isVisible(), 60_000)) && !existsSync(trees['went-in']) && !branches().includes('worktree-went-in'), await text())
  check('and nothing else', NAMES.slice(1).every((name) => existsSync(trees[name]) && branches().includes(`worktree-${name}`)), branches().join())

  await until(async () => (await choose('second').count()) === 1)
  await choose('second').check()
  await choose('third').check()
  writeFileSync(down, '')
  for (const pid of running('far.js')) process.kill(pid, 'SIGKILL')
  await remove.click()
  check('a cut connection says which are left', await until(() => dialog.getByText(/^The connection to dev-box was lost\. Not removed, or not known to be: (second, third|third, second)\./).isVisible(), 90_000), await text())
  check('and the machine is offered again', await until(() => dialog.getByText('Not connected to dev-box. Archived worktrees there: 5.').isVisible(), 60_000), await text())
  check('none of them went', existsSync(trees.second) && existsSync(trees.third))
  await shot('cut')
  rmSync(down)
  await connect.click()
  check('connected to again, what is left is listed', await until(async () => (await choose('second').count()) === 1 && (await choose('third').count()) === 1, 60_000), await text())
  await choose('second').check()
  // A file made since it was listed.
  writeFileSync(join(trees.second, 'late.txt'), 'mine\n')
  await remove.click()
  check('one with something new in it stays', (await until(() => dialog.getByText('Removed: 0. Kept: 1.').isVisible(), 60_000)) && existsSync(join(trees.second, 'late.txt')), await text())
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  // The conversation of one that went is kept: opened again, it can have its worktree back.
  git(repo, 'branch', 'worktree-went-in', 'main')
  await page.locator('.sidebar .archived .project-toggle').click()
  await page.locator('.sidebar .archived .session', { hasText: 'went-in' }).click()
  const row = page.locator('.sidebar .project:not(.archived) [data-session-id="s_went-in"]')
  await page.locator('dialog.archived-view').getByRole('button', { name: 'Unarchive', exact: true }).click()
  const again = page.locator('.pane').getByRole('button', { name: 'Recreate it' })
  check('its session says that the worktree is gone', await until(() => again.isVisible(), 60_000), await page.locator('.pane').first().innerText())
  await again.click()
  check('and has it made again there', await until(() => existsSync(join(trees['went-in'], 'README.md')), 60_000), await page.locator('.pane').first().innerText())
  check('and starts in it', await until(async () => !(await again.isVisible()) && !/Exited|Worktree gone/.test(await row.innerText()), 60_000), await row.innerText())
} finally {
  check('the app closes by itself', await closeApp(app))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)

// Checks manual cleanup of archived sessions' clean worktrees with no local-only commits,
// and Undo after archiving a session.
//
//   pnpm build && pnpm e2e archived-worktrees

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const DAY = 24 * 60 * 60 * 1000
const now = Date.now()

const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n')
git(repo, 'add', 'README.md')
git(repo, 'commit', '-q', '-m', 'first')
const remote = join(userData, 'remote')
mkdirSync(remote)
git(remote, 'init', '-q', '--bare')
git(repo, 'remote', 'add', 'origin', remote)
git(repo, 'push', '-q', '-u', 'origin', 'main')
const tree = (name) => {
  const path = join(repo, '.claude', 'worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path, 'main')
  return { root: repo, path, branch: `worktree-${name}` }
}
const done = tree('done')
const unselected = tree('unselected')
const stale = tree('stale')
const changed = tree('changed') // a change not committed: stays
writeFileSync(join(changed.path, 'draft.txt'), 'not committed\n')
const tracked = tree('tracked')
writeFileSync(join(tracked.path, 'README.md'), 'changed before commit\n')
const ignored = tree('ignored')
writeFileSync(join(repo, '.git', 'info', 'exclude'), 'private.txt\n')
writeFileSync(join(ignored.path, 'private.txt'), 'ignored and local\n')
const ahead = tree('ahead')
writeFileSync(join(ahead.path, 'work.txt'), 'work\n')
git(ahead.path, 'add', 'work.txt')
git(ahead.path, 'commit', '-q', '-m', 'work')
git(ahead.path, 'branch', 'also-local')
const lately = tree('lately') // archived 10 days ago: stays
const used = tree('used') // archived 40 days ago, but used 5 days ago: stays
const dirty = tree('dirty')
writeFileSync(join(dirty.path, 'draft.txt'), 'keep this draft\n')
const work = join(userData, 'work')
mkdirSync(work)
const archived = (id, t, archivedAt, extra = {}) => ({ id, vendor: 'shell', cwd: t.path, title: id, createdAt: 1, archived: true, archivedAt, worktree: t, ...extra })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_dirty', vendor: 'shell', cwd: dirty.path, title: 'Dirty worktree', createdAt: 1, existingWorktree: dirty },
      archived('s_done', done, now - 40 * DAY),
      archived('s_unselected', unselected, now - 40 * DAY),
      archived('s_stale', stale, now - 40 * DAY),
      archived('s_changed', changed, now - 40 * DAY),
      archived('s_tracked', tracked, now - 40 * DAY),
      archived('s_ignored', ignored, now - 40 * DAY),
      archived('s_ahead', ahead, now - 40 * DAY),
      archived('s_lately', lately, now - 10 * DAY),
      archived('s_used', used, now - 40 * DAY, { lastActiveAt: now - 5 * DAY }),
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const branches = () => git(repo, 'branch', '--list', 'worktree-*', '--format=%(refname:short)').split('\n').filter(Boolean)
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  // Answer the prompt in the test window without opening an operating-system dialog.
  await page.evaluate(() => {
    window.confirm = (message) => {
      window.archiveQuestion = message
      return window.archiveAnswer === true
    }
  })
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Clean up archived worktrees…' }).click()
  const cleanup = page.getByRole('dialog', { name: 'Clean up archived worktrees' })
  const choose = (id) => cleanup.getByRole('checkbox', { name: new RegExp(`^${id} `) })
  await choose('s_done').waitFor()
  check('only older, clean worktrees with no local-only commits are candidates', await cleanup.getByRole('checkbox').count() === 3 &&
    await choose('s_unselected').isVisible() && await choose('s_stale').isVisible())
  const remove = cleanup.getByRole('button', { name: 'Remove selected checkouts' })
  check('preview keeps the checkouts and requires a selection',
    await remove.isDisabled() && [done, unselected, stale].every((worktree) => existsSync(worktree.path)))
  await choose('s_done').check()
  await choose('s_stale').check()
  await remove.click()
  check('cancelling checkout cleanup keeps the chosen worktrees', existsSync(done.path) && existsSync(stale.path))
  writeFileSync(join(stale.path, 'draft.txt'), 'added after preview\n')
  await page.evaluate(() => { window.archiveAnswer = true })
  await remove.click()
  await cleanup.getByText('Removed: 1. Kept: 1.', { exact: true }).waitFor()
  check('cleanup removes only the selected checkout still meeting the conditions', !existsSync(done.path) &&
    existsSync(unselected.path) && readFileSync(join(stale.path, 'draft.txt'), 'utf8') === 'added after preview\n')
  check('cleanup keeps the branch and archived session', branches().includes(done.branch) &&
    JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.some((s) => s.id === 's_done' && s.archived))
  await cleanup.getByRole('button', { name: 'Refresh' }).click()
  await choose('s_unselected').waitFor()
  check('refresh drops the checkout that now has changes from the candidates', await cleanup.getByRole('checkbox').count() === 1)
  await cleanup.getByRole('button', { name: 'Close', exact: true }).click()
  await page.evaluate(() => { window.archiveAnswer = false })
  const dirtyRow = page.locator('.sidebar .session', { hasText: 'Dirty worktree' })
  const archiveDirty = async () => {
    await dirtyRow.click({ button: 'right' })
    await page.locator('.session-menu .mi-label').filter({ hasText: /^Archive$/ }).click()
  }
  await archiveDirty()
  await page.waitForFunction(() => window.archiveQuestion?.includes('uncommitted changes'))
  check('cancelling the dirty worktree prompt keeps the session in the project',
    await dirtyRow.isVisible() && !(await page.locator('.archive-undo').isVisible()))
  await page.evaluate(() => { window.archiveAnswer = true })
  await archiveDirty()
  const undo = page.locator('.archive-undo').getByRole('button', { name: 'Undo' })
  await undo.waitFor()
  check('archiving a dirty worktree keeps its files and branch',
    readFileSync(join(dirty.path, 'draft.txt'), 'utf8') === 'keep this draft\n' && branches().includes(dirty.branch))
  await undo.click()
  check('Undo brings the session back to the project', await dirtyRow.isVisible())
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

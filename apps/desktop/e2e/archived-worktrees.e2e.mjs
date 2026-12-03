// End-to-end check of archived sessions' worktrees: a month after a session was archived (or last
// used), its own worktree is taken away, with its branch, when nothing would be lost; one with
// changes, or a commit only it has, stays, and so does one archived lately. Drives a build of the
// app with Playwright, hidden like layout.e2e.mjs.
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
const tree = (name) => {
  const path = join(repo, '.claude', 'worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, path, 'main')
  return { root: repo, path, branch: `worktree-${name}` }
}
const done = tree('done') // clean, archived 40 days ago: goes
const changed = tree('changed') // a change not committed: stays
writeFileSync(join(changed.path, 'draft.txt'), 'not committed\n')
const ahead = tree('ahead') // a commit only it has: stays
writeFileSync(join(ahead.path, 'work.txt'), 'work\n')
git(ahead.path, 'add', 'work.txt')
git(ahead.path, 'commit', '-q', '-m', 'work')
const lately = tree('lately') // archived 10 days ago: stays
const used = tree('used') // archived 40 days ago, but used 5 days ago: stays
const dirty = tree('dirty')
writeFileSync(join(dirty.path, 'draft.txt'), 'keep this draft\n')
const clean = tree('clean')
const spare = tree('spare')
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
      { id: 's_clean', vendor: 'shell', cwd: clean.path, title: 'Clean worktree', createdAt: 2, existingWorktree: clean },
      { id: 's_spare', vendor: 'shell', cwd: spare.path, title: 'Spare worktree', createdAt: 3, existingWorktree: spare },
      archived('s_done', done, now - 40 * DAY),
      archived('s_changed', changed, now - 40 * DAY),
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
  // Looked at a little after the start.
  let gone = false
  for (let i = 0; i < 60 && !gone; i++) {
    await page.waitForTimeout(1000)
    gone = !existsSync(done.path) && !branches().includes(done.branch)
  }
  check('a month after it was archived, a clean worktree goes', gone)
  check('with its branch', !branches().includes(done.branch), branches().join(','))
  check('one with a change not committed stays', existsSync(join(changed.path, 'draft.txt')) && branches().includes(changed.branch))
  check('one with a commit only it has stays', existsSync(ahead.path) && branches().includes(ahead.branch))
  check('one archived lately stays', existsSync(lately.path))
  check('one used lately stays', existsSync(used.path))
  const saved = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  check('the session itself stays archived', saved.sessions.some((s) => s.id === 's_done' && s.archived))
  check('and keeps when it was archived', saved.sessions.find((s) => s.id === 's_lately')?.archivedAt === now - 10 * DAY)

  // Answer the prompt in the test window without opening an operating-system dialog.
  await page.evaluate(() => {
    window.confirm = (message) => {
      window.archiveQuestion = message
      return window.archiveAnswer === true
    }
  })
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

  const rows = page.locator('.sidebar button.session[aria-pressed]')
  const selected = page.locator('.sidebar button.session[aria-pressed="true"]')
  const openSelection = async () => {
    await selected.last().click({ button: 'right' })
    return page.getByRole('menu', { name: 'Selected worktrees' })
  }
  await rows.first().click({ modifiers: ['Control'] })
  await rows.last().click({ modifiers: ['Control'] })
  check('Ctrl-click selects distinct worktree rows', await selected.count() === 2)
  const bulk = await openSelection()
  check('the multiple-selection menu offers only Archive',
    (await bulk.getByRole('menuitem').allTextContents()).join() === 'Archive 2 selected sessions')
  await page.evaluate(() => { window.archiveAnswer = false })
  await bulk.getByRole('menuitem', { name: 'Archive 2 selected sessions' }).click()
  check('cancelling a multiple archive leaves all rows present', await rows.count() === 3)

  await rows.first().click()
  await rows.last().click({ modifiers: ['Shift'] })
  check('Shift-click selects the visible worktree range', await selected.count() === 3)
  const menu = await openSelection()
  await page.evaluate(() => { window.archiveAnswer = true })
  await menu.getByRole('menuitem', { name: 'Archive 3 selected sessions' }).click()
  await undo.waitFor()
  check('only the selected sessions are archived', await rows.count() === 0 &&
    await page.locator('.sidebar [data-session-id="s_one"]').isVisible())
  check('bulk archive keeps the worktrees and the uncommitted file',
    [clean, spare, dirty].every((worktree) => existsSync(worktree.path) && branches().includes(worktree.branch)) &&
    readFileSync(join(dirty.path, 'draft.txt'), 'utf8') === 'keep this draft\n')
  await undo.click()
  check('Undo restores every session in the batch', await rows.count() === 3)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

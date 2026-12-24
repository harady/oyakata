// Checks manual cleanup of archived sessions' clean worktrees with no local-only commits,
// and Undo after archiving a session.
//
//   pnpm build && pnpm e2e archived-worktrees

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { COMMAND } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const DAY = 24 * 60 * 60 * 1000
const now = Date.now()

// Save sessions through a directory alias while Git registers their physical paths,
// as on macOS where a temporary folder under /var also lives under /private/var.
const projects = join(userData, 'projects')
const alias = join(userData, 'project-alias')
mkdirSync(projects)
symlinkSync(realpathSync(projects), alias, 'junction')
const repo = join(alias, 'app')
mkdirSync(repo)
const realRepo = realpathSync(repo)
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
  git(realRepo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, join(realRepo, '.claude', 'worktrees', name), 'main')
  return { root: repo, path, branch: `worktree-${name}` }
}
const done = tree('done')
const unselected = tree('unselected')
const stale = tree('stale')
const cachedStale = tree('cached-stale')
const changed = tree('changed') // a change not committed: stays
writeFileSync(join(changed.path, 'draft.txt'), 'not committed\n')
const tracked = tree('tracked')
writeFileSync(join(tracked.path, 'README.md'), 'changed before commit\n')
const ignored = tree('ignored')
writeFileSync(join(repo, '.git', 'info', 'exclude'), 'private.txt\n')
writeFileSync(join(ignored.path, 'private.txt'), 'ignored and local\n')
const assumed = tree('assumed')
const skipped = tree('skipped')
const changeWithoutStatus = (worktree, flag) => {
  git(worktree.path, 'update-index', flag, 'README.md')
  writeFileSync(join(worktree.path, 'README.md'), 'an edit Git does not report\n')
}
changeWithoutStatus(assumed, '--assume-unchanged')
changeWithoutStatus(skipped, '--skip-worktree')
const ahead = tree('ahead')
writeFileSync(join(ahead.path, 'work.txt'), 'work\n')
git(ahead.path, 'add', 'work.txt')
git(ahead.path, 'commit', '-q', '-m', 'work')
git(ahead.path, 'branch', 'also-local')
const lately = tree('lately') // archived 10 days ago: stays
const used = tree('used') // archived 40 days ago, but used 5 days ago: stays
const dirty = tree('dirty')
writeFileSync(join(dirty.path, 'draft.txt'), 'keep this draft\n')
const clean = tree('clean')
const spare = tree('spare')
const shared = tree('shared')
const linked = tree('linked')
const shortcut = join(repo, '.claude', 'worktrees', 'shortcut')
symlinkSync(realpathSync(linked.path), shortcut, 'junction')
const work = join(userData, 'work')
mkdirSync(work)
// A session's folder whose place cannot be told: two links that lead to each other.
const [round, back] = ['round', 'back'].map((name) => join(userData, name))
symlinkSync(back, round, 'junction')
symlinkSync(round, back, 'junction')
const archived = (id, t, archivedAt, extra = {}) => ({ id, vendor: 'shell', cwd: t.path, title: id, createdAt: 1, archived: true, archivedAt, worktree: t, ...extra })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_round', vendor: 'shell', cwd: round, title: 'Round', createdAt: 1, archived: true, archivedAt: now },
      { id: 's_two', vendor: 'shell', cwd: clean.path, title: 'Two', createdAt: now },
      { id: 's_three', vendor: 'shell', cwd: clean.path, title: 'Three', createdAt: now },
      { id: 's_dirty', vendor: 'shell', cwd: dirty.path, title: 'Dirty worktree', createdAt: 1, existingWorktree: dirty },
      { id: 's_clean', vendor: 'shell', cwd: clean.path, title: 'Clean worktree', createdAt: 2, worktree: clean },
      { id: 's_spare', vendor: 'shell', cwd: spare.path, title: 'Spare worktree', createdAt: 3, existingWorktree: spare },
      archived('s_done', done, now - 40 * DAY),
      archived('s_unselected', unselected, now - 40 * DAY),
      archived('s_stale', stale, now - 40 * DAY),
      archived('s_cached_stale', cachedStale, now - 40 * DAY),
      archived('s_shared', shared, now - 40 * DAY),
      archived('s_peer', { ...shared, path: realpathSync(shared.path) }, now - DAY),
      archived('s_shortcut', { ...linked, path: shortcut }, now - 40 * DAY),
      archived('s_changed', changed, now - 40 * DAY),
      archived('s_tracked', tracked, now - 40 * DAY),
      archived('s_ignored', ignored, now - 40 * DAY),
      archived('s_assumed', assumed, now - 40 * DAY),
      archived('s_skipped', skipped, now - 40 * DAY),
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
// Stand-in for GitHub: "done" was merged with the commit it has now; "stale" with an older one (a squash merge leaves its commits in no branch).
const mergedHeads = join(userData, 'merged-heads.json')
writeFileSync(mergedHeads, JSON.stringify({ [done.branch]: [git(done.path, 'rev-parse', 'HEAD')], [unselected.branch]: ['0'.repeat(40)] }))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_E2E_MERGED_HEADS: mergedHeads, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  const listed = await page.evaluate((folder) => window.oyakata.listWorktrees(folder), repo)
  check('the repository alias lists its linked worktrees and excludes the main checkout',
    listed?.worktrees.some((entry) => entry.branch === done.branch) && !listed.worktrees.some((entry) => entry.branch === 'main'))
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
  const allKept = cleanup.getByText(/^Kept: \d+$/)
  await allKept.waitFor()
  await allKept.click()
  check('while the place of another session’s folder cannot be told, every worktree is kept, and the window says so',
    await cleanup.getByRole('checkbox').count() === 0 && (await cleanup.locator('.worktree-cleanup-kept').first().innerText()).includes('Could not be checked safely'))
  await allKept.click()
  unlinkSync(round)
  symlinkSync(work, round, 'junction')
  await cleanup.getByRole('button', { name: 'Refresh' }).click()
  await choose('s_done').waitFor()
  check('a checkout shared through another spelling and a substituted checkout link are kept',
    await choose('s_shared').count() === 0 && await choose('s_shortcut').count() === 0)
  check('only older, clean worktrees with no local-only commits are candidates', await cleanup.getByRole('checkbox').count() === 4 &&
    await choose('s_unselected').isVisible() && await choose('s_stale').isVisible() && await choose('s_cached_stale').isVisible())
  check('worktrees whose Git index can hide changes are left out of the preview',
    await choose('s_assumed').count() === 0 && await choose('s_skipped').count() === 0)
  check('the preview says which branch goes with its worktree',
    await cleanup.getByText('Its pull request was merged: the branch is deleted too.').count() === 1 &&
    await choose('s_done').locator('xpath=ancestor::label').getByText('the branch is deleted too', { exact: false }).count() === 1)
  const remove = cleanup.getByRole('button', { name: 'Remove selected worktrees' })
  check('preview keeps the checkouts and requires a selection',
    await remove.isDisabled() && [done, unselected, stale].every((worktree) => existsSync(worktree.path)))
  await choose('s_done').check()
  await choose('s_stale').check()
  await choose('s_cached_stale').check()
  await remove.click()
  check('cancelling checkout cleanup keeps the chosen worktrees', existsSync(done.path) && existsSync(stale.path))
  writeFileSync(join(stale.path, 'draft.txt'), 'added after preview\n')
  changeWithoutStatus(cachedStale, '--assume-unchanged')
  await page.evaluate(() => { window.archiveAnswer = true })
  await remove.click()
  await cleanup.getByText('Removed: 1. Kept: 2.', { exact: true }).waitFor()
  check('cleanup removes only the selected checkout still meeting the conditions', !existsSync(done.path) &&
    existsSync(unselected.path) && readFileSync(join(stale.path, 'draft.txt'), 'utf8') === 'added after preview\n')
  check('cleanup keeps hidden changes and their original index flags',
    [assumed, skipped, cachedStale].every((worktree) => readFileSync(join(worktree.path, 'README.md'), 'utf8') === 'an edit Git does not report\n') &&
    git(assumed.path, 'ls-files', '-v', 'README.md').startsWith('h ') &&
    git(skipped.path, 'ls-files', '-v', 'README.md').startsWith('S ') &&
    git(cachedStale.path, 'ls-files', '-v', 'README.md').startsWith('h '))
  check('cleanup deletes the branch of a merged pull request and keeps the others', !branches().includes(done.branch) &&
    branches().includes(unselected.branch) && branches().includes(stale.branch))
  check('cleanup keeps the archived session', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.some((s) => s.id === 's_done' && s.archived))
  await cleanup.getByRole('button', { name: 'Refresh' }).click()
  await choose('s_unselected').waitFor()
  await cleanup.getByText(/^Kept: \d+$/).click()
  await cleanup.getByText('Recent cleanups', { exact: true }).click()
  const keptText = await cleanup.locator('.worktree-cleanup-kept').first().innerText()
  const recordText = await cleanup.locator('.worktree-cleanup-kept').nth(1).innerText()
  check('old worktrees that are not removed are listed with what keeps them',
    keptText.includes('Has changes not committed') && keptText.includes('Has commits not pushed to a remote'))
  check('the last cleanup is listed with what it did',
    recordText.includes(done.branch) && recordText.includes('Removed') && recordText.includes('Branch deleted') && recordText.includes(stale.branch) && recordText.includes('Kept'))
  check('refresh drops the checkout that now has changes from the candidates', await cleanup.getByRole('checkbox').count() === 1)
  // The age to list from is chosen in the window: shorter lists what was archived lately, longer lists less.
  const age = cleanup.getByRole('combobox', { name: 'Archived for at least' })
  check('the window starts at 30 days', await age.inputValue() === '30' && await choose('s_lately').count() === 0)
  await age.selectOption('7')
  await choose('s_lately').waitFor()
  check('at 7 days a worktree archived 10 days ago is listed too, still clear of what keeps it', await choose('s_unselected').isVisible() && await choose('s_used').count() === 0)
  await age.selectOption('90')
  await cleanup.getByText('No archived worktrees are ready to clean up.').waitFor()
  check('at 90 days the ones archived 40 days ago are not listed', await cleanup.getByRole('checkbox').count() === 0 && existsSync(unselected.path))
  await age.selectOption('30')
  await choose('s_unselected').waitFor()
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

  const rows = page.locator('.sidebar .project:not(.archived) button.session').filter({ hasText: /worktree/ })
  const selected = page.locator('.sidebar button.session[aria-pressed="true"]')
  const openSelection = async () => {
    await selected.last().click({ button: 'right' })
    return page.getByRole('menu', { name: 'Sessions', exact: true })
  }
  const row = (id) => page.locator(`.sidebar .project [data-session-id="${id}"]`)
  await row('s_two').click({ modifiers: [COMMAND] })
  await row('s_clean').click({ modifiers: [COMMAND] })
  await (await openSelection()).getByRole('menuitem', { name: 'Archive 2 selected sessions' }).click()
  await undo.waitFor()
  check('a mixed selection archives both sessions', await row('s_two').count() === 0 && await row('s_clean').count() === 0)
  await undo.click()
  await row('s_clean').waitFor()

  // The two sessions use the folder but neither owns its worktree.
  await row('s_two').click({ modifiers: [COMMAND] })
  await row('s_three').click({ modifiers: [COMMAND] })
  await (await openSelection()).getByRole('menuitem', { name: 'Remove 2 selected sessions…' }).click()
  await row('s_three').waitFor({ state: 'detached' })
  check('removing both sessions keeps the owner, its worktree files and its branch',
    await row('s_two').count() === 0 && await row('s_clean').isVisible() &&
    readFileSync(join(clean.path, 'README.md'), 'utf8').trim() === '# app' && branches().includes(clean.branch))

  await rows.first().click({ modifiers: [COMMAND] })
  await rows.last().click({ modifiers: [COMMAND] })
  check('Ctrl-click selects distinct worktree rows', await selected.count() === 2)
  const bulk = await openSelection()
  check('the multiple-selection menu offers Archive and Remove',
    (await bulk.getByRole('menuitem').allTextContents()).join() === 'Archive 2 selected sessions,Remove 2 selected sessions…')
  await page.evaluate(() => { window.archiveAnswer = false })
  await bulk.getByRole('menuitem', { name: 'Remove 2 selected sessions…' }).click()
  check('cancelling a multiple remove asks once and leaves all rows present',
    await rows.count() === 3 && /^Remove 2 selected sessions\?/.test(await page.evaluate(() => window.archiveQuestion)))
  await rows.first().click({ modifiers: [COMMAND] })
  await rows.last().click({ modifiers: [COMMAND] })
  const again = await openSelection()
  await again.getByRole('menuitem', { name: 'Archive 2 selected sessions' }).click()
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

  await page.locator('.sidebar .archived .project-toggle').click()
  await page.locator('.sidebar .archived .session').first().click({ modifiers: [COMMAND] })
  await row('s_one').click({ modifiers: [COMMAND] })
  const mixed = await openSelection()
  check('with an archived session selected only removal applies to both',
    (await mixed.getByRole('menuitem').allTextContents()).join() === 'Remove 2 selected sessions…')
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .archived .project-toggle').click()
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

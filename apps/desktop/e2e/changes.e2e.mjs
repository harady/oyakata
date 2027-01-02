// End-to-end check of a session's changes: the "+N −M" chip in its pane's header, and the frame
// with what is not committed yet and what its branch has committed, each file's diff opening in
// place. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs, on a repository made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advancePageTime } from './testClock.mjs'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'
import { pressInRow } from './changeRow.mjs'
import { command } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository with its remote, and a worktree on a branch of its own: one file committed there,
// one changed and one new not committed yet.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
const repo = join(userData, 'app')
mkdirSync(repo)
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n\nOne line.\n')
const beforeImage = 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAFElEQVR4nGPwzu8hiBhGFTEMQkUA6663Yb/etBUAAAAASUVORK5CYII='
const afterImage = 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAFUlEQVR4nGOYeGgaQcQwqohhECoCAJS+EyCR+9VcAAAAAElFTkSuQmCC'
writeFileSync(join(repo, 'icon.png'), Buffer.from(beforeImage, 'base64'))
git(repo, 'add', 'README.md', 'icon.png')
git(repo, 'commit', '-q', '-m', 'first')
const firstCommit = git(repo, 'rev-parse', 'HEAD')
const remote = join(userData, 'origin.git')
git(userData, 'init', '-q', '--bare', '-b', 'main', remote)
git(repo, 'remote', 'add', 'origin', remote)
git(repo, 'push', '-q', 'origin', 'main')
const tree = join(repo, '.claude', 'worktrees', 'feature')
git(repo, 'worktree', 'add', '-q', '-b', 'feature/changes', tree, 'main')
const externalTree = join(userData, 'external-worktree')
git(repo, 'worktree', 'add', '-q', '-b', 'outside/topic', externalTree, 'main')
const nestedRepo = join(externalTree, 'nested-repository')
mkdirSync(nestedRepo)
git(nestedRepo, 'init', '-q', '-b', 'main')
git(nestedRepo, 'commit', '-q', '--allow-empty', '-m', 'nested')
const usedTree = join(userData, 'external-in-use')
git(repo, 'worktree', 'add', '-q', '-b', 'outside/in-use', usedTree, 'main')
const legacyFolder = join(usedTree, 'subfolder')
mkdirSync(legacyFolder)
writeFileSync(join(tree, 'feature.ts'), 'export const a = 1\n')
git(tree, 'add', 'feature.ts')
const longMessage = 'One\nTwo\nThree\n[Link](https://message.invalid/)\n<img src="https://message.invalid/test.png">'
git(tree, 'commit', '-q', '-m', 'feature', '-m', longMessage)
const featureCommit = git(tree, 'rev-parse', 'HEAD')
git(tree, 'branch', 'review-base')
appendFileSync(join(tree, 'feature.ts'), 'export const b = 2\nexport const c = 3\n')
git(tree, 'add', 'feature.ts')
git(tree, 'commit', '-q', '--date=2026-01-14T11:30:00Z', '-m', 'finish feature', '-m', 'Load the last two values together so the list only refreshes once.')
const finishCommit = git(tree, 'rev-parse', 'HEAD')
const newer = execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit-tree', 'HEAD^{tree}', '-m', 'Fresher remote references'], {
  cwd: tree, encoding: 'utf8', windowsHide: true,
  env: { ...process.env, GIT_AUTHOR_DATE: '2099-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2099-01-01T00:00:00Z' },
}).trim()
execFileSync('git', ['update-ref', '--stdin'], {
  cwd: repo, windowsHide: true,
  input: Array.from({ length: 501 }, (_, i) => `create refs/remotes/origin/sample-${i} ${newer}\n`).join(''),
})
writeFileSync(join(tree, 'README.md'), '# app\n\nOne line, changed.\n')
writeFileSync(join(tree, 'notes.md'), 'first note\nsecond note line\n')
// An ignored file, never to be read for the page.
writeFileSync(join(repo, '.git', 'info', 'exclude'), '.env\n')
writeFileSync(join(tree, '.env'), 'SECRET=1\n')
// A repository received from anyone can name commands for git to run: a file system monitor, and
// a program to turn files into text for diffs. Each leaves a mark if it runs; none must.
const marks = join(userData, 'marks')
mkdirSync(marks)
const marker = join(userData, 'mark.cjs')
writeFileSync(marker, "require('fs').writeFileSync(require('path').join(process.argv[2], process.argv[3]), 'ran')\n")
const slash = (p) => p.replace(/\\/g, '/')
git(repo, 'config', 'core.fsmonitor', `node '${slash(marker)}' '${slash(marks)}' fsmonitor`)
git(repo, 'config', 'diff.autoRefreshIndex', 'true')
git(repo, 'config', 'diff.mark.textconv', `node '${slash(marker)}' '${slash(marks)}' textconv`)
writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.ts diff=mark\n*.md diff=mark\n')
// A link to a file outside the folder, not yet known to git: its contents must not be read.
writeFileSync(join(userData, 'outside.txt'), 'TOP SECRET\n')
let linked = true
try {
  symlinkSync(join(userData, 'outside.txt'), join(tree, 'linked.txt'), 'file')
} catch {
  linked = false // Making links needs a privilege this computer may not give.
}
// A repository with no remote: what its branch committed counts from its own main.
const local = join(userData, 'local')
mkdirSync(local)
git(local, 'init', '-q', '-b', 'main')
// The app's own commits (continuing a merge) need an identity where the machine has none.
git(local, 'config', 'user.name', 'Test')
git(local, 'config', 'user.email', 'test@example.com')
writeFileSync(join(local, 'a.txt'), 'a\n')
git(local, 'add', 'a.txt')
git(local, 'commit', '-q', '-m', 'first')
const localTree = join(local, '.claude', 'worktrees', 'side')
git(local, 'worktree', 'add', '-q', '-b', 'side', localTree, 'main')
writeFileSync(join(localTree, 'b.txt'), 'b\n')
git(localTree, 'add', 'b.txt')
git(localTree, 'commit', '-q', '-m', 'side')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_tree', vendor: 'shell', cwd: tree, title: 'In the worktree', createdAt: 1, lastActiveAt: RECENT + 3, existingWorktree: { root: repo, path: tree, branch: 'feature/changes' } },
      { id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 2, lastActiveAt: RECENT + 2 },
      { id: 's_local', vendor: 'shell', cwd: localTree, title: 'No remote', createdAt: 3, lastActiveAt: RECENT + 1, existingWorktree: { root: local, path: localTree, branch: 'side' } },
      { id: 's_nested', vendor: 'shell', cwd: nestedRepo, title: 'Nested repository', createdAt: 4, lastActiveAt: RECENT + 1 },
      { id: 's_legacy', vendor: 'shell', cwd: legacyFolder, title: 'Legacy session', createdAt: 5, lastActiveAt: RECENT + 1 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_tree', tabs: ['s_tree', 's_repo', 's_local'] } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 15000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await page.waitForTimeout(Math.min(250, 20 + (Date.now() - start)))
  }
  return false
}
const writeAfterGitRead = async (path, value) => {
  const written = await until(page, () => {
    try {
      writeFileSync(path, value)
      return true
    } catch (error) {
      if (process.platform !== 'win32' || !['UNKNOWN', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
      return false
    }
  })
  if (!written) throw new Error('Git did not release a fixture file in time')
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
let messageRequests = 0
await page.route('https://message.invalid/**', (route) => {
  messageRequests++
  return route.abort()
})
const shot = async (name, region) => {
  const box = await region?.boundingBox()
  const area = box && { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) }
  await captureWindow(app, join(shotsDir, name), area)
}

try {
  await page.waitForSelector('.pane .xterm')
  const jump = page.getByRole('dialog', { name: 'Jump to a session' })
  await page.locator('.pane .tab', { hasText: 'In the repository' }).click()
  await page.keyboard.press(command('Control+j'))
  await jump.getByText('Recent worktrees', { exact: true }).waitFor()
  const recentWorktree = jump.getByRole('option', { name: /^feature\/changes/ })
  await recentWorktree.waitFor({ timeout: 5000 })
  check('the empty palette lists a recent worktree by branch name', await recentWorktree.isVisible())
  await shot('changes-recent-worktrees.png', jump)
  await recentWorktree.click()
  check('selecting a recent worktree takes the user to its session', await page.locator('.pane .tab.on', { hasText: 'In the worktree' }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+j'))
  await jump.getByRole('textbox').fill('feature/changes')
  check('typing hides the recent worktrees section', await jump.getByText('Recent worktrees', { exact: true }).count() === 0)
  check('the jump palette finds a session by its branch name', await jump.getByRole('option', { name: /In the worktree/ }).isVisible())
  await jump.getByRole('textbox').fill('Try a fresh branch')
  const createWorktree = jump.getByRole('option', { name: /Create worktree try-a-fresh-branch/ })
  await createWorktree.waitFor()
  const searchPast = jump.getByRole('option', { name: 'Search past conversations' })
  await searchPast.waitFor()
  check('the row that creates a worktree stays chosen, with the search of past conversations under it', await createWorktree.getAttribute('aria-selected') === 'true' &&
    await jump.getByRole('option').last().innerText() === 'Search past conversations', await jump.innerText())
  await shot('changes-0-jump.png', jump)
  await jump.getByRole('textbox').press('Enter')
  await page.locator('.new-page .worktree-chip').click()
  check('the jump palette prefills a worktree in the active repository', await page.getByRole('textbox', { name: 'Worktree name' }).inputValue() === 'try-a-fresh-branch')
  check('opening the prefilled draft does not create a branch', !git(repo, 'worktree', 'list', '--porcelain').includes('try-a-fresh-branch'))
  await page.keyboard.press('Escape')
  await page.getByTitle('Close the New session page').click()
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click()
  await page.keyboard.press(command('Control+j'))
  await jump.getByRole('textbox').fill('???')
  await jump.getByRole('option', { name: 'Search past conversations' }).waitFor()
  check('with no other row, the search of past conversations is the one chosen', await jump.getByRole('option').count() === 1 &&
    await jump.getByRole('option').getAttribute('aria-selected') === 'true', await jump.innerText())
  await jump.getByRole('textbox').fill('outside/')
  await jump.getByRole('option', { name: /external-worktree.*outside\/topic/ }).waitFor()
  check('a session in a nested repository does not hide its containing external worktree',
    await jump.getByText('Existing worktrees', { exact: true }).isVisible())
  check('a legacy session in a worktree subfolder still represents its checkout',
    (await jump.getByRole('option', { name: /external-in-use.*outside\/in-use/ }).count()) === 0)
  const checkoutsBefore = git(repo, 'worktree', 'list', '--porcelain')
  await jump.getByRole('textbox').press('Enter')
  await page.locator('.new-page .worktree-chip', { hasText: 'external-worktree' }).waitFor()
  check('picking it prepares the existing checkout without creating a branch',
    git(repo, 'worktree', 'list', '--porcelain') === checkoutsBefore)
  await page.getByTitle('Close the New session page').click()
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click()

  const detachedRow = page.locator('button.session[data-session-id="s_local"]')
  git(localTree, 'switch', '-q', '--detach')
  // The setting (in Settings, under New sessions), no longer a choice in the sidebar's menu.
  const hideDetached = async (on) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.waitFor()
    await modal.getByRole('button', { name: 'New sessions', exact: true }).click()
    await modal.getByRole('checkbox', { name: 'Hide detached worktrees' }).setChecked(on)
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
  }
  await hideDetached(true)
  check('the sidebar can hide a worktree detached after the session started',
    await until(page, async () => (await detachedRow.count()) === 0))
  await page.keyboard.press(command('Control+j'))
  await jump.getByRole('textbox').fill('No remote')
  check('a typed search can still find the hidden session', await jump.getByRole('option', { name: /No remote/ }).isVisible())
  await page.keyboard.press('Escape')
  git(localTree, 'switch', '-q', 'side')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('on returning to the window, a worktree back on its branch is visible again',
    await until(page, async () => await detachedRow.isVisible()))
  await hideDetached(false)

  const projectName = page.locator('.project-name').filter({ hasText: repo.split(/[\\/]/).pop() })
  await page.evaluate(() => window.oyakata.setUnread('s_tree', true))
  check('unread worktree sessions emphasize their project', await until(page, () => projectName.evaluate((el) => el.classList.contains('unread')).catch(() => false)))
  await page.evaluate(() => window.oyakata.setUnread('s_tree', false))
  check('reading the worktree restores its project heading', await until(page, () => projectName.evaluate((el) => !el.classList.contains('unread')).catch(() => false)))

  // The Changes panel at the side says what the folder changed, in one line at its top.
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  const frame = page.locator('.right-side')
  const chip = frame.locator('.changes-total')
  check('a session on a branch of its own says what it changed, at the top of its Changes panel', await chip.waitFor({ timeout: 15000 }).then(() => true, () => false))
  check('the pane header has no changes button', (await page.locator('.pane-head .changes-chip').count()) === 0)
  // feature.ts +3 (committed), README.md +1 −1 and notes.md +2 (not committed).
  check('in lines added and removed over both groups, with how many files', (await chip.textContent()).replace(/\s+/g, ' ').trim() === `${linked ? 4 : 3} files +6 −1`, await chip.textContent())
  check('and how many files, for the pointer and a screen reader', (await chip.getAttribute('aria-label')) === `${linked ? 4 : 3} files changed: 6 lines added, 1 removed`, await chip.getAttribute('aria-label'))
  const lefts = await frame.evaluate((side) => ['.changes-branch', '.changes-total', '.changes-publish-actions', '.changes-review'].map((name) => Math.round(side.querySelector(`.changes-view > ${name}`).getBoundingClientRect().left - side.querySelector('.changes-view').getBoundingClientRect().left)))
  check('the branch, the total and the buttons start where the rows below them do, off the edge of the panel', lefts.every((x) => x === lefts[3]) && lefts[3] > 0, lefts.join())
  // Made wide, the panel takes up to half the window and at most 1000 pixels; as the window narrows, so does
  // it, and the middle keeps at least 380 pixels (MIDDLE_MIN), with nothing past the window's edge.
  const columns = () => page.evaluate(() => {
    const [left, middle, side] = getComputedStyle(document.querySelector('.body')).gridTemplateColumns.split(' ').map((w) => Math.round(parseFloat(w)))
    return { left, middle, side, window: innerWidth, past: document.documentElement.scrollWidth > innerWidth }
  })
  const sizeBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const widen = async () => {
    const edge = await page.locator('.right-side-resizer').boundingBox()
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
    await page.mouse.down()
    await page.mouse.move(10, edge.y + edge.height / 2, { steps: 8 })
    await page.mouse.up()
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(2400, 900))
  await until(page, async () => (await columns()).window > 1500)
  await widen()
  const wide = await columns()
  // A screen narrower than the window asked for keeps it smaller: the most is then half of it.
  const most = Math.min(1000, Math.floor(wide.window / 2), wide.window - wide.left - 380)
  check('made wide in a wide window, the panel stops at the smaller of 1000 pixels and half the window', wide.side === most && wide.side > 640 && !wide.past, JSON.stringify(wide))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 900))
  const narrowed = await until(page, async () => { const c = await columns(); return c.window < 1200 && c.side < 1000 }).then(() => columns())
  check('as the window narrows, the panel narrows with it, the middle keeps its least, and nothing goes past the edge',
    narrowed.side <= Math.floor(narrowed.window / 2) && narrowed.middle >= 380 && !narrowed.past, JSON.stringify(narrowed))
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), sizeBefore)
  // The branch at the top of the panel switches the checkout, and makes a branch by name.
  const branchName = frame.locator('.changes-branch button')
  const branchMenu = page.getByRole('menu', { name: 'Switch branch' })
  const search = branchMenu.getByRole('textbox')
  const onBranch = () => git(tree, 'symbolic-ref', '--short', 'HEAD')
  check('the Changes panel names the branch', (await branchName.textContent()).includes('feature/changes'))
  await branchName.click()
  const heldElsewhere = branchMenu.locator('.menu-item', { hasText: 'outside/topic' })
  await heldElsewhere.waitFor()
  check('a branch checked out elsewhere offers to open its worktree', (await heldElsewhere.innerText()).includes('Open the existing worktree'))
  await shot('changes-branch-menu.png')
  await search.fill('panel-topic')
  await branchMenu.getByRole('menuitemradio', { name: 'Create and switch to "panel-topic"' }).click()
  check('a typed name makes the branch and switches to it, keeping the uncommitted changes',
    await until(page, async () => (await branchName.textContent()).includes('panel-topic')) && onBranch() === 'panel-topic' &&
    git(tree, 'status', '--porcelain').includes('README.md'))
  // review-base differs in feature.ts, so an edit of it makes git refuse.
  const feature = readFileSync(join(tree, 'feature.ts'), 'utf8')
  appendFileSync(join(tree, 'feature.ts'), 'export const d = 4\n')
  await branchName.click()
  await search.fill('review-base')
  await branchMenu.getByRole('menuitemradio', { name: 'review-base', exact: true }).waitFor()
  await search.press('Enter')
  const refused = frame.locator('.changes-publish-error pre')
  check('what git refuses is shown in its words, and nothing changes',
    await until(page, async () => (await refused.count()) === 1 && (await refused.textContent()).includes('feature.ts')) && onBranch() === 'panel-topic' &&
    readFileSync(join(tree, 'feature.ts'), 'utf8').includes('export const d') && !git(tree, 'stash', 'list'))
  writeFileSync(join(tree, 'feature.ts'), feature)
  await branchName.click()
  await search.fill('feature/changes')
  await branchMenu.getByRole('menuitemradio', { name: 'feature/changes', exact: true }).waitFor()
  await search.press('Enter')
  check('picking a branch switches back', await until(page, async () => (await branchName.textContent()).includes('feature/changes')) && onBranch() === 'feature/changes')
  git(tree, 'branch', '-q', '-D', 'panel-topic')
  // With very many branches, those worked on lately are listed, and typing looks through them all.
  const many = Array.from({ length: 400 }, (_, i) => `refs/heads/many/topic-${i}-end`)
  const at = git(tree, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[0]
  execFileSync('git', ['update-ref', '--stdin'], { cwd: tree, input: many.map((ref) => `create ${ref} ${at}\n`).join('') })
  await branchName.click()
  const branchRows = branchMenu.getByRole('menuitemradio')
  check('of very many branches only so many are listed, the one checked out among them, and the rest are counted',
    await until(page, async () => /\d+ more not shown/.test(await branchMenu.innerText())) && (await branchRows.count()) <= 202 &&
    (await branchMenu.locator('[aria-checked="true"]').textContent()).includes('feature/changes'), `${await branchRows.count()}`)
  const unseen = []
  for (const i of [0, 199, 399]) {
    await search.fill(`many/topic-${i}-end`)
    if (!(await until(page, async () => (await branchRows.count()) === 1 && (await branchRows.textContent()).includes(`topic-${i}-end`)))) unseen.push(i)
  }
  check('typing finds any of them', !unseen.length && !(await branchMenu.innerText()).includes('more not shown'), unseen.join(','))
  await page.keyboard.press('Escape')
  execFileSync('git', ['update-ref', '--stdin'], { cwd: tree, input: many.map((ref) => `delete ${ref}\n`).join('') })
  // The list is read again after the switch: the checks below count what it says without the edit above.
  await until(page, async () => (await chip.textContent()).replace(/\s+/g, ' ').includes('+6 −1'))

  check('the line explains its counts without adding another control', (await chip.getAttribute('title')).includes('Source and other files: +6 −1'))

  check('Ctrl+Shift+D opened the changes in the right sidebar', await frame.waitFor({ timeout: 5000 }).then(() => true, () => false))
  check('on its Changes tab, under the folder’s name', (await frame.locator('[role="tab"][aria-selected="true"]').textContent()) === 'Changes' && (await frame.locator('.right-side-folder').textContent()) === 'feature')
  // By its whole name where it is one of the two sides: "Staged changes" is also part of "Unstaged changes".
  const group = (name) => /^(Staged|Unstaged) changes$/.test(name) ? frame.getByRole('region', { name, exact: true }) : frame.locator('.changes-group', { has: page.locator('h3', { hasText: name }) })
  const uncommitted = group('Unstaged changes')
  const committed = group('Committed on this branch')
  check('what is not committed yet, the new file too', (await uncommitted.locator('.changes-name').allTextContents()).sort().join(',') === (linked ? 'README.md,linked.txt,notes.md' : 'README.md,notes.md'), (await uncommitted.locator('.changes-name').allTextContents()).join(','))
  check('apart from what the branch has committed, since its base', (await committed.locator('.changes-name').allTextContents()).join(',') === 'feature.ts' && (await committed.locator('h3').textContent()).includes('origin/main'), await committed.locator('h3').textContent())
  const newTags = (section, file) => section.locator('.changes-file', { hasText: file }).locator('.changes-tag', { hasText: 'New' }).count()
  check('a file the branch added is marked New once committed, an edited one is not', await newTags(committed, 'feature.ts') === 1 && await newTags(uncommitted, 'README.md') === 0)
  check('each with its lines added and removed',(await uncommitted.locator('.changes-file', { hasText: 'README.md' }).locator('.changes-nums').textContent()).replace(/\s+/g, ' ').trim() === '+1 −1')

  await committed.locator('.changes-file-row', { hasText: 'feature.ts' }).click()
  const committedDiff = committed.locator('.changes-file.open .diff-box')
  check('a file opens its diff in place', await committedDiff.waitFor({ timeout: 5000 }).then(() => true, () => false))
  const added = await committedDiff.locator('.diff-line.add, .add').allTextContents()
  check('with the lines the branch added', added.join('|').includes('export const c = 3'), added.join('|'))
  const viewedBox = committed.locator('.changes-file', { hasText: 'feature.ts' }).locator('input.changes-viewed')
  await viewedBox.check()
  check('marking a file viewed folds its diff', await until(page, async () => (await committed.locator('.changes-file.open .diff-box').count()) === 0))
  check('and counts it in its group', (await committed.locator('.changes-viewed-count').textContent()) === '1 / 1 files viewed', await committed.locator('.changes-viewed-count').textContent().catch(() => ''))
  check('the mark stays with the file when its diff is opened again', await committed.locator('.changes-file-row', { hasText: 'feature.ts' }).click().then(() => viewedBox.isChecked()))
  await viewedBox.uncheck()
  check('removing the mark takes the count away', await until(page, async () => (await committed.locator('.changes-viewed-count').count()) === 0))
  const comparison = frame.getByRole('combobox', { name: 'Compare committed changes with' })
  await comparison.locator('option[value="review-base"]').waitFor({ state: 'attached' })
  const options = await comparison.locator('option').allTextContents()
  check('hundreds of newer remote references cannot hide local comparison branches', options.includes('main') &&
    !options.some((name) => name.includes('sample-')))
  await comparison.selectOption('review-base')
  const compared = group('since review-base')
  await compared.getByRole('button', { name: /feature\.ts/ }).click()
  await compared.locator('.diff-box').waitFor()
  const comparedAdds = await compared.locator('.diff-line.add').allTextContents()
  check('the chosen branch is the base for both counts and file diffs',
    (await compared.locator('.changes-nums').textContent()).replace(/\s+/g, '') === '+2−0' &&
    comparedAdds.some((line) => line.includes('export const c = 3')) && !comparedAdds.some((line) => line.includes('export const a = 1')))
  check('comparison leaves the checkout and working changes intact',
    git(tree, 'branch', '--show-current') === 'feature/changes' && (await uncommitted.locator('.changes-file-row', { hasText: 'README.md' }).count()) === 1)
  const selectedCommit = (id) => group(`Changes in ${id.slice(0, 8)}`)
  const chooseCommit = (id) => comparison.selectOption(`commit:${id}`)
  check('recent commits appear in their own group with a short ID and subject',
    (await comparison.locator('optgroup[label="Recent commits"] option').allTextContents()).includes(`${featureCommit.slice(0, 8)} feature`))
  const details = frame.locator('.selected-commit')
  check('a branch comparison shows no commit message', !await details.count())
  await chooseCommit(featureCommit)
  await selectedCommit(featureCommit).locator('.changes-file-row').click()
  await selectedCommit(featureCommit).locator('.diff-box').waitFor()
  check('a long commit body starts folded', !await details.locator('p').isVisible() && await details.locator('summary').isVisible())
  await details.locator('summary').click()
  check('the whole message opens as plain text without loading links or HTML',
    (await details.locator('p').textContent()) === longMessage && !await details.locator('p *').count() && !messageRequests)
  const featureAdds = await selectedCommit(featureCommit).locator('.diff-line.add').allTextContents()
  check('the earlier commit has only its own line', featureAdds.length === 1 && featureAdds[0].includes('export const a = 1'))
  await chooseCommit(finishCommit)
  await selectedCommit(finishCommit).locator('.changes-file-row').click()
  await selectedCommit(finishCommit).locator('.diff-box').waitFor()
  const finishAdds = await selectedCommit(finishCommit).locator('.diff-line.add').allTextContents()
  check('switching commits compares against each first parent', finishAdds.length === 2 &&
    finishAdds.some((line) => line.includes('export const c = 3')) && !finishAdds.some((line) => line.includes('export const a = 1')))
  check('selecting a commit keeps the current uncommitted list', await uncommitted.locator('.changes-file-row', { hasText: 'README.md' }).count() === 1)
  check('the new selection shows its subject, author, date and short body above the diff',
    await details.locator('strong').textContent() === 'finish feature' && await details.locator('bdi').textContent() === 'Test' &&
    await details.locator('time').getAttribute('datetime') === '2026-01-14T11:30:00.000Z' &&
    await details.locator('p').innerText() === 'Load the last two values together so the list only refreshes once.')
  await shot('changes-commit-details.png', frame)
  await shot('changes-single-commit.png')
  await comparison.selectOption(`since:${featureCommit}`)
  const sinceFeature = group(`Changes since ${featureCommit.slice(0, 8)}`)
  await sinceFeature.locator('.changes-file-row').click()
  await sinceFeature.locator('.diff-box').waitFor()
  check('the comparison since a commit has no single commit message', !await details.count())
  const sinceAdds = await sinceFeature.locator('.diff-line.add').allTextContents()
  check('comparing since a commit shows later committed lines, not the selected commit’s own changes',
    sinceAdds.length === 2 && sinceAdds.some((line) => line.includes('export const c = 3')) &&
    !sinceAdds.some((line) => line.includes('export const a = 1')), sinceAdds.join('|'))
  await comparison.selectOption(`since:${finishCommit}`)
  check('comparing since HEAD has no committed changes and keeps working changes visible',
    await frame.getByText('No committed changes for this comparison.').waitFor().then(() => uncommitted.isVisible()))
  await comparison.selectOption('')
  await group('since origin/main').getByRole('button', { name: /feature\.ts/ }).click()
  await committedDiff.waitFor()
  await uncommitted.locator('.changes-file-row', { hasText: 'notes.md' }).click()
  const newDiff = uncommitted.locator('.changes-file.open', { hasText: 'notes.md' }).locator('.diff-box')
  check('a new file shows all its lines as added', await newDiff.waitFor({ timeout: 5000 }).then(async () => (await newDiff.textContent()).includes('second note'), () => false))
  await newDiff.getByRole('button', { name: 'Add a note on line 2' }).press('c')
  const noteOnSecondLine = newDiff.locator('.diff-line', { hasText: 'second note line' }).getByRole('textbox', { name: 'Note' })
  check('c opens the editor on the focused diff line', await noteOnSecondLine.isVisible())
  await noteOnSecondLine.press('Escape')
  check('Escape closes the line note editor', await noteOnSecondLine.count() === 0)
  await uncommitted.locator('.changes-file-row', { hasText: 'README.md' }).click()
  const readmeDiff = uncommitted.locator('.changes-file.open', { hasText: 'README.md' }).locator('.diff-box')
  check('a changed file shows what was taken out and put in', await readmeDiff.waitFor({ timeout: 5000 }).then(async () => /One line\.[\s\S]*One line, changed\./.test(await readmeDiff.textContent()), () => false))
  await shot('changes-1-frame.png')
  await newDiff.getByRole('button', { name: 'Add a note on line 2' }).press('c')
  await noteOnSecondLine.fill('Keep this finding for later.')
  await noteOnSecondLine.press(command('Control+Enter'))
  const noteCard = newDiff.locator('.diff-note').filter({ hasText: 'Keep this finding for later.' })
  await noteCard.getByRole('button', { name: 'Resolve note' }).click()
  check('resolving a note folds its body and removes it from the send queue',
    !await noteCard.getByText('Keep this finding for later.', { exact: true }).isVisible() &&
    await frame.getByText('All notes resolved', { exact: true }).isVisible())
  await noteCard.getByText('Resolved note', { exact: true }).click()
  check('a resolved note can still be read', await noteCard.getByText('Keep this finding for later.', { exact: true }).isVisible())
  await noteCard.getByRole('button', { name: 'Reopen note' }).click()
  check('reopening an unsent note restores it to the queue', await frame.getByText('1 note to send', { exact: true }).isVisible())
  await noteCard.getByRole('button', { name: 'Delete note' }).click()

  await uncommitted.locator('.changes-file-row', { hasText: 'notes.md' }).click()
  const readmePatch = readmeDiff.locator('pre')
  await readmePatch.press(command('Control+f'))
  const find = frame.getByRole('textbox', { name: 'Find in loaded diffs' })
  await find.fill('line')
  check('find in Changes searches loaded files', await until(page, async () =>
    (await frame.locator('.changes-find .ts-count').textContent()) === '1 / 3' &&
    (await readmeDiff.locator('mark').textContent()) === 'line'))
  await find.press('Shift+Enter')
  check('the previous result wraps into a previously loaded and collapsed file', await until(page, async () =>
    (await frame.locator('.changes-find .ts-count').textContent()) === '3 / 3' &&
    (await newDiff.locator('mark').textContent()) === 'line'))
  await shot('changes-find.png', frame)
  await find.press('Enter')
  check('Enter wraps back to the first match', await until(page, async () => (await readmeDiff.locator('mark').count()) === 1))
  await find.press('Escape')
  check('Escape closes diff search and restores its opening focus', await find.count() === 0 &&
    await readmePatch.evaluate((el) => document.activeElement === el))
  await page.locator('.pane .xterm-helper-textarea:visible').press(command('Control+f'))
  const terminalFind = page.getByRole('textbox', { name: 'Find in the terminal' })
  await terminalFind.waitFor()
  check('a shortcut inside the terminal still opens terminal search', await find.count() === 0)
  await terminalFind.press('Escape')
  const collapse = frame.getByRole('button', { name: 'Collapse all diffs' })
  check('several files are open before collapsing them together', await frame.locator('.changes-file.open').count() === 3)
  await shot('changes-collapse-all.png', frame)
  await collapse.click()
  await collapse.waitFor({ state: 'hidden' })
  check('collapse all closes the open diffs in both sections', await frame.locator('.changes-file.open').count() === 0)
  check('focus stays in the Changes list after collapsing diffs', await frame.locator('.changes-file-row').first().evaluate(
    (el) => document.activeElement === el))
  await group('since origin/main').getByRole('button', { name: /feature\.ts/ }).click()
  await committedDiff.waitFor()

  await committedDiff.locator('pre').press(command('Control+f'))
  await find.fill('changed')
  const hit = readmeDiff.locator('mark')
  check('a single search result is visible', await until(page, async () =>
    (await frame.locator('.changes-find .ts-count').textContent()) === '1 / 1' &&
    (await hit.textContent()) === 'changed'))
  await collapse.click()
  await collapse.waitFor({ state: 'hidden' })
  check('collapse all keeps the query but closes the matching file', await hit.count() === 0 &&
    (await find.inputValue()) === 'changed')
  await find.press('Enter')
  check('Enter reveals a collapsed file even when the match number stays the same', await until(page, async () =>
    (await hit.textContent()) === 'changed'))
  await collapse.click()
  await collapse.waitFor({ state: 'hidden' })
  await frame.getByRole('button', { name: 'Previous match' }).click()
  check('the previous match button also reveals the same match', await until(page, async () =>
    (await hit.textContent()) === 'changed'))
  await find.press('Escape')
  await group('since origin/main').getByRole('button', { name: /feature\.ts/ }).click()
  await committedDiff.waitFor()

  // Open diffs use the same font as the file editor and update in place.
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.modal.settings')
  const changeFont = async (name, font) => {
    const input = settings.getByRole('textbox', { name, exact: true })
    await input.fill(font)
    await input.press('Enter')
  }
  const code = committedDiff.locator('.diff-line.add').first()
  const diffUses = (font) => until(page, () => code.evaluate((el, expected) => getComputedStyle(el).fontFamily.includes(expected), font))
  await settings.getByRole('button', { name: 'Terminal', exact: true }).click()
  await changeFont('Terminal font', 'Lucida Console')
  check('an unset editor font follows the terminal font in diffs', await diffUses('Lucida Console'))
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await changeFont('Editor font', 'Courier New')
  check('an open diff applies the editor font immediately', await diffUses('Courier New'))
  await page.keyboard.press('Escape')
  await shot('changes-4-editor-font.png')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await settings.locator('[data-setting="editor-font"]').getByRole('button', { name: 'Reset' }).click()
  check('reset makes the open diff follow the terminal font again', await diffUses('Lucida Console'))
  await page.keyboard.press('Escape')

  // Looked at again when the window comes back: a commit made meanwhile moves the file over.
  git(tree, 'add', 'notes.md')
  git(tree, 'commit', '-q', '-m', 'notes')
  const notesCommit = git(tree, 'rev-parse', 'HEAD')
  git(tree, 'branch', 'fresh-comparison', 'review-base')
  appendFileSync(join(tree, 'feature.ts'), 'export const d = 4\n')
  // Age the refresh timestamp while keeping the focus event and Git queries real.
  await advancePageTime(page, 5_500)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('a new local branch appears after refocusing without closing Changes',
    await comparison.locator('option[value="fresh-comparison"]').waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false))
  check('refocusing also updates the recent commit choices',
    await comparison.locator(`option[value="commit:${notesCommit}"]`).waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false))
  check(
    'looked at again when the window comes back',
    await until(page, async () => (await committed.locator('.changes-name').allTextContents()).sort().join(',') === 'feature.ts,notes.md' && (await uncommitted.locator('.changes-name').allTextContents()).sort().join(',') === (linked ? 'README.md,feature.ts,linked.txt' : 'README.md,feature.ts')),
    (await committed.locator('.changes-name').allTextContents()).join(',') + ' / ' + (await uncommitted.locator('.changes-name').allTextContents()).join(','),
  )

  await comparison.selectOption('fresh-comparison')
  await group('since fresh-comparison').waitFor()
  git(tree, 'branch', '-D', 'fresh-comparison')
  await advancePageTime(page, 5_500)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check('after the selected branch is deleted, both the selector and the list return to the default', await until(page, async () =>
    (await comparison.inputValue()) === '' &&
    (await comparison.locator('option[value="fresh-comparison"]').count()) === 0 &&
    (await group('since origin/main').locator('.changes-name').allTextContents()).sort().join(',') === 'feature.ts,notes.md'))
  await group('since origin/main').getByRole('button', { name: /feature\.ts/ }).click()
  check('opening a file again uses the default base', await until(page, async () =>
    (await committedDiff.locator('.diff-line.add').allTextContents()).some((line) => line.includes('export const a = 1'))))

  // Ctrl+Shift+D hides and shows them. The tab menu does not repeat the command.
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  check('Ctrl+Shift+D hides the changes', await frame.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click({ button: 'right' })
  const tabMenu = page.getByRole('menu', { name: 'Tab', exact: true })
  await tabMenu.waitFor()
  check('the tab menu does not offer Show changes', (await tabMenu.getByText('Show changes', { exact: true }).count()) === 0)
  await page.keyboard.press('Escape')
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  check('Ctrl+Shift+D shows the changes again', await frame.waitFor({ timeout: 3000 }).then(() => true, () => false))

  // A repository's own commands never run, though its files were counted and diffed.
  check('no command the repository names is run (a file system monitor, a diff converter)', readdirSync(marks).length === 0, readdirSync(marks).join(','))
  // Nothing outside the folder is read: not through a link, not an ignored file, not elsewhere.
  if (linked) {
    const link = uncommitted.locator('.changes-file', { hasText: 'linked.txt' })
    check('a link to a file outside the folder is listed, but not counted', (await link.locator('.changes-nums').textContent()).trim() === '?', await link.locator('.changes-nums').textContent())
    await link.locator('.changes-file-row').click()
    check('nor shown', await link.getByText('This change cannot be shown line by line').waitFor({ timeout: 5000 }).then(async () => !(await link.textContent()).includes('TOP SECRET'), () => false))
  } else console.log('SKIP a link to a file outside the folder (this computer does not let the test make links)')
  const asked = (folder, path) => page.evaluate(([f, p]) => window.oyakata.changeDiff(f, 'uncommitted', p), [folder, path])
  check('an ignored file is not read for the page', (await asked(tree, '.env')) === null)
  check('a path out of the folder is refused', (await asked(tree, '../outside.txt')) === null)
  check('a folder on the network is refused', (await asked('\\\\server\\share\\app', 'README.md')) === null)
  const elsewhere = await page.evaluate((f) => window.oyakata.branchChanges(f), join(userData, 'other'))
  check('a folder that is no session’s is not looked at', elsewhere.uncommitted.length === 0 && elsewhere.committed.length === 0)

  writeFileSync(join(tree, 'deleted.txt'), 'A file to delete.\n')
  writeFileSync(join(tree, 'old-name.txt'), 'A file to move.\n')
  git(tree, 'add', 'deleted.txt', 'old-name.txt')
  git(tree, 'commit', '-qm', 'Files for staging')
  rmSync(join(tree, 'deleted.txt'))
  git(tree, 'mv', 'old-name.txt', 'new-name.txt')
  writeFileSync(join(tree, 'README.md'), '# app\n\nStaged line.\n')
  git(tree, 'add', 'README.md')
  writeFileSync(join(tree, 'README.md'), '# app\n\nWorking copy line.\n')
  writeFileSync(join(tree, 'untracked-after-stage[1].txt'), 'A new file.\n')
  writeFileSync(join(tree, 'untracked-after-stage1.txt'), 'An unrelated new file.\n')
  const staged = group('Staged changes')
  await staged.locator('.changes-file-row', { hasText: 'README.md' }).click()
  check('the staged view reads what is in the index and leaves out untracked files', await until(page, async () => {
    const text = await staged.innerText()
    return text.includes('Staged line.') && !text.includes('Working copy line.') && !text.includes('untracked-after-stage[1].txt')
  }))
  const unstaged = group('Unstaged changes')
  // Opened before the panel was hidden, it is open again as it was: pressed only if not.
  const readmeRow = unstaged.locator('.changes-file-row', { hasText: 'README.md' })
  if (await readmeRow.getAttribute('aria-expanded') !== 'true') await readmeRow.click()
  check('the unstaged view compares the same file with the index and includes untracked files', await until(page, async () => {
    const text = await unstaged.innerText()
    return text.includes('Staged line.') && text.includes('Working copy line.') && text.includes('untracked-after-stage[1].txt')
  }))
  await shot('changes-stage-file.png')
  // In a narrow window the row's buttons leave the name its room.
  const sizeOfWindow = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 900))
  await until(page, () => page.evaluate(() => innerWidth <= 800))
  const named = await unstaged.locator('.changes-name', { hasText: 'README.md' }).evaluate((el) => {
    const heading = el.closest('.changes-file-heading')
    return { side: Math.round(el.closest('.right-side').clientWidth), all: el.scrollWidth, shown: el.clientWidth, past: [...heading.children].some((c) => c.getBoundingClientRect().right > heading.getBoundingClientRect().right + 1), beside: heading.querySelector('.changes-viewed').getBoundingClientRect().right <= el.getBoundingClientRect().left }
  })
  check("in a narrow panel a file's name is shown whole, beside its box and with its buttons inside the panel", named.shown > 0 && named.all <= named.shown && named.beside && !named.past, JSON.stringify(named))
  await shot('changes-stage-file-narrow.png')
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), sizeOfWindow)
  const discard = (name) => unstaged.getByRole('button', { name: `Discard changes in ${name}`, exact: true })
  const latestQuestion = () => page.evaluate(() => globalThis.oyakataTestDialogs.at(-1) ?? '')
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Discard the unstaged changes in this file?' })
  await pressInRow(discard('README.md'))
  check('discard confirmation names the file and cancelling keeps the working edit',
    await until(page, async () => (await latestQuestion()).includes('"README.md"')) && readFileSync(join(tree, 'README.md'), 'utf8').includes('Working copy line.'))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await pressInRow(discard('README.md'))
  // Git can briefly remove the file while restoring it. Wait for the refreshed unstaged list.
  await unstaged.getByText('README.md', { exact: true }).waitFor({ state: 'detached' })
  check('discard restores the index version without touching the staged text',
    readFileSync(join(tree, 'README.md'), 'utf8').includes('Staged line.') &&
    git(tree, 'show', ':README.md').includes('Staged line.'))
  writeFileSync(join(tree, 'discard[1].txt'), 'Confirmed deletion.\n')
  writeFileSync(join(tree, 'discard1.txt'), 'Keep this neighbor.\n')
  await advancePageTime(page, 5_500)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await pressInRow(discard('discard[1].txt'))
  check('discard identifies an untracked deletion and removes just that literal file',
    await until(page, async () => (await latestQuestion()).includes('Move this untracked file to the trash?')) &&
    (await latestQuestion()).includes('"discard[1].txt"') &&
    await until(page, () => !existsSync(join(tree, 'discard[1].txt'))) && existsSync(join(tree, 'discard1.txt')))
  rmSync(join(tree, 'discard1.txt'))
  check('an outside path and the wrong file kind cannot be discarded',
    await page.evaluate((folder) => window.oyakata.discardChangeFile(folder, '../untouched.txt', true, ''), tree) === 'failed' &&
    await page.evaluate((folder) => window.oyakata.discardChangeFile(folder, 'README.md', true, ''), tree) === 'stale')
  writeFileSync(join(tree, 'README.md'), '# app\n\nWorking copy line.\n')
  await advancePageTime(page, 5_500)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))

  const stageFile = (name) => unstaged.getByRole('button', { name: `Stage ${name}`, exact: true })
  const unstageFile = (name) => staged.getByRole('button', { name: `Unstage ${name}`, exact: true })
  const indexOf = (name) => git(tree, 'show', `:${name}`)
  const workOf = (name) => readFileSync(join(tree, name), 'utf8')
  const hooks = join(userData, 'hooks')
  mkdirSync(hooks)
  const indexHook = join(hooks, 'post-index-change')
  writeFileSync(indexHook, `#!/bin/sh\nnode '${slash(marker)}' '${slash(marks)}' index-hook\n`)
  chmodSync(indexHook, 0o755)
  git(repo, 'config', 'core.hooksPath', hooks)
  await pressInRow(stageFile('README.md'))
  await stageFile('README.md').waitFor({ state: 'detached' })
  check('staging a partially staged file replaces just its index version',
    indexOf('README.md').includes('Working copy line.') && workOf('README.md').includes('Working copy line.') &&
    git(tree, 'diff', '--cached', '--name-status', '-M').includes('old-name.txt\tnew-name.txt'))
  await pressInRow(stageFile('untracked-after-stage[1].txt'))
  await stageFile('untracked-after-stage[1].txt').waitFor({ state: 'detached' })
  check('staging a new file uses its literal name', indexOf('untracked-after-stage[1].txt') === 'A new file.' &&
    (await stageFile('untracked-after-stage1.txt').count()) === 1)
  await pressInRow(stageFile('deleted.txt'))
  await stageFile('deleted.txt').waitFor({ state: 'detached' })
  check('staging a deletion records it without recreating the file', git(tree, 'diff', '--cached', '--name-status', '--', 'deleted.txt') === 'D\tdeleted.txt' &&
    !existsSync(join(tree, 'deleted.txt')))

  appendFileSync(join(repo, '.git', 'info', 'attributes'), '*.filtered filter=mark\n')
  git(repo, 'config', 'filter.mark.clean', `node '${slash(marker)}' '${slash(marks)}' clean`)
  writeFileSync(join(tree, 'new.filtered'), 'Use the filter in the terminal.\n')
  const tryStage = (folder, file) => page.evaluate(([f, p]) => window.oyakata.stageChangeFile(f, true, p), [folder, file])
  check('a folder outside the session and paths outside the repository are refused',
    await tryStage(join(userData, 'other'), 'README.md') === 'failed' && await tryStage(tree, '../outside.txt') === 'failed')
  check('the stage action leaves conversion filters for the terminal', await tryStage(tree, 'new.filtered') === 'filtered' &&
    !git(tree, 'ls-files', '--', 'new.filtered'))
  await pressInRow(unstageFile('README.md'))
  await unstageFile('README.md').waitFor({ state: 'detached' })
  check('unstaging restores the index to HEAD and keeps the working copy', indexOf('README.md').includes('One line.') &&
    workOf('README.md').includes('Working copy line.'))
  await pressInRow(unstageFile('untracked-after-stage[1].txt'))
  await unstageFile('untracked-after-stage[1].txt').waitFor({ state: 'detached' })
  check('unstaging a new file leaves it in the working folder', !git(tree, 'ls-files', '--', ':(literal)untracked-after-stage[1].txt') &&
    workOf('untracked-after-stage[1].txt') === 'A new file.\n')
  await pressInRow(unstageFile('deleted.txt'))
  await unstageFile('deleted.txt').waitFor({ state: 'detached' })
  check('unstaging a deletion restores only the index entry', indexOf('deleted.txt') === 'A file to delete.' && !existsSync(join(tree, 'deleted.txt')))
  await pressInRow(unstageFile('new-name.txt'))
  await unstageFile('new-name.txt').waitFor({ state: 'detached' })
  check('unstaging a rename resets both paths in the index together', indexOf('old-name.txt') === 'A file to move.' &&
    !git(tree, 'ls-files', '--', 'new-name.txt') && workOf('new-name.txt') === 'A file to move.\n' && !existsSync(join(tree, 'old-name.txt')))
  mkdirSync(join(tree, 'deleted.txt'))
  writeFileSync(join(tree, 'deleted.txt', 'child.txt'), 'Leave this untracked.\n')
  await pressInRow(stageFile('deleted.txt'))
  await stageFile('deleted.txt').waitFor({ state: 'detached' })
  check('a file replaced by a directory does not stage its children', git(tree, 'diff', '--cached', '--name-only') === 'deleted.txt')
  check('index updates run neither the hook nor the filter named by the repository', readdirSync(marks).length === 0, readdirSync(marks).join(','))
  git(repo, 'config', '--unset', 'core.hooksPath')

  // A stale button must not apply a nearby hunk even if its immediate context still matches.
  const hunkFile = 'hunks[1].txt'
  const hunkPath = join(tree, hunkFile)
  const originalLines = Array.from({ length: 30 }, (_, i) => `original line ${i + 1}`)
  const contents = (first, last, middle = originalLines[15]) => originalLines.map((line, i) =>
    i === 0 ? first : i === 15 ? middle : i === 29 ? last : line).join('\n') + '\n'
  const initial = contents(originalLines[0], originalLines[29])
  writeFileSync(hunkPath, initial)
  git(tree, 'add', '--', `:(literal)${hunkFile}`)
  git(tree, 'commit', '-qm', 'Tracked text for hunk staging', '--only', '--', `:(literal)${hunkFile}`)
  const toStage = contents('first edit', 'last edit')
  writeFileSync(hunkPath, toStage)
  const rendered = (scope, context) => page.evaluate(([folder, file, scope, context]) =>
    window.oyakata.changeDiff(folder, 'uncommitted', file, undefined, scope, undefined, context), [tree, hunkFile, scope, context])
  const applyHunk = (scope, revision, hunk) => page.evaluate(([folder, scope, file, revision, hunk]) =>
    window.oyakata.stageDiffHunk(folder, scope, file, revision, hunk), [tree, scope, hunkFile, revision, hunk])
  const indexText = () => git(tree, 'show', `:${hunkFile}`)
  const stale = await rendered('unstaged')
  writeFileSync(hunkPath, contents('first edit', 'last edit', 'another edit'))
  check('an old hunk revision is refused even when its own context has not changed',
    await applyHunk('unstaged', stale?.hunkRevision, 0) === 'stale' && indexText() === initial.trimEnd())
  const hidden = stale?.unchanged?.gaps[0]
  check('an old diff cannot reveal lines after the file has changed', !!hidden &&
    await rendered('unstaged', { revision: stale.unchanged.revision, row: hidden.row, shown: 0 }) === null)
  writeFileSync(hunkPath, contents(originalLines[0], originalLines[29], 'middle edit\nan added line'))
  const middle = await rendered('unstaged')
  const edges = middle?.unchanged?.gaps ?? []
  const revealEdge = (gap) => rendered('unstaged', { revision: middle.unchanged.revision, row: gap.row, shown: 0 })
  const top = edges.length === 2 ? (await revealEdge(edges[0]))?.revealed ?? [] : []
  const tail = edges.length === 2 ? (await revealEdge(edges[1]))?.revealed ?? [] : []
  check('a hunk in the middle has unchanged context at both ends', top[0]?.oldNo === 1 && top.at(-1)?.oldNo === 12 &&
    tail[0]?.oldNo === 20 && tail[0]?.newNo === 21 && tail.at(-1)?.oldNo === 30 && tail.at(-1)?.newNo === 31)
  writeFileSync(hunkPath, toStage)
  const hunkRow = (section) => section.locator('.changes-file', { has: page.getByText(hunkFile, { exact: true }) })
  await hunkRow(unstaged).locator('.changes-file-row').click()
  const stageFirst = hunkRow(unstaged).getByRole('button', { name: 'Stage hunk from line 1' })
  await stageFirst.waitFor()
  await shot('changes-stage-hunk.png')
  const hunkDiff = hunkRow(unstaged).locator('pre.diff')
  const revealMiddle = hunkDiff.getByRole('button', { name: 'Show unchanged lines (22 hidden)' })
  check('only the space between two hunks starts collapsed', await revealMiddle.count() === 1 &&
    await hunkDiff.getByText('original line 16', { exact: true }).count() === 0)
  await revealMiddle.click()
  const contextLine = hunkDiff.locator('.diff-line.ctx').filter({ hasText: 'original line 16' })
  await contextLine.waitFor()
  check('revealed lines show the original text and both file line numbers',
    JSON.stringify(await contextLine.locator('.diff-no').allTextContents()) === JSON.stringify(['16', '16']))
  const secondHunk = hunkDiff.getByRole('button', { name: 'Stage hunk from line 27' })
  check('the second hunk control still belongs to its original row', await secondHunk.evaluate((button) =>
    button.closest('.diff-line').textContent.includes('original line 27')))
  const otherName = 'unrelated-context-refresh.txt'
  const otherFile = join(tree, otherName)
  writeFileSync(otherFile, 'An unrelated edit.\n')
  // One focus refresh reads all changes first, then the unstaged list. Let both reads finish; one that began
  // before the file was written is followed by another, so each try ages the last look and asks again.
  check('the changes list updates while unchanged lines are revealed', await until(page, async () => {
    await advancePageTime(page, 5_500)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    return unstaged.getByText(otherName, { exact: true }).isVisible()
  }, 40_000))
  // Hunk actions appear only once this patch has finished reloading.
  await stageFirst.waitFor()
  check('rereading the same diff after an unrelated edit keeps the revealed lines',
    (await contextLine.count()) === 1 && (await revealMiddle.count()) === 0)
  await hunkDiff.press(command('Control+f'))
  await find.fill('original line 16')
  check('search includes revealed lines', await until(page, async () => (await hunkDiff.locator('mark').textContent()) === 'original line 16'))
  await find.press('Escape')
  await shot('changes-context-revealed.png', hunkRow(unstaged))
  await stageFirst.click()
  check('staging the first hunk leaves the rest of the file out of the index', await until(page, async () =>
    indexText() === contents('first edit', originalLines[29]).trimEnd() && workOf(hunkFile) === toStage))
  await stageFirst.waitFor({ state: 'detached' })
  await secondHunk.waitFor()
  check('when the diff itself changes the old revealed rows are cleared', await contextLine.count() === 0)
  rmSync(otherFile)
  const lastOnly = await rendered('unstaged')
  check('the remaining hunk can be staged separately', await applyHunk('unstaged', lastOnly?.hunkRevision, 0) === 'ok')
  await hunkRow(staged).locator('.changes-file-row').click()
  await hunkRow(staged).getByRole('button', { name: 'Unstage hunk from line 1' }).click()
  check('unstaging one hunk leaves the other staged and the working text intact', await until(page, async () =>
    indexText() === contents(originalLines[0], 'last edit').trimEnd() && workOf(hunkFile) === toStage))
  git(tree, 'restore', '--staged', '--', `:(literal)${hunkFile}`)
  // One hunk taken out of the file, asked first; the other, and what is staged, stay.
  await writeAfterGitRead(hunkPath, contents('first edit', 'last edit', 'staged edit'))
  git(tree, 'add', '--', `:(literal)${hunkFile}`)
  const stagedText = contents('first edit', 'last edit', 'staged edit')
  await writeAfterGitRead(hunkPath, contents('first edit again', 'last edit again', 'staged edit'))
  const discardHunk = (line) => hunkRow(unstaged).getByRole('button', { name: `Discard hunk from line ${line}` })
  if (!await until(page, async () => await hunkRow(unstaged).locator('.changes-file-row').isVisible())) throw new Error('The file is not listed')
  if (await hunkRow(unstaged).locator('.changes-file-row').getAttribute('aria-expanded') !== 'true') await hunkRow(unstaged).locator('.changes-file-row').click()
  await until(page, async () => (await hunkRow(unstaged).locator('pre.diff').textContent().catch(() => '')).includes('last edit again') && await discardHunk(1).isEnabled())
  await shot('changes-discard-hunk.png', hunkRow(unstaged))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'only this hunk' })
  await discardHunk(1).click()
  const asked1 = await page.evaluate(() => globalThis.oyakataTestDialogs.at(-1))
  check('discarding a hunk asks first, naming its line and the file, and a no keeps it',
    asked1.includes('from line 1') && asked1.includes(hunkFile) && workOf(hunkFile) === contents('first edit again', 'last edit again', 'staged edit'), asked1)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await discardHunk(1).click()
  check('a yes takes out that hunk only, and leaves the index alone', await until(page, async () =>
    workOf(hunkFile) === contents('first edit', 'last edit again', 'staged edit')) && indexText() === stagedText.trimEnd(), workOf(hunkFile).slice(0, 60))
  const oldHunk = await page.evaluate(([folder, file]) => window.oyakata.changeDiff(folder, 'uncommitted', file, undefined, 'unstaged'), [tree, hunkFile])
  await writeAfterGitRead(hunkPath, contents('first edit', 'last edit, written since', 'staged edit'))
  check('a hunk that was written over since is refused, and the file kept', await page.evaluate(([folder, file, revision]) =>
    window.oyakata.discardDiffHunk(folder, file, revision, 0), [tree, hunkFile, oldHunk.hunkRevision]) === 'stale' &&
    workOf(hunkFile) === contents('first edit', 'last edit, written since', 'staged edit'))
  git(tree, 'restore', '--staged', '--', `:(literal)${hunkFile}`)
  await writeAfterGitRead(hunkPath, initial)
  const spacedFile = 'spaced-lines.txt'
  const spacedPath = join(tree, spacedFile)
  writeFileSync(spacedPath, initial)
  git(tree, 'add', '--', spacedFile)
  git(tree, 'commit', '-qm', 'Tracked text for whitespace display', '--only', '--', spacedFile)
  const indexPath = git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'index')
  const indexBeforeDiff = readFileSync(indexPath)
  const olderTime = new Date('2000-01-01T00:00:00Z')
  utimesSync(spacedPath, olderTime, olderTime)
  const afterTouch = await page.evaluate((folder) => window.oyakata.branchChanges(folder), tree)
  check('changing only a timestamp does not show a file change',
    !afterTouch.uncommitted.some((file) => file.path === spacedFile) && (await asked(tree, spacedFile)) === null)
  check('reading the changes and patch leaves the worktree index unchanged', readFileSync(indexPath).equals(indexBeforeDiff))
  writeFileSync(spacedPath, contents(`  ${originalLines[0]}  `, 'original  line 30'))
  const spaced = unstaged.locator('.changes-file', { has: page.getByText(spacedFile, { exact: true }) })
  await spaced.locator('.changes-file-row').click()
  const whitespace = spaced.getByRole('button', { name: 'Hide changes to leading and trailing whitespace' })
  await whitespace.click()
  check('whitespace display hides outer-space edits and retains interior-space edits', await until(page, async () => {
    const adds = await spaced.locator('.diff-line.add').allTextContents()
    return adds.length === 1 && adds[0].includes('original  line 30') &&
      (await spaced.getByRole('button', { name: /Stage hunk from line/ }).count()) === 0
  }))
  await shot('changes-whitespace.png', frame)
  await whitespace.click()
  check('showing all whitespace changes restores the original patch and its hunk actions', await until(page, async () =>
    (await spaced.locator('.diff-line.add').count()) === 2 &&
    (await spaced.getByRole('button', { name: /Stage hunk from line/ }).count()) === 2 &&
    git(tree, 'show', `:${spacedFile}`) === initial.trimEnd()))
  await writeAfterGitRead(spacedPath, initial)
  const reindented = 'reindented.txt'
  const reindentedPath = join(tree, reindented)
  const unindented = Array.from({ length: 320 }, (_, i) => `line ${i + 1}\n`)
  writeFileSync(reindentedPath, unindented.join(''))
  git(tree, 'add', '--', reindented)
  git(tree, 'commit', '-qm', 'Tracked text for truncated diffs', '--only', '--', reindented)
  writeFileSync(reindentedPath, unindented.map((line) => '  ' + line).join(''))
  await page.keyboard.press(command('Control+Shift+d'))
  await frame.waitFor({ state: 'hidden' })
  await page.keyboard.press(command('Control+Shift+d'))
  await frame.waitFor()
  const longDiff = uncommitted.locator('.changes-file', { has: page.getByText(reindented, { exact: true }) })
  await longDiff.locator('.changes-file-row').click()
  const largeToggle = longDiff.getByRole('button', { name: 'Hide changes to leading and trailing whitespace' })
  check('a truncated 320-line indentation change explains why it cannot filter whitespace', await until(page, async () =>
    (await longDiff.getByText('This diff is truncated. Hiding whitespace-only changes is unavailable.').isVisible()) &&
    (await largeToggle.isDisabled()) && (await largeToggle.getAttribute('aria-pressed')) === 'false'))
  await longDiff.locator('.changes-file-row').click()
  const bigFile = 'large tracked text.txt'
  const bigPath = join(tree, bigFile)
  const body = 'unchanged longer line\n'.repeat(52_000)
  writeFileSync(bigPath, 'before\n' + body)
  git(tree, 'add', '--', bigFile)
  git(tree, 'commit', '-qm', 'Large tracked text', '--only', '--', bigFile)
  writeFileSync(bigPath, 'after\n' + body)
  const largeRow = (section) => section.locator('.changes-file', { has: page.getByText(bigFile, { exact: true }) })
  const note = 'Hunk actions are unavailable when the index version exceeds 1 MiB.'
  for (const [selection, section, label] of [['unstaged', unstaged, 'Stage'], ['staged', staged, 'Unstage']]) {
    const row = largeRow(section)
    await row.locator('.changes-file-row').click()
    check('large index content explains why it cannot ' + label.toLowerCase() + ' a hunk', await until(page, async () =>
      (await row.getByText(note).isVisible()) && (await row.getByRole('button', { name: new RegExp(label + ' hunk from line') }).count()) === 0))
    if (selection === 'unstaged') await shot('changes-large-hunk.png')
    await row.getByRole('button', { name: label + ' ' + bigFile, exact: true }).click()
    await row.waitFor({ state: 'detached' })
  }
  writeFileSync(bigPath, 'before\n' + body)

  // A repository with no remote counts what its branch committed from its own main.
  // The sidebar, open, follows the tab shown.
  await page.locator('.pane .tab', { hasText: 'No remote' }).click()
  const localCommitted = frame.locator('.changes-group', { has: page.locator('h3', { hasText: 'Committed on this branch' }) })
  check(
    'a repository with no remote counts from its own main',
    await until(page, async () => (await localCommitted.count()) === 1 && (await localCommitted.locator('h3').textContent()).includes('since main') && (await localCommitted.locator('.changes-name').allTextContents()).join(',') === 'b.txt'),
    (await frame.count()) ? await frame.textContent() : 'no frame',
  )

  const nested = 'src/nested/review.txt'
  mkdirSync(join(localTree, 'src', 'nested'), { recursive: true })
  writeFileSync(join(localTree, nested), 'nested review text\n')
  writeFileSync(join(localTree, 'a.txt'), 'current text\n')
  git(localTree, 'add', 'a.txt')
  git(localTree, 'commit', '-q', '-m', 'Current version')
  writeFileSync(join(local, 'a.txt'), 'incoming text\n')
  git(local, 'add', 'a.txt')
  git(local, 'commit', '-q', '-m', 'Incoming version')
  try { git(localTree, 'merge', '--no-edit', 'main') } catch (error) {
    if (error.status !== 1) throw error
  }
  const conflictIndex = git(localTree, 'ls-files', '--unmerged')
  check('the fixture has all three conflict stages', conflictIndex.split('\n').length === 3)
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  await page.getByRole('tab', { name: 'Changes', exact: true }).click()
  const nestedFolder = uncommitted.locator('.changes-folder').filter({ has: page.locator('summary', { hasText: /^nested$/ }) }).last()
  const nestedRow = nestedFolder.locator('.changes-file-row', { hasText: 'review.txt' })
  await nestedRow.click()
  const nestedDiff = nestedFolder.locator('.diff-box pre')
  await nestedDiff.waitFor()
  await nestedFolder.locator('summary').click()
  check('a changed folder can collapse without discarding its loaded diff', !await nestedRow.isVisible())
  await uncommitted.getByRole('button', { name: /^a\.txt/ }).press(command('Control+f'))
  await find.fill('nested review text')
  check('find reopens the folders for a result in a loaded diff',
    await until(page, async () => await nestedDiff.locator('mark').isVisible()))
  await find.press('Escape')
  const conflictRow = uncommitted.locator('.changes-file').filter({ has: page.locator('.changes-name', { hasText: /^a\.txt$/ }) })
  await conflictRow.locator('.changes-file-row').click()
  const versions = conflictRow.getByRole('region', { name: 'Merge conflict' })
  await versions.waitFor()
  check('conflict shows the ancestor, current and incoming index versions',
    (await versions.locator('pre').allTextContents()).join('|') === 'a\n|current text\n|incoming text\n')
  check('viewing a conflict leaves the index and the working file intact',
    git(localTree, 'ls-files', '--unmerged') === conflictIndex && readFileSync(join(localTree, 'a.txt'), 'utf8').includes('<<<<<<<'))
  await shot('changes-conflict.png', frame)
  const clashing = frame.getByRole('button', { name: 'Stage a.txt', exact: true })
  await clashing.first().waitFor()
  check('a file that clashes is listed once among the unstaged changes', await clashing.count() === 1, String(await clashing.count()))
  const abortMerge = frame.getByRole('button', { name: 'Abort merge…' })
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Abort the merge?' })
  await abortMerge.click()
  check('cancelling abort leaves the conflict in place', (await latestQuestion()).includes('Abort the merge?') &&
    git(localTree, 'ls-files', '--unmerged') === conflictIndex)
  const merge = await page.evaluate((folder) => window.oyakata.gitOperation(folder), localTree)
  check('an obsolete operation token cannot abort the current merge', await page.evaluate((folder) =>
    window.oyakata.abortGitOperation(folder, 'merge', 'obsolete'), localTree) === 'stale')
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await abortMerge.click()
  check('abort merge restores the current checkout and keeps an unrelated untracked file',
    await until(page, async () => !await abortMerge.count()) &&
    git(localTree, 'ls-files', '--unmerged') === '' &&
    readFileSync(join(localTree, 'a.txt'), 'utf8').replace(/\r\n/g, '\n') === 'current text\n' && existsSync(join(localTree, nested)))
  // Resolved and staged, a merge goes on from the panel with Git's own message.
  try { git(localTree, 'merge', '--no-edit', 'main') } catch (error) {
    if (error.status !== 1) throw error
  }
  const look = async () => {
    await advancePageTime(page, 5_500)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  await look()
  await abortMerge.waitFor()
  const continueMerge = frame.getByRole('button', { name: 'Continue merge' })
  check('a merge with conflicts offers no continue', !await continueMerge.count())
  const held = await page.evaluate((folder) => window.oyakata.gitOperation(folder), localTree)
  check('a merge with conflicts cannot be continued', await page.evaluate(([folder, token]) =>
    window.oyakata.continueGitOperation(folder, 'merge', token), [localTree, held.token]) === 'stale')
  // A file with conflict markers left in it is staged, or committed by a continue, only when that is meant.
  const stageConflict = frame.getByRole('button', { name: 'Stage a.txt', exact: true }).last()
  const questions = () => page.evaluate(() => globalThis.oyakataTestDialogs.filter((text) => text.includes('conflict markers')).length)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'conflict markers' })
  await pressInRow(stageConflict)
  check('staging a file with conflict markers left asks, and no leaves it',
    await until(page, async () => await questions() === 1 && await stageConflict.isEnabled()) && git(localTree, 'ls-files', '--unmerged') !== '', git(localTree, 'status', '--porcelain'))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  if (git(localTree, 'ls-files', '--unmerged')) await pressInRow(stageConflict)
  check('yes stages it as it is', await until(page, () => git(localTree, 'ls-files', '--unmerged') === '') && git(localTree, 'show', ':a.txt').includes('<<<<<<<'))
  // Staged outside the panel, by an agent say: asked about before it is committed.
  writeFileSync(join(localTree, 'a.txt'), '<<<<<<< HEAD\nleft by an agent\n=======\n>>>>>>> main\n')
  git(localTree, 'add', 'a.txt')
  await look()
  const askedBefore = await questions()
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'conflict markers' })
  await continueMerge.click()
  check('continue asks about conflict markers that are staged, and no commits nothing',
    await until(page, async () => await questions() === askedBefore + 1 && await continueMerge.isEnabled()) && (await latestQuestion()).includes('a.txt') && existsSync(resolve(localTree, git(localTree, 'rev-parse', '--git-path', 'MERGE_HEAD'))),
    git(localTree, 'log', '-1', '--format=%s'))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  writeFileSync(join(localTree, 'a.txt'), 'resolved text\n')
  git(localTree, 'add', 'a.txt')
  await look()
  await continueMerge.click()
  check('and asks nothing once they are gone', await until(page, async () => !await abortMerge.count()) && await questions() === askedBefore + 1)
  check('continue merge commits the resolution',
    await until(page, async () => !await abortMerge.count()) &&
    git(localTree, 'log', '-1', '--format=%s').startsWith('Merge ') && git(localTree, 'rev-list', '--parents', '-1', 'HEAD').split(' ').length === 3)
  git(localTree, 'reset', '-q', '--hard', 'HEAD^1')
  try { git(localTree, 'rebase', 'main') } catch (error) {
    if (error.status !== 1) throw error
  }
  await advancePageTime(page, 5_500)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const abortRebase = frame.getByRole('button', { name: 'Abort rebase…' })
  await abortRebase.waitFor()
  check('a merge token cannot abort a rebase', await page.evaluate(([folder, token]) =>
    window.oyakata.abortGitOperation(folder, 'merge', token), [localTree, merge.token]) === 'stale')
  await abortRebase.click()
  const abortAsked = (await latestQuestion()).includes('Abort the rebase?')
  // The page may have looked while git was between the two commits it moves: it then refuses the
  // abort, as the rebase has gone on since, looks again, and is asked again here.
  const goneOn = frame.getByText('The Git operation has changed. Review it and try again.')
  check('abort rebase asks and returns to the original branch', abortAsked &&
    await until(page, async () => {
      if (await goneOn.count() && await abortRebase.isEnabled().catch(() => false)) await abortRebase.click({ timeout: 2000 }).catch(() => {})
      return !await abortRebase.count() &&
        git(localTree, 'branch', '--show-current') === 'side' && git(localTree, 'ls-files', '--unmerged') === ''
    }))

  // The sidebar follows the tab shown, a session not on a branch of its own too: its own folder's.
  await page.locator('.pane .tab', { hasText: 'In the repository' }).click()
  check(
    'a session not in a worktree has its changes shown as well, of its own folder',
    await until(page, async () => (await frame.locator('.right-side-folder').textContent()) === 'app' && (await frame.locator('.changes-name', { hasText: 'feature.ts' }).count()) === 0),
    (await frame.count()) ? await frame.textContent() : 'no frame',
  )
  await shot('changes-2-repository.png')
  // Git that cannot read is not a folder with nothing changed: the list says so.
  const gitIndexOf = (folder) => resolve(folder, git(folder, 'rev-parse', '--git-path', 'index'))
  const kept = [repo].map((folder) => [gitIndexOf(folder), readFileSync(gitIndexOf(folder))])
  const lookNow = async () => {
    await advancePageTime(page, 5_500)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  const unread = frame.getByRole('alert').filter({ hasText: 'The changes could not be read from the computer.' })
  try {
    for (const [index] of kept) writeFileSync(index, 'not an index')
    await lookNow()
    check('a folder git cannot read says so, not that nothing changed',
      await until(page, async () => await unread.count() === 1) && await frame.getByText('No changes', { exact: true }).count() === 0, await frame.textContent())
    await shot('changes-unread.png')
    check('and no next step is guessed for it', await page.evaluate((root) => window.oyakata.changesPublishState(root), repo) === null)
  } finally {
    for (const [index, bytes] of kept) writeFileSync(index, bytes)
  }
  await lookNow()
  check('the list comes back once git can read again', await until(page, async () => await unread.count() === 0 && await frame.locator('.changes-name').count() > 0), await frame.textContent())
  const worktreeImage = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNQSFjwHwAD5AIge4YO3AAAAABJRU5ErkJggg=='
  writeFileSync(join(tree, 'icon.png'), Buffer.from(worktreeImage, 'base64'))
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click()
  const icon = frame.locator('.changes-file', { has: page.getByText('icon.png', { exact: true }) })
  await icon.waitFor()
  await page.locator('.pane .tab', { hasText: 'In the repository' }).click()
  writeFileSync(join(repo, 'icon.png'), Buffer.from(afterImage, 'base64'))
  await advancePageTime(page, 5_100)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await icon.locator('.changes-file-row').click()
  const before = icon.getByRole('img', { name: 'Before' })
  const after = icon.getByRole('img', { name: 'After' })
  await after.waitFor()
  check('the expanded image row shows both revisions', (await before.getAttribute('src')).endsWith(beforeImage) && (await after.getAttribute('src')).endsWith(afterImage))
  await shot('changes-image-comparison.png')
  const mode = icon.getByRole('combobox', { name: 'Image comparison mode' })
  await mode.selectOption('swipe')
  await icon.getByRole('slider', { name: 'Reveal after image' }).press('Home')
  check('swipe can reveal only the before revision', (await after.evaluate((img) => img.style.clipPath)).includes('100%'))
  await mode.selectOption('overlay')
  await icon.getByRole('slider', { name: 'After image opacity' }).press('End')
  check('overlay can reveal the after revision at full opacity', (await after.evaluate((img) => img.style.opacity)) === '1')
  // Every After image shown from here on, however briefly: the other folder's must never be one of them.
  await page.evaluate(() => {
    const seen = (window.__afterImages = [])
    const note = () => {
      const folder = document.querySelector('.right-side .right-side-folder')?.textContent ?? ''
      for (const img of document.querySelectorAll('.right-side img[alt="After"]')) if (seen.at(-1)?.src !== img.src || seen.at(-1)?.folder !== folder) seen.push({ folder, src: img.src })
    }
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['src'] })
  })
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click()
  await frame.locator('.right-side-folder', { hasText: 'feature' }).waitFor()
  // Opened in the repository, the same path opens here too (another worktree of it), with this folder's own image.
  check('the same image path in another worktree opens there too', await until(page, async () => (await icon.locator('.changes-file-row').getAttribute('aria-expanded')) === 'true'))
  check('loading that folder’s own image', await until(page, async () => (await after.getAttribute('src', { timeout: 500 }).catch(() => ''))?.endsWith(worktreeImage)))
  const shown = await page.evaluate(() => window.__afterImages)
  check('and never the previous folder’s image there, not even for a moment', !shown.some((seen) => seen.folder.includes('feature') && seen.src.endsWith(afterImage)), JSON.stringify(shown.map((seen) => [seen.folder, seen.src.slice(-12)])))
  writeFileSync(join(tree, 'icon.png'), Buffer.from(beforeImage, 'base64'))
  writeFileSync(join(tree, 'new.png'), Buffer.from(afterImage, 'base64'))
  const pairFor = (group, name, scope = 'all') => page.evaluate(([f, g, p, s]) => window.oyakata.changeImages(f, g, p, undefined, s), [tree, group, name, scope])
  writeFileSync(join(tree, 'icon.png'), Buffer.from(afterImage, 'base64'))
  git(tree, 'add', 'icon.png')
  writeFileSync(join(tree, 'icon.png'), Buffer.from(worktreeImage, 'base64'))
  const stagedImage = await pairFor('uncommitted', 'icon.png', 'staged')
  check('the staged image compares HEAD to the index', stagedImage?.before?.endsWith(beforeImage) && stagedImage.after?.endsWith(afterImage))
  const unstagedImage = await pairFor('uncommitted', 'icon.png', 'unstaged')
  check('the unstaged image compares the index to the working file', unstagedImage?.before?.endsWith(afterImage) && unstagedImage.after?.endsWith(worktreeImage))
  git(tree, 'restore', '--staged', '--', 'icon.png')
  writeFileSync(join(tree, 'icon.png'), Buffer.from(beforeImage, 'base64'))
  const addedImage = await pairFor('uncommitted', 'new.png')
  check('a new image has only an after side', addedImage?.before === null && addedImage.after.endsWith(afterImage))
  const largeImage = join(tree, 'large.png')
  writeFileSync(largeImage, Buffer.from(afterImage, 'base64'))
  truncateSync(largeImage, 4 * 1024 * 1024 + 1)
  check('a working image over the size limit is not returned', (await pairFor('uncommitted', 'large.png'))?.after === 'unavailable')
  rmSync(largeImage)
  git(tree, 'rm', 'icon.png')
  git(tree, 'add', 'new.png')
  git(tree, 'commit', '-qm', 'change images')
  const removedImage = await pairFor('committed', 'icon.png')
  check('a committed deletion has only its original image', removedImage?.before.endsWith(beforeImage) && removedImage.after === null)
  check('a committed addition uses its blob', (await pairFor('committed', 'new.png'))?.after.endsWith(afterImage))
  await chooseCommit(firstCommit)
  const root = selectedCommit(firstCommit)
  await root.locator('.changes-file-row', { hasText: 'README.md' }).click()
  await root.locator('.diff-box').waitFor()
  check('the first commit is compared with an empty tree', (await root.locator('.changes-name').allTextContents()).sort().join(',') === 'README.md,icon.png' &&
    (await root.locator('.diff-line.add').allTextContents()).some((line) => line.includes('One line.')))
  await root.locator('.changes-file-row', { hasText: 'icon.png' }).click()
  const rootImage = root.getByRole('img', { name: 'After' })
  await rootImage.waitFor()
  check('a historical image comes from the chosen commit after its removal from HEAD',
    (await rootImage.getAttribute('src')).endsWith(beforeImage) && (await root.getByRole('img', { name: 'Before' }).count()) === 0)
  check('an added image has no two-image controls', await root.getByRole('combobox', { name: 'Image comparison mode' }).count() === 0)
  const changePath = (path) => page.evaluate(([folder, file]) => window.oyakata.changeFilePath(folder, file), [tree, path])
  check('a deleted historical file has no working copy to open', await changePath('icon.png') === null)
  check('a change path outside the session folder is refused', await changePath('../outside.txt') === null)
  await comparison.selectOption('')
  await advancePageTime(page, 5_500)
  writeFileSync(join(tree, 'preview.html'), '<h1>Working HTML preview</h1>\n')
  const previewRow = uncommitted.locator('.changes-file', { has: page.getByText('preview.html', { exact: true }) })
  check('the list picks up changes to the HTML file', await until(page, async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    return previewRow.isVisible()
  }))
  await previewRow.locator('.changes-file-row').click()
  await previewRow.getByRole('button', { name: 'Open preview to the side' }).click()
  check('the HTML action opens a preview beside the session', await until(page, async () =>
    (await page.locator('.pane').count()) === 2 &&
    await page.getByRole('tab', { name: 'Preview of preview.html' }).isVisible() &&
    await page.getByRole('tab', { name: 'In the worktree' }).isVisible()))
  await page.getByRole('button', { name: 'Close tab Preview of preview.html' }).click()
  await page.getByRole('tab', { name: 'In the worktree' }).click()
  // The same change drawn as pages, before and after side by side.
  git(tree, 'add', 'preview.html')
  git(tree, 'commit', '-q', '-m', 'page', '--', 'preview.html')
  writeFileSync(join(tree, 'preview.html'), '<title>Page before</title><h1>Before</h1>\n')
  git(tree, 'commit', '-q', '-m', 'titled page', '--', 'preview.html')
  writeFileSync(join(tree, 'preview.html'), '<title>Page after</title><h1>After</h1>\n')
  const titles = () => app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().filter((w) => w.getURL().startsWith('oyakata-preview:')).map((w) => w.getTitle()).sort().join(','))
  check('the list picks up the changed page', await until(page, async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    return (await previewRow.locator('.changes-nums').textContent()).includes('−1')
  }))
  if (await previewRow.locator('.changes-file-row').getAttribute('aria-expanded') !== 'true') await previewRow.locator('.changes-file-row').click()
  await previewRow.getByRole('button', { name: 'Preview', exact: true }).click()
  check('a changed HTML file is drawn before and after side by side',
    await until(page, async () => (await titles()) === 'Page after,Page before'), await titles())
  await shot('changes-html-comparison.png', frame)
  await previewRow.getByRole('button', { name: 'Diff', exact: true }).click()
  check('and the lines come back', await until(page, async () => (await previewRow.locator('.diff-line').count()) > 0 && (await titles()) === ''))
  // A moved page is drawn, before the move, with what lay beside it where it was.
  for (const [folder, color] of [['old', 'rgb(1, 2, 3)'], ['new', 'rgb(4, 5, 6)']]) {
    mkdirSync(join(tree, folder))
    writeFileSync(join(tree, folder, 'style.css'), 'body { color: ' + color + ' }\n')
  }
  writeFileSync(join(tree, 'old', 'page.html'), '<title>Moved</title><link rel="stylesheet" href="style.css"><p>Same text, line one.</p>\n<p>Line two.</p>\n')
  git(tree, 'add', 'old', 'new')
  git(tree, 'commit', '-q', '-m', 'styled page', '--', 'old', 'new')
  git(tree, 'mv', 'old/page.html', 'new/page.html')
  // The pages run no script, so what each draws on is asked for as the page would ask for it.
  const colors = () => app.evaluate(async ({ webContents, session }) => {
    const viewer = session.fromPartition('oyakata-html-preview')
    const pages = webContents.getAllWebContents().map((w) => w.getURL()).filter((url) => url.startsWith('oyakata-preview:'))
    const found = await Promise.all(pages.map(async (url) =>
      new URL(url).pathname + ' ' + (await (await viewer.fetch(new URL('style.css', url).href)).text()).trim()))
    return found.sort().join('; ')
  })
  const moved = group('Staged changes').locator('.changes-file', { has: page.getByText('page.html', { exact: true }) })
  check('the list picks up the moved page', await until(page, async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    return (await moved.count()) === 1 && (await moved.textContent()).includes('Moved')
  }))
  await moved.locator('.changes-file-row').click()
  await moved.getByRole('button', { name: 'Preview', exact: true }).click()
  check('each side of a moved page uses the styles of its own folder',
    await until(page, async () => (await colors()) === '/new/page.html body { color: rgb(4, 5, 6) }; /old/page.html body { color: rgb(1, 2, 3) }'), await colors())
  await shot('changes-html-moved.png', frame)
  await moved.getByRole('button', { name: 'Diff', exact: true }).click()
  // Before the first commit there is no page before, which is not one that could not be read.
  git(nestedRepo, 'checkout', '-q', '--orphan', 'unborn')
  writeFileSync(join(nestedRepo, 'first.html'), '<title>First</title>\n')
  git(nestedRepo, 'add', 'first.html')
  const unborn = await page.evaluate((folder) => window.oyakata.branchChanges(folder), nestedRepo)
  check('a branch with no commit yet lists its new file and is not unread', !unborn.unread && unborn.uncommitted.some((file) => file.path === 'first.html'), JSON.stringify(unborn))
  for (const scope of ['all', 'staged']) {
    const sides = await page.evaluate(([folder, scope]) =>
      window.oyakata.openChangePreviews(folder, 'uncommitted', 'first.html', undefined, scope, undefined, undefined), [nestedRepo, scope])
    check('with no commit yet, the page before is absent (' + scope + ')', sides?.before === null && !!sides.after?.url, JSON.stringify(sides))
  }
  const changedFile = uncommitted.locator('.changes-file', { has: page.getByText('feature.ts', { exact: true }) })
  await changedFile.locator('.changes-file-row').click()
  await changedFile.getByRole('button', { name: 'Open file', exact: true }).click()
  check('the file action opens its working copy in the existing editor',
    await page.locator('.pane .tab[aria-selected="true"]', { hasText: 'feature.ts' }).waitFor({ timeout: 8000 }).then(() => true, () => false))
  await page.locator('.right-side-head button', { hasText: '×' }).click()
  check('× closes the sidebar', await frame.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

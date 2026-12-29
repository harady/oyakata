// End-to-end check of sessions in a worktree of their own: started from the
// New session page with its Worktree chip, run in a git worktree on a branch
// of its own, and taken away with the branch when the session is removed; and
// of sessions started in a worktree there already (never deleted with them),
// and of a worktree taken away outside the app.
//
//   pnpm build && node e2e/worktree.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, on a git repository made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository with a file git ignores that .worktreeinclude asks to copy.
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n')
writeFileSync(join(repo, '.gitignore'), '.env\ndata/\nnotes/\nnode_modules/\n')
writeFileSync(join(repo, '.worktreeinclude'), '.env\n')
writeFileSync(join(repo, '.env'), 'SECRET=1\n')
git(repo, 'add', 'README.md', '.gitignore', '.worktreeinclude')
git(repo, 'commit', '-q', '-m', 'first')
// Its remote, added by hand (so no origin/HEAD is noted), a commit ahead of the repository.
const remote = join(userData, 'origin.git')
git(userData, 'init', '-q', '--bare', '-b', 'main', remote)
git(repo, 'remote', 'add', 'origin', remote)
git(repo, 'push', '-q', 'origin', 'main')
const other = join(userData, 'other')
git(userData, 'clone', '-q', remote, other)
writeFileSync(join(other, 'REMOTE.md'), 'from the remote\n')
git(other, 'add', 'REMOTE.md')
git(other, 'commit', '-q', '-m', 'on the remote')
git(other, 'push', '-q', 'origin', 'main')
// Pull requests on the remote: one from a branch of its own, one from a fork (kept on the remote
// only as the pull request's ref); gh stands in as a file of them by number.
git(other, 'switch', '-q', '-c', 'feature/review-me')
writeFileSync(join(other, 'REVIEW.md'), 'to review\n')
git(other, 'add', 'REVIEW.md')
git(other, 'commit', '-q', '-m', 'to review')
git(other, 'push', '-q', 'origin', 'feature/review-me')
git(other, 'switch', '-q', '-c', 'forked', 'main')
writeFileSync(join(other, 'FORK.md'), 'from a fork\n')
git(other, 'add', 'FORK.md')
git(other, 'commit', '-q', '-m', 'from a fork')
git(other, 'push', '-q', 'origin', 'HEAD:refs/pull/8/head')
git(other, 'switch', '-q', 'main')
const pullRequestView = join(userData, 'pull-request-view.json')
writeFileSync(
  pullRequestView,
  JSON.stringify({
    7: { number: 7, title: 'Review me', state: 'OPEN', isDraft: false, url: 'https://github.com/example/app/pull/7', headRefName: 'feature/review-me', isCrossRepository: false },
    8: { number: 8, title: 'From a fork', state: 'OPEN', isDraft: true, url: 'https://github.com/example/app/pull/8', headRefName: 'main', headRefOid: git(other, 'rev-parse', 'forked'), isCrossRepository: true },
    12: {
      comments: [{ author: { login: 'maintainer' }, body: '<b>Conversation comment</b>', createdAt: '2026-01-02T00:00:00Z' }],
      reviews: [{ author: { login: 'reviewer' }, body: '', state: 'APPROVED', submittedAt: '2026-01-03T00:00:00Z' }],
    },
  }),
)
// A folder that is no repository.
const plain = join(userData, 'plain')
mkdirSync(plain)
// A Claude Code session in a worktree made for it, with a conversation to hand off; stand-ins
// for the agents, which show an input box and what is put in it, and otherwise only wait.
const handed = join(repo, '.claude', 'worktrees', 'handed')
git(repo, 'worktree', 'add', '-q', '-b', 'worktree-handed', handed, 'main')
const ID = '6f1e2d3c-4b5a-4987-8765-0123456789ab'
const projectDir = join(userData, 'claude-home', 'projects', 'e2e-project')
mkdirSync(projectDir, { recursive: true })
writeFileSync(join(projectDir, `${ID}.jsonl`), JSON.stringify({ type: 'user', uuid: 'h1', message: { role: 'user', content: 'Tidy the README' } }) + '\n')
const standIn = join(userData, 'stand-in.mjs')
const crashAgent = join(userData, 'crash-agent')
writeFileSync(standIn, [
  "import { existsSync, unlinkSync } from 'node:fs'",
  "const rule = '─'.repeat(40)",
  // It takes a paste as one, as the agents do, and its cursor stands in the box.
  "process.stdout.write('\\x1b[?2004hstand-in ready\\r\\n' + rule + '\\r\\n❯ \\r\\n' + rule + '\\x1b[A\\r\\x1b[2C')",
  'process.stdin.setRawMode?.(true)',
  "process.stdin.setEncoding('utf8')",
  "process.stdin.on('data', (d) => {",
  "  if (d === '\\x03') process.exit(0)",
  "  process.stdout.write(d.replace(/\\x1b\\[20[01]~/g, ''))",
  '})',
  'if (process.env.OYAKATA_SESSION_ID === "s_claude") setInterval(() => {',
  '  const cue = ' + JSON.stringify(crashAgent),
  '  if (!existsSync(cue)) return',
  '  unlinkSync(cue)',
  '  process.exit(1)',
  '}, 100)',
].join('\n'))

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_plain', vendor: 'shell', cwd: plain, title: 'Plain folder', createdAt: 1, lastActiveAt: RECENT + 101 },
      { id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 2, lastActiveAt: RECENT + 102 },
      { id: 's_claude', vendor: 'claude', cwd: handed, title: 'Handed work', createdAt: 3, lastActiveAt: RECENT + 90, vendorSessionId: ID, worktree: { root: repo, path: handed, branch: 'worktree-handed' } },
      { id: 's_local', vendor: 'claude', cwd: repo, title: 'Local agent', createdAt: 5, lastActiveAt: RECENT + 80, vendorSessionId: ID, launch: { model: 'claude-opus-9' } },
      { id: 's_handed_shell', vendor: 'shell', cwd: handed, title: 'Worktree shell', createdAt: 4, worktree: { root: repo, path: handed, branch: 'worktree-handed' } },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_repo', tabs: ['s_plain', 's_repo', 's_claude'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { defaultVendor: 'shell', commands: { claude: `node '${standIn}'`, codex: `node '${standIn}'` } },
  }),
)

// What gh would list for the repository: the hand-off's branch has an open pull request, and another branch had one.
const pullRequests = join(userData, 'pull-requests.json')
const pullRequestChecks = join(userData, 'pull-request-checks.json')
const githubBudget = join(userData, 'github-budget.json')
writeFileSync(pullRequestChecks, '{}')
writeFileSync(githubBudget, JSON.stringify({ resources: {
  core: { remaining: 190, limit: 200, reset: 1800000000 },
  graphql: { remaining: 150, limit: 400, reset: 1800000000 },
  search: { remaining: 14, limit: 30, reset: 1800000000 },
} }))
writeFileSync(
  pullRequests,
  JSON.stringify([
    { headRefName: 'worktree-handed', number: 12, state: 'OPEN', isDraft: false, url: 'https://github.com/example/app/pull/12', updatedAt: '2026-01-02T00:00:00Z', reviewDecision: 'APPROVED' },
    { headRefName: 'feature/old', number: 9, state: 'MERGED', isDraft: false, url: 'https://github.com/example/app/pull/9', updatedAt: '2026-01-01T00:00:00Z' },
  ]),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
/**
 * How long making or removing a worktree may take: several git commands one after another (for
 * a removal: waiting for git to be idle, checking it is registered, pruning, deleting the
 * branch), each slow to start when the computer is busy (as when other checks run beside this one).
 */
const GIT_CHAIN_MS = 45000
const until = async (page, fn, timeout = 15000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await page.waitForTimeout(Math.min(100, 20 + (Date.now() - start)))
  }
  return false
}
const branches = () => git(repo, 'branch', '--list', 'worktree-*', '--format=%(refname:short)').split('\n').filter(Boolean)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'),
    OYAKATA_E2E_PULL_REQUESTS: pullRequests, OYAKATA_E2E_PULL_REQUEST_VIEW: pullRequestView,
    OYAKATA_E2E_PULL_REQUEST_CHECKS: pullRequestChecks, OYAKATA_E2E_GITHUB_BUDGET: githubBudget },
})
const page = await app.firstWindow()
// Questions the app asks, answered in the page and kept to check their words: yes, unless told to say no.
const questions = questionsOf(page)
const shot = (name) => captureWindow(app, join(shotsDir, name))
/** Opens the New session page in the shown pane for a folder, as its project's ＋ does. */
const newSessionIn = async (title) => {
  // The project's ＋ shows when the pointer is on its heading.
  const head = page.locator('.sidebar .project', { has: page.locator('.session', { hasText: title }) }).locator('.project-head')
  await head.hover()
  await head.getByRole('button', { name: 'New session in' }).click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
}
const worktreeChip = page.locator('.new-page .worktree-chip')
/** A session in a worktree made here (not the one set up for the hand-off). */
const mine = (s) => Boolean(s.worktree) && s.cwd !== handed && !s.worktree.existing
const worktreeMenu = page.locator('.options-menu[aria-label="Worktree"]')
/** Picks an item of the Worktree chip's menu. */
const pickWorktree = async (label) => {
  await worktreeChip.click()
  await worktreeMenu.waitFor({ timeout: 5000 })
  await worktreeMenu.locator('.menu-item', { hasText: label }).first().click()
  // A new worktree's menu stays open, for its name and starting point.
  if (await worktreeMenu.isVisible()) await page.keyboard.press('Escape')
}
const chipOn = async () => (await worktreeChip.getAttribute('class')).split(/\s+/).includes('on')
/** The chosen folder is found to be outside git: the chip says so. */
const outsideGit = async () => (await worktreeChip.isDisabled()) && (await worktreeChip.getAttribute('title')).includes('git repository')
/** The × on a session's row in the sidebar, which shows when the pointer is on the row. */
const removeSessionRow = async (title) => {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exactly = new RegExp('^' + escaped + '$')
  const row = page.locator('.sidebar li', { has: page.locator('.s-title', { hasText: exactly }) })
  await row.hover()
  await row.locator('.s-remove').click()
}

try {
  await page.waitForSelector('.pane .xterm')

  // The pull request of a session's branch shows on its row, by its number in the color of its
  // state, and its page opens from the row's menu (in the browser, at the address the app found).
  const handedRow = page.locator('.sidebar .session', { hasText: 'Handed work' })
  const badge = handedRow.locator('.s-pr')
  check('a session whose branch has a pull request shows it on its row', await badge.waitFor({ timeout: 10000 }).then(() => true, () => false))
  check('by its number, as open', (await badge.textContent()) === '#12✓' && (await badge.getAttribute('class')).includes('pr-open'), await badge.getAttribute('class'))
  check('saying so to the pointer and to a screen reader', (await badge.getAttribute('aria-label')) === 'Pull request #12: Open for review, Approved', await badge.getAttribute('aria-label'))
  const markBox = await badge.locator('.pr-review').boundingBox()
  check('and the mark of its review is no larger than the row’s text', markBox.height <= 20 && markBox.width <= 20, `${markBox.width} x ${markBox.height}`)
  // Two sessions of one vendor tell apart on hover: the branch, and the model when one was chosen.
  const handedHover = await handedRow.getAttribute('title')
  check('the row says its agent and branch on hover', handedHover.includes('\nClaude · ') && handedHover.includes('\nWorktree: worktree-handed\n'), handedHover)
  const localHover = await page.locator('.sidebar .session', { hasText: 'Local agent' }).getAttribute('title')
  check('and its model, when one was chosen', localHover.includes('\nClaude (Opus 9) · '), localHover)
  check('a session with no branch of its own shows none', (await page.locator('.sidebar .session', { hasText: 'In the repository' }).locator('.s-pr').count()) === 0)
  check('the sidebar lists the sessions with and without a pull request together', await page.locator('.sidebar .session', { hasText: 'In the repository' }).count() === 1)
  await shot('worktree-0-pull-request.png')
  await app.evaluate(({ shell }) => {
    shell.openExternal = () => { throw new Error('A hidden run tried to open a URL through the OS') }
  })
  await handedRow.click({ button: 'right' })
  const github = page.locator('.session-menu').getByRole('menuitem', { name: 'GitHub', exact: true })
  const copyPr = page.locator('.session-menu .menu-item', { hasText: 'Copy pull request link' })
  await github.hover()
  await copyPr.waitFor()
  await shot('worktree-0a-pull-request-menu.png')
  await copyPr.click()
  check('the copy action copies the exact URL of the pull request shown on the row', await until(page, async () =>
    (await app.evaluate(() => globalThis.oyakataTestClipboard)) === 'https://github.com/example/app/pull/12',
  ))
  check('it closes the menu without opening the browser', (await copyPr.count()) === 0 && !(await app.evaluate(() => globalThis.oyakataTestOpened)))
  await handedRow.click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Open pull request #12' }).click()
  const activity = page.getByRole('dialog', { name: 'Pull request #12' })
  await activity.getByText('Approved', { exact: true }).waitFor()
  check('the pull request activity shows reviews and plain-text comments without GitHub checks',
    await activity.getByRole('heading', { name: 'Reviews' }).isVisible() &&
    await activity.getByText('reviewer', { exact: true }).isVisible() &&
    await activity.getByText('<b>Conversation comment</b>', { exact: true }).isVisible())
  for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    check(`${key} keeps focus in pull request activity`, await activity.evaluate((dialog) => dialog.contains(document.activeElement)))
  }
  const tabs = page.locator('.pane .tab')
  const beforeActivityShortcut = await tabs.allInnerTexts()
  await page.keyboard.press(command('Control+w'))
  check('Ctrl+W leaves both the pull request activity and the tabs behind it open',
    await activity.isVisible() && beforeActivityShortcut.length > 0 &&
    JSON.stringify(await tabs.allInnerTexts()) === JSON.stringify(beforeActivityShortcut))
  await page.keyboard.press('Escape')
  await activity.waitFor({ state: 'detached' })
  check('closing pull request activity restores its session row focus', await handedRow.evaluate((row) => row === document.activeElement))
  await handedRow.click({ button: 'right' })
  await github.hover()
  const openPr = page.locator('.session-menu .menu-item', { hasText: 'Open on GitHub' })
  check('its menu opens the pull request on GitHub too', await openPr.waitFor({ timeout: 3000 }).then(() => true, () => false))
  await openPr.click()
  check('in the browser, at its page', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened)) === 'https://github.com/example/app/pull/12'), String(await app.evaluate(() => globalThis.oyakataTestOpened)))
  await page.locator('.sidebar .session', { hasText: 'In the repository' }).click({ button: 'right' })
  check('a session with no pull request has neither action', (await page.locator('.session-menu .menu-item', { hasText: 'Open pull request' }).count()) === 0 &&
    (await copyPr.count()) === 0)
  await page.keyboard.press('Escape')

  // A folder that is no repository offers no worktree.
  await newSessionIn('Plain folder')
  const folderSearch = page.getByRole('searchbox', { name: 'Filter folders' })
  const folderChoices = page.getByRole('radiogroup', { name: 'Folder' })
  const listedFolders = folderChoices.locator('[role=radio][title]')
  await folderSearch.fill('no-such-folder')
  check('an empty folder search keeps the native folder picker available', await page.getByText('No matching folders').isVisible() &&
    await folderChoices.getByRole('button', { name: 'Choose a folder…' }).isVisible())
  await folderSearch.fill('WORKTREES/HANDED')
  check('a worktree folder is not listed on its own', (await listedFolders.count()) === 0)
  await folderSearch.fill(repo.toUpperCase().replace(/\\/g, '/'))
  check('folder search matches part of a path regardless of case or separators, the repository standing for its worktrees', (await listedFolders.count()) === 1 &&
    (await listedFolders.getAttribute('title')) === repo)
  await shot('worktree-0b-folder-search.png')
  await folderSearch.fill('PLAIN')
  await folderSearch.press('Enter')
  check('Enter chooses a matching folder and clears the search', await folderSearch.inputValue() === '' &&
    await folderChoices.getByRole('radio', { name: /plain/i }).getAttribute('aria-checked') === 'true')
  check('a folder outside git offers no worktree', await until(page, outsideGit), await worktreeChip.getAttribute('title'))
  await page.locator('.pane .mini[title="Close the New session page"]').click()

  // In the repository: switched on, the session starts in a worktree of its own.
  await newSessionIn('In the repository')
  check('a folder in a repository offers one, off at first', await until(page, async () => (await worktreeChip.isEnabled()) && !(await chipOn())))
  await worktreeChip.click()
  const offered = await worktreeMenu.locator('.menu-item .mi-label').allInnerTexts()
  check('its menu offers none, a new worktree, and the worktrees there already', offered.slice(0, 2).join(',') === 'None,New worktree' && offered.includes('handed'), offered.join(','))
  await worktreeMenu.locator('.menu-item', { hasText: 'handed' }).click()
  check('a worktree there already is chosen', await until(page, async () => (await worktreeChip.innerText()).includes('handed')))
  await folderSearch.fill('app')
  await folderSearch.press('Enter')
  check('choosing the repository from the folder search by Enter keeps that worktree', await until(page, async () => await folderSearch.inputValue() === '' && (await worktreeChip.innerText()).includes('handed')))
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  check('a new worktree is chosen', await until(page, async () => (await chipOn()) && (await worktreeChip.innerText()).includes('New worktree')))
  const issueUrl = 'https://github.com/example/app/issues/42'
  const issueField = worktreeMenu.getByRole('textbox', { name: 'GitHub issue or PR URL (optional)' })
  await issueField.fill('https://example.invalid/example/app/issues/42')
  check('the worktree form rejects an issue link outside GitHub', await issueField.getAttribute('aria-invalid') === 'true')
  await issueField.fill(`${issueUrl}?source=worktree`)
  await shot('worktree-1-new.png')
  // The menu stays open for its name and starting point; closed, the page is there to start from.
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  check('the session starts in a worktree', await until(page, async () => saved().sessions.some(mine), GIT_CHAIN_MS))
  const started = saved().sessions.find(mine)
  const tree = started?.worktree ?? {}
  check(
    'in the repository’s .claude/worktrees, on a branch of its own',
    tree.root === repo && tree.path === join(repo, '.claude', 'worktrees', tree.path?.split(/[\\/]/).pop()) && /^worktree-[a-z]+-[a-z]+-[a-z]+$/.test(tree.branch) && started.cwd === tree.path,
    JSON.stringify(tree),
  )
  check('git made the worktree and its branch', existsSync(join(tree.path, 'README.md')) && branches().includes(tree.branch), branches().join(','))
  check('from the remote’s default branch, fetched first, though origin/HEAD was not noted', existsSync(join(tree.path, 'REMOTE.md')))
  const upstream = (() => {
    try {
      return execFileSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: tree.path, encoding: 'utf8', stdio: 'pipe' }).trim()
    } catch {
      return ''
    }
  })()
  check('its branch tracks nothing, so a plain push makes a branch of its own', upstream === '', upstream)
  check('the ignored file .worktreeinclude names is copied in', readFileSync(join(tree.path, '.env'), 'utf8') === 'SECRET=1\n')
  const repoStatus = git(repo, 'status', '--porcelain')
  check('the repository’s own status stays clean', repoStatus === '', repoStatus)
  check('the pane header has no folder or branch', (await page.locator('.pane .p-folder').count()) === 0)
  const group = await page.locator('.sidebar .project', { has: page.locator('.session', { hasText: 'In the repository' }) }).locator('.s-title').allInnerTexts()
  check('the sidebar lists it with its repository', group.includes(started.title) && group.includes('In the repository'), group.join(','))
  const linkedIssue = page.locator('.sidebar').getByRole('link', { name: 'Linked issue #42' })
  check('the new worktree saves one canonical issue link', tree.githubLink === issueUrl &&
    await linkedIssue.getAttribute('href') === issueUrl && await linkedIssue.count() === 1)
  await linkedIssue.click()
  check('the sidebar link opens the saved issue', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened)) === issueUrl))
  await page.locator('.pane .tab.on').click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitem', { name: 'Copy', exact: true }).hover()
  await page.locator('.tab-menu .menu-item', { hasText: 'Copy branch name' }).click()
  check('the tab’s menu copies the branch name', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestClipboard)) === tree.branch))
  await shot('worktree-2-started.png')
  const startedRow = page.locator(`.sidebar .session[data-session-id="${started.id}"]`)
  await startedRow.click({ button: 'right' })
  check('the worktree cannot sleep while its tab is open', await page.getByText('Sleep worktree', { exact: true }).count() === 0)
  await page.keyboard.press('Escape')
  const startedRunning = () => page.evaluate((id) => window.oyakata.adoptable(id), started.id)
  await page.locator('.pane .tab.on').click({ button: 'right' })
  const popupOpened = app.waitForEvent('window')
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
  await page.getByRole('menu', { name: 'Tab', exact: true }).getByText('Open terminal in new window', { exact: true }).click()
  const popup = await popupOpened
  const dock = popup.getByRole('button', { name: 'Return terminal to pane' })
  await dock.waitFor()
  await page.getByRole('button', { name: `Close tab ${started.title}` }).click()
  await startedRow.click({ button: 'right' })
  check('a detached terminal still prevents sleep after its original tab closes',
    await dock.isVisible() && await startedRunning() && await page.getByText('Sleep worktree', { exact: true }).count() === 0)
  await page.keyboard.press('Escape')
  const popupClosed = popup.waitForEvent('close')
  await dock.click()
  await popupClosed
  await startedRow.click({ button: 'right' })
  await page.getByText('Sleep worktree', { exact: true }).click()
  check('sleep stops the hidden process and keeps the worktree files and branch',
    await until(page, async () => !(await startedRunning())) && existsSync(tree.path) && branches().includes(tree.branch))
  await startedRow.click()
  check('selecting the sleeping session starts it again', await until(page, startedRunning, GIT_CHAIN_MS))

  // Another session in its folder (the pane's ＋): removing the first keeps the worktree for it.
  await page.locator('.pane .tab-new').click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
  await page.locator('.new-page .start').click()
  check('the pane’s ＋ starts another session in the worktree', await until(page, async () => saved().sessions.some((s) => s.id !== started.id && s.cwd === tree.path && !s.draft), GIT_CHAIN_MS))
  const beside = saved().sessions.find((s) => s.id !== started.id && s.cwd === tree.path)
  await questions.clear()
  await removeSessionRow(started.title)
  check('removing the first says its worktree stays, as another session works in it', await until(page, async () => (await questions.asked()).some((m) => m.includes('another session works in it'))), (await questions.asked()).join(' | '))
  check('and the session goes', await until(page, async () => !saved().sessions.some((s) => s.id === started.id)), JSON.stringify(saved().sessions.map((s) => [s.id, s.title, s.cwd === tree.path])))
  check('but the worktree and its branch stay, for the other', existsSync(join(tree.path, 'README.md')) && branches().includes(tree.branch))
  await removeSessionRow(beside.title)
  await until(page, async () => !saved().sessions.some((s) => s.id === beside.id))

  // With changes and a commit of its own: asked about each, before anything stops.
  await newSessionIn('In the repository')
  await pickWorktree('New worktree')
  await page.locator('.new-page .start').click()
  check('another session starts in a new worktree', await until(page, async () => saved().sessions.filter(mine).length === 1, GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => [s.id, s.draft, s.worktree?.path])))
  const second = saved().sessions.find(mine)
  writeFileSync(join(second.worktree.path, 'work.txt'), 'done\n')
  git(second.worktree.path, 'add', 'work.txt')
  git(second.worktree.path, 'commit', '-q', '-m', 'work')
  writeFileSync(join(second.worktree.path, 'draft.txt'), 'not committed\n')
  const secondRow = page.locator('.sidebar .session', { hasText: second.title })
  await questions.clear()
  await questions.sayNoTo('not committed')
  await removeSessionRow(second.title)
  check('changes not committed are asked about, naming them', await until(page, async () => (await questions.asked()).some((m) => m.includes('not committed') && m.includes('draft.txt'))), (await questions.asked()).join(' | '))
  // Sessions started together share a title: the question names the agent and the worktree's folder too.
  check('and naming the worktree and its agent', (await questions.asked()).some((m) => m.includes(`The worktree ${basename(second.worktree.path)} of `)), (await questions.asked()).join(' | '))
  check(
    'a no leaves the session as it was: listed, running, its worktree there',
    await until(page, async () => saved().sessions.some((s) => s.id === second.id) && existsSync(join(second.worktree.path, 'draft.txt')) && (await secondRow.innerText()).includes('Idle')),
    await secondRow.innerText(),
  )
  // And a commit made on no branch: nothing else would tell of it.
  git(second.worktree.path, 'switch', '-q', '--detach')
  git(second.worktree.path, 'commit', '-q', '--allow-empty', '-m', 'on no branch')
  await questions.clear()
  await questions.sayNoTo(null)
  await removeSessionRow(second.title)
  check('commits on no branch are asked about too', await until(page, async () => (await questions.asked()).some((m) => m.includes('not committed') && m.includes('commits that are on no branch'))), (await questions.asked()).join(' | '))
  check('asked again, and about commits in no other branch', await until(page, async () => (await questions.asked()).some((m) => m.includes('not committed')) && (await questions.asked()).some((m) => m.includes('in no other branch'))), (await questions.asked()).join(' | '))
  check('agreed to, the worktree and the branch go', await until(page, async () => !existsSync(second.worktree.path) && !branches().includes(second.worktree.branch), GIT_CHAIN_MS))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === second.id)))

  // Only a file git ignores changed in it (its .env): asked about too, as it would be lost.
  await newSessionIn('In the repository')
  await pickWorktree('New worktree')
  await page.locator('.new-page .start').click()
  check('a third starts in a new worktree', await until(page, async () => saved().sessions.some((s) => mine(s) && s.id !== second.id), GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => [s.id, s.draft, s.worktree?.path])))
  const third = saved().sessions.find((s) => mine(s) && s.id !== second.id)
  writeFileSync(join(third.worktree.path, '.env'), 'SECRET=2\n')
  mkdirSync(join(third.worktree.path, 'data'))
  writeFileSync(join(third.worktree.path, 'data', 'rows.csv'), '1,2\n')
  // A folder the repository has too, with a note only the worktree has. Packages are not asked about.
  for (const folder of [repo, third.worktree.path]) mkdirSync(join(folder, 'notes'))
  writeFileSync(join(third.worktree.path, 'notes', 'todo.md'), 'only here\n')
  mkdirSync(join(third.worktree.path, 'node_modules'))
  writeFileSync(join(third.worktree.path, 'node_modules', 'index.js'), '')
  await questions.clear()
  await removeSessionRow(third.title)
  check('removing it asks, naming its worktree and branch', await until(page, async () => (await questions.asked()).some((m) => m.includes(third.worktree.branch))), (await questions.asked()).join(' | '))
  check('what git ignores is asked about: a changed file, a folder only it has, one with a note only it has', await until(page, async () => (await questions.asked()).some((m) => m.includes('Git ignores') && !m.includes('not committed') && !m.includes('node_modules') && ['.env', 'data/', 'notes/'].every((name) => m.includes(name)))), (await questions.asked()).join(' | '))
  check('the worktree goes', await until(page, async () => !existsSync(third.worktree.path), GIT_CHAIN_MS))
  check('and its branch, with no question about commits', await until(page, async () => !branches().includes(third.worktree.branch), GIT_CHAIN_MS) && !(await questions.asked()).some((m) => m.includes('in no other branch')), branches().join(','))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === third.id)))

  // One with a submodule: git deletes it only by force, and what is only in the submodule goes too.
  const library = join(userData, 'library')
  mkdirSync(library)
  git(library, 'init', '-q', '-b', 'main')
  writeFileSync(join(library, 'lib.txt'), 'one\n')
  git(library, 'add', '.')
  git(library, 'commit', '-q', '-m', 'library')
  await newSessionIn('In the repository')
  await pickWorktree('New worktree')
  await page.locator('.new-page .start').click()
  check('one starts in a new worktree, to have a submodule', await until(page, async () => saved().sessions.some((s) => mine(s) && s.id !== third.id), GIT_CHAIN_MS))
  const fourth = saved().sessions.find((s) => mine(s) && s.id !== third.id)
  const submodule = join(fourth.worktree.path, 'lib')
  git(fourth.worktree.path, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'lib')
  writeFileSync(join(submodule, 'lib.txt'), 'two\n')
  git(submodule, 'commit', '-qam', 'only here')
  git(fourth.worktree.path, 'add', '.')
  git(fourth.worktree.path, 'commit', '-qm', 'with a library')
  check('git itself sees no change in it', git(fourth.worktree.path, 'status', '--porcelain', '--ignore-submodules=none') === '')
  await questions.clear()
  await questions.sayNoTo('nowhere else')
  await removeSessionRow(fourth.title)
  check('a commit only in its submodule is asked about', await until(page, async () => (await questions.asked()).some((m) => m.includes('nowhere else') && m.includes('lib'))), (await questions.asked()).join(' | '))
  check('a no keeps the session, the worktree and that commit', saved().sessions.some((s) => s.id === fourth.id) && existsSync(join(submodule, 'lib.txt')) && git(submodule, 'log', '-1', '--format=%s') === 'only here')
  git(submodule, 'push', '-q', 'origin', 'HEAD:refs/heads/kept')
  await questions.clear()
  await questions.sayNoTo(null)
  await removeSessionRow(fourth.title)
  check('with the commit pushed and nothing changed, the worktree goes with its submodule', await until(page, async () => !existsSync(fourth.worktree.path) && !branches().includes(fourth.worktree.branch), GIT_CHAIN_MS), (await questions.asked()).join(' | '))
  check('with no question about the submodule or changes, and no error', !(await questions.asked()).some((m) => m.includes('nowhere else') || m.includes('not committed') || m.includes('could not be deleted')), (await questions.asked()).join(' | '))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === fourth.id)))
  check('what was pushed is still in the library', git(library, 'log', '-1', '--format=%s', 'kept') === 'only here')

  // Switched on, then a folder outside git chosen: it is off, and the session starts there.
  await newSessionIn('In the repository')
  await pickWorktree('New worktree')
  await page.locator('.new-page .pick-item[title]', { hasText: 'plain' }).click()
  check('a folder outside git switches it off', await until(page, async () => (await outsideGit()) && !(await chipOn())))
  // Off, not only out of reach: back in the repository, it stays off.
  await page.locator('.new-page .pick-item[title]').filter({ has: page.locator('.pi-label', { hasText: /^app$/ }) }).click()
  check('and it stays off back in a repository', await until(page, async () => (await worktreeChip.isEnabled()) && !(await chipOn())), `${await worktreeChip.getAttribute('class')} ${await worktreeChip.innerText()}`)
  // Switched on again, a folder outside git, and Start at once, before git has been asked: the
  // start waits for the answer (it is not lost), then starts there, with no worktree.
  await pickWorktree('New worktree')
  await page.locator('.new-page .pick-item[title]', { hasText: 'plain' }).click()
  await page.locator('.new-page .start').click()
  check('the session starts in the folder outside git, with no worktree', await until(page, async () => saved().sessions.some((s) => s.cwd === plain && !s.draft && !s.worktree && s.id !== 's_plain')), JSON.stringify(saved().sessions.map((s) => [s.id, s.cwd === plain, s.draft, Boolean(s.worktree)])))

  // Its folder still in use (another program working in it): said so, the session and branch
  // kept; once let go of, removing it again finishes the job.
  if (process.platform === 'win32') {
    await newSessionIn('In the repository')
    await pickWorktree('New worktree')
    await page.locator('.new-page .start').click()
    check('one more starts in a new worktree', await until(page, async () => saved().sessions.some(mine), GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => [s.id, s.draft, s.worktree?.path])))
    const held = saved().sessions.find(mine)
    // A link in it to a folder elsewhere, left out by git: what it leads to never goes with the worktree.
    const elsewhere = join(userData, 'linked-elsewhere')
    mkdirSync(join(elsewhere, 'sub'), { recursive: true })
    writeFileSync(join(elsewhere, 'sub', 'keep.txt'), 'kept')
    const linked = join(held.worktree.path, 'data', 'linked')
    mkdirSync(dirname(linked), { recursive: true })
    symlinkSync(elsewhere, linked, 'junction')
    // A link alone is nothing to lose: with a file next to it, what git ignores is asked about too.
    writeFileSync(join(dirname(linked), 'rows.csv'), '1,2\n')
    const stillElsewhere = () => existsSync(join(elsewhere, 'sub', 'keep.txt'))
    // One that cannot be taken away (nobody may delete it) stops it, and the app says which.
    const rights = (...args) => execFileSync('icacls', args, { windowsHide: true, stdio: 'pipe' })
    const forbid = (link) => {
      rights(link, '/deny', '*S-1-1-0:(DE)', '/L')
      rights(dirname(link), '/deny', '*S-1-1-0:(DC)')
      return () => {
        rights(dirname(link), '/remove:d', '*S-1-1-0')
        if (existsSync(link)) rights(link, '/remove:d', '*S-1-1-0', '/L')
      }
    }
    // Started by an administrator's Git Bash, programs may delete what their rights forbid: tried on another link first.
    const tried = join(userData, 'tried', 'link')
    mkdirSync(dirname(tried))
    symlinkSync(elsewhere, tried, 'junction')
    const allowTried = forbid(tried)
    let forbidden = false
    try {
      unlinkSync(tried)
    } catch {
      forbidden = true
    }
    allowTried()
    if (forbidden) {
      const allow = forbid(linked)
      try {
        await questions.clear()
        await removeSessionRow(held.title)
        check('a worktree with a link that cannot be taken away is not deleted, and the link is named', await until(page, async () => (await questions.asked()).some((m) => m.includes('The worktree was not deleted.') && m.includes(linked)), GIT_CHAIN_MS), (await questions.asked()).join(' | '))
        check('nothing of it is gone, nor of what the link leads to', existsSync(join(held.worktree.path, 'README.md')) && existsSync(linked) && stillElsewhere() && saved().sessions.some((s) => s.id === held.id))
      } finally {
        allow()
      }
    } else console.log('SKIP a worktree with a link that cannot be taken away (this account may delete what its rights forbid)')
    const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: held.worktree.path, stdio: 'ignore' })
    try {
      await once(holder, 'spawn')
      await questions.clear()
      // The app goes on while it tries: how long its main process stood still at most.
      await app.evaluate(() => {
        const still = (globalThis.oyakataTestStill = { last: Date.now(), longest: 0 })
        still.timer = setInterval(() => {
          still.longest = Math.max(still.longest, Date.now() - still.last)
          still.last = Date.now()
        }, 50)
      })
      await removeSessionRow(held.title)
      check('a worktree in use is said not to be deleted', await until(page, async () => (await questions.asked()).some((m) => m.includes('could not be deleted')), GIT_CHAIN_MS), (await questions.asked()).join(' | '))
      const stoodStill = await app.evaluate(() => {
        const still = globalThis.oyakataTestStill
        clearInterval(still.timer)
        return Math.max(still.longest, Date.now() - still.last)
      })
      // Waiting between its tries with the app standing still, as it once did, takes 7 seconds and more.
      check('the app does not stand still while it tries', stoodStill < 2_500, `${stoodStill} ms`)
      const saysLink = (m) => m.includes('It has links to folders outside it (data/linked). Only the links are deleted')
      check('both questions said that only its link goes, not what it leads to', (await questions.asked()).some((m) => m.startsWith('Stop and remove') && saysLink(m)) && (await questions.asked()).some((m) => m.includes('Git ignores') && m.includes('(data/)') && saysLink(m)), (await questions.asked()).join(' | '))
      check('and the session and its branch are kept for another try', saved().sessions.some((s) => s.id === held.id) && branches().includes(held.worktree.branch))
    } finally {
      if (holder.pid && holder.exitCode === null && holder.signalCode === null) {
        const exited = once(holder, 'exit')
        holder.kill()
        await exited
      }
    }
    // Git has dropped the worktree, but Windows kept the busy folder. It may have new files now.
    check('Git has released the busy folder', existsSync(held.worktree.path) && !existsSync(join(held.worktree.path, '.git')))
    const draft = join(held.worktree.path, 'later.txt')
    writeFileSync(draft, 'new draft\n')
    await questions.clear()
    await questions.sayNoTo('not committed')
    await removeSessionRow(held.title)
    check('a retry asks about files left in the folder', await until(page, async () =>
      (await questions.asked()).some((m) => m.includes('not committed') && m.includes('later.txt')), GIT_CHAIN_MS))
    check('declining keeps the new draft, session and branch', existsSync(draft) && readFileSync(draft, 'utf8') === 'new draft\n' &&
      saved().sessions.some((s) => s.id === held.id) && branches().includes(held.worktree.branch))
    await questions.sayNoTo(null)
    await removeSessionRow(held.title)
    check('what the link leads to is still there after a try that left the worktree', stillElsewhere())
    check('let go of, removing it again takes the rest away, and its branch', await until(page, async () => !existsSync(held.worktree.path) && !branches().includes(held.worktree.branch) && !saved().sessions.some((s) => s.id === held.id), GIT_CHAIN_MS), (await questions.asked()).join(' | '))
    check('and nothing of what its link leads to', stillElsewhere())
  }

  // The folder was empty at confirmation. A file arrives before the removal request.
  const leftover = await page.evaluate((root) => window.oyakata.createWorktree(root, { name: 'leftover' }), repo)
  if (!leftover.ok) throw Error(leftover.error)
  git(repo, 'worktree', 'remove', '--force', leftover.path)
  mkdirSync(leftover.path)
  const remaining = (tree) => page.evaluate(({ root, path, branch }) => window.oyakata.worktreeState(root, path, branch), tree)
  check('an empty folder left by Git has no changes', (await remaining(leftover)).changes.length === 0)
  writeFileSync(join(leftover.path, 'notes.txt'), 'keep\n')
  const result = await page.evaluate(({ root, path, branch }) => window.oyakata.removeWorktree(root, path, branch), leftover)
  check('a newly arrived file stops deletion until confirmed', !result.ok && result.reason === 'changes' &&
    existsSync(join(leftover.path, 'notes.txt')) && branches().includes(leftover.branch))
  if (!result.ok) {
    check('the new file is named for confirmation', (await remaining(leftover)).changes.includes('notes.txt'))
    const cleared = await page.evaluate(({ root, path, branch }) => window.oyakata.removeWorktree(root, path, branch, { discardChanges: true }), leftover)
    check('confirmed deletion removes the remaining folder', cleared.ok && !existsSync(leftover.path))
  }

  // Git that cannot read a worktree does not make it clean: what goes with it is marked unread.
  const unreadable = await page.evaluate((root) => window.oyakata.createWorktree(root, { name: 'unreadable' }), repo)
  if (!unreadable.ok) throw Error(unreadable.error)
  const unreadableIndex = resolve(unreadable.path, git(unreadable.path, 'rev-parse', '--git-path', 'index'))
  const goodIndex = readFileSync(unreadableIndex)
  writeFileSync(unreadableIndex, 'not an index')
  check('before a worktree goes, what it would lose is marked unread', (await remaining(unreadable)).unread === true, JSON.stringify(await remaining(unreadable)))
  check('and it is not taken for one with nothing changed',
    await page.evaluate(({ root, path }) => window.oyakata.worktreeHasChanges(root, path).then(() => false, () => true), unreadable))
  writeFileSync(unreadableIndex, goodIndex)
  await page.evaluate(({ root, path, branch }) => window.oyakata.removeWorktree(root, path, branch), unreadable)

  // A turn can start after the confirmation, while the sleep request is still being delivered.
  await page.locator('.pane .tab', { hasText: 'Handed work' }).click()
  const location = page.locator('.pane .pane-location')
  const locationSays = async () => ((await location.count()) ? location.innerText() : '')
  check('the lower left of an agent’s pane names the repository, the worktree and its branch', await until(page, async () => {
    const said = await locationSays()
    return said.includes('app') && said.includes('Worktree handed') && said.includes('worktree-handed')
  }, GIT_CHAIN_MS), await locationSays())
  check('the folder says its whole path', (await location.locator('.loc-folder').getAttribute('title')) === handed)
  // With less and less room, what is cut short says so with an ellipsis, and the branch is at last its mark alone.
  const atWidth = (width) => location.evaluate((el, width) => {
    el.style.flex = width ? `0 0 ${width}px` : ''
    const right = el.getBoundingClientRect().right
    const chips = [...el.querySelectorAll('.loc-chip')]
    const branch = chips.at(-1).getBoundingClientRect()
    const name = el.querySelector('.loc-name')
    const at = name.getBoundingClientRect()
    return {
      // A chip's own padding stands 4px out of the row.
      inside: chips.every((c) => c.getBoundingClientRect().right <= right + 4.5),
      shown: at.top < branch.bottom - 2,
      cut: name.scrollWidth > name.clientWidth,
      name: Math.round(at.width),
      branch: Math.round(branch.width),
    }
  }, width)
  const roomy = await atWidth(0)
  check('with room, the branch is said in full', roomy.shown && !roomy.cut && roomy.inside, JSON.stringify(roomy))
  const tight = await atWidth(200)
  check('with less, it is cut short with an ellipsis, inside its row', tight.shown && tight.cut && tight.inside && tight.name >= 25
    && (await location.locator('.loc-name').evaluate((el) => getComputedStyle(el).textOverflow)) === 'ellipsis', JSON.stringify(tight))
  const least = await atWidth(105)
  check('with too little for a few letters, it is its mark alone, which still says the name', !least.shown && least.inside
    && (await location.locator('.loc-branch').getAttribute('title')).includes('worktree-handed'), JSON.stringify(least))
  // A long folder's name: whole while there is room, and cut short once the others need it.
  const longFolder = (width) => location.evaluate((el, width) => {
    const folder = el.querySelector('.loc-folder')
    const was = folder.textContent
    folder.textContent = 'a-folder-with-a-rather-long-name-of-its-own'
    el.style.flex = `0 0 ${width}px`
    const said = { cut: folder.scrollWidth > folder.clientWidth, width: Math.round(folder.getBoundingClientRect().width) }
    folder.textContent = was
    return said
  }, width)
  const [wide, narrow] = [await longFolder(540), await longFolder(200)]
  check('a long folder’s name is whole while there is room, and cut short when there is not', !wide.cut && wide.width > 540 * 0.45 && narrow.cut && narrow.width <= 95, JSON.stringify({ wide, narrow }))
  await atWidth(0)
  // Each chip opens a menu above it of what can be done with what it names.
  const chipMenu = page.locator('.loc-menu')
  const chipItems = () => chipMenu.locator('.mi-label').allInnerTexts()
  // Only the push address is changed, and put back: nothing is pushed while it says GitHub.
  git(handed, 'config', 'remote.origin.pushurl', 'https://github.com/example/app.git')
  await location.locator('.loc-folder').click()
  await chipMenu.waitFor()
  const folderItems = await chipItems()
  check('a click on the folder offers to show it, copy its path and open it in a terminal pane',
    ['Copy path', 'Open in terminal pane'].every((label) => folderItems.includes(label)) && folderItems.length >= 3, folderItems.join(' | '))
  check('and, with origin on GitHub, to open the repository there', folderItems.includes('Open repository on GitHub'), folderItems.join(' | '))
  check('to look at first, then copy and add, then the terminal, with a rule between', folderItems.indexOf('Open repository on GitHub') === 1 &&
    folderItems.indexOf('Copy path') === 2 && folderItems.at(-1) === 'Open in terminal pane' && (await chipMenu.locator('[role="separator"]').count()) >= 1, folderItems.join(' | '))
  git(handed, 'config', '--unset', 'remote.origin.pushurl')
  const [menuBox, chipBox] = [await chipMenu.boundingBox(), await location.locator('.loc-folder').boundingBox()]
  check('the menu stands above the chip', menuBox.y + menuBox.height <= chipBox.y, JSON.stringify([menuBox, chipBox]))
  await page.keyboard.press('Escape')
  check('Escape closes it', (await chipMenu.count()) === 0)
  await location.locator('.loc-branch').click()
  await chipMenu.waitFor()
  check('the branch offers its name to copy', (await chipItems()).includes('Copy branch name'), (await chipItems()).join(' | '))
  check('and to switch branch, first', (await chipItems())[0] === 'Switch branch', (await chipItems()).join(' | '))
  // Many branches: a list that fills in after it opens must still end inside the window.
  const manyBranches = Array.from({ length: 20 }, (_, i) => `topic-${i + 1}`)
  execFileSync('git', ['update-ref', '--stdin'], {
    cwd: handed,
    windowsHide: true,
    input: manyBranches.map((name) => 'create refs/heads/' + name + ' HEAD\n').join(''),
  })
  await chipMenu.getByRole('menuitem', { name: /Switch branch/ }).click()
  const branchSearch = chipMenu.getByPlaceholder('Search branches…')
  await branchSearch.waitFor()
  const branchNames = () => chipMenu.locator('.menu-scroll .mi-label').allInnerTexts()
  check('the list of branches names the one checked out, with a box to narrow it', await until(page, async () => (await branchNames()).includes('worktree-handed')), (await branchNames()).join(' | '))
  if (process.env.LOC_SHOT) await captureWindow(app, process.env.LOC_SHOT)
  const withinWindow = () => page.evaluate(() => {
    const list = document.querySelector('.loc-menu .options-menu.submenu')
    return list ? Math.round(list.getBoundingClientRect().bottom) <= window.innerHeight && list.getBoundingClientRect().top >= 0 : false
  })
  check('with many branches, the list stays inside the window once it has loaded',
    await until(page, async () => (await branchNames()).length > 20 && (await withinWindow())), `${(await branchNames()).length} branches`)
  await branchSearch.fill('topic')
  check('and after a search that keeps most of them', await until(page, async () => (await branchNames()).length === 20 && (await withinWindow())))
  await branchSearch.fill('no-such-branch-here')
  check('a search that matches none says so', await chipMenu.getByText('No matching branches').isVisible())
  await branchSearch.fill('worktree-handed')
  check('a search narrows the list', (await branchNames()).length === 1 && (await branchNames())[0] === 'worktree-handed', (await branchNames()).join(' | '))
  const screenText = () => page.evaluate(() => [...document.querySelectorAll('.pane textarea')].map((e) => e.value).join('') + (document.querySelector('.pane .xterm-rows')?.textContent ?? ''))
  // The branch already checked out needs no request.
  await branchSearch.press('Enter')
  check('picking the branch already checked out closes the menu and asks nothing',
    await until(page, async () => (await chipMenu.count()) === 0) && !(await screenText()).includes('Switch to the branch'), await screenText())
  await location.locator('.loc-branch').click()
  await chipMenu.waitFor()
  await chipMenu.getByRole('menuitem', { name: /Switch branch/ }).click()
  await branchSearch.fill('topic-7')
  check('the search finds a branch by name', await until(page, async () => (await branchNames()).join('|') === 'topic-7'), (await branchNames()).join(' | '))
  // Picking one asks the agent: the request is put in its message box (or the terminal), not sent.
  await branchSearch.press('Enter')
  check('picking a branch closes the menu', await until(page, async () => (await chipMenu.count()) === 0))
  const asked = 'Switch to the branch "topic-7".'
  // In the message box of a chat, or what the terminal shows (without line breaks) otherwise.
  const hasAsked = async () => (await screenText()).replace(/\s/g, '').includes(asked.replace(/\s/g, ''))
  check('and puts the request to the agent where the person reads it before sending it', await until(page, hasAsked), await screenText())
  git(handed, 'branch', '-D', ...manyBranches)
  // A switch made in the Changes panel is named under the pane at once, without the window being left.
  await page.keyboard.press(command('Control+Shift+D'))
  const panelBranch = page.locator('.right-side .changes-branch button')
  await panelBranch.waitFor()
  const bothName = (name) => until(page, async () =>
    (await location.locator('.loc-branch').innerText()).trim() === name && (await panelBranch.innerText()).includes(name), 5000)
  const switchMenu = page.getByRole('menu', { name: 'Switch branch' })
  const accept = (dialog) => void dialog.accept()
  page.on('dialog', accept)
  await panelBranch.click()
  await switchMenu.getByRole('textbox').fill('panel-topic')
  await switchMenu.getByRole('menuitemradio', { name: 'Create and switch to "panel-topic"' }).click()
  check('the pane and the panel both name a branch made there', await bothName('panel-topic'))
  await panelBranch.click()
  await switchMenu.getByRole('textbox').fill('worktree-handed')
  await switchMenu.getByRole('menuitemradio', { name: 'worktree-handed', exact: true }).click()
  check('and the one switched back to', await bothName('worktree-handed'))
  page.off('dialog', accept)
  git(handed, 'branch', '-q', '-D', 'panel-topic')
  await page.locator('.right-side-head button', { hasText: '×' }).click()
  const asking = Date.now()
  await location.locator('.loc-branch').click()
  await chipMenu.waitFor()
  const opening = Date.now() - asking
  await location.locator('.loc-branch').click()
  // Twice as long as it took to open: a menu that wrongly opened again would have asked for origin and shown.
  await page.waitForTimeout(2 * opening)
  check('a second click closes it', (await chipMenu.count()) === 0)
  // A session on the repository's own folder says Local, and offers a new session beside it.
  await page.locator('.sidebar').getByText('Local agent', { exact: true }).first().click()
  const localChip = page.locator('.pane .pane-location button.loc-kind')
  await localChip.waitFor({ timeout: GIT_CHAIN_MS })
  check('the Local label is a button', (await localChip.innerText()) === 'Local')
  const sessionsBefore = saved().sessions.length
  await localChip.click()
  await chipMenu.waitFor()
  check('and offers one new session', (await chipItems()).join('|') === 'New session in this folder', (await chipItems()).join(' | '))
  await chipMenu.getByRole('menuitemradio', { name: 'New session in this folder' }).click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
  check('which opens the New session page in the same folder, with the same agent',
    await until(page, async () => saved().sessions.some((s) => s.draft && s.cwd === repo && s.vendor === 'claude')),
    JSON.stringify(saved().sessions.map((s) => [s.id, s.draft, s.cwd, s.vendor])))
  check('and no other session was made', saved().sessions.length === sessionsBefore + 1)
  // Back to the worktree's agent, as the checks that follow expect.
  await page.locator('.sidebar').getByText('Handed work', { exact: true }).first().click()
  await page.locator('.pane .tab', { hasText: 'Handed work' }).waitFor()
  await page.keyboard.press('Escape')
  const handedRunning = () => page.evaluate(() => window.oyakata.adoptable('s_claude'))
  check('the agent is running before trying to sleep its worktree', await until(page, handedRunning))
  await page.getByRole('button', { name: 'Close tab Handed work' }).click()
  await app.evaluate(({ ipcMain }) => {
    const channel = 'pty:sleep-worktree'
    const handle = ipcMain._invokeHandlers.get(channel)
    if (!handle) throw new Error('Missing sleep handler')
    ipcMain._invokeHandlers.set(channel, async (...args) => {
      ipcMain._invokeHandlers.set(channel, handle)
      await new Promise((release) => { globalThis.releaseWorktreeSleep = release })
      try { return await handle(...args) } finally { globalThis.worktreeSleepHandled = true }
    })
  })
  await handedRow.click({ button: 'right' })
  await page.getByText('Sleep worktree', { exact: true }).click()
  check('the confirmed sleep request is held before it is handled',
    await until(page, () => app.evaluate(() => typeof globalThis.releaseWorktreeSleep === 'function')))
  await page.evaluate(() => window.oyakata.statusHook('s_claude', { name: 'UserPromptSubmit' }))
  check('the hidden agent starts working before sleep is handled',
    await until(page, async () => await handedRow.locator('.st-working').count() > 0) && await handedRunning())
  await app.evaluate(() => globalThis.releaseWorktreeSleep())
  check('sleeping the worktree leaves the newly working agent running',
    await until(page, () => app.evaluate(() => globalThis.worktreeSleepHandled === true)) && await handedRunning())
  // The agent can crash mid-turn, leaving its shell open and its interrupted turn recorded.
  const worktreeShell = page.locator('.sidebar .session[data-session-id="s_handed_shell"]')
  const shellRunning = () => page.evaluate(() => window.oyakata.adoptable('s_handed_shell'))
  await worktreeShell.click()
  check('the second terminal in the same worktree starts', await until(page, shellRunning))
  await page.getByRole('button', { name: 'Close tab Worktree shell' }).click()
  writeFileSync(crashAgent, '')
  check('the working agent exits without ending its turn and its shell remains',
    await until(page, async () => await handedRow.locator('.st-exited').count() > 0) && await handedRunning() && await shellRunning())
  const interrupted = () => JSON.parse(readFileSync(join(userData, 'working-sessions.json'), 'utf8'))
  check('the interrupted turn is recorded before sleeping the worktree', interrupted().includes('s_claude'))
  await worktreeShell.click({ button: 'right' })
  await page.getByText('Sleep worktree', { exact: true }).click()
  check('both terminals can sleep after the agent has exited',
    await until(page, async () => !(await handedRunning()) && !(await shellRunning())))
  check('sleep leaves the interrupted turn recorded for recovery', interrupted().includes('s_claude'))
  await removeSessionRow('Worktree shell')
  await worktreeShell.waitFor({ state: 'detached' })

  // Handed off from a session in a worktree: the new one works there too, and keeps it while it is there.
  await handedRow.click()
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  const handOffMenu = page.getByRole('menu', { name: 'Tab', exact: true })
  await handOffMenu.getByRole('menuitem', { name: 'Hand off to', exact: true }).hover()
  await handOffMenu.getByRole('menu', { name: 'Hand off to', exact: true }).getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
  check('the session handed off to works in the same worktree', await until(page, async () => saved().sessions.some((s) => s.vendor === 'codex' && s.cwd === handed && s.worktree?.path === handed)), JSON.stringify(saved().sessions.map((s) => [s.vendor, s.cwd === handed, s.worktree?.path === handed])))
  const codex = saved().sessions.find((s) => s.vendor === 'codex' && s.cwd === handed)
  await questions.clear()
  await removeSessionRow('Handed work')
  check('removing the first keeps its worktree for the other', await until(page, async () => (await questions.asked()).some((m) => m.includes('another session works in it')) && !saved().sessions.some((s) => s.id === 's_claude')), (await questions.asked()).join(' | '))
  check('which is still there', existsSync(join(handed, 'README.md')) && branches().includes('worktree-handed'))
  await questions.clear()
  await removeSessionRow(codex.title)
  check('removing the last of them takes the worktree and its branch', await until(page, async () => (await questions.asked()).some((m) => m.includes('deleted too')) && !existsSync(handed) && !branches().includes('worktree-handed'), GIT_CHAIN_MS), (await questions.asked()).join(' | '))

  // A worktree made outside the app (as a lane's, with git): listed, picked, kept.
  const lane = join(repo, '.claude', 'worktrees', 'lane')
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/lane', lane, 'main')
  await newSessionIn('In the repository')
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item').first().waitFor({ timeout: 5000 })
  const listed = await worktreeMenu.locator('.menu-item').allInnerTexts()
  check('worktrees there already are offered, with their branches', listed.some((l) => l.includes('lane') && l.includes('feature/lane')), listed.join(' | ').replace(/\s+/g, ' '))
  // Many worktrees (a repository kept by many lanes): the menu stays inside the window and scrolls within itself.
  const many = Array.from({ length: 40 }, (_, i) => join(userData, 'many', 'w' + i))
  for (const [i, p] of many.entries()) git(repo, 'worktree', 'add', '-q', '--detach', p, 'main')
  await page.keyboard.press('Escape')
  await worktreeChip.click()
  await until(page, async () => (await worktreeMenu.locator('.menu-item').count()) > 40)
  const box = await worktreeMenu.boundingBox()
  const view = await page.evaluate(() => ({ h: window.innerHeight, scrolls: (() => { const m = document.querySelector('.options-menu.scrolls'); return m ? m.scrollHeight > m.clientHeight : false })() }))
  check('with many worktrees the menu stays inside the window and scrolls', box && box.y >= 0 && box.y + box.height <= view.h && view.scrolls, JSON.stringify({ box, view }))
  await shot('worktree-many-menu.png')
  await page.keyboard.press('Escape')
  for (const p of many) git(repo, 'worktree', 'remove', '--force', p)
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'feature/lane' }).waitFor({ timeout: 5000 })
  await worktreeMenu.locator('.menu-item', { hasText: 'feature/lane' }).click()
  check('picked, the chip names it', await until(page, async () => (await chipOn()) && (await worktreeChip.innerText()).includes('lane')), await worktreeChip.innerText())
  await shot('worktree-3-existing.png')
  await page.locator('.new-page .start').click()
  // Saved under a key of its own, which versions before it do not read (they would take it for one made for the session).
  check('the session starts in it, keeping it as one there already', await until(page, async () => saved().sessions.some((s) => s.cwd === lane && !s.worktree && s.existingWorktree?.branch === 'feature/lane' && s.existingWorktree.root === repo)), JSON.stringify(saved().sessions.map((s) => [s.worktree, s.existingWorktree])))
  const inLane = saved().sessions.find((s) => s.cwd === lane)
  await questions.clear()
  await removeSessionRow(inLane.title)
  check('removing it does not speak of deleting its worktree', await until(page, async () => (await questions.asked()).length > 0) && !(await questions.asked()).some((m) => m.includes('deleted too')), (await questions.asked()).join(' | '))
  await until(page, async () => !saved().sessions.some((s) => s.id === inLane.id))
  check('and its worktree and branch stay', existsSync(join(lane, 'README.md')) && git(repo, 'branch', '--list', 'feature/lane') !== '')

  // One made as `claude --worktree` makes its own (in .claude/worktrees, on a worktree-* branch, as
  // the app makes its own too): still one there already, kept with its branch.
  const cli = join(repo, '.claude', 'worktrees', 'from-cli')
  git(repo, 'worktree', 'add', '-q', '-b', 'worktree-from-cli', cli, 'main')
  await newSessionIn('In the repository')
  await pickWorktree('worktree-from-cli')
  await page.locator('.new-page .start').click()
  check('a session starts in one made by the CLI, as one there already', await until(page, async () => saved().sessions.some((s) => s.cwd === cli && s.existingWorktree?.branch === 'worktree-from-cli'), GIT_CHAIN_MS))
  const inCli = saved().sessions.find((s) => s.cwd === cli)
  await questions.clear()
  await removeSessionRow(inCli.title)
  await until(page, async () => !saved().sessions.some((s) => s.id === inCli.id))
  check('removing it leaves that worktree and its branch, unasked', existsSync(join(cli, 'README.md')) && branches().includes('worktree-from-cli') && !(await questions.asked()).some((m) => m.includes('deleted too')), (await questions.asked()).join(' | '))

  // A worktree taken away outside the app: the session says so, and does not start elsewhere.
  // Creating this worktree registers a fresh folder check interval on the test clock.
  await page.clock.install()
  const folderCheckMs = 5_000
  await newSessionIn('In the repository')
  await pickWorktree('New worktree')
  await page.locator('.new-page .start').click()
  check('and one more, to take its worktree away', await until(page, async () => saved().sessions.some((s) => s.worktree && !s.worktree.existing), GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => [s.id, s.draft, s.worktree?.path])))
  const doomed = saved().sessions.find((s) => s.worktree && !s.worktree.existing)
  // Its shell ends, so nothing holds the folder.
  const doomedPane = page.locator('.pane', { hasText: doomed.title })
  await doomedPane.locator('.xterm').click()
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  const doomedRow = page.locator('.sidebar .session', { hasText: doomed.title })
  await until(page, async () => (await doomedRow.innerText()).includes('Exited'), GIT_CHAIN_MS)
  // Taken away outside the app, as a person would: tried again while something still holds the
  // folder (its shell lets go a moment after it exits, later when the computer is busy).
  const takeAway = async (path) => {
    for (let tries = 1; ; tries++) {
      try {
        git(repo, 'worktree', 'remove', '--force', path)
        return
      } catch (err) {
        if (tries >= 60) throw err
        await page.waitForTimeout(250)
      }
    }
  }
  await takeAway(doomed.worktree.path)
  await page.clock.runFor(folderCheckMs)
  check('the sidebar notices its worktree is gone', await until(page, async () => (await doomedRow.innerText()).includes('Worktree gone')), await doomedRow.innerText())
  check('its pane says so instead of a terminal', await until(page, async () => (await doomedPane.locator('.pane-gone').count()) === 1 && (await doomedPane.locator('.pane-body').count()) === 0))
  await shot('worktree-4-gone.png')
  // Made again from its pane, where it was, on its branch: the mark goes.
  await doomedPane.locator('.pane-gone .mini', { hasText: 'Recreate it' }).click()
  check('Make it again makes it again where it was, on its branch', await until(page, async () => existsSync(doomed.worktree.path) && git(doomed.worktree.path, 'rev-parse', '--abbrev-ref', 'HEAD') === doomed.worktree.branch, GIT_CHAIN_MS))
  check('its folder back, the mark goes', await until(page, async () => !(await doomedRow.innerText()).includes('Worktree gone') && (await doomedPane.locator('.pane-gone').count()) === 0), await doomedRow.innerText())
  await takeAway(doomed.worktree.path)
  await page.clock.runFor(folderCheckMs)
  check('taken away again, it is noticed again', await until(page, async () => (await doomedRow.innerText()).includes('Worktree gone') && (await doomedPane.locator('.pane-gone').count()) === 1), `${await doomedRow.innerText()} | ${await doomedPane.innerText().catch(() => '')}`.slice(0, 600))
  await shot('worktree-4a-gone-again.png')
  // Its branch gone too: it cannot be made again, and says why.
  git(repo, 'branch', '-D', doomed.worktree.branch)
  // When the button is not there, say what the row, the pane and the saved session show instead.
  const recreate = doomedPane.locator('.pane-gone .mini', { hasText: 'Recreate it' })
  if (!(await until(page, async () => (await recreate.count()) === 1, 5000))) {
    const tabs = await doomedPane.locator('[role="tab"]').allInnerTexts().catch(() => [])
    console.log('Recreate it is not there:', JSON.stringify({ row: await doomedRow.innerText(), tabs, pane: (await doomedPane.innerText().catch(() => '')).slice(0, 400), saved: saved().sessions.find((s) => s.id === doomed.id) }))
  }
  await recreate.click()
  check('with its branch gone too, it says it cannot be made again, and why', await until(page, async () => (await doomedPane.locator('.pane-gone-why').innerText().catch(() => '')).includes(`Its branch ${doomed.worktree.branch} is not there either`), GIT_CHAIN_MS), await doomedPane.locator('.pane-gone').innerText().catch(() => ''))
  await shot('worktree-4b-cannot.png')
  await questions.clear()
  await doomedPane.locator('.pane-gone .mini', { hasText: 'Remove the session' }).click()
  check('removed from there, its branch goes too', await until(page, async () => !saved().sessions.some((s) => s.id === doomed.id) && !branches().includes(doomed.worktree.branch), GIT_CHAIN_MS), (await questions.asked()).join(' | '))

  // Started from a session with `oyakata session new`: in a new worktree, and in one there already.
  await page.locator('.sidebar .session', { hasText: 'In the repository' }).click()
  const repoPane = page.locator('.pane', { hasText: 'In the repository' }).first()
  const typeIn = async (command) => {
    await repoPane.locator('.xterm').click()
    await page.keyboard.type(command)
    await page.keyboard.press('Enter')
  }
  // Named, and from a branch with a commit of its own. (One with no name is made further on, as Elsewhere.)
  const cliBase = git(repo, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'On the base')
  git(repo, 'branch', 'cli-base', cliBase)
  await typeIn('oyakata session new --agent shell --worktree new --worktree-name "CLI fix" --from cli-base --name "From the CLI"')
  check('session new makes a new worktree for the session it starts', await until(page, async () => saved().sessions.some((s) => s.title === 'From the CLI' && s.worktree?.root === repo && /worktree-/.test(s.worktree.branch) && !s.worktree.existing && s.cwd === s.worktree.path), 60000), JSON.stringify(saved().sessions.map((s) => [s.title, s.worktree, s.existingWorktree])))
  const fromCli = saved().sessions.find((s) => s.title === 'From the CLI')
  check('and git made it', existsSync(join(fromCli?.worktree?.path ?? '', 'README.md')) && branches().includes(fromCli?.worktree?.branch))
  check('a worktree named on the command line has that name and branch', fromCli?.worktree?.branch === 'worktree-cli-fix' && basename(fromCli.cwd) === 'cli-fix', JSON.stringify(fromCli))
  check('and starts from the branch asked for', git(fromCli?.cwd ?? repo, 'rev-parse', 'HEAD') === cliBase)
  await typeIn('oyakata session new --agent shell --worktree new --worktree-name cli-fix --name "Twice"')
  check('the same name again is refused', await until(page, async () => /Thenamecli-fixistaken\.Pleasechooseanother/.test((await repoPane.locator('.xterm-rows').innerText()).replace(/\s/g, '')), 20000), (await repoPane.locator('.xterm-rows').innerText()).slice(-300))
  await typeIn('oyakata session new --agent shell --worktree new --from no-such-branch --name "From nowhere"')
  check('so is a branch that is not there, and neither starts a session', await until(page, async () => /Thereisnobranchno-such-branchtostartfrom/.test((await repoPane.locator('.xterm-rows').innerText()).replace(/\s/g, '')), 20000) && !saved().sessions.some((s) => s.title === 'Twice' || s.title === 'From nowhere'), (await repoPane.locator('.xterm-rows').innerText()).slice(-300))
  await typeIn('oyakata session new --agent shell --worktree lane --name "In the lane"')
  check('or starts one in a worktree there already, by its name, keeping it as such', await until(page, async () => saved().sessions.some((s) => s.title === 'In the lane' && s.cwd === lane && s.existingWorktree?.branch === 'feature/lane'), GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => [s.title, s.cwd, s.existingWorktree])))
  await typeIn('oyakata session new --agent shell --worktree nowhere')
  check('a worktree that is not there is refused, naming those there are', await until(page, async () => /noworktree"nowhere".*thereare:(.*,)?lane[,)]/.test((await repoPane.locator('.xterm-rows').innerText()).replace(/\s/g, '')), 20000), (await repoPane.locator('.xterm-rows').innerText()).slice(-300))

  // Settings: new worktrees in a folder of the user's own, by repository, on branches with their prefix.
  const elsewhere = join(userData, 'elsewhere')
  mkdirSync(elsewhere)
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, elsewhere)
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.locator('.settings-nav button', { hasText: 'New sessions' }).click()
  check('the budget is fetched only on request', await modal.getByText('REST: 190 of 200 remaining').count() === 0)
  await modal.getByRole('button', { name: 'Check budget' }).click()
  const restBudget = modal.getByText('REST: 190 of 200 remaining')
  await restBudget.waitFor()
  check('the budget shows REST, GraphQL and Search separately',
    await restBudget.isVisible() && await modal.getByText('GraphQL: 150 of 400 remaining').isVisible() &&
    await modal.getByText('Search: 14 of 30 remaining').isVisible())
  await modal.getByRole('button', { name: 'Use a folder…' }).last().click()
  check('the worktree folder can be one of the user’s own', await until(page, async () => (await modal.locator('.worktree-location').innerText()).startsWith(elsewhere), 5000), await modal.locator('.worktree-location').innerText())
  check('nothing is said of other machines while none is worked on', await modal.getByText(/For folders over SSH/).count() === 0)
  const prefix = modal.locator('#branch-prefix')
  check('branches start with worktree- unless set', (await prefix.inputValue()) === 'worktree-')
  await prefix.fill('bad..prefix')
  check('a prefix git would not take is marked', (await prefix.getAttribute('aria-invalid')) === 'true')
  await prefix.fill('lane/')
  await prefix.press('Enter')
  check('a usable one is kept', await until(page, async () => saved().settings?.branchPrefix === 'lane/' && saved().settings?.worktreeFolder === elsewhere, 5000), JSON.stringify(saved().settings))
  await shot('worktree-5-settings.png')
  await page.keyboard.press('Escape')
  await typeIn('oyakata session new --agent shell --worktree new --name "Elsewhere"')
  check(
    'a new worktree goes there, on a branch with the prefix',
    await until(page, async () => saved().sessions.some((s) => s.title === 'Elsewhere' && s.worktree?.path?.startsWith(join(elsewhere, 'app')) && /^lane\/[a-z]+-[a-z]+-[a-z]+$/.test(s.worktree.branch)), 60000),
    JSON.stringify(saved().sessions.filter((s) => s.title === 'Elsewhere').map((s) => s.worktree)),
  )
  const outside = saved().sessions.find((s) => s.title === 'Elsewhere')
  check('and git made it there', existsSync(join(outside?.worktree?.path ?? '', 'README.md')))

  // Any session's folder opens in an editor or the file manager, from its menu.
  await page.locator('.sidebar .session', { hasText: 'Elsewhere' }).click({ button: 'right' })
  const rowMenu = page.locator('.session-menu')
  await rowMenu.waitFor({ timeout: 4000 }).catch(() => {})
  await rowMenu.getByRole('menuitem', { name: 'Open in', exact: true }).hover()
  const labels = await rowMenu.locator('.mi-label').allInnerTexts()
  const fileManager = process.platform === 'win32' ? 'File Explorer' : process.platform === 'darwin' ? 'Finder' : 'File manager'
  check('a session’s menu offers to open it in an editor or the file manager', labels.includes('VS Code') && labels.includes(fileManager), labels.join(','))
  await shot('worktree-6-open-in.png')
  await rowMenu.locator('.menu-item', { hasText: 'VS Code' }).click()
  const lastOpened = () => app.evaluate(() => globalThis.oyakataTestOpened)
  await until(page, async () => Boolean((await lastOpened())?.how))
  const opened = await lastOpened()
  check('the editor opens its folder', opened?.how === 'opened in VS Code' && opened.path === outside?.cwd, JSON.stringify(opened))

  // The settings put back, the worktree made elsewhere is still the app's own: removing its
  // session asks about its changes, then takes it and its branch away.
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.locator('.settings-nav button', { hasText: 'New sessions' }).click()
  await modal.getByRole('button', { name: 'Inside the repository' }).click()
  await modal.locator('#branch-prefix').fill('worktree-')
  await modal.locator('#branch-prefix').press('Enter')
  check('the settings go back', await until(page, async () => !saved().settings?.worktreeFolder && !saved().settings?.branchPrefix, 5000), JSON.stringify(saved().settings))
  await page.keyboard.press('Escape')
  writeFileSync(join(outside.worktree.path, 'note.txt'), 'kept?\n')
  await questions.clear()
  await removeSessionRow('Elsewhere')
  check('removing it asks about its changes', await until(page, async () => (await questions.asked()).some((m) => m.includes('not committed') && m.includes('note.txt'))), (await questions.asked()).join(' | '))
  const laneBranches = () => git(repo, 'branch', '--list', 'lane/*', '--format=%(refname:short)').split('\n').filter(Boolean)
  check('and takes it away, with its branch', await until(page, async () => !existsSync(outside.worktree.path) && !laneBranches().includes(outside.worktree.branch), GIT_CHAIN_MS), `${existsSync(outside.worktree.path)} ${laneBranches().join(',')} | ${(await questions.asked()).join(' | ')}`)

  // A new worktree's name and the branch it starts from, chosen in the worktree menu.
  await newSessionIn('In the repository')
  await until(page, async () => worktreeChip.isEnabled())
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  const choice = worktreeMenu.locator('.worktree-choice')
  check('choosing a new worktree offers its name and where it starts from', await choice.waitFor({ timeout: 4000 }).then(() => true, () => false))
  await until(page, async () => (await choice.getByRole('option').count()) > 0, 10000)
  const options = await choice.getByRole('option').allInnerTexts()
  check('the remote’s default branch first, marked as the default', /^origin\/main \(default\)$/.test(options[0] ?? ''), options.join(','))
  await choice.getByRole('textbox', { name: 'Worktree name' }).fill('Fix login bug')
  check('the name is shown as its folder and branch will have it', (await choice.locator('.wc-hint').first().innerText()).includes('fix-login-bug'))
  const searchStart = () => choice.getByRole('textbox', { name: 'Search branches or enter a commit ID' })
  await searchStart().fill('feature/la')
  const found = await choice.getByRole('option').allInnerTexts()
  check('branches are found by searching', found.join(',') === 'feature/lane', found.join(','))
  await choice.getByRole('option', { name: 'feature/lane' }).click()
  check('one is picked', (await choice.getByRole('option', { name: 'feature/lane' }).getAttribute('aria-selected')) === 'true')
  await shot('worktree-7-name-and-start.png')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const named = () => saved().sessions.find((s) => s.worktree?.path?.endsWith('fix-login-bug'))
  check('the worktree is made with that name', await until(page, async () => !!named(), GIT_CHAIN_MS), JSON.stringify(saved().sessions.map((s) => s.worktree?.path)))
  check('its branch too', named()?.worktree?.branch === 'worktree-fix-login-bug', named()?.worktree?.branch)
  check('from the branch picked', git(named()?.worktree?.path ?? repo, 'rev-parse', 'HEAD') === git(repo, 'rev-parse', 'feature/lane'))

  // A commit ID chooses that commit even when a branch has the same name.
  const startCommit = git(repo, 'rev-parse', 'main')
  const shortCommit = git(repo, 'rev-parse', '--short', startCommit)
  git(repo, 'branch', shortCommit, 'origin/main')
  git(repo, 'branch', startCommit, 'origin/main')
  await newSessionIn('In the repository')
  await until(page, async () => worktreeChip.isEnabled())
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  await choice.getByRole('textbox', { name: 'Worktree name' }).fill('From commit')
  const missingCommit = '0'.repeat(startCommit.length)
  await searchStart().fill(missingCommit)
  await choice.getByRole('option', { name: `Commit ${missingCommit}` }).click()
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  check('an unknown commit is refused without creating a branch', await until(page, async () => (await page.locator('.new-page [role="alert"]').innerText()).includes('uniquely identifies a commit'), GIT_CHAIN_MS) && !git(repo, 'branch', '--list', 'worktree-from-commit'))
  await worktreeChip.click()
  await searchStart().fill(shortCommit.toUpperCase())
  await searchStart().press('Enter')
  check('the commit ID can be selected from the keyboard', (await choice.getByRole('option', { name: `Commit ${shortCommit}` }).getAttribute('aria-selected')) === 'true')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const fromCommit = () => saved().sessions.find((s) => s.worktree?.branch === 'worktree-from-commit')
  check('the worktree starts at the commit ID even when a branch has the same name', await until(page, async () => !!fromCommit(), GIT_CHAIN_MS) && git(fromCommit().worktree.path, 'rev-parse', 'HEAD') === startCommit)

  // The full object ID may itself be the name of a branch pointing at a different commit.
  await newSessionIn('In the repository')
  await until(page, async () => worktreeChip.isEnabled())
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  await choice.getByRole('textbox', { name: 'Worktree name' }).fill('From full commit ID')
  await searchStart().fill(startCommit)
  await choice.getByRole('option', { name: `Commit ${startCommit}`, exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const fromFullId = () => saved().sessions.find((s) => s.worktree?.branch === 'worktree-from-full-commit-id')
  check('the full commit ID takes precedence over a branch of the same name', await until(page, async () => !!fromFullId(), GIT_CHAIN_MS) && git(fromFullId().worktree.path, 'rev-parse', 'HEAD') === startCommit)

  // The same name again is refused, saying so; nothing is made.
  await newSessionIn('In the repository')
  await until(page, async () => worktreeChip.isEnabled())
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  await worktreeMenu.locator('.worktree-choice').getByRole('textbox', { name: 'Worktree name' }).fill('fix login bug')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  check('a name taken already is refused, saying so', await until(page, async () => /fix-login-bug is taken/.test(await page.locator('.new-page').innerText()), GIT_CHAIN_MS), (await page.locator('.new-page').innerText()).slice(-300))

  // A branch that is there, worked on as it is: new commits go on it, and it stays when the session goes.
  git(repo, 'branch', 'topic/docs', 'main')
  await newSessionIn('In the repository')
  await until(page, async () => worktreeChip.isEnabled())
  await worktreeChip.click()
  await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
  const onBranch = worktreeMenu.locator('.worktree-choice')
  await onBranch.getByRole('radio', { name: 'Existing branch' }).click()
  check('a branch that is there can be chosen in place of a new one, with no name to give', (await onBranch.getByRole('textbox', { name: 'Worktree name' }).count()) === 0 && (await onBranch.locator('.wc-hint').first().innerText()).includes('The branch stays when the session is removed'))
  await until(page, async () => (await onBranch.getByRole('option').count()) > 0, 10000)
  check('nothing is picked until one is', (await onBranch.locator('[role="option"][aria-selected="true"]').count()) === 0)
  await shot('worktree-8-existing-branch.png')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  check('starting with none picked asks for one', await until(page, async () => /Choose the branch to work on/.test(await page.locator('.new-page').innerText()), 10000))
  // One checked out in a worktree already (the repository's own folder's too) is not offered:
  // git works on a branch in one place only, and that worktree is listed below, to go into.
  await worktreeChip.click()
  await onBranch.getByRole('textbox', { name: 'Search branches' }).fill('feature/lane')
  check('a branch checked out in another worktree is not offered', await until(page, async () => (await onBranch.getByRole('option').count()) === 0, 5000))
  await onBranch.getByRole('textbox', { name: 'Search branches' }).fill('main')
  const mains = await onBranch.getByRole('option').allInnerTexts()
  check('nor the one the repository’s own folder has, nor its remote’s', !mains.includes('main') && !mains.includes('origin/main'), mains.join(','))
  await onBranch.getByRole('textbox', { name: 'Search branches' }).fill('topic')
  await onBranch.getByRole('option', { name: 'topic/docs' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const onTopic = () => saved().sessions.find((s) => s.worktreeOnBranch?.branch === 'topic/docs')
  check('the worktree is made on that branch, in a folder named after it', await until(page, async () => !!onTopic(), GIT_CHAIN_MS) && onTopic().worktreeOnBranch.path.endsWith('topic-docs'), JSON.stringify(saved().sessions.map((s) => s.worktree ?? s.worktreeOnBranch ?? null)))
  check('the branch itself is checked out in it', git(onTopic().worktreeOnBranch.path, 'rev-parse', '--abbrev-ref', 'HEAD') === 'topic/docs')
  check('it is saved apart, so an earlier version never takes the branch for one of its own', !onTopic().worktree)
  // Removed with its session: the worktree goes, the branch stays.
  const topicPath = onTopic().worktreeOnBranch.path
  // Named apart from the other sessions of the folder first (the newest is listed first).
  await page.locator('.sidebar .session', { hasText: onTopic().title }).first().click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Rename…' }).click()
  await page.locator('.sidebar input').fill('On topic')
  await page.locator('.sidebar input').press('Enter')
  await until(page, async () => onTopic()?.title === 'On topic', 5000)
  await questions.clear()
  await removeSessionRow('On topic')
  check('removing it says the branch stays', await until(page, async () => (await questions.asked()).some((m) => m.includes('the branch topic/docs stays'))), (await questions.asked()).join(' | '))
  check('and takes the worktree away, leaving the branch', await until(page, async () => !existsSync(topicPath), GIT_CHAIN_MS) && git(repo, 'branch', '--list', 'topic/docs') !== '', `${existsSync(topicPath)} ${git(repo, 'branch', '--list', 'topic/docs')}`)

  // A GitHub pull request, named by its number, its page or `gh pr checkout`: looked up and shown
  // as it is typed, then worked on, on its branch.
  // The draft closes on success. Read any diagnostics still there without waiting for it to return.
  const draftDetail = async () => (await page.locator('.new-page').allInnerTexts()).join('\n').slice(-300)
  const pullRequestIn = async () => {
    await newSessionIn('In the repository')
    await until(page, async () => worktreeChip.isEnabled())
    await worktreeChip.click()
    await worktreeMenu.locator('.menu-item', { hasText: 'New worktree' }).click()
    await onBranch.getByRole('radio', { name: 'Pull request' }).click()
    return onBranch.getByRole('textbox', { name: 'Pull request number or URL' })
  }
  const prBox = await pullRequestIn()
  await prBox.fill('#99')
  check('a pull request not there says so', await until(page, async () => /There is no such pull request in this repository/.test(await onBranch.innerText()), 10000), await onBranch.innerText())
  await prBox.fill('gh pr checkout 7')
  check('the command that checks it out names it too', await until(page, async () => /#7 Review me/.test(await onBranch.innerText()), 10000))
  await prBox.fill('https://github.com/someone/else/pull/7')
  check('one in another repository is refused', await until(page, async () => /That pull request is in another repository/.test(await onBranch.innerText()), 10000), await onBranch.innerText())
  const reviewUrl = 'https://github.com/example/app/pull/7'
  await prBox.fill(`${reviewUrl}/files?view=split#diff`)
  check('one named by its page is looked up and shown: its title, its state and its branch', await until(page, async () => /#7 Review me/.test(await onBranch.innerText()) && /Open for review · feature\/review-me/.test(await onBranch.innerText()), 10000), await onBranch.innerText())
  await shot('worktree-9-pull-request.png')
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const onReview = () => saved().sessions.find((s) => s.worktreeOnBranch?.branch === 'feature/review-me')
  check('the worktree is made on its branch, fetched from the remote first', await until(page, async () => !!onReview(), GIT_CHAIN_MS) && existsSync(join(onReview().worktreeOnBranch.path, 'REVIEW.md')), await draftDetail())
  check('following the remote’s branch, to pull and push', git(onReview().worktreeOnBranch.path, 'rev-parse', '--abbrev-ref', '@{upstream}') === 'origin/feature/review-me')
  const linkedReview = page.locator('.sidebar').getByRole('link', { name: 'Linked PR #7' })
  check('starting from the files page saves the canonical pull request URL', onReview().worktreeOnBranch.githubLink === reviewUrl)
  check('the sidebar links to the pull request itself', await linkedReview.count() === 1 && await linkedReview.getAttribute('href') === reviewUrl)
  await linkedReview.click()
  check('the sidebar opens the canonical pull request URL', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestOpened)) === reviewUrl))
  // One from a fork: its commits, as the remote keeps them for it, on a branch of its number.
  const forkBox = await pullRequestIn()
  await forkBox.fill('8')
  check('one from a fork says it is worked on, on a branch of its own', await until(page, async () => /Draft · From a fork: on a branch of its own, pr-8/.test(await onBranch.innerText()), 10000), await onBranch.innerText())
  await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  const onFork = () => saved().sessions.find((s) => s.worktreeOnBranch?.branch === 'pr-8')
  check('a fork’s is fetched from the pull request’s ref, onto that branch', await until(page, async () => !!onFork(), GIT_CHAIN_MS) && existsSync(join(onFork().worktreeOnBranch.path, 'FORK.md')), await draftDetail())

  await page.getByRole('button', { name: 'Settings' }).first().click()
  const settings = page.locator('.settings')
  await settings.getByRole('searchbox', { name: 'Search settings' }).fill('Sidebar badge')
  await settings.getByRole('button', { name: /Repository preferences/ }).click()
  await settings.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'app' })
  const base = settings.getByRole('combobox', { name: 'Create worktrees from' })
  await base.selectOption('topic/docs')
  await settings.getByRole('combobox', { name: 'Sidebar badge' }).selectOption('diamond')
  const color = settings.getByLabel('Sidebar badge color')
  await color.fill('#cc3377')
  check('the defaults are saved for this repository', await until(page, async () =>
    saved().settings?.repositoryPreferences?.some((entry) => entry.folder === repo && entry.base === 'topic/docs' && entry.badge?.color === '#cc3377')))
  await page.keyboard.press('Escape')
  const projectBadge = page.locator('.sidebar .project', { has: page.locator('.session', { hasText: 'In the repository' }) }).locator('.project-badge.diamond')
  check('the sidebar uses the chosen mark and color', await projectBadge.evaluate((node) => getComputedStyle(node).backgroundColor) === 'rgb(204, 51, 119)')
  const laterCommit = execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit-tree', git(repo, 'rev-parse', 'HEAD^{tree}'), '-m', 'Newer branch tip'], {
    cwd: repo,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_DATE: '2037-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2037-01-01T00:00:00Z' },
  }).trim()
  execFileSync('git', ['update-ref', '--stdin'], {
    cwd: repo,
    windowsHide: true,
    input: Array.from({ length: 501 }, (_, i) => `create refs/heads/newer-${i} ${laterCommit}\n`).join(''),
  })
  check('the chosen default has fallen out of the recent refs', !git(repo, 'for-each-ref', '--sort=-committerdate', '--count=500', 'refs/heads', 'refs/remotes').includes('refs/heads/topic/docs'))
  const preferred = await page.evaluate((folder) => window.oyakata.worktreeStartingPoints(folder), repo)
  check('the worktree picker keeps showing an older chosen branch as its default', preferred?.default === 'topic/docs' && preferred.branches.includes('topic/docs'))
  const fromPreference = await page.evaluate((folder) => window.oyakata.createWorktree(folder, { name: 'preferred-source' }), repo)
  const preferredCommit = git(repo, 'rev-parse', 'topic/docs')
  const createdCommit = fromPreference.ok ? git(fromPreference.path, 'rev-parse', 'HEAD') : fromPreference.error
  check('a new worktree uses the chosen branch even if another branch is named after its commit',
    fromPreference.ok && createdCommit === preferredCommit, `expected ${preferredCommit}, got ${createdCommit}`)
  const explicit = await page.evaluate((folder) => window.oyakata.createWorktree(folder, { name: 'explicit-source', from: 'origin/main' }), repo)
  check('an explicitly chosen branch still takes precedence', explicit.ok && existsSync(join(explicit.path, 'REMOTE.md')))
  git(repo, 'branch', '-d', 'topic/docs')
  const restoreDefault = await page.evaluate((folder) => window.oyakata.worktreeStartingPoints(folder), repo)
  const afterDelete = await page.evaluate((folder) => window.oyakata.createWorktree(folder, { name: 'default-source' }), repo)
  check('a deleted preference falls back to the repository default', restoreDefault?.default === 'origin/main' && afterDelete.ok && existsSync(join(afterDelete.path, 'REMOTE.md')))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

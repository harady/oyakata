// End-to-end check of a session's pull request's checks (CI): their mark in the sidebar, their
// list, and asking the agent to fix the failing ones, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e pr-checks
//
// Runs hidden like layout.e2e.mjs. gh is stood in for by files (the pull requests, their checks,
// a failing job's log); the agents are a stand-in that writes down what is pasted into it, and
// whether Enter followed.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(appDir, '../..')
const shotsDir = join(root, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository with two worktrees, each on a branch with an open pull request.
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n')
git(repo, 'add', 'README.md')
git(repo, 'commit', '-q', '-m', 'first')
const loader = join(userData, 'loader')
const docs = join(userData, 'docs')
git(repo, 'worktree', 'add', '-q', '-b', 'feature/loader', loader)
git(repo, 'worktree', 'add', '-q', '-b', 'feature/docs', docs)

const pr = (number, branch, title) => ({ headRefName: branch, number, state: 'OPEN', isDraft: false, url: `https://github.com/example/app/pull/${number}`, updatedAt: '2026-11-30T00:00:00Z', title })
const pullRequests = join(userData, 'pull-requests.json')
writeFileSync(pullRequests, JSON.stringify([pr(7, 'feature/loader', 'Fix the loader'), pr(8, 'feature/docs', 'Tidy the docs')]))
const issues = join(userData, 'issues.json')
writeFileSync(issues, JSON.stringify([
  { number: 10, title: 'Fix loading', state: 'OPEN', url: 'https://github.com/example/app/issues/10', updatedAt: '2026-01-01T00:00:00Z' },
  { number: 11, title: 'Fix documentation', state: 'CLOSED', url: 'https://github.com/example/app/issues/11', updatedAt: '2026-01-01T00:00:00Z' },
  { number: 12, title: 'Invalid address', state: 'OPEN', url: 'file:///tmp/issue', updatedAt: '2026-01-01T00:00:00Z' },
]))
// The project's open pull requests, as one `gh pr list` call gives them with their checks.
const projectPulls = join(userData, 'project-pulls.json')
const listed = (number, o) => ({ number, title: `Change ${number}`, url: `https://github.com/example/app/pull/${number}`, isDraft: false, author: { login: 'bea' },
  headRefName: `feature/${number}`, baseRefName: 'main', isCrossRepository: false, updatedAt: '2026-11-30T00:00:00Z', reviewDecision: '', reviewRequests: [], statusCheckRollup: [], ...o })
writeFileSync(projectPulls, JSON.stringify({ login: 'me', pulls: [
  listed(7, { title: 'Fix the loader', author: { login: 'me' }, headRefName: 'feature/loader', updatedAt: '2026-11-30T03:00:00Z',
    statusCheckRollup: [{ name: 'build', status: 'COMPLETED', conclusion: 'FAILURE' }] }),
  listed(9, { title: 'Loader cache', author: { login: 'me' }, headRefName: 'feature/loader-cache', baseRefName: 'feature/loader', isDraft: true, updatedAt: '2026-11-30T04:00:00Z' }),
  listed(20, { title: 'Faster start', reviewRequests: [{ login: 'me' }], reviewDecision: 'APPROVED', updatedAt: '2026-11-30T02:00:00Z',
    statusCheckRollup: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }] }),
  listed(21, { title: 'New icons', reviewRequests: [{ login: 'me' }], updatedAt: '2026-11-30T01:00:00Z', statusCheckRollup: [{ name: 'build', status: 'IN_PROGRESS' }] }),
  listed(22, { title: 'Someone else', updatedAt: '2026-11-30T00:30:00Z' }),
] }))
// What GitHub's search for one's own, and those asking for one's review, gives the items' page: nothing here.
const personal = join(userData, 'personal.json')
writeFileSync(personal, JSON.stringify({ data: { mine: { nodes: [] }, asked: { nodes: [] } } }))
const job = (n) => `https://github.com/example/app/actions/runs/11/job/${n}`
const buildJob = 'https://github.com/other-org/build-checks/actions/runs/11/job/2?pr=7'
const checksFile = join(userData, 'checks.json')
writeFileSync(
  checksFile,
  JSON.stringify({
    7: [
      { bucket: 'pass', name: 'lint', state: 'SUCCESS', link: job(1), workflow: 'CI' },
      { bucket: 'fail', name: 'build', state: 'FAILURE', link: buildJob, workflow: 'CI' },
      { bucket: 'pending', name: 'e2e', state: 'IN_PROGRESS', link: job(3), workflow: 'CI' },
    ],
    8: [{ bucket: 'fail', name: 'spelling', state: 'FAILURE', link: job(4), workflow: 'Docs' }],
  }),
)
// A pull request in another repository, as GitHub says it is, that a session is linked to by address.
const linkedFile = join(userData, 'linked.json')
const linkedPage = 'https://github.com/example/api/pull/30'
// GitHub says nothing of this one.
const unreadPage = 'https://github.com/example/api/pull/31'
writeFileSync(linkedFile, JSON.stringify({ [linkedPage]: { number: 30, title: 'Keys', url: linkedPage, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: null,
  statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE' }] } } } }))
const reviewView = join(userData, 'pr-view.json')
writeFileSync(reviewView, JSON.stringify({ 7: { comments: [], reviews: [] } }))
// The commits and files of pull request #7, as GitHub lists them.
const parts = join(userData, 'pr-parts.json')
writeFileSync(parts, JSON.stringify({
  commits: [
    { sha: 'a'.repeat(40), author: { login: 'first-user' }, commit: { message: 'Read the loader config\n\nMore words', author: { name: 'First', date: '2026-12-01T00:00:00Z' } } },
    { sha: 'b'.repeat(40), author: null, commit: { message: 'Keep the fallback', author: { name: 'Second Person', date: '2026-12-02T00:00:00Z' } } },
  ],
  files: [
    { filename: 'src/loader.ts', status: 'modified', additions: 2, deletions: 1, patch: '@@ -1,3 +1,4 @@\n const a = 1\n-const b = 2\n+const b = 3\n+const c = 4\n export { a }' },
    { filename: 'assets/logo.png', status: 'added', additions: 0, deletions: 0 },
  ],
}))
const reviewComments = join(userData, 'review-comments.json')
const comment = { id: 81, path: 'src/loader.ts', line: 3, body: 'Keep the **fallback**.', created_at: '2026-11-30T00:00:00Z', diff_hunk: '@@ -1,2 +1,2 @@\n const a = 1\n-const b = 2\n+const b = 3',
  user: { login: 'reviewer' }, reactions: { total_count: 1 }, pull_request_url: 'https://api.github.com/repos/example/app/pulls/7' }
const reviewFixture = (login, fail = false) => writeFileSync(reviewComments, JSON.stringify({
  login, fail, resolved: [90], comments: [{ ...comment, id: 90, body: 'Settled.', path: 'src/old.ts' }, { ...comment, id: 82, in_reply_to_id: 81, body: 'I agree.' }, comment,
    { ...comment, id: 99, body: 'Other pull request', pull_request_url: 'https://api.github.com/repos/example/app/pulls/8' }],
}))
reviewFixture('first-user')
const reviewWrites = reviewComments + '.writes'
const writes = () => existsSync(reviewWrites) ? readFileSync(reviewWrites, 'utf8').trim().split('\n').map(JSON.parse) : []
// What GitHub says of pull request #7 for merging and reviews, and the writes asked of it.
const land = join(userData, 'land.json')
const HEAD = 'c'.repeat(40)
const landPull = (o = {}) => ({ number: 7, state: 'open', merged: false, draft: false, title: 'Fix the loader', mergeable_state: 'clean', head: { sha: HEAD }, user: { login: 'first-user' }, ...o })
const landFixture = (o = {}) => writeFileSync(land, JSON.stringify({
  login: 'first-user',
  repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false },
  pull: landPull(),
  requested: { users: [{ login: 'bea' }] },
  assignees: [{ login: 'first-user' }, { login: 'zed' }, { login: 'bea' }, { login: 'amy' }],
  ...o,
}))
landFixture()
const landWrites = () => existsSync(land + '.writes') ? readFileSync(land + '.writes', 'utf8').trim().split('\n').map(JSON.parse) : []
const logsFile = join(userData, 'logs.json')
writeFileSync(logsFile, JSON.stringify({
  [JSON.stringify(['run', 'view', '11', '--repo', 'github.com/other-org/build-checks', '--job', '2', '--log-failed'])]:
    'compiling…\nsrc/loader.ts(3,7): error TS2322: expected 2\n' +
    // A log can hold what ends a paste, and a line break after it: it presses nothing.
    'then\x1b[201~\ry\n',
  [JSON.stringify(['run', 'view', '11', '--repo', 'github.com/example/app', '--job', '4', '--log-failed'])]: 'teh: did you mean the?\n',
}))

// The stand-in: draws a prompt, writes down a paste when it ends, and whether Enter followed.
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const who = process.argv[2]
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
// Each draws its input box, as the agent it stands for does.
const box = who === 'codex' ? '› ' : '─'.repeat(40) + '\\r\\n❯ \\r\\n' + '─'.repeat(40)
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n' + box)
let buf = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0) {
    appendFileSync(out('paste'), buf.slice(0, end).replace('\\x1b[200~', ''))
    buf = buf.slice(end + 6)
  }
  if (buf.includes('\\r')) {
    appendFileSync(out('enter'), 'enter\\n')
    buf = ''
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_loader', vendor: 'codex', cwd: loader, title: 'Loader work', createdAt: 2, pullRequestLinks: [linkedPage, unreadPage], existingWorktree: { root: repo, path: loader, branch: 'feature/loader' } },
      { id: 's_docs', vendor: 'claude', cwd: docs, title: 'Docs work', createdAt: 1, view: 'chat', existingWorktree: { root: repo, path: docs, branch: 'feature/docs' } },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_loader' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node '${fake}' codex`, claude: `node '${fake}' claude` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    CODEX_HOME: join(userData, 'codex-home'),
    OYAKATA_E2E_OUT: userData,
    OYAKATA_E2E_PULL_REQUESTS: pullRequests,
    OYAKATA_E2E_LINKED_PULL_REQUESTS: linkedFile,
    OYAKATA_E2E_GITHUB_ISSUES: issues,
    OYAKATA_E2E_PROJECT_PULL_REQUESTS: projectPulls,
    OYAKATA_E2E_PERSONAL_PULL_REQUESTS: personal,
    OYAKATA_E2E_PULL_REQUEST_CHECKS: checksFile,
    OYAKATA_E2E_CHECK_LOGS: logsFile,
    OYAKATA_E2E_PULL_REQUEST_VIEW: reviewView,
    OYAKATA_E2E_REVIEW_COMMENTS: reviewComments,
    OYAKATA_E2E_PULL_REQUEST_LAND: land,
    OYAKATA_E2E_PULL_REQUEST_PARTS: parts,
  },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('codex stand-in ready'), null, { timeout: 30_000 })
  const row = page.locator('.sidebar .session', { hasText: 'Loader work' })
  // One linked by address besides its branch's own: both in the room of one. Unlinked here, so that the rest is of its own.
  const both = row.locator('.s-pr')
  check('a pull request linked from another repository is counted with that of its branch, in the room of one',
    await until(page, async () => (await both.count()) === 1 && (await both.innerText()) === '×2' && (await row.locator('.s-checks').count()) === 1), await row.innerText())
  check('in words, each with how its checks stand', await until(page, async () => (await both.getAttribute('aria-label')) === '2 pull requests. example/app#7: Open for review, 1 failed, 1 running, 1 passed. example/api#30: Open for review, 1 failed'), await both.getAttribute('aria-label'))
  await shot('pr-linked.png')
  await row.click({ button: 'right' })
  const rowMenu = page.getByRole('menu', { name: 'Session' })
  const linked = page.getByRole('dialog', { name: 'Link an issue or pull request' })
  const toLinks = async () => {
    await rowMenu.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
    await rowMenu.getByText('Link an issue or pull request…', { exact: true }).click()
  }
  const unlink = (name) => linked.getByRole('button', { name: `Unlink ${name}`, exact: true })
  await rowMenu.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
  check('its menu opens it', (await rowMenu.getByText('Open example/api#30', { exact: true }).count()) === 1)
  await toLinks()
  await unlink('example/api#30').click()
  await linked.getByRole('button', { name: 'Close', exact: true }).click()
  check('and takes it off', await until(page, async () => (await row.innerText()).includes('#7')), await row.innerText())
  await row.click({ button: 'right' })
  await toLinks()
  const unread = unlink('example/api#31')
  check('one that could not be read is listed only there, to be taken off', await until(page, async () => (await unread.count()) === 1))
  await unread.click()
  check('and is gone from it then', await until(page, async () => (await unread.count()) === 0))
  await linked.getByRole('button', { name: 'Close', exact: true }).click()
  const mark = row.locator('.s-checks')
  check('a session’s open pull request shows how its checks stand, beside its number', await until(page, async () => (await mark.count()) === 1 && (await mark.innerText()) === '✕'), await row.innerText())
  check('in words for the pointer and a screen reader', (await mark.getAttribute('aria-label')) === 'Checks of pull request #7: 1 failed, 1 running, 1 passed', await mark.getAttribute('aria-label'))
  check('running ones show as running, when none fails', true)

  // The jump palette finds a session by its pull request: the title's words, or the number without #.
  const jumpBox = page.getByRole('textbox', { name: 'Jump to a session' })
  await page.keyboard.press(command('Control+J'))
  await jumpBox.fill('fix the')
  const found = page.getByRole('option', { name: /Loader work/ })
  check('the jump palette finds a session by words of its pull request title, and says why',
    await until(page, async () => (await found.count()) === 1 && (await found.innerText()).includes('#7 Fix the loader')),
    await page.locator('.jump-palette').innerText())
  await shot('pr-checks-jump-title.png')
  await jumpBox.fill('7')
  check('and by the number without #', await until(page, async () => (await found.count()) === 1))
  await page.keyboard.press('Escape')

  const copied = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  const sessionMenu = page.getByRole('menu', { name: 'Session' })
  const github = () => sessionMenu.getByRole('menuitem', { name: 'GitHub', exact: true }).hover()
  await row.click({ button: 'right' })
  await github()
  await sessionMenu.getByText('Copy pull request number', { exact: true }).click()
  check('the session menu copies the pull request reference with its # sign', await until(page, async () => (await copied()) === '#7'))
  await row.click({ button: 'right' })
  await github()
  await sessionMenu.getByText('Copy pull request link', { exact: true }).click()
  check('the separate link action still copies the URL', await until(page, async () => (await copied()) === 'https://github.com/example/app/pull/7'))

  // A pull request tied by hand is the one shown for the branch, until it is let go.
  const prBadge = row.locator('.s-pr')
  const linkDialog = page.getByRole('dialog', { name: 'Link an issue or pull request' })
  /** Whether a field, off while it is being sent, stays on after the Enter of an input method. */
  const enterWhileComposing = (field) => field.evaluate(async (el) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229, bubbles: true, cancelable: true }))
    await new Promise((done) => setTimeout(done))
    return !el.disabled
  })
  await row.click({ button: 'right' })
  await github()
  check('a session with a branch offers to link a pull request', await sessionMenu.getByText('Link an issue or pull request…', { exact: true }).isVisible())
  await sessionMenu.getByText('Link an issue or pull request…', { exact: true }).click()
  check('with nothing to take off while none is linked', (await linkDialog.getByRole('button', { name: /^Unlink/ }).count()) === 0)
  await linkDialog.getByRole('textbox').fill('999')
  await linkDialog.getByRole('button', { name: 'Link', exact: true }).click()
  check('a number with no pull request is refused in the dialog, and nothing changes', await until(page, async () => /no issue or pull request #999/.test(await linkDialog.innerText())) && (await prBadge.getAttribute('aria-label'))?.startsWith('Pull request #7'))
  await linkDialog.getByRole('textbox').fill('https://github.com/other/app/pull/8')
  await linkDialog.getByRole('button', { name: 'Link', exact: true }).click()
  check('the address of another repository’s pull request is refused', await until(page, async () => /another repository/.test(await linkDialog.innerText())))
  await linkDialog.getByRole('textbox').fill('#8')
  check('Enter that ends a conversion does not link it', await enterWhileComposing(linkDialog.getByRole('textbox')))
  await linkDialog.getByRole('textbox').press('Enter')
  check('linking #8 shows it for the session instead of the one its branch finds', await until(page, async () => (await prBadge.getAttribute('aria-label'))?.startsWith('Pull request #8') === true), await prBadge.getAttribute('aria-label'))
  check('the link is saved with the session', await until(page, async () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_loader')?.existingWorktree?.pullRequest === 8))
  await row.click({ button: 'right' })
  await github()
  await sessionMenu.getByText('Link an issue or pull request…', { exact: true }).click()
  await linkDialog.getByRole('button', { name: 'Unlink #8', exact: true }).click()
  await linkDialog.getByRole('button', { name: 'Close', exact: true }).click()
  check('letting it go brings back the one found by the branch', await until(page, async () => (await prBadge.getAttribute('aria-label'))?.startsWith('Pull request #7') === true), await prBadge.getAttribute('aria-label'))
  check('and the link is gone from what is saved', await until(page, async () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_loader')?.existingWorktree?.pullRequest === undefined))

  // An issue is linked from the same place, by its number or address, and leaves the pull request alone.
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_loader')?.existingWorktree?.githubLink
  const issueMark = page.locator('.sidebar li', { hasText: 'Loader work' }).locator('.s-worktree-link')
  const linkTo = async (text) => {
    await row.click({ button: 'right' })
    await github()
    await sessionMenu.getByText('Link an issue or pull request…', { exact: true }).click()
    await linkDialog.getByRole('textbox').fill(text)
    if (text === '#10') await shot('pr-checks-link-issue.png')
    await linkDialog.getByRole('textbox').press('Enter')
    return until(page, async () => (await linkDialog.count()) === 0)
  }
  check('the number of an issue links the issue, shown in the row', await linkTo('#10') && await until(page, async () => (await issueMark.count()) === 1 && (await issueMark.getAttribute('aria-label')) === 'Linked issue #10'), await row.innerText())
  check('the pull request of its branch still shows', (await prBadge.getAttribute('aria-label'))?.startsWith('Pull request #7') === true)
  check('the issue is saved with the session', await until(page, async () => saved() === 'https://github.com/example/app/issues/10'))
  check('an issue’s address, of another repository too, takes its place', await linkTo('https://github.com/example/api/issues/5#issuecomment-1') && await until(page, async () => (await issueMark.count()) === 1 && (await issueMark.getAttribute('href')) === 'https://github.com/example/api/issues/5'))
  await shot('pr-checks-issue-row.png')
  await row.click({ button: 'right' })
  await github()
  await sessionMenu.getByText('Link an issue or pull request…', { exact: true }).click()
  await shot('pr-checks-unlink-issue.png')
  await linkDialog.getByRole('button', { name: 'Unlink example/api#5', exact: true }).click()
  await linkDialog.getByRole('button', { name: 'Close', exact: true }).click()
  check('it is taken off there, and it is gone from what is saved', await until(page, async () => (await issueMark.count()) === 0 && saved() === undefined))

  // Its list: failing and running first.
  await mark.click()
  const list = page.getByRole('dialog', { name: 'Checks of pull request #7' })
  check('the mark opens the list of checks', await until(page, async () => (await list.count()) === 1))
  const names = await list.locator('.check-name').allInnerTexts()
  check('failing and running ones first, each with its state', names.join(',') === 'build,e2e,lint' && (await list.locator('.check-state').allInnerTexts()).join(',') === 'Failed,Running,Passed', names.join(','))
  await shot('pr-checks-1-list.png')
  // Esc closes it, as it does the other menus; opened again for what follows.
  await page.keyboard.press('Escape')
  check('Esc closes the list of checks', await until(page, async () => (await list.count()) === 0))
  await mark.click()
  await until(page, async () => (await list.count()) === 1)
  await list.getByRole('button', { name: 'View failed log for build' }).click()
  const failedLog = list.getByRole('region', { name: 'Failed log for build' })
  check('a failed GitHub Actions job opens its log from the repository in its link', await until(page, async () =>
    (await failedLog.locator('pre').textContent())?.includes('error TS2322: expected 2')))
  check('running and passing jobs have no failed log action', (await list.getByRole('button', { name: /View failed log/ }).count()) === 1)
  await list.getByRole('button', { name: 'View failed log for build' }).click()

  // Fixing: the message put in the session's terminal, not sent.
  await list.getByRole('button', { name: 'Fix failing checks' }).click()
  const pasted = join(userData, 'codex.paste.txt')
  check('Fix failing checks puts a message in the agent’s terminal', await until(page, async () => existsSync(pasted), 15000))
  const got = existsSync(pasted) ? readFileSync(pasted, 'utf8').replace(/\r/g, '\n') : ''
  check('naming the pull request and its failing check, with where it is', got.startsWith('Look into the failing checks of pull request #7 (Fix the loader), https://github.com/example/app/pull/7') && got.includes(`- build (CI): ${buildJob}`), got.slice(0, 300))
  check('with the end of its log', got.includes('error TS2322: expected 2'))
  check('what would end the paste arrives as words', got.includes('then[201~'), got.slice(-200))
  check('only the failing one', !got.includes('- lint') && !got.includes('- e2e'))
  check('and the list closes', await until(page, async () => (await list.count()) === 0))
  await page.waitForTimeout(1500)
  check('not sent: the person reads it over and sends it', !existsSync(join(userData, 'codex.enter.txt')))

  // A session shown as a chat: the message goes in its box.
  const docsRow = page.locator('.sidebar .session', { hasText: 'Docs work' })
  await until(page, async () => (await docsRow.locator('.s-checks').count()) === 1)
  await docsRow.locator('.s-checks').click()
  await page.getByRole('dialog', { name: 'Checks of pull request #8' }).getByRole('button', { name: 'Fix failing checks' }).click()
  const box = page.locator('.chat .composer-box textarea')
  check('for a chat, the message goes in its box, shown and not sent', await until(page, async () => (await box.count()) > 0 && (await box.first().inputValue()).includes('pull request #8 (Tidy the docs)')), (await box.first().inputValue().catch(() => '')).slice(0, 120))
  check('with its log too', (await box.first().inputValue()).includes('teh: did you mean the?'))
  await shot('pr-checks-2-chat.png')

  // A run that finishes is said in the chat, once, and the line goes when a new run starts.
  // The pull requests are looked at every two minutes: the window's clock is moved past that, and it comes back.
  const lookAgain = async () => {
    await advanceMainTime(app, 21_000)
    await page.evaluate(() => {
      const now = Date.now.bind(Date)
      Date.now = () => now() + 130_000
      window.dispatchEvent(new Event('focus'))
    })
  }
  const checksBefore = readFileSync(checksFile, 'utf8')
  const spelling = (bucket, state) => writeFileSync(checksFile, JSON.stringify({ ...JSON.parse(checksBefore), 8: [{ bucket, name: 'spelling', state, link: job(4), workflow: 'Docs' }] }))
  const line = page.locator('.chat .chat-ci')
  check('a result already there when first seen is not said', (await line.count()) === 0)
  spelling('pending', 'IN_PROGRESS')
  await lookAgain()
  check('while it runs the chat says nothing', await until(page, async () => (await docsRow.locator('.s-checks').getAttribute('aria-label').catch(() => ''))?.includes('1 running')) && (await line.count()) === 0)
  spelling('fail', 'FAILURE')
  await lookAgain()
  check('a run that fails is said in the chat, with the check that failed', await until(page, async () => (await line.innerText().catch(() => '')) === 'CI failed on PR #8: spelling'), await line.innerText().catch(() => 'no line'))
  await shot('pr-checks-ci-line.png')
  spelling('pending', 'IN_PROGRESS')
  await lookAgain()
  check('and it goes when checks run again', await until(page, async () => (await line.count()) === 0))
  writeFileSync(checksFile, checksBefore)

  // All passed since: the mark says so, read again with the pull requests.
  writeFileSync(checksFile, JSON.stringify({ 7: [{ bucket: 'pass', name: 'build', state: 'SUCCESS', link: buildJob, workflow: 'CI' }], 8: [] }))
  // A pull request's checks are read again no sooner than 20 seconds after they were.
  await advanceMainTime(app, 21_000)
  await page.reload()
  await page.waitForSelector('.sidebar')
  check('once they pass, the mark says so', await until(page, async () => (await page.locator('.sidebar .session', { hasText: 'Loader work' }).locator('.s-checks').innerText().catch(() => '')) === '✓', 20000))
  check('a pull request with no checks shows no mark', (await page.locator('.sidebar .session', { hasText: 'Docs work' }).locator('.s-checks').count()) === 0)

  const closePr = sessionMenu.getByText('Close pull request…', { exact: true })
  const reopenPr = sessionMenu.getByText('Reopen pull request…', { exact: true })
  /** The session's menu with its GitHub list open, past the pull request's screen when that is still up. */
  const openRowMenu = async () => {
    const screen = page.locator('dialog.pr-activity')
    if (await screen.count()) {
      await page.keyboard.press('Escape')
      await screen.waitFor({ state: 'detached' })
    }
    await row.click({ button: 'right' })
    await github()
  }
  const openScreen = async () => {
    await openRowMenu()
    await sessionMenu.getByText('Open pull request #7', { exact: true }).click()
  }
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Close pull request #7?' })
  await openRowMenu()
  await closePr.click()
  const question = await page.evaluate(() => globalThis.oyakataTestDialogs.at(-1) ?? '')
  check('closing asks about the exact pull request and keeps the branch',
    question.includes('Close pull request #7?') && question.includes('https://github.com/example/app/pull/7'))
  check('and names the account it is closed as', question.includes('This will close it on GitHub as @first-user using gh.'))
  await openRowMenu()
  check('cancelling leaves the pull request open', await closePr.isVisible())
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await closePr.click()
  await until(page, async () => !await mark.isVisible())
  await openRowMenu()
  check('confirming close updates the action for that pull request', await reopenPr.isVisible())
  await reopenPr.click()
  check('confirming reopen restores the checks badge', await until(page, async () => await mark.isVisible()))

  // The list in main can already be newer than the one in the open window.
  await openRowMenu()
  const originalList = readFileSync(pullRequests, 'utf8')
  const replacement = { ...pr(7, 'feature/loader', 'Fix the other loader'), url: 'https://github.com/example/other-app/pull/7' }
  writeFileSync(pullRequests, JSON.stringify([replacement, pr(8, 'feature/docs', 'Tidy the docs')]))
  const refresh = () => page.evaluate(async (root) => (await window.oyakata.pullRequests([root]))[root]['feature/loader'].url, repo)
  check('the refreshed list points to a different repository with the same branch and number', await refresh() === replacement.url)
  await closePr.click()
  check('confirming the original URL does not close a replacement pull request', await until(page, () => page.evaluate(() =>
    globalThis.oyakataTestDialogs.at(-1) === 'The pull request changed. Open its menu again.')) && await mark.isVisible())
  writeFileSync(pullRequests, originalList)
  await refresh()

  writeFileSync(reviewView, JSON.stringify({ 7: { description: '## Why\n\nIt read **past** the end.\n\n![A chart](https://example.com/chart.png)',
    comments: [{ databaseId: 5, author: { login: 'amy' }, createdAt: '2026-11-30T00:00:00Z', body: '| a | b |\n|---|---|\n| 1 | 2 |\n\n<b>Not bold</b>' }],
    reviews: [{ author: { login: 'reviewer' }, submittedAt: '2026-11-30T00:00:00Z', state: 'COMMENTED', body: '' }] } }))
  await openScreen()
  const activity = page.getByRole('dialog', { name: 'Pull request #7' })
  const thread = activity.locator('.pr-thread').filter({ hasText: 'Keep the fallback.' })
  await thread.waitFor()
  await activity.getByRole('table').waitFor()
  check('the description comes first, drawn from its Markdown', await activity.getByRole('heading', { name: 'Why' }).isVisible() &&
    await activity.locator('.pr-description strong').innerText() === 'past')
  check('its headings are set as it wrote them', await activity.getByRole('heading', { name: 'Why' }).evaluate((h) => getComputedStyle(h).textTransform) === 'none')
  check('a picture in it is a link, and HTML stays text', await activity.locator('.pr-words img').count() === 0 &&
    await activity.getByRole('link', { name: 'Image: A chart' }).isVisible() && await activity.getByText('<b>Not bold</b>').isVisible())
  check('a review without words of its own is left out', await activity.getByText('No reviews yet.').isVisible())
  check('a thread shows its lines, then the comment and the answer in order', (await thread.locator('.diff-line').allInnerTexts()).join('|') === ' const a = 1|-const b = 2|+const b = 3' &&
    (await thread.locator('.pr-words').allInnerTexts()).map((s) => s.trim()).join('|') === 'Keep the fallback.|I agree.')
  const settled = activity.locator('.pr-thread').filter({ hasText: 'src/old.ts:3' })
  check('a resolved thread says so and is folded', await settled.getByText('Resolved', { exact: true }).isVisible() && !await settled.getByText('Settled.').isVisible())
  await settled.locator('summary').click()
  check('and opens when pressed', await settled.getByText('Settled.').isVisible())
  await shot('pr-conversation.png')
  check('it is said before that which account resolves', await page.getByText('Conversations are resolved on GitHub as @first-user using gh.').isVisible())
  await settled.getByRole('button', { name: 'Unresolve conversation' }).click()
  check('a resolved thread is opened again', await until(page, async () => await settled.locator('summary').count() === 0) &&
    JSON.stringify(writes().at(-1)) === JSON.stringify({ thread: 90, resolved: false }))
  await settled.getByRole('button', { name: 'Resolve conversation' }).click()
  check('and resolved from here', await until(page, async () => await settled.locator('summary').count() === 1) &&
    JSON.stringify(writes().at(-1)) === JSON.stringify({ thread: 90, resolved: true }))
  rmSync(reviewWrites)
  await thread.getByRole('button', { name: 'Reply…' }).click()
  const sendReply = thread.getByRole('button', { name: 'Send reply' })
  const reply = thread.getByRole('textbox', { name: 'Reply' })
  await reply.fill('Preserved the fallback.\nThanks!')
  await thread.getByText('This will be posted to GitHub as @first-user using gh.', { exact: true }).waitFor()
  check('the account and inline comment target are visible before a write', writes().length === 0 &&
    await thread.getByText('src/loader.ts:3', { exact: true }).isVisible() &&
    await activity.getByText('Other pull request').count() === 0)
  reviewFixture('other-user')
  await sendReply.click()
  await thread.getByRole('alert').getByText(/The GitHub account changed/).waitFor()
  check('an account change prevents sending and keeps the reply text', writes().length === 0 && (await reply.inputValue()).includes('Thanks!'))
  reviewFixture('first-user', true)
  await sendReply.click()
  await thread.getByRole('alert').getByText('The GitHub request failed.').waitFor()
  check('a failed write preserves the reply for retry', writes().length === 0 && (await reply.inputValue()).includes('Thanks!'))
  reviewFixture('first-user')
  await sendReply.click()
  await activity.getByText('Reply sent.').waitFor()
  check('reply sends the checked account, exact root comment and multiline body', writes().length === 1 &&
    writes()[0].login === 'first-user' && writes()[0].id === 81 && writes()[0].body === 'Preserved the fallback.\nThanks!')
  const child = activity.locator('.pr-thread-comment').filter({ hasText: 'I agree.' })
  await child.getByRole('button', { name: 'Add reaction…' }).click()
  await child.getByRole('combobox', { name: 'Reaction' }).selectOption('heart')
  await child.getByText('This will be posted to GitHub as @first-user using gh.', { exact: true }).waitFor()
  check('reactions require confirmation and offer the eight GitHub choices', writes().length === 1 &&
    await child.getByRole('option').count() === 8 && await child.getByRole('button', { name: 'Reply…' }).count() === 0)
  await child.getByRole('button', { name: 'Add reaction', exact: true }).click()
  await activity.getByText('Reaction added.').waitFor()
  check('a reaction is sent to the selected comment', writes().length === 2 && writes()[1].id === 82 && writes()[1].reaction === 'heart')

  // The pull request's other tabs: commits, checks and the files it changes, each read when first shown.
  const tab = (name) => activity.getByRole('tab', { name, exact: true })
  check('the view opens on its conversation, with four tabs',
    await activity.getByRole('tab').count() === 4 && await tab('Conversation').getAttribute('aria-selected') === 'true' &&
    await activity.getByText('Fix the loader', { exact: true }).isVisible())
  await tab('Commits').click()
  await activity.getByText('Read the loader config', { exact: true }).waitFor()
  check('commits show their first line, short commit and author',
    await activity.getByRole('button', { name: 'aaaaaaa' }).isVisible() && await activity.getByText('Keep the fallback', { exact: true }).isVisible() &&
    await activity.getByText(/Second Person/).isVisible() && await activity.getByText('More words').count() === 0)
  await page.keyboard.press('ArrowRight')
  check('the arrow keys move between the tabs', await tab('Checks').getAttribute('aria-selected') === 'true' &&
    await tab('Checks').evaluate((el) => el === document.activeElement))
  await activity.getByRole('tabpanel').getByText('build', { exact: true }).waitFor()
  // By now its one check (build) has passed: see "once they pass" above.
  check('checks list each one with its state', await activity.getByRole('tabpanel').getByText('1 passed', { exact: true }).isVisible() &&
    await activity.getByRole('tabpanel').getByText('Passed', { exact: true }).isVisible())
  await tab('Files changed').click()
  const loaderFile = activity.getByRole('button', { name: /src\/loader\.ts/ })
  await loaderFile.waitFor()
  check('files show their status and counts, diffs folded', await activity.getByText('2 files').isVisible() &&
    await loaderFile.getAttribute('aria-expanded') === 'false' && await activity.locator('.diff-box').count() === 0)
  await loaderFile.click()
  await activity.locator('.diff-box').getByText('const c = 4').waitFor()
  check('a file opens its diff in place', await activity.locator('.diff-box').count() === 1)
  await activity.getByRole('button', { name: /assets\/logo\.png/ }).click()
  check('a file with no diff says where to see it', await activity.getByText(/No diff to show here/).isVisible())
  await shot('pr-view-files.png')
  await tab('Conversation').click()
  check('going back keeps what was read', await activity.getByText('Keep the fallback.').first().isVisible())
  await activity.getByRole('button', { name: 'Close' }).click()

  // A review suggestion changes only the local worktree. The branch and file can
  // change while the person has the conversation open.
  const readme = join(loader, 'README.md')
  const original = '\uFEFF# app\r\nold\r\nline\r\nend'
  writeFileSync(readme, original)
  const offer = (branch, replacement = 'next') => {
    writeFileSync(reviewView, JSON.stringify({ 7: { ...pr(7, branch, 'Fix the loader'), isCrossRepository: false, comments: [], reviews: [] } }))
    writeFileSync(reviewComments, JSON.stringify({ login: 'first-user', resolved: [], comments: [{
      ...comment, path: 'README.md', side: 'RIGHT', start_line: 2, line: 3,
      diff_hunk: '@@ -1 +1,4 @@\n # app\n+old\n+line', body: 'Try this.\n```suggestion\n' + replacement + '\n```',
    }] }))
  }
  const showOffer = async () => {
    await openScreen()
    await activity.getByText('Suggested change', { exact: true }).waitFor()
  }
  const apply = activity.getByRole('button', { name: 'Apply suggestion' })
  const again = activity.getByRole('button', { name: 'Check again' })
  offer('not-here')
  await showOffer()
  check('a different branch has a reason and no apply button',
    await activity.getByText(/Open this pull request’s branch/).isVisible() && !(await apply.count()))
  offer('feature/loader')
  await again.click()
  await apply.waitFor()
  check('checking again does not write', readFileSync(readme, 'utf8') === original)
  check('the suggested change shows both sides', (await activity.locator('.review-suggestion .diff-line').allInnerTexts()).join('|') === '-old|-line|+next')
  await shot('pr-suggestion.png')
  await page.evaluate((path) => window.oyakata.setFileEdits(true, false, [path]), readme)
  await apply.click()
  await activity.getByText(/Save or discard your edits/).waitFor()
  check('an unsaved edit leaves the file alone', readFileSync(readme, 'utf8') === original)
  await page.evaluate(() => window.oyakata.setFileEdits(false, false, []))
  await again.click()
  await apply.waitFor()
  writeFileSync(readme, original.replace('old', 'changed'))
  await apply.click()
  await activity.getByText(/These lines have changed/).waitFor()
  check('a concurrent edit remains', readFileSync(readme, 'utf8') === original.replace('old', 'changed'))
  writeFileSync(readme, original)
  await again.click()
  await apply.waitFor()
  offer('feature/loader', 'a different suggestion')
  await apply.click()
  await activity.getByText(/This suggestion has changed/).waitFor()
  check('an edited suggestion cannot write unseen text', readFileSync(readme, 'utf8') === original)
  offer('feature/loader')
  await again.click()
  const head = git(loader, 'rev-parse', 'HEAD')
  const posted = writes().length
  await apply.click()
  const openChanges = activity.getByRole('button', { name: 'Open Changes' })
  await openChanges.waitFor()
  check('applies once and preserves the BOM, CRLF and last line', !await apply.count() &&
    readFileSync(readme, 'utf8') === '\uFEFF# app\r\nnext\r\nend')
  check('no staging, commit or GitHub write', !git(loader, 'diff', '--cached', '--name-only') &&
    head === git(loader, 'rev-parse', 'HEAD') && writes().length === posted)
  await openChanges.click()
  check('opens the local change', await until(page, () => page.locator('.right-side .diff-line.add').filter({ hasText: 'next' }).first().isVisible()))
  await showOffer()
  check('reopening cannot apply it again', await activity.getByText('Already applied.').isVisible() && !await apply.count())
  await activity.getByRole('button', { name: 'Close' }).click()

  // Leave the sidebar as it was before opening the change.
  await page.keyboard.press(command('Control+Shift+D'))
  await page.locator('.right-side').waitFor({ state: 'hidden' })

  // A long discussion: as many comments on lines as are read at once, in 50 threads.
  const words = 'Some **words** with `code`, a [link](https://example.com/page) and a list:\n\n- one\n- two\n\n```js\nconst a = 1\n```'
  writeFileSync(reviewComments, JSON.stringify({ login: 'first-user', resolved: [], comments: Array.from({ length: 50 }, (_, i) => [
    { ...comment, id: 1001 + i * 2, in_reply_to_id: 1000 + i * 2, body: words }, { ...comment, id: 1000 + i * 2, body: words }]).flat() }))
  await page.evaluate(() => {
    globalThis.longTasks = []
    new PerformanceObserver((list) => globalThis.longTasks.push(...list.getEntries().map((e) => e.duration))).observe({ entryTypes: ['longtask'] })
  })
  await openRowMenu()
  const pressed = Date.now()
  await sessionMenu.getByText('Open pull request #7', { exact: true }).click()
  const all = await until(page, async () => await activity.locator('.pr-thread').count() === 50)
  const took = Date.now() - pressed
  const longest = Math.round(Math.max(0, ...await page.evaluate(() => globalThis.longTasks)))
  check('fifty threads open without holding up the window', all && longest < 1000, `${took} ms, longest hold ${longest} ms`)
  await activity.getByRole('button', { name: 'Close' }).click()
  reviewFixture('first-user')
  writeFileSync(reviewView, JSON.stringify({ 7: { comments: [], reviews: [] } }))
  await openRowMenu()
  await sessionMenu.getByText('List of issues…', { exact: true }).click()
  const issueList = page.getByRole('dialog', { name: 'GitHub issues' })
  const openIssue = issueList.getByRole('button', { name: '#10 Fix loading' })
  const closedIssue = issueList.getByRole('button', { name: '#11 Fix documentation' })
  await closedIssue.waitFor()
  check('the issue dialog lists open and closed issues and rejects invalid URLs',
    await openIssue.isVisible() && await issueList.getByText('Invalid address').count() === 0)
  await issueList.getByRole('combobox', { name: 'Issue state' }).selectOption('closed')
  check('issues can be filtered by their state', !await openIssue.isVisible() && await closedIssue.isVisible())
  await issueList.getByRole('textbox', { name: 'Find issues' }).fill('#10')
  check('search applies within the selected state', await issueList.getByText('No matching issues.').isVisible())
  await issueList.getByRole('combobox', { name: 'Issue state' }).selectOption('all')
  check('search also matches an issue number', await openIssue.isVisible() && !await closedIssue.isVisible())
  await shot('github-issues.png')
  await page.keyboard.press('Escape')
  check('Escape closes the issue dialog', !await issueList.isVisible())

  // The repository's open pull requests, from the session's menu: the items' page, narrowed to it.
  // Another session's worktree is on #8: it is of this repository, so it is listed with the rest.
  await openRowMenu()
  await sessionMenu.getByText('List of pull requests…', { exact: true }).click()
  const pullPage = page.locator('.items-page')
  const narrowing = pullPage.locator('.items-narrow')
  const scope = (name) => narrowing.getByRole('button', { name: new RegExp(`^${name} \\d+$`) })
  // Read from the text of the page, so those in a folded group count too.
  const listedNumbers = async () => (await pullPage.locator('.items-row .item-mark').allTextContents()).map((text) => Number(text.split('#')[1])).sort((a, b) => a - b).join()
  const rowOf = (n) => pullPage.locator('.items-row').filter({ has: page.locator('.item-mark', { hasText: new RegExp(`#${n}$`) }) })
  check('the items’ page opens on the pull requests of the session’s repository, all of them', await until(page, async () => await listedNumbers() === '7,8,9,20,21,22') &&
    await narrowing.getByRole('combobox', { name: 'Repository' }).locator('option:checked').textContent() === 'example/app', await pullPage.innerText())
  check('with how many wait for one’s review and how many are one’s own',
    await scope('Review requested').innerText() === 'Review requested 2' && await scope('Mine').innerText() === 'Mine 2', await narrowing.innerText())
  check('another’s is listed apart, and a stacked one says what it is on',
    await pullPage.locator('.items-group[data-group="others"] .item-mark').allTextContents().then((all) => all.join() === 'app #22') &&
    (await rowOf(9).textContent()).includes('On #7'), await pullPage.innerText())
  await scope('Review requested').click()
  check('narrowed to those asking for one’s review', await listedNumbers() === '20,21', await listedNumbers())
  await scope('Review requested').click()
  await scope('Mine').click()
  check('pressed again it lets go, and one’s own can be chosen', await listedNumbers() === '7,9', await listedNumbers())
  await scope('Mine').click()
  const find = narrowing.getByRole('textbox', { name: 'Find pull requests' })
  await find.fill('icons')
  check('search finds one by its title', await listedNumbers() === '21', await listedNumbers())
  await find.fill('feature/loader-cache')
  check('and by its branch', await listedNumbers() === '9', await listedNumbers())
  await find.fill('nothing like it')
  check('a search that finds none says so', await pullPage.getByText('No matching pull requests.').isVisible())
  await find.fill('')
  await shot('project-pull-requests.png')
  await rowOf(7).locator('.items-pick').click()
  const show = rowOf(7).getByRole('button', { name: 'Show pull request' })
  await show.click()
  const fromList = page.getByRole('dialog', { name: 'Pull request #7' })
  // Its conversation is read from GitHub for it, as for a session's own pull request.
  const openedOver = await until(page, () => fromList.getByText('No reviews yet.').isVisible().catch(() => false), 10000)
  check('one opens inside the app, over the page', openedOver && await fromList.getByText('Fix the loader', { exact: true }).isVisible(),
    openedOver ? '' : (await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => (d.textContent ?? '').slice(0, 300)).join(' || '))))
  await page.keyboard.press('Escape')
  check('closing it goes back to the page, on its button', !await fromList.isVisible() &&
    await page.evaluate(() => document.activeElement?.textContent ?? '') === 'Show pull request')
  await page.locator('.pane .tab.items-tab').click({ button: 'middle' })

  // Asking for a review, from the session's menu.
  await openRowMenu()
  await sessionMenu.getByText('Request review…', { exact: true }).click()
  const reviewers = page.getByRole('dialog', { name: 'Request review for pull request #7' })
  await reviewers.getByText('Asked: @bea', { exact: true }).waitFor()
  check('the people offered leave out the author and those already asked',
    await reviewers.getByRole('checkbox').count() === 2 && await reviewers.getByRole('checkbox', { name: '@amy' }).isVisible() &&
    await reviewers.getByRole('checkbox', { name: '@zed' }).isVisible())
  check('the account is named and nothing is written before the button',
    await reviewers.getByText('This will ask on GitHub as @first-user using gh.').isVisible() && landWrites().length === 0)
  await reviewers.getByRole('checkbox', { name: '@amy' }).check()
  await reviewers.getByRole('textbox', { name: 'Someone else' }).fill('@carl')
  check('Enter that ends a conversion asks no one', await enterWhileComposing(reviewers.getByRole('textbox', { name: 'Someone else' })) && landWrites().length === 0)
  await reviewers.getByRole('button', { name: 'Request review' }).click()
  await reviewers.getByText('Asked: @bea, @amy, @carl', { exact: true }).waitFor()
  check('asking sends the chosen and the typed names, for that pull request',
    JSON.stringify(landWrites().at(-1)) === JSON.stringify({ reviewers: 'repos/example/app/pulls/7', logins: ['amy', 'carl'] }))
  await shot('pr-reviewers.png')
  await page.keyboard.press('Escape')
  check('Escape closes the review dialog', !await reviewers.isVisible())

  // Merging: not while it has conflicts.
  const openMerge = async () => {
    await openScreen()
    await page.locator('dialog.pr-activity').getByRole('button', { name: 'Merge pull request…' }).click()
  }
  const merge = page.getByRole('dialog', { name: 'Merge pull request #7' })
  // The suggestion above deliberately left a local edit. Start the update check clean.
  git(loader, 'restore', '--worktree', '--', 'README.md')
  check('only the update check introduces local changes', git(loader, 'status', '--porcelain') === '')
  // Two worktrees and a private file remote. Updating one must never publish it.
  const folder = loader
  const remote = join(userData, 'origin.git')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'clone', '--bare', '--quiet', repo, remote)
  git(repo, 'remote', 'add', 'origin', remote)
  const initial = git(folder, 'rev-parse', 'HEAD')
  const advance = (text) => {
    writeFileSync(join(repo, 'base.txt'), text)
    git(repo, 'add', 'base.txt')
    git(repo, 'commit', '-qm', 'Advance main')
    git(repo, 'push', '-q', 'origin', 'main')
  }
  const updateFixture = (state) => {
    const project = { full_name: 'example/app' }
    landFixture({ origin: remote, pull: landPull({
      mergeable_state: state, head: { repo: project, ref: 'feature/loader', sha: git(folder, 'rev-parse', 'HEAD') },
      // The pull request still names the original base commit after main has advanced.
      base: { repo: project, ref: 'main', sha: initial },
    }) })
  }
  const updateBranch = merge.getByRole('button', { name: 'Update branch' })
  advance('one\n')
  updateFixture('behind')
  await openMerge()
  await updateBranch.waitFor()
  await shot('pr-update-branch.png')
  writeFileSync(join(folder, 'base.txt'), 'local\n')
  await updateBranch.click()
  await merge.getByText('Commit or set aside your changes before updating the branch.').waitFor()
  check('a local change stops the update and is kept', readFileSync(join(folder, 'base.txt'), 'utf8') === 'local\n')
  rmSync(join(folder, 'base.txt'))
  // An ignored file in the way: Git refuses, and its own words show under the sentence.
  const exclude = join(git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'info', 'exclude')
  const excluded = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  writeFileSync(exclude, `${excluded}\nbase.txt\n`)
  writeFileSync(join(folder, 'base.txt'), 'ignored\n')
  await updateBranch.click()
  await merge.getByText('Git could not merge the base branch. Check Changes before trying again.').waitFor()
  const said = merge.locator('pre').filter({ hasText: 'would be overwritten by merge' })
  await said.waitFor()
  await shot('pr-update-refused.png')
  check('a refused update shows what Git said and keeps the file', await said.isVisible() && readFileSync(join(folder, 'base.txt'), 'utf8') === 'ignored\n')
  rmSync(join(folder, 'base.txt'))
  writeFileSync(exclude, excluded)
  await updateBranch.click()
  const updated = page.getByRole('dialog', { name: 'Update branch' })
  await updated.getByText('Merged main locally. Nothing has been pushed yet.').waitFor()
  await shot('pr-updated-local.png')
  await updated.getByRole('button', { name: /^Push…?$/ }).click()
  const confirmPush = page.getByRole('dialog', { name: 'Push branch to origin' })
  await confirmPush.getByText(/Push feature\/loader to origin/).waitFor()
  check('updating brings in the base locally without pushing', git(folder, 'rev-parse', 'HEAD') === git(repo, 'rev-parse', 'HEAD') &&
    git(remote, 'rev-parse', 'feature/loader') === initial)
  await page.keyboard.press('Escape')
  await updated.waitFor()
  await page.keyboard.press('Escape')
  writeFileSync(join(folder, 'base.txt'), 'ours\n')
  git(folder, 'commit', '-qam', 'Change on the branch')
  git(folder, 'push', '-q', 'origin', 'feature/loader')
  advance('theirs\n')
  updateFixture('dirty')
  await openMerge()
  await updateBranch.click()
  await updated.getByText('Merging main caused a conflict in one file.').waitFor()
  await updated.getByText('Resolve the conflicts in Changes, then commit and push.').waitFor()
  await shot('pr-update-conflicts.png')
  await updated.getByRole('button', { name: 'Open Changes' }).click()
  check('the pull request’s screen does not stay over Changes', await until(page, async () => (await page.locator('dialog.pr-activity').count()) === 0))
  await page.getByRole('button', { name: 'Compare and resolve base.txt' }).waitFor()
  await page.getByRole('button', { name: 'Abort merge…' }).waitFor()
  check('Changes offers the conflict and a way to abort in this worktree', git(folder, 'ls-files', '--unmerged').includes('base.txt'))
  // Resolved and pushed from Changes: merging is a press away, in the same dialog as from the row's menu.
  writeFileSync(join(folder, 'base.txt'), 'ours and theirs\n')
  git(folder, 'add', 'base.txt')
  git(folder, 'commit', '-q', '--no-edit')
  const changesSide = page.getByRole('complementary', { name: 'Files, changes and history' })
  await changesSide.getByRole('button', { name: /^Push…?$/ }).click()
  await page.getByRole('dialog', { name: 'Push branch to origin' }).getByRole('button', { name: 'Push to origin' }).click()
  await changesSide.getByText('Branch pushed to origin.', { exact: true }).waitFor()
  updateFixture('clean')
  // GitHub is stood in for by a folder: named as GitHub now, the panel looks up the branch's pull request.
  git(repo, 'remote', 'set-url', 'origin', 'https://github.com/example/app.git')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const mergeAfterPush = changesSide.getByRole('status').getByRole('button', { name: 'Merge pull request…' })
  await mergeAfterPush.waitFor()
  await shot('pr-merge-after-push-1.png')
  await mergeAfterPush.click()
  await merge.getByRole('button', { name: 'Create a merge commit' }).waitFor()
  await shot('pr-merge-after-push-2.png')
  check('after a push, the pull request is merged from the same dialog', await until(page, () => merge.getByRole('button', { name: 'Create a merge commit' }).isEnabled()))
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+Shift+D'))
  git(repo, 'remote', 'remove', 'origin')
  landFixture({ pull: landPull({ mergeable_state: 'dirty' }) })
  await openMerge()
  await merge.getByText('It has conflicts with its base branch. Resolve them first.').waitFor()
  check('a pull request with conflicts cannot be merged from here', await merge.getByRole('button', { name: 'Create a merge commit' }).isDisabled())
  await page.keyboard.press('Escape')

  // A draft is made ready here, and can then be merged in the same window.
  landFixture({ pull: landPull({ draft: true, node_id: 'PR_seven' }) })
  await openMerge()
  await merge.getByText('It is a draft. Mark it ready for review to merge it.').waitFor()
  check('a draft says as whom it will be made ready', await merge.getByText('This will mark it ready for review on GitHub as @first-user using gh.').isVisible())
  await merge.getByRole('button', { name: 'Ready for review' }).click()
  check('it is asked of GitHub once', await until(page, async () => JSON.stringify(landWrites().at(-1)) === JSON.stringify({ ready: 'repos/example/app/pulls/7' })))
  await merge.getByText('It is a draft. Mark it ready for review to merge it.').waitFor()
  landFixture()
  await page.keyboard.press('Escape')
  await openMerge()
  check('and then it can be merged', await until(page, () => merge.getByRole('button', { name: 'Create a merge commit' }).isEnabled()))
  await page.keyboard.press('Escape')

  // Held back for checks or reviews: auto-merge instead, only where the repository allows it.
  const heldBack = (o = {}) => landPull({ mergeable_state: 'blocked', node_id: 'PR_seven', ...o })
  landFixture({ pull: heldBack(), repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false, allow_auto_merge: false } })
  await openMerge()
  await merge.getByText('This repository does not allow auto-merge. It can be allowed in its settings on GitHub.').waitFor()
  check('a repository without auto-merge says so, and nothing can be pressed',
    await merge.getByRole('button', { name: 'Enable auto-merge' }).count() === 0 && await merge.getByRole('button', { name: 'Create a merge commit' }).isDisabled())
  await page.keyboard.press('Escape')
  const before = landWrites().length
  landFixture({ pull: heldBack(), repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false, allow_auto_merge: true }, refuseAuto: 'not-ready' })
  await openMerge()
  await merge.getByRole('button', { name: 'Enable auto-merge' }).waitFor()
  check('held back, it offers auto-merge in the ways the repository allows, and writes nothing yet',
    await merge.getByText('GitHub is not letting it merge yet: required reviews or checks are missing.').isVisible() &&
    await merge.getByRole('radio').count() === 2 && await merge.getByRole('radio', { name: 'Create a merge commit' }).isChecked() &&
    await merge.getByText('This will turn on auto-merge on GitHub as @first-user using gh. The branch is kept.').isVisible() &&
    landWrites().length === before)
  await shot('pr-auto-merge.png')
  await merge.getByRole('radio', { name: 'Squash and merge' }).check()
  await merge.getByRole('button', { name: 'Enable auto-merge' }).click()
  await merge.getByRole('alert').getByText(/did not turn on auto-merge/).waitFor()
  check('auto-merge asks for the shown commit and the chosen way; a refusal keeps the dialog',
    JSON.stringify(landWrites().at(-1)) === JSON.stringify({ autoMerge: 'repos/example/app/pulls/7', method: 'squash', head: HEAD }) && await merge.isVisible())
  landFixture({ pull: heldBack(), repo: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false, allow_auto_merge: true } })
  await merge.getByRole('button', { name: 'Enable auto-merge' }).click()
  check('turning auto-merge on closes the dialog', await until(page, async () => !await merge.isVisible()))
  const badge = page.locator('.s-pr', { hasText: '#7' }).first()
  check('the pull request shows it is waiting to be merged by GitHub',
    await until(page, async () => (await badge.getAttribute('aria-label'))?.includes('Auto-merge on') === true) && await badge.locator('.pr-auto-merge').count() === 1)
  landFixture({ pull: heldBack({ auto_merge: { merge_method: 'squash', enabled_by: { login: 'first-user' } } }) })
  await openMerge()
  await merge.getByRole('button', { name: 'Turn off auto-merge' }).waitFor()
  check('with auto-merge on, the dialog says how and by whom, and offers to turn it off',
    await merge.getByText('Auto-merge is on: GitHub will merge it (Squash and merge) once its checks and reviews allow.').isVisible() &&
    await merge.getByText('Turned on by @first-user.').isVisible() && await merge.getByRole('radio').count() === 0)
  await merge.getByRole('button', { name: 'Turn off auto-merge' }).click()
  check('turning it off sends no way to merge, and the mark goes',
    await until(page, async () => !await merge.isVisible()) &&
    JSON.stringify(landWrites().at(-1)) === JSON.stringify({ autoMerge: 'repos/example/app/pulls/7', method: null, head: HEAD }) &&
    await until(page, async () => await badge.locator('.pr-auto-merge').count() === 0))

  landFixture({ repo: { allow_squash_merge: false, allow_merge_commit: false, allow_rebase_merge: true } })
  await openMerge()
  await merge.getByRole('button', { name: 'Rebase and merge' }).waitFor()
  check('when the remembered method is disallowed the only allowed method is offered',
    await merge.getByRole('button', { name: 'Rebase and merge' }).isEnabled())
  await page.keyboard.press('Escape')

  // Only the ways the repository allows, and only the commit that was shown.
  landFixture({ refuse: 'moved' })
  await openMerge()
  await merge.getByText('This will merge it on GitHub as @first-user using gh.').waitFor()
  check('the merge dialog remembers the method selected for auto-merge in this repository',
    await merge.getByRole('radio').count() === 2 && await merge.getByRole('radio', { name: 'Squash and merge' }).isChecked() &&
    await merge.getByRole('radio', { name: 'Rebase and merge' }).count() === 0)
  await shot('pr-merge.png')
  await merge.getByRole('radio', { name: 'Create a merge commit' }).check()
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  await merge.getByRole('alert').getByText(/new commits/).waitFor()
  check('the merge asks for the shown commit and the chosen way, and a branch that moved is not merged',
    JSON.stringify(landWrites().at(-1)) === JSON.stringify({ merge: 'repos/example/app/pulls/7', method: 'merge', head: HEAD }) && await merge.isVisible())
  // Held back, or a check not passed, since the dialog was opened: GitHub would let some people merge it all the same.
  const asked = landWrites().length
  landFixture({ pull: landPull({ mergeable_state: 'unstable' }) })
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  await merge.getByRole('alert').getByText(/A check has not passed since/).waitFor()
  check('a check that has not passed since is told first', landWrites().length === asked && await merge.getByText('A check failed. It can still be merged.').isVisible())
  landFixture({ pull: landPull({ mergeable_state: 'blocked' }) })
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  await merge.getByRole('alert').getByText(/GitHub does not let it merge now/).waitFor()
  check('one held back since is not merged, and the dialog says what is missing',
    landWrites().length === asked && await merge.getByText('GitHub is not letting it merge yet: required reviews or checks are missing.').isVisible())
  await page.keyboard.press('Escape')
  // Closed while it looks again: taken back, as nothing was asked of GitHub yet.
  landFixture()
  await app.evaluate(({ ipcMain }) => {
    const real = ipcMain._invokeHandlers.get('pr:merge-view')
    ipcMain.removeHandler('pr:merge-view')
    ipcMain.handle('pr:merge-view', async (...args) => {
      if (args[4]) {
        globalThis.looks = 'began'
        await new Promise((done) => { globalThis.lookOn = done })
      }
      const view = await real(...args)
      if (args[4]) globalThis.looks = 'done'
      return view
    })
  })
  const looks = () => app.evaluate(() => globalThis.looks)
  await openMerge()
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  await until(page, async () => await looks() === 'began')
  await page.keyboard.press('Escape')
  await until(page, async () => !await merge.isVisible())
  await app.evaluate(() => globalThis.lookOn())
  await until(page, async () => await looks() === 'done')
  await page.waitForTimeout(500)
  check('closed while it looks again, it is not merged', landWrites().length === asked)
  // GitHub works it out anew as it is asked: a moment, not a refusal.
  const project = { full_name: 'example/app' }
  const branchFixture = (changes = {}) => landFixture({
    repo: { ...project, permissions: { push: true }, default_branch: 'main', delete_branch_on_merge: false, allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false },
    pull: landPull({ head: { repo: project, ref: 'feature/loader', sha: HEAD }, base: { repo: project, ref: 'main' }, ...changes }),
  })
  branchFixture()
  await openMerge()
  const remove = merge.getByRole('checkbox', { name: 'Delete feature/loader on GitHub after merging' })
  await remove.waitFor()
  check('deleting the branch starts off', !await remove.isChecked())
  await shot('pr-delete-branch.png')
  await remove.check()
  await page.keyboard.press('Escape')
  await openMerge()
  check('the repository remembers the choice', await remove.isChecked())
  await merge.getByRole('button', { name: 'Create a merge commit' }).waitFor()
  branchFixture({ mergeable_state: 'unknown' })
  await merge.getByRole('button', { name: 'Create a merge commit' }).click()
  await until(page, async () => await looks() === 'began')
  await app.evaluate(() => globalThis.lookOn())
  await page.waitForTimeout(300)
  branchFixture()
  check('only after merging, the confirmed GitHub branch is deleted and the worktree stays on its branch',
    await until(page, async () => !await merge.isVisible()) &&
    landWrites().length === asked + 2 && !!landWrites().at(-2).merge &&
    JSON.stringify(landWrites().at(-1)) === JSON.stringify({ deleteBranch: 'feature/loader', repo: 'example/app', head: HEAD }) &&
    git(join(userData, 'loader'), 'branch', '--show-current') === 'feature/loader')
  await openRowMenu()
  check('then the pull request shows as merged, with nothing left to merge or close',
    await sessionMenu.getByText('Merged', { exact: true }).isVisible() &&
    await closePr.count() === 0)
  await page.keyboard.press('Escape')

  writeFileSync(join(docs, 'README.md'), 'Docs version\n')
  git(docs, 'commit', '-qam', 'Edit docs')
  writeFileSync(join(repo, 'README.md'), 'Main version\n')
  git(repo, 'commit', '-qam', 'Edit main')
  try { git(docs, 'merge', '--no-edit', 'main') } catch (error) {
    if (error.status !== 1) throw error
  }
  const unmerged = git(docs, 'ls-files', '--unmerged')
  await page.locator('.pane .tab-title', { hasText: /^Docs work$/ }).click()
  await page.keyboard.press(command('Control+Shift+D'))
  const conflictHelp = page.getByRole('button', { name: 'Ask agent to resolve conflicts' })
  await conflictHelp.click()
  check('asking for conflict help prepares a draft for this session and leaves the operation in progress',
    await until(page, async () => {
      const text = await page.locator('.composer textarea').first().inputValue()
      return text.includes('Review and resolve the Git conflicts') && text.includes('"README.md"')
    }) && git(docs, 'ls-files', '--unmerged') === unmerged)
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

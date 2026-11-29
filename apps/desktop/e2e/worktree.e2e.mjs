// End-to-end check of sessions in a worktree of their own: started from the
// New session page with its Worktree switch, run in a git worktree on a branch
// of its own, and taken away with the branch when the session is removed.
//
//   pnpm build && node e2e/worktree.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, on a git repository made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository with a file git ignores that .worktreeinclude asks to copy.
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n')
writeFileSync(join(repo, '.gitignore'), '.env\n')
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
// A folder that is no repository.
const plain = join(userData, 'plain')
mkdirSync(plain)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_plain', vendor: 'shell', cwd: plain, title: 'Plain folder', createdAt: 1, lastActiveAt: 101 },
      { id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 2, lastActiveAt: 102 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_repo', tabs: ['s_plain', 's_repo'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { defaultVendor: 'shell' },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(250)) if (await fn()) return true
  return false
}
const branches = () => git(repo, 'branch', '--list', 'worktree-*', '--format=%(refname:short)').split('\n').filter(Boolean)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home') },
})
const page = await app.firstWindow()
// Questions the app asks, kept to check their words; answered yes unless `answer` says no.
const dialogs = []
let answer = () => true
page.on('dialog', (d) => {
  dialogs.push(d.message())
  void (answer(d.message()) ? d.accept() : d.dismiss())
})
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** Opens the New session page in the shown pane for a folder, as its project's ＋ does. */
const newSessionIn = async (title) => {
  // The project's ＋ shows when the pointer is on its heading.
  const head = page.locator('.sidebar .project', { has: page.locator('.session', { hasText: title }) }).locator('.project-head')
  await head.hover()
  await head.locator('.row-action', { hasText: '＋' }).click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
}
const worktreeChip = page.locator('.new-page .worktree-chip')
/** The × on a session's row in the sidebar, which shows when the pointer is on the row. */
const removeSessionRow = async (title) => {
  const row = page.locator('.sidebar li', { has: page.locator('.session', { hasText: title }) }).filter({ hasNot: page.locator('.session', { hasText: 'In the repository' }) })
  await row.hover()
  await row.locator('.s-remove').click()
}

try {
  await page.waitForSelector('.pane .xterm')

  // A folder that is no repository offers no worktree.
  await newSessionIn('Plain folder')
  await page.waitForTimeout(800)
  check('a folder outside git offers no worktree', await worktreeChip.isDisabled())
  await page.locator('.pane .mini[title="Close the New session page"]').click()

  // In the repository: switched on, the session starts in a worktree of its own.
  await newSessionIn('In the repository')
  check('a folder in a repository offers one, off at first', await until(page, async () => (await worktreeChip.isEnabled()) && (await worktreeChip.getAttribute('aria-pressed')) === 'false'))
  await worktreeChip.click()
  check('the switch turns on', (await worktreeChip.getAttribute('aria-pressed')) === 'true')
  await shot('worktree-1-new.png')
  await page.locator('.new-page .start').click()
  check('the session starts in a worktree', await until(page, async () => saved().sessions.some((s) => s.worktree)))
  const started = saved().sessions.find((s) => s.worktree)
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
  check('the repository’s own status stays clean', git(repo, 'status', '--porcelain') === '', git(repo, 'status', '--porcelain'))
  const header = await page.locator('.pane .p-folder').first().innerText()
  check('the pane names the repository and the branch', header.replace(/\s+/g, ' ').trim() === `app ${tree.branch}`, header)
  const group = await page.locator('.sidebar .project', { has: page.locator('.session', { hasText: 'In the repository' }) }).locator('.s-title').allInnerTexts()
  check('the sidebar lists it with its repository', group.length === 2, group.join(','))
  await page.locator('.pane .tab.on').click({ button: 'right' })
  await page.locator('.tab-menu .menu-item', { hasText: 'Copy branch name' }).click()
  check('the tab’s menu copies the branch name', (await app.evaluate(() => globalThis.oyakataTestClipboard)) === tree.branch)
  await shot('worktree-2-started.png')

  // Another session in its folder (the pane's ＋): removing the first keeps the worktree for it.
  await page.locator('.pane .tab-new').click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
  await page.locator('.new-page .start').click()
  check('the pane’s ＋ starts another session in the worktree', await until(page, async () => saved().sessions.some((s) => s.id !== started.id && s.cwd === tree.path && !s.draft)))
  const beside = saved().sessions.find((s) => s.id !== started.id && s.cwd === tree.path)
  dialogs.length = 0
  await removeSessionRow(started.title)
  check('removing the first says its worktree stays, as another session works in it', await until(page, async () => dialogs.some((m) => m.includes('another session works in it'))), dialogs.join(' | '))
  check('and the session goes', await until(page, async () => !saved().sessions.some((s) => s.id === started.id)))
  await page.waitForTimeout(1500)
  check('but the worktree and its branch stay, for the other', existsSync(join(tree.path, 'README.md')) && branches().includes(tree.branch))
  await removeSessionRow(beside.title)
  await until(page, async () => !saved().sessions.some((s) => s.id === beside.id))

  // With changes and a commit of its own: asked about each, before anything stops.
  await newSessionIn('In the repository')
  await worktreeChip.click()
  await page.locator('.new-page .start').click()
  await until(page, async () => saved().sessions.filter((s) => s.worktree).length === 1)
  const second = saved().sessions.find((s) => s.worktree)
  writeFileSync(join(second.worktree.path, 'work.txt'), 'done\n')
  git(second.worktree.path, 'add', 'work.txt')
  git(second.worktree.path, 'commit', '-q', '-m', 'work')
  writeFileSync(join(second.worktree.path, 'draft.txt'), 'not committed\n')
  const secondRow = page.locator('.sidebar .session', { hasText: second.title })
  dialogs.length = 0
  answer = (m) => !m.includes('not committed')
  await removeSessionRow(second.title)
  check('changes not committed are asked about, naming them', await until(page, async () => dialogs.some((m) => m.includes('not committed') && m.includes('draft.txt'))), dialogs.join(' | '))
  await page.waitForTimeout(1500)
  check('a no leaves the session as it was: listed, running, its worktree there', saved().sessions.some((s) => s.id === second.id) && existsSync(join(second.worktree.path, 'draft.txt')) && (await secondRow.innerText()).includes('Idle'), await secondRow.innerText())
  dialogs.length = 0
  answer = () => true
  await removeSessionRow(second.title)
  check('asked again, and about commits in no other branch', await until(page, async () => dialogs.some((m) => m.includes('not committed')) && dialogs.some((m) => m.includes('in no other branch'))), dialogs.join(' | '))
  check('agreed to, the worktree and the branch go', await until(page, async () => !existsSync(second.worktree.path) && !branches().includes(second.worktree.branch)))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === second.id)))

  // Only a file git ignores changed in it (its .env): asked about too, as it would be lost.
  await newSessionIn('In the repository')
  await worktreeChip.click()
  await page.locator('.new-page .start').click()
  await until(page, async () => saved().sessions.some((s) => s.worktree && s.id !== second.id))
  const third = saved().sessions.find((s) => s.worktree && s.id !== second.id)
  writeFileSync(join(third.worktree.path, '.env'), 'SECRET=2\n')
  dialogs.length = 0
  await removeSessionRow(third.title)
  check('removing it asks, naming its worktree and branch', await until(page, async () => dialogs.some((m) => m.includes(third.worktree.branch))), dialogs.join(' | '))
  check('a changed ignored file is asked about', await until(page, async () => dialogs.some((m) => m.includes('not committed') && m.includes('.env'))), dialogs.join(' | '))
  check('the worktree goes', await until(page, async () => !existsSync(third.worktree.path)))
  check('and its branch, with no question about commits', await until(page, async () => !branches().includes(third.worktree.branch)) && !dialogs.some((m) => m.includes('in no other branch')), branches().join(','))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === third.id)))

  // Switched on, then a folder outside git chosen: it is off, and the session starts there.
  await newSessionIn('In the repository')
  await worktreeChip.click()
  await page.locator('.new-page .pick-item[title]', { hasText: 'plain' }).click()
  check('a folder outside git switches it off', await until(page, async () => (await worktreeChip.isDisabled()) && (await worktreeChip.getAttribute('aria-pressed')) === 'false'))
  // Off, not only out of reach: back in the repository, it stays off.
  await page.locator('.new-page .pick-item[title]').filter({ has: page.locator('.pi-label', { hasText: /^app$/ }) }).click()
  check('and it stays off back in a repository', await until(page, async () => (await worktreeChip.isEnabled()) && (await worktreeChip.getAttribute('aria-pressed')) === 'false'))
  await page.locator('.new-page .pick-item[title]', { hasText: 'plain' }).click()
  await until(page, async () => worktreeChip.isDisabled())
  await page.locator('.new-page .start').click()
  check('the session starts in the folder outside git, with no worktree', await until(page, async () => saved().sessions.some((s) => s.cwd === plain && !s.draft && !s.worktree && s.id !== 's_plain')), JSON.stringify(saved().sessions.map((s) => [s.id, s.cwd === plain, s.draft, Boolean(s.worktree)])))
} finally {
  await app.close()
  // git keeps the worktrees' bookkeeping in the repository, which goes with the folder.
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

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
const dialogs = []
page.on('dialog', (d) => {
  dialogs.push(d.message())
  void d.accept()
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

  // Removed: its worktree and branch go too.
  await removeSessionRow(started.title)
  check('removing it asks, naming its worktree and branch', await until(page, async () => dialogs.some((m) => m.includes(tree.branch))), dialogs.join(' | '))
  check('the worktree goes', await until(page, async () => !existsSync(tree.path)))
  check('and its branch', await until(page, async () => !branches().includes(tree.branch)), branches().join(','))
  check('and the session', await until(page, async () => !saved().sessions.some((s) => s.id === started.id)))

  // With changes and a commit of its own: asked about each before they go.
  await newSessionIn('In the repository')
  await worktreeChip.click()
  await page.locator('.new-page .start').click()
  await until(page, async () => saved().sessions.some((s) => s.worktree))
  const second = saved().sessions.find((s) => s.worktree)
  writeFileSync(join(second.worktree.path, 'work.txt'), 'done\n')
  git(second.worktree.path, 'add', 'work.txt')
  git(second.worktree.path, 'commit', '-q', '-m', 'work')
  writeFileSync(join(second.worktree.path, 'draft.txt'), 'not committed\n')
  dialogs.length = 0
  await removeSessionRow(second.title)
  check('changes not committed are asked about', await until(page, async () => dialogs.some((m) => m.includes('not committed'))), dialogs.join(' | '))
  check('and commits in no other branch', await until(page, async () => dialogs.some((m) => m.includes('in no other branch'))), dialogs.join(' | '))
  check('agreed to, the worktree and the branch go', await until(page, async () => !existsSync(second.worktree.path) && !branches().includes(second.worktree.branch)))
} finally {
  await app.close()
  // git keeps the worktrees' bookkeeping in the repository, which goes with the folder.
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

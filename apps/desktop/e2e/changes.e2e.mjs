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
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository with its remote, and a worktree on a branch of its own: one file committed there,
// one changed and one new not committed yet.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
const repo = join(userData, 'app')
mkdirSync(repo)
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# app\n\nOne line.\n')
git(repo, 'add', 'README.md')
git(repo, 'commit', '-q', '-m', 'first')
const remote = join(userData, 'origin.git')
git(userData, 'init', '-q', '--bare', '-b', 'main', remote)
git(repo, 'remote', 'add', 'origin', remote)
git(repo, 'push', '-q', 'origin', 'main')
const tree = join(repo, '.claude', 'worktrees', 'feature')
git(repo, 'worktree', 'add', '-q', '-b', 'feature/changes', tree, 'main')
writeFileSync(join(tree, 'feature.ts'), 'export const a = 1\nexport const b = 2\nexport const c = 3\n')
git(tree, 'add', 'feature.ts')
git(tree, 'commit', '-q', '-m', 'feature')
writeFileSync(join(tree, 'README.md'), '# app\n\nOne line, changed.\n')
writeFileSync(join(tree, 'notes.md'), 'first note\nsecond note\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_tree', vendor: 'shell', cwd: tree, title: 'In the worktree', createdAt: 1, lastActiveAt: 2, existingWorktree: { root: repo, path: tree, branch: 'feature/changes' } },
      { id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 2, lastActiveAt: 1 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_tree', tabs: ['s_tree', 's_repo'] } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(250)) if (await fn()) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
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
  await page.waitForSelector('.pane .xterm')
  const chip = page.locator('.pane-head .changes-chip')
  check('a session on a branch of its own says what it changed, in its header', await chip.waitFor({ timeout: 15000 }).then(() => true, () => false))
  // feature.ts +3 (committed), README.md +1 −1 and notes.md +2 (not committed).
  check('in lines added and removed over both groups', (await chip.textContent()).replace(/\s+/g, ' ').trim() === '+6 −1', await chip.textContent())
  check('and how many files, for the pointer and a screen reader', (await chip.getAttribute('aria-label')) === '3 files changed: 6 lines added, 1 removed', await chip.getAttribute('aria-label'))

  await chip.click()
  const frame = page.locator('.changes-frame')
  check('the chip opens the changes at the pane’s right', await frame.waitFor({ timeout: 5000 }).then(() => true, () => false))
  const group = (name) => frame.locator('.changes-group', { has: page.locator('h3', { hasText: name }) })
  const uncommitted = group('Not committed')
  const committed = group('Committed on this branch')
  check('what is not committed yet, the new file too', (await uncommitted.locator('.changes-name').allTextContents()).sort().join(',') === 'README.md,notes.md', (await uncommitted.locator('.changes-name').allTextContents()).join(','))
  check('apart from what the branch has committed, since its base', (await committed.locator('.changes-name').allTextContents()).join(',') === 'feature.ts' && (await committed.locator('h3').textContent()).includes('origin/main'), await committed.locator('h3').textContent())
  check('each with its lines added and removed', (await uncommitted.locator('.changes-file', { hasText: 'README.md' }).locator('.changes-nums').textContent()).replace(/\s+/g, ' ').trim() === '+1 −1')

  await committed.locator('.changes-file-row', { hasText: 'feature.ts' }).click()
  const committedDiff = committed.locator('.changes-file.open .diff-box')
  check('a file opens its diff in place', await committedDiff.waitFor({ timeout: 5000 }).then(() => true, () => false))
  const added = await committedDiff.locator('.diff-line.add, .add').allTextContents()
  check('with the lines the branch added', added.join('|').includes('export const c = 3'), added.join('|'))
  await uncommitted.locator('.changes-file-row', { hasText: 'notes.md' }).click()
  const newDiff = uncommitted.locator('.changes-file.open', { hasText: 'notes.md' }).locator('.diff-box')
  check('a new file shows all its lines as added', await newDiff.waitFor({ timeout: 5000 }).then(async () => (await newDiff.textContent()).includes('second note'), () => false))
  await uncommitted.locator('.changes-file-row', { hasText: 'README.md' }).click()
  const readmeDiff = uncommitted.locator('.changes-file.open', { hasText: 'README.md' }).locator('.diff-box')
  check('a changed file shows what was taken out and put in', await readmeDiff.waitFor({ timeout: 5000 }).then(async () => /One line\.[\s\S]*One line, changed\./.test(await readmeDiff.textContent()), () => false))
  await shot('changes-1-frame.png')

  // Looked at again when the window comes back: a commit made meanwhile moves the file over.
  git(tree, 'add', 'notes.md')
  git(tree, 'commit', '-q', '-m', 'notes')
  appendFileSync(join(tree, 'feature.ts'), 'export const d = 4\n')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  check(
    'looked at again when the window comes back',
    await until(page, async () => (await committed.locator('.changes-name').allTextContents()).sort().join(',') === 'feature.ts,notes.md' && (await uncommitted.locator('.changes-name').allTextContents()).sort().join(',') === 'README.md,feature.ts'),
    (await committed.locator('.changes-name').allTextContents()).join(',') + ' / ' + (await uncommitted.locator('.changes-name').allTextContents()).join(','),
  )

  // Ctrl+Shift+D hides and shows them; so does the tab's menu.
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+Shift+D')
  check('Ctrl+Shift+D hides the changes', await frame.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
  await page.locator('.pane .tab', { hasText: 'In the worktree' }).click({ button: 'right' })
  await page.locator('.tab-menu .menu-item', { hasText: 'Show changes' }).click()
  check('the tab’s menu shows them again', await frame.waitFor({ timeout: 3000 }).then(() => true, () => false))

  // A session not on a branch of its own shows none.
  await page.locator('.pane .tab', { hasText: 'In the repository' }).click()
  await page.waitForTimeout(800)
  check('a session not in a worktree shows no chip and no changes', (await chip.count()) === 0 && (await frame.count()) === 0)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

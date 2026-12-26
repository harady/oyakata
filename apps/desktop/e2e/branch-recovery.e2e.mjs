// Switching would overwrite a file. Both ways out use an isolated checkout.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
const repo = join(userData, 'app')
mkdirSync(repo)
git(repo, 'init', '-q', '-b', 'main')
git(repo, 'config', 'user.name', 'Test')
git(repo, 'config', 'user.email', 'test@example.com')
const file = join(repo, 'search.ts')
writeFileSync(file, 'base\n')
writeFileSync(join(repo, '.gitignore'), '.env\n')
git(repo, 'add', 'search.ts', '.gitignore')
git(repo, 'commit', '-qm', 'Start')
git(repo, 'switch', '-qc', 'tracks-env')
writeFileSync(join(repo, '.env'), 'theirs\n')
git(repo, 'add', '-f', '.env')
git(repo, 'commit', '-qm', 'Track settings')
git(repo, 'switch', '-q', 'main')
git(repo, 'switch', '-qc', 'feature/search')
writeFileSync(file, 'before\n')
git(repo, 'commit', '-qam', 'Search')
const before = git(repo, 'rev-parse', 'HEAD')
writeFileSync(file, 'first edit\n')
git(repo, 'add', 'search.ts')
writeFileSync(file, 'first edit\nsecond edit\n')
writeFileSync(join(repo, 'test.ts'), 'new\n')
writeFileSync(join(repo, '.env'), 'fixture\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_repo', vendor: 'shell', cwd: repo, title: 'Search', createdAt: Date.now() }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_repo', tabs: ['s_repo'] } }],
  activeWorkbenchId: 'wb_main',
}))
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
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
const shot = async (name, region) => {
  const box = await region?.boundingBox()
  const area = box && { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) }
  await captureWindow(app, join(shotsDir, name), area)
}

try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  const frame = page.locator('.right-side')
  const branchName = frame.locator('.changes-branch button')
  const branchMenu = page.getByRole('menu', { name: 'Switch branch' })
  const search = branchMenu.getByRole('textbox')
  const pick = async (name) => {
    await branchName.click()
    await search.fill(name)
    await branchMenu.locator('.menu-item', { hasText: name }).first().waitFor()
    await search.press('Enter')
  }
  const blocked = frame.locator('.branch-blocked')
  const save = blocked.getByRole('button', { name: 'Commit work in progress and switch' })
  const submit = page.getByRole('button', { name: 'Commit and switch', exact: true })
  await pick('main')
  await save.waitFor()
  await shot('switch-blocked.png', frame)
  await save.click()
  const dialog = page.getByRole('dialog')
  const listed = await dialog.locator('li').allTextContents()
  check('every edit is included, new files labelled, ignored files omitted, and the staging change explained',
    listed.length === 2 && listed.includes('search.ts') && listed.some((row) => row.includes('test.ts') && row.includes('New')) &&
    (await dialog.innerText()).includes('Only some of these changes are staged'))
  await shot('switch-commit.png', dialog)
  writeFileSync(join(repo, 'later.ts'), 'later\n')
  await submit.click()
  await frame.getByText(/branch or its changes changed/).waitFor()
  check('a new file after review prevents staging', git(repo, 'show', ':search.ts') === 'first edit')
  rmSync(join(repo, 'later.ts'))
  const hook = join(repo, '.git', 'hooks', 'pre-commit')
  git(repo, 'config', 'core.hooksPath', dirname(hook))
  writeFileSync(hook, '#!/bin/sh\necho "Check refused" >&2\nexit 1\n')
  chmodSync(hook, 0o755)
  await pick('main')
  await save.click()
  await submit.click()
  await frame.getByText(/Check refused/).waitFor()
  check('a hook refusal leaves the original branch and files, and what was staged', git(repo, 'show', ':search.ts') === 'first edit' && git(repo, 'rev-parse', 'HEAD') === before &&
    git(repo, 'branch', '--show-current') === 'feature/search' && readFileSync(file, 'utf8').includes('second edit'))
  // One that hangs: the commit says how long it has run and can be stopped, with its hook.
  const goOn = join(userData, 'hook-go-on')
  const ended = join(userData, 'hook-ended')
  const slash = (path) => path.replace(/\\/g, '/')
  writeFileSync(hook, `#!/bin/sh\necho "Slow check"\nwhile [ ! -f "${slash(goOn)}" ]; do sleep 1; done\necho ended > "${slash(ended)}"\n`)
  await pick('main')
  await save.click()
  await submit.click()
  await dialog.getByText(/^Committing for \d+s/).waitFor()
  check('a slow hook says how long the commit has run, and what it wrote', (await dialog.getByRole('status').innerText()).includes('Slow check'))
  await dialog.getByRole('button', { name: 'Stop commit' }).click()
  await frame.getByText('The commit was stopped. Nothing was committed.').waitFor()
  writeFileSync(goOn, '')
  await page.waitForTimeout(3000)
  check('stopped, nothing is committed or switched, and its hook is gone', git(repo, 'rev-parse', 'HEAD') === before &&
    git(repo, 'branch', '--show-current') === 'feature/search' && !existsSync(ended))
  rmSync(hook)
  git(repo, 'add', '-A')
  await pick('main')
  await save.click()
  check('fully staged changes have no warning about partial staging', !await dialog.locator('strong').count())
  await submit.click()
  await frame.getByText(/Undo last commit/).waitFor()
  check('the local commit includes exactly the reviewed files and both edits', git(repo, 'branch', '--show-current') === 'main' &&
    git(repo, 'diff', '--name-only', before, 'feature/search') === 'search.ts\ntest.ts' &&
    git(repo, 'show', 'feature/search:search.ts').includes('second edit') && !git(repo, 'status', '--porcelain'))
  await pick('feature/search')
  await branchName.filter({ hasText: 'feature/search' }).waitFor()
  const work = git(repo, 'rev-parse', 'HEAD')
  await frame.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
  await dialog.getByRole('button', { name: 'Undo last commit' }).click()
  await dialog.getByText('The last commit was undone. Its changes are staged.').waitFor()
  check('returning and undoing restores the original tip, the full edits in the index and the message',
    git(repo, 'branch', '--show-current') === 'feature/search' && git(repo, 'rev-parse', 'HEAD') === before &&
    !git(repo, 'diff', '--cached', '--name-only', work, '--') && !git(repo, 'diff', '--name-only') &&
    await dialog.getByRole('textbox', { name: 'Commit message' }).inputValue() === 'WIP: feature/search')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  git(repo, 'commit', '-qm', 'Finish search')
  // A merge that still has conflicts, then one whose resolutions are staged.
  git(repo, 'switch', '-qc', 'other-edit', 'main')
  writeFileSync(file, 'from the other side\n')
  git(repo, 'commit', '-qam', 'Edit search')
  git(repo, 'switch', '-q', 'feature/search')
  try {
    git(repo, 'merge', '--no-edit', 'other-edit')
  } catch {
    if (!git(repo, 'ls-files', '-u')) throw new Error('The fixture needs a merge conflict')
  }
  const refused = frame.locator('.changes-publish-error pre')
  await pick('main')
  await refused.waitFor()
  await frame.getByText(/Resolve the conflicts and finish/).waitFor()
  check('conflicts never offer a work in progress commit', !await save.count() && !!git(repo, 'ls-files', '-u'))
  writeFileSync(file, 'resolved\n')
  git(repo, 'add', 'search.ts')
  await pick('main')
  await refused.waitFor()
  await frame.getByText('Finish the current Git operation before switching branches.', { exact: true }).waitFor()
  check('even a resolved merge cannot become a work in progress commit', !await save.count() &&
    !git(repo, 'ls-files', '-u') && !!git(repo, 'rev-parse', 'MERGE_HEAD'))
  git(repo, 'merge', '--abort')
  writeFileSync(file, 'another edit\n')
  await pick('main')
  await save.click()
  check('unstaged changes have no warning about partial staging', !await dialog.locator('strong').count())
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // One file staged and another not: the commit takes both.
  writeFileSync(join(repo, 'test.ts'), 'staged\n')
  git(repo, 'add', 'test.ts')
  await pick('main')
  await save.click()
  check('a staged file beside one that is not has the warning', await dialog.locator('strong').count() === 1)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  git(repo, 'restore', '--staged', '--worktree', 'test.ts')
  // A file ignored here and tracked there is in no commit: only the worktree is offered.
  await pick('tracks-env')
  await blocked.getByText('Could not switch to tracks-env.').waitFor()
  check('a file no commit takes offers the worktree, not the commit', !await save.count() &&
    await blocked.getByRole('button', { name: 'Open in a worktree' }).count() === 1 && (await blocked.locator('pre').textContent()).includes('.env'))
  await shot('switch-ignored.png', frame)
  await pick('main')
  await save.waitFor()
  await blocked.getByRole('button', { name: 'Open in a worktree' }).click()
  await dialog.getByRole('textbox').fill('other')
  await dialog.getByRole('button', { name: 'Open in a worktree' }).click()
  await dialog.waitFor({ state: 'detached' })
  const trees = git(repo, 'worktree', 'list', '--porcelain')
  check('a separate checkout preserves the original branch and file', trees.includes('branch refs/heads/main') &&
    git(repo, 'branch', '--show-current') === 'feature/search' && readFileSync(file, 'utf8') === 'another edit\n')
  await page.locator('.pane .tab', { hasText: 'Search' }).first().click()
  await pick('main')
  check('a branch held elsewhere opens without another checkout',
    await until(page, async () => !!await page.locator('.pane .tab.on:not(:has-text("Search"))').count()) &&
    git(repo, 'worktree', 'list', '--porcelain') === trees)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

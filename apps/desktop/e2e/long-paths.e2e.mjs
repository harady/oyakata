// End-to-end check of a repository with a path over 260 characters (a deep node_modules, a
// monorepo). The project opens, the changes list names the file, its diff and its text open, a
// worktree is made with the file in it, and the worktree can be taken away again.
//
//   pnpm build && node e2e/long-paths.e2e.mjs
//
// Runs hidden like the other checks. On Windows git stops at 260 characters unless told
// otherwise, so the checks would fail without the app turning long paths on for its own git.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const base = tempFolder()
const userData = join(base, 'data')
const repo = join(base, 'project')
const folder = Array.from({ length: 12 }, (_, i) => `part-${i}-xxxxxxxxxxxxxxxxxxxx`).join('/')
const FILE = `${folder}/deep.txt`
mkdirSync(userData, { recursive: true })
mkdirSync(join(repo, folder), { recursive: true })
// Written with longpaths on here, as the test's own setup; the app must do the same for itself.
const git = (...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, FILE), 'one\n')
writeFileSync(join(repo, 'short.txt'), 'short\n')
git('add', '.')
git('commit', '-q', '-m', 'first')
writeFileSync(join(repo, FILE), 'two\n')

const RECENT = Date.now() - 3_600_000
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell here', createdAt: 1, lastActiveAt: RECENT }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shell', tabs: ['s_shell'] } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await test()) return true
  return false
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(base, 'claude home'), CODEX_HOME: join(base, 'codex home') },
})
try {
  const page = await app.firstWindow({ timeout: 30_000 })
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  check('the path is over 260 characters', join(repo, FILE).length > 260, String(join(repo, FILE).length))

  await page.locator('.topbar .side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('the Changes tab names the file with the long path', await until(async () => (await side.innerText()).includes('deep.txt')), (await side.innerText()).slice(0, 300))

  const full = join(repo, FILE)
  const patch = await page.evaluate((p) => window.oyakata.fileEditorDiff(p), full).catch((err) => String(err))
  check('its diff shows the change', patch?.added === 1 && patch?.removed === 1, JSON.stringify(patch)?.slice(0, 200))
  const text = await page.evaluate((p) => window.oyakata.readTextFile(p), full).catch((err) => String(err))
  check('its text is read', text?.text === 'two\n', JSON.stringify(text)?.slice(0, 200))

  const made = await page.evaluate((f) => window.oyakata.createWorktree(f), repo).catch((err) => String(err))
  const path = typeof made === 'object' && made ? made.path : ''
  check('a worktree is made, with the file in it', !!path && existsSync(join(path, FILE)), JSON.stringify(made)?.slice(0, 300))
  if (path) {
    const branch = made.branch ?? ''
    const removed = await page.evaluate(([r, p, b]) => window.oyakata.removeWorktree(r, p, b, { discardChanges: true, dropBranch: true }), [repo, path, branch]).catch((err) => String(err))
    check('and it is taken away again', !existsSync(path), JSON.stringify(removed)?.slice(0, 300))
  }
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

// End-to-end check of the setup command a repository carries (oyakata.yaml, scripts.setup): shown
// before it first runs, and again when its text changes; the agent waits for the answer; allowed,
// it runs like a command typed in the settings; declined, the agent starts without it.
//
//   pnpm build && node e2e/repo-setup.e2e.mjs
//
// Runs hidden like worktree-setup.e2e.mjs, on a git repository made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'setup.mjs'), "import { writeFileSync } from 'node:fs'\nwriteFileSync('setup-done.txt', 'done')\n")
writeFileSync(join(repo, 'oyakata.yaml'), 'scripts:\n  setup: |\n    node setup.mjs\n')
git(repo, 'add', 'setup.mjs', 'oyakata.yaml')
git(repo, 'commit', '-q', '-m', 'first')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, "import { writeFileSync } from 'node:fs'\nif (process.argv[2] === 'auth') process.exit(0)\nwriteFileSync('agent-started.txt', 'started')\nprocess.stdout.write('stand-in ready\\r\\n> ')\nprocess.stdin.resume()\n")

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_repo' } }],
    activeWorkbenchId: 'wb',
    settings: { defaultVendor: 'claude', commands: { claude: `node '${standIn}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (fn, timeout = 45_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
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
const ask = page.locator('.pane .setup-ask')
const startInWorktree = async () => {
  const before = new Set(saved().sessions.map((s) => s.id))
  const head = page.locator('.sidebar .project', { has: page.locator('.session', { hasText: 'In the repository' }) }).locator('.project-head')
  await head.hover()
  await head.getByRole('button', { name: 'New session in' }).click()
  await page.locator('.new-page').waitFor({ timeout: 5000 })
  const chip = page.locator('.new-page .worktree-chip')
  await until(() => chip.isEnabled())
  await chip.click()
  const menu = page.locator('.options-menu[aria-label="Worktree"]')
  await menu.locator('.menu-item', { hasText: 'New worktree' }).click()
  if (await menu.isVisible()) await page.keyboard.press('Escape')
  await page.locator('.new-page .start').click()
  let made
  await until(() => (made = saved().sessions.find((s) => !before.has(s.id) && s.vendor === 'claude' && s.worktree)))
  return made
}
const ran = (session, name) => existsSync(join(session.cwd, name))
const settle = (ms = 1500) => new Promise((r) => setTimeout(r, ms))

try {
  await page.waitForSelector('.pane .xterm')

  // First time: the command is shown, and nothing runs until it is allowed.
  const first = await startInWorktree()
  check('the repository’s command is shown before it runs', await until(async () => (await ask.innerText()).includes('node setup.mjs'), 15_000))
  await settle()
  check('and nothing ran, the agent waiting', !ran(first, 'setup-done.txt') && !ran(first, 'agent-started.txt'))
  await shot('repo-setup-1-asking.png')
  await ask.getByRole('button', { name: 'Run it', exact: true }).click()
  check('allowed, the setup runs and then the agent starts', await until(() => ran(first, 'setup-done.txt') && ran(first, 'agent-started.txt')))
  check('the question goes', await until(async () => (await ask.count()) === 0, 5000))

  // Allowed before, and unchanged: no question.
  const second = await startInWorktree()
  check('an allowed command runs without asking', await until(() => ran(second, 'setup-done.txt') && ran(second, 'agent-started.txt')) && (await ask.count()) === 0)

  // Changed: asked again; declined, the agent starts without it.
  writeFileSync(join(repo, 'oyakata.yaml'), 'scripts:\n  setup: |\n    node setup.mjs --changed\n')
  const third = await startInWorktree()
  check('a changed command is shown again', await until(async () => (await ask.innerText()).includes('--changed'), 15_000))
  await ask.getByRole('button', { name: "Don’t run it" }).click()
  check('declined, the agent starts without the setup', (await until(() => ran(third, 'agent-started.txt'))) && !ran(third, 'setup-done.txt'))
  check('and the question goes', await until(async () => (await ask.count()) === 0, 5000))

  const strays = existsSync(join(appDir, 'setup-done.txt'))
  check('nothing ran outside the new worktrees', !strays)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

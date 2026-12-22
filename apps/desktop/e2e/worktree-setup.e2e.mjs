// End-to-end check of a project's setup command: run in each new worktree in a terminal beside
// the session, its agent waiting for it when the settings say so; when it fails, the terminal
// stays and the pane offers to run it again or to start the agent anyway.
//
//   pnpm build && node e2e/worktree-setup.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, on a git repository made for the test.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const startedAt = Date.now()
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// While this file is there, the setup fails.
const failing = join(userData, 'fail-setup')
const holdSetup = join(userData, 'hold-setup')
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
// The setup can be held while the UI is checked, then leaves a file in its worktree or fails.
writeFileSync(
  join(repo, 'setup.mjs'),
  `import { existsSync, writeFileSync } from 'node:fs'
console.log('setting up')
while (existsSync(${JSON.stringify(holdSetup)})) await new Promise((r) => setTimeout(r, 100))
if (existsSync(${JSON.stringify(failing)})) {
  console.log('the setup broke')
  process.exit(3)
}
writeFileSync('setup-done.txt', JSON.stringify({
  root: process.env.OYAKATA_ROOT_PATH,
  path: process.env.OYAKATA_WORKTREE_PATH,
  name: process.env.OYAKATA_WORKTREE_NAME,
}))
`,
)
git(repo, 'add', 'setup.mjs')
git(repo, 'commit', '-q', '-m', 'first')
// A stand-in for the agent: says in its folder that it started, and waits.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, "import { writeFileSync } from 'node:fs'\n// Asked about sign-in, it is no session: nothing written.\nif (process.argv[2] === 'auth') process.exit(0)\nwriteFileSync('agent-started.txt', 'started')\nprocess.stdout.write('stand-in ready\\r\\n> ')\nprocess.stdin.resume()\n")

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_repo' } }],
    activeWorkbenchId: 'wb',
    settings: {
      defaultVendor: 'claude',
      commands: { claude: `node '${standIn}'` },
      worktreeSetups: { any: { folder: repo, command: 'node setup.mjs', wait: true } },
    },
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
const bar = page.locator('.pane .sign-in-bar')
const setupShells = () => saved().sessions.filter((s) => s.title.startsWith('Setup:'))
/** Starts a Claude session in a new worktree of the repository, from the New session page. */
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
const setupEnvMatches = (session) => {
  if (!ran(session, 'setup-done.txt')) return false
  const found = JSON.parse(readFileSync(join(session.cwd, 'setup-done.txt'), 'utf8'))
  const { root, path } = session.worktree
  return found.root === root && found.path === path && found.name === basename(path)
}

try {
  await page.waitForSelector('.pane .xterm')

  // It succeeds: hold it until we have seen the agent waiting beside the running setup.
  writeFileSync(holdSetup, '')
  const first = await startInWorktree()
  check('the agent waits while the setup runs, and the pane says so', (await until(async () => (await bar.innerText()).includes('The agent starts once the setup command has finished.'), 10_000)) && !ran(first, 'agent-started.txt'))
  check('the setup runs in a terminal beside it', await until(async () => setupShells().length === 1 && (await page.locator('.pane .xterm-rows', { hasText: 'setting up' }).count()) === 1, 10_000))
  await shot('worktree-setup-1-running.png')
  rmSync(holdSetup)
  check('then the agent starts', await until(() => ran(first, 'agent-started.txt')))
  check('after the setup, in the new worktree', ran(first, 'setup-done.txt') && statSync(join(first.cwd, 'agent-started.txt')).mtimeMs >= statSync(join(first.cwd, 'setup-done.txt')).mtimeMs)
  check('the setup gets the main checkout, the new checkout and its name', setupEnvMatches(first))
  check('the setup’s terminal and its pane go', await until(async () => setupShells().length === 0 && (await page.locator('.pane').count()) === 1), `${setupShells().length} shells, ${await page.locator('.pane').count()} panes`)
  check('and the bar goes', (await bar.count()) === 0)

  // Archived while it waits, its agent stays away when the setup succeeds.
  writeFileSync(holdSetup, '')
  const put = await startInWorktree()
  await until(async () => setupShells().length === 1 && (await page.locator('.pane .xterm-rows', { hasText: 'setting up' }).count()) === 1, 10_000)
  await page.locator(`.sidebar .session[data-session-id="${put.id}"]`).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Archive' }).click()
  check('a session waiting for its setup can be archived', await until(() => saved().sessions.find((s) => s.id === put.id)?.archived === true, 5000))
  rmSync(holdSetup)
  await until(() => ran(put, 'setup-done.txt') && setupShells().length === 0)
  await new Promise((r) => setTimeout(r, 3000))
  check('and its agent does not start when the setup succeeds', ran(put, 'setup-done.txt') && !ran(put, 'agent-started.txt'))

  // It fails: the agent still waits, the terminal stays, and it can be run again.
  writeFileSync(failing, '')
  const second = await startInWorktree()
  check('a setup that fails is said, the agent still waiting', (await until(async () => (await bar.innerText()).includes('The setup command failed.'))) && !ran(second, 'agent-started.txt'))
  check('its terminal stays, with what it printed', (await until(async () => (await page.locator('.pane .xterm-rows', { hasText: 'the setup broke' }).count()) === 1, 10_000)) && setupShells().length === 1)
  await shot('worktree-setup-2-failed.png')
  rmSync(failing)
  await bar.getByRole('button', { name: 'Run it again' }).click()
  check('run again and succeeding, the agent starts', await until(() => ran(second, 'agent-started.txt') && ran(second, 'setup-done.txt')))
  check('setup retries keep the same worktree variables', setupEnvMatches(second))
  check('and the setup’s terminal goes', await until(() => setupShells().length === 0))

  // It fails, and the agent is started all the same.
  writeFileSync(failing, '')
  const third = await startInWorktree()
  await bar.getByRole('button', { name: 'Start the agent anyway' }).waitFor({ timeout: 45_000 })
  await until(async () => (await bar.innerText()).includes('The setup command failed.'))
  await bar.getByRole('button', { name: 'Start the agent anyway' }).click()
  check('the agent can be started anyway', await until(() => ran(third, 'agent-started.txt')) && !ran(third, 'setup-done.txt'))
  check('which closes the bar', await until(async () => (await bar.count()) === 0, 5000))

  // The settings show the project's command; changed there, it is kept, and so is not waiting.
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal')
  await modal.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  const field = modal.getByRole('textbox', { name: 'Setup command for app' })
  check('the settings list the project with its command', (await field.inputValue()) === 'node setup.mjs', await field.inputValue().catch(() => 'no field'))
  const wait = modal.locator('.setup-row', { has: page.getByRole('textbox', { name: 'Setup command for app' }) }).getByRole('checkbox')
  check('and that its agent waits', await wait.isChecked())
  await field.fill('node setup.mjs --quick')
  await field.press('Enter')
  await wait.uncheck()
  const kept = () => Object.values(saved().settings.worktreeSetups ?? {})
  check('a change is kept', await until(() => kept().length === 1 && kept()[0].command === 'node setup.mjs --quick' && kept()[0].wait === undefined, 5000), JSON.stringify(kept()))
  await shot('worktree-setup-3-settings.png')
  // The agent's command is run only as its sessions, in their folders: nothing it writes lands elsewhere.
  const strays = [...new Set([appDir, process.cwd()])].map((d) => join(d, 'agent-started.txt')).filter((f) => existsSync(f) && statSync(f).mtimeMs >= startedAt)
  check('the agent’s command ran nowhere but its sessions’ folders', strays.length === 0, strays.join(', '))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

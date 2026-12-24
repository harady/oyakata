// End-to-end check that a session waiting for its new worktree's setup still waits after the app was
// closed or restarted: its agent does not start in a worktree half set up. The command ran on: the
// agent starts as it ends. It was closed too: the pane says so, and offers to run it again. The
// person had not said yet whether to run the repository's: they are asked again.
//
//   pnpm build && node e2e/worktree-setup-kept.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, on a git repository made for the test.

import { _electron as electron, chromium } from 'playwright-core'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const settle = (ms = 3000) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 45_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await settle(200)) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()

/** A repository whose setup command waits while a file is there; `own`: the repository asks for it, not the settings. */
const makeData = (own = false) => {
  const data = tempFolder()
  const repo = join(data, 'app')
  const hold = join(data, 'hold-setup')
  mkdirSync(repo)
  writeFileSync(hold, '')
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'setup.mjs'), `import { existsSync, writeFileSync } from 'node:fs'
console.log('setting up')
while (existsSync(${JSON.stringify(hold)})) await new Promise((r) => setTimeout(r, 100))
writeFileSync('setup-done.txt', 'done')
`)
  if (own) writeFileSync(join(repo, 'oyakata.yaml'), 'scripts:\n  setup: node setup.mjs\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  const standIn = join(data, 'stand-in.mjs')
  writeFileSync(standIn, "import { writeFileSync } from 'node:fs'\nif (!process.argv.includes('--settings')) process.exit(0)\nwriteFileSync('agent-started.txt', 'started')\nprocess.stdout.write('stand-in ready\\r\\n> ')\nprocess.stdin.resume()\n")
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    sessions: [{ id: 's_repo', vendor: 'shell', cwd: repo, title: 'In the repository', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_repo' } }],
    activeWorkbenchId: 'wb',
    settings: {
      defaultVendor: 'claude',
      defaultSessionView: 'terminal',
      commands: { claude: `node '${standIn}'` },
      ...(own ? {} : { worktreeSetups: { any: { folder: repo, command: 'node setup.mjs', wait: true } } }),
    },
  }))
  return { data, letGo: () => rmSync(hold) }
}
const envOf = (data, keep) => ({ ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: keep, CLAUDE_CONFIG_DIR: join(data, 'claude-home') })
const saved = (data) => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8'))
const setupShells = (data) => saved(data).sessions.filter((s) => s.title.startsWith('Setup:'))
const ran = (session, name) => existsSync(join(session.cwd, name))
const barOf = (page) => page.locator('.pane .sign-in-bar')
const says = (page, words) => until(async () => (await barOf(page).allInnerTexts()).join().includes(words), 20_000)
const WAITS = 'The agent starts once the setup command has finished.'

/** Starts a Claude session in a new worktree of the repository, from the New session page. */
const startInWorktree = async (page, data) => {
  await page.waitForSelector('.pane .xterm', { timeout: 40_000 })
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
  await until(() => (made = saved(data).sessions.find((s) => s.vendor === 'claude' && s.worktree)))
  return made
}

// ---- The command runs on while the app restarts ------------------------------------------------
// Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 9900 + Math.floor(Math.random() * 400)
const launch = async (data) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], { env: envOf(data, '1'), stdio: 'ignore' })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
{
  const { data, letGo } = makeData()
  let host = 0
  let running = await launch(data)
  try {
    const session = await startInWorktree(running.page, data)
    check('the agent waits for the setup', await says(running.page, WAITS))
    await until(() => running.page.locator('.pane .xterm-rows', { hasText: 'setting up' }).isVisible())
    host = JSON.parse(readFileSync(join(data, 'session-host.json'), 'utf8')).pid
    await quit(running)
    running = null
    running = await launch(data)
    check('after a restart, it waits still', await says(running.page, WAITS), (await barOf(running.page).allInnerTexts()).join())
    await settle()
    check('and has not started', !ran(session, 'agent-started.txt') && !ran(session, 'setup-done.txt'))
    letGo()
    check('as the command ends, the agent starts', await until(() => ran(session, 'agent-started.txt')) && ran(session, 'setup-done.txt'))
    check('and the command’s terminal and the bar go', await until(async () => setupShells(data).length === 0 && (await barOf(running.page).count()) === 0), `${setupShells(data).length} shells`)
  } catch (err) {
    check('the restart was gone through', false, String(err))
  } finally {
    if (running) await quit(running).catch((err) => check('the app quits', false, String(err)))
    if (host && alive(host)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(host), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      else process.kill(host, 'SIGKILL')
    }
  }
}

const start = async (data) => {
  const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: envOf(data, '0') })
  return { app, page: await app.firstWindow() }
}

// ---- The command is closed with the app --------------------------------------------------------
{
  const { data, letGo } = makeData()
  let { app, page } = await start(data)
  let session
  try {
    session = await startInWorktree(page, data)
    check('the agent waits for the setup', await says(page, WAITS))
    await until(() => page.locator('.pane .xterm-rows', { hasText: 'setting up' }).isVisible())
  } finally {
    await closeApp(app)
  }
  ;({ app, page } = await start(data))
  try {
    check('after the app was closed, the pane says so', await says(page, 'Oyakata was closed while the setup command ran.'), (await barOf(page).allInnerTexts()).join())
    letGo()
    await settle()
    check('nothing starts by itself', !ran(session, 'agent-started.txt') && !ran(session, 'setup-done.txt'))
    await barOf(page).getByRole('button', { name: 'Run it again' }).click()
    check('run again, the agent starts after it', await until(() => ran(session, 'agent-started.txt')) && ran(session, 'setup-done.txt'))
    check('and the command’s terminal and the bar go', await until(async () => setupShells(data).length === 0 && (await barOf(page).count()) === 0), `${setupShells(data).length} shells`)
  } finally {
    await closeApp(app)
  }
}

// ---- The person had not answered yet -----------------------------------------------------------
{
  const { data } = makeData(true)
  let { app, page } = await start(data)
  const ask = () => page.getByRole('group', { name: 'Setup command from the repository' })
  let session
  try {
    session = await startInWorktree(page, data)
    check('the repository’s command is asked about', await until(async () => (await ask().innerText()).includes('node setup.mjs')))
  } finally {
    await closeApp(app)
  }
  ;({ app, page } = await start(data))
  try {
    check('after the app was closed, it is asked again', await until(async () => (await ask().innerText()).includes('node setup.mjs')))
    await settle()
    check('and nothing ran meanwhile', !ran(session, 'agent-started.txt') && setupShells(data).length === 0)
    await ask().getByRole('button', { name: 'Don’t run it' }).click()
    check('declined, the agent starts without it', await until(() => ran(session, 'agent-started.txt')) && !ran(session, 'setup-done.txt'))
  } finally {
    await closeApp(app)
  }
  ;({ app, page } = await start(data))
  try {
    await page.waitForSelector('.pane .xterm', { timeout: 40_000 })
    await settle()
    check('and is not asked about again', (await ask().count()) === 0)
  } finally {
    await closeApp(app)
  }
}

console.log(failed ? `${failed} failed` : 'worktree-setup-kept: ok')
process.exit(failed ? 1 : 0)

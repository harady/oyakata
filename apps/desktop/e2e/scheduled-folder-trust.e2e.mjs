// End-to-end check of a scheduled chat in a repository nobody trusted yet: the first run waits for
// the person to trust the folder, no more are started beside it meanwhile, and once the repository is
// trusted the next run starts without asking. A task whose runs get a worktree of their own makes none
// before that, and its run says why. The repository is reached through a link, and asked about again
// once the link leads to another. Drives a build of
// the app with Playwright, hidden like layout.e2e.mjs; the agent is a small stand-in, and the time is
// not waited for (see scheduled.e2e.mjs).
//
//   pnpm build && pnpm e2e scheduled-folder-trust

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { tomorrowAt } from './scheduledTime.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const repository = join(userData, 'link', 'project')
const lead = (to) => {
  if (existsSync(join(userData, 'link'))) (process.platform === 'win32' ? rmdirSync : unlinkSync)(join(userData, 'link'))
  mkdirSync(join(userData, to, 'project'), { recursive: true })
  symlinkSync(join(userData, to), join(userData, 'link'), 'junction')
}
lead('real')
const place = realpathSync.native(repository)
const git = (...args) => execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'First')

const prompts = join(userData, 'prompts.log')
const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args[0] === 'auth') process.exit(0)
if (args.length === 1 && args[0] === '--version') { console.log('2.1.355 (Claude Code)'); process.exit(0) }
const session_id = args[args.indexOf('--session-id') + 1]
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!JSON.parse(line).message) return
  appendFileSync(${JSON.stringify(prompts)}, JSON.stringify({ cwd: process.cwd() }) + '\\n')
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id }))
})
`)
const stateFile = join(userData, 'state.json')
const tasksFile = join(userData, 'scheduled-tasks.json')
const created = tomorrowAt(9, 30)
writeFileSync(tasksFile, JSON.stringify({
  tasks: [{ id: 'sched-1', name: 'Hourly look', enabled: true, schedule: { kind: 'hourly', minute: 0 }, vendor: 'claude', cwd: repository, prompt: 'Look around', createdAt: created },
    { id: 'sched-tree', name: 'In a worktree', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: repository, prompt: 'Look there', worktree: true, createdAt: created }],
  runs: {},
  checkedAt: { 'sched-1': created },
}))
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node "${agent}"` }, sessionViews: { claude: 'chat' } },
}))
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const runs = () => read(tasksFile).runs['sched-1'] ?? []
const statuses = () => runs().map((r) => r.status).join()
const sessions = () => read(stateFile).sessions
const given = () => (existsSync(prompts) ? readFileSync(prompts, 'utf8').trim().split('\n').filter(Boolean) : [])

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

// This check asks the question itself: the blanket answer other checks give is taken away.
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_FOLD_AFTER_MS: '2000' }
delete env.OYAKATA_TRUST_ALL_FOLDERS
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir], env })
const lookAt = (at) => app.evaluate((_e, at) => globalThis.oyakataLookAtScheduled(at), at)
try {
  let page = await app.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 40_000 })
  const rowsNow = () => page.locator('.sidebar .session', { hasText: 'Hourly look' })
  const rows = rowsNow()

  const trees = () => git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('sched-tree'))
  const inTree = () => read(tasksFile).runs['sched-tree'] ?? []
  check('a run in a worktree of its own makes none before the repository is trusted, and says why', await until(() => inTree()[0]?.status === 'failed') && inTree()[0].detail.includes(`${place}: This folder is not trusted yet.`) && trees() === 1 && sessions().length === 0,
    JSON.stringify(inTree()))

  await lookAt(tomorrowAt(10, 0, 20))
  check('due, the first run is listed', await until(async () => runs().length === 1 && (await rows.count()) === 1), JSON.stringify(runs()))
  await rows.first().click()
  const card = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('it asks about the folder before it starts', await until(() => card.isVisible()), await page.locator('.pane').first().innerText())
  await captureWindow(app, join(shotsDir, 'scheduled-folder-trust.png'))
  // Its session is in the state file a moment after it shows: the next run is made due only then,
  // so that the count of sessions below says what the second run did, not how soon the file was written.
  check('its session is saved', await until(() => sessions().length === 1), `${sessions().length} sessions`)

  await lookAt(tomorrowAt(11, 0, 20))
  check('due again while it waits, no other run is started beside it', await until(() => runs().length === 2) && statuses() === 'started,skipped-running' && sessions().length === 1,
    `${statuses()}; ${sessions().length} sessions`)

  // Closed to its icon for longer than its page is kept, then opened again (Linux may have no icon).
  if (await app.evaluate(() => !!globalThis.oyakataTestTray)) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await new Promise((r) => setTimeout(r, 6000))
    await app.evaluate(() => globalThis.oyakataTestTray.open())
    await until(() => app.windows().length === 1)
    page = app.windows()[0]
    await page.locator('.sidebar').waitFor({ timeout: 40_000 })
    await page.locator('.sidebar .session', { hasText: 'Hourly look' }).first().click()
  }
  const asked = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  check('it still asks once the window was closed a while', await until(() => asked.isVisible()))
  await asked.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted, it is given its prompt', await until(() => given().length >= 1), JSON.stringify(given()))
  const before = { runs: runs().length, given: given().length }
  // Its turn is over once its prompt is answered.
  await page.waitForTimeout(2000)
  await lookAt(tomorrowAt(12, 0, 20))
  check('the next run starts without asking', await until(() => runs().length === before.runs + 1 && given().length === before.given + 1),
    `${statuses()}; ${given().length} prompts given; trusted: ${JSON.stringify(read(stateFile).settings.trustedFolders)}`)
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('sched-tree'))
  check('and one in a worktree of its own gets it', await until(() => given().length === before.given + 2) && trees() === 2, JSON.stringify(inTree()))
  check('the repository is what was trusted, by both its names', read(stateFile).settings.trustedFolders?.join() === [repository, place].join(), JSON.stringify(read(stateFile).settings.trustedFolders))

  lead('other')
  git('init', '-q', '-b', 'main')
  const then = given().length
  await page.waitForTimeout(2000)
  await lookAt(tomorrowAt(13, 0, 20))
  await until(async () => (await rowsNow().count()) > 0 && runs().length === before.runs + 2)
  await rowsNow().first().click()
  check('once the link leads to another repository, it is asked about again', await until(() => asked.isVisible()) && given().length === then, `${statuses()}; ${given().length} prompts given`)
  await asked.getByRole('button', { name: 'Trust this folder' }).click()
  check('trusted there too, it is given its prompt', await until(() => given().length === then + 1), JSON.stringify(given()))
} finally {
  if (!(await closeApp(app, 'the schedule'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)

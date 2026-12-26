// End-to-end check that a session whose program does not end when it is stopped or removed is told
// of: a line says so and offers to stop it again, the Resource manager lists it also once the
// line was dismissed, and the app closed and opened again still tells of it. With a session host of
// an earlier version, which cannot be asked again, the line says what ends it, if anything does. Hidden like
// layout.e2e.mjs.
//
//   pnpm build && node e2e/not-stopped.e2e.mjs
//
// No real agent is started. The session host is this build's own, behind a few lines that have
// every end refused while a file is there, as the system may refuse it.

import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { alive, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const oldHost = join(here, 'hosts', readdirSync(join(here, 'hosts')).find((name) => name.endsWith('.cjs')))
const [, oldMark] = /FIRST_KEPT_HOSTS[^=]*= \[\s*'([0-9a-f]{16})'/.exec(readFileSync(join(appDir, 'src', 'shared', 'hostRenewal.ts'), 'utf8')) ?? []

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true
  return false
}

const agent = `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args.includes('--version') ? '2.1.334 (Claude Code)' : '{"loggedIn":true}')
  process.exit(0)
}
appendFileSync('runs.txt', process.pid + '\\n')
// Its input ending does not end it.
process.stdin.resume()
setInterval(() => {}, 1000)
`
/** A data folder with a chat for each title, and the host it is run by. */
const prepare = (label, titles, inner) => {
  const data = tempFolder(label)
  const refusing = join(data, 'refusing')
  const hostScript = join(data, 'refusing-host.cjs')
  writeFileSync(join(data, 'agent.mjs'), agent)
  writeFileSync(join(data, 'room.json'), JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
  writeFileSync(hostScript, `const programs = require('node:child_process')
const refused = () => require('node:fs').existsSync(${JSON.stringify(refusing)})
const { spawnSync } = programs
programs.spawnSync = (file, ...rest) => (refused() && /taskkill|powershell/i.test(file) ? { status: 1, signal: null, stdout: '', stderr: '' } : spawnSync(file, ...rest))
const kill = process.kill.bind(process)
process.kill = (pid, signal) => {
  if (signal !== 0 && refused()) throw Object.assign(new Error('refused'), { code: 'EPERM' })
  return kill(pid, signal)
}
const { kill: killChild } = programs.ChildProcess.prototype
programs.ChildProcess.prototype.kill = function (signal) { return refused() ? false : killChild.call(this, signal) }
require('node:module').syncBuiltinESMExports()
require(${JSON.stringify(inner)})
`)
  const sessions = titles.map((title, i) => {
    const cwd = join(data, title.toLowerCase())
    mkdirSync(cwd)
    return { id: `s_${title.toLowerCase()}`, vendor: 'claude', cwd, title, createdAt: i + 1, view: 'chat', chatOnly: true, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' }
  })
  const panes = sessions.map(({ id }) => ({ kind: 'pane', id: `p_${id}`, sessionId: id }))
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    activeWorkbenchId: 'wb_main',
    workbenches: [{ id: 'wb_main', name: 'Main', layout: sessions.length === 1 ? panes[0] : { kind: 'split', id: 'sp_1', direction: 'row', sizes: panes.map(() => 1 / panes.length), children: panes } }],
    sessions,
    settings: { commands: { claude: `node '${join(data, 'agent.mjs')}'` } },
  }))
  return {
    data,
    hostScript,
    refuse: () => writeFileSync(refusing, ''),
    allow: () => rmSync(refusing, { force: true }),
    runs: (title) => {
      const file = join(data, title.toLowerCase(), 'runs.txt')
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(Number) : []
    },
  }
}

// As an installed app, it goes on with a host whose code is not quite its own: that of the few lines
// around this one's is not. Started here and driven over its debugging port: the driver that starts an app ends what the app
// started with it when it goes, the host among them.
let nextPort = 10_350 + Math.floor(Math.random() * 300)
const launch = async ({ data, hostScript }, keep, extra = {}) => {
  const port = nextPort++
  const env = { ...process.env }
  delete env.OYAKATA_HOST_FINGERPRINT
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: keep ? '1' : '0', OYAKATA_TEST_SYSTEM_ROOM: join(data, 'room.json'), OYAKATA_HOST_SCRIPT: hostScript, OYAKATA_HOST_AS_INSTALLED: '1', ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => !!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null))
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null, 40_000)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const bar = (page) => page.locator('.not-stopped')
const said = async (page) => (await bar(page).locator('span').allInnerTexts()).join()
const openResources = async (page) => {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
  return page.getByRole('dialog', { name: 'Resource manager' })
}
const all = []

const now = prepare('not-stopped-', ['Ends', 'Goes', 'Stays'], join(appDir, 'out', 'main', 'host.js'))
let app
try {
  app = await launch(now, true)
  let { page } = app
  check('three agents start', await until(() => ['Ends', 'Goes', 'Stays'].every((title) => now.runs(title).length === 1), 60_000))
  const [ends, goes, stays] = ['Ends', 'Goes', 'Stays'].map((title) => now.runs(title)[0])
  all.push(ends, goes, stays)
  check('with nothing to tell, there is no line', (await bar(page).count()) === 0)

  now.refuse()
  void page.evaluate(() => window.oyakata.stopProcess('s_ends')).catch(() => {})
  check('one that does not stop is told of', await until(async () => (await said(page)) === '"Ends" has not stopped yet. It may still be running.', 25_000), await said(page))
  check('and it does run', alive(ends))
  const again = bar(page).getByRole('button', { name: 'Stop again' })
  await again.click()
  check('asked again, it says that it is stopping', await bar(page).getByRole('button', { name: 'Stopping…' }).isDisabled())
  check('and offers it again when that did not end it', await until(() => again.isEnabled().catch(() => false)))

  await page.locator('.sidebar .session[data-session-id="s_goes"]').first().click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Remove…' }).click()
  check('one removed that runs on is told of too', await until(async () => (await said(page)).startsWith('2 sessions have not stopped yet'), 40_000), await said(page))
  await bar(page).getByRole('button', { name: 'Dismiss' }).click()
  check('the line can be dismissed', (await bar(page).count()) === 0)
  const dialog = await openResources(page)
  const rows = dialog.getByRole('list', { name: 'Sessions that have not stopped' }).getByRole('listitem')
  // The dialog opens before what it lists is there.
  check('the Resource manager lists both still', await until(async () => (await rows.count()) === 2 && (await rows.allInnerTexts()).join().includes('"Goes" has not stopped yet')), (await rows.allInnerTexts()).join())

  await quit(app)
  // Quit at the end, it takes its host with it.
  app = await launch(now, false)
  page = app.page
  check('the app opened again tells of them', await until(async () => (await said(page)).startsWith('2 sessions have not stopped yet'), 40_000), await said(page))
  check('they are the same programs', alive(ends) && alive(goes), `${ends} ${alive(ends)}, ${goes} ${alive(goes)}`)
  await bar(page).getByRole('button', { name: 'Resource manager' }).click()
  now.allow()
  await page.getByRole('button', { name: 'Stop Goes again' }).click()
  check('stopped again from the Resource manager, the removed one ends', await until(() => !alive(goes)))
  check('and is told of no more', await until(async () => (await rowsOf(page)) === 1), String(await rowsOf(page)))
  await page.getByRole('dialog', { name: 'Resource manager' }).getByRole('button', { name: 'Close' }).click()
  check('the line names the one left', await until(async () => (await said(page)).startsWith('"Ends" has not stopped yet')), await said(page))
  await bar(page).getByRole('button', { name: 'Stop again' }).click()
  check('stopped again from the line, that ends too', await until(() => !alive(ends)))
  check('and the line goes by itself', await until(async () => (await bar(page).count()) === 0), await said(page))
  check('the other session was left alone', alive(stays) && now.runs('Stays').length === 1)
} catch (error) {
  check('the check ran to its end', false, String(error?.stack ?? error))
} finally {
  now.allow()
  if (app) await quit(app).catch((error) => check('the app quits', false, String(error)))
  app = null
}

const before = prepare('not-stopped-before-', ['Ends'], oldHost)
try {
  app = await launch(before, false, { OYAKATA_HOST_FINGERPRINT: oldMark })
  const { page } = app
  check('an agent starts in a host of an earlier version', await until(() => before.runs('Ends').length === 1, 60_000))
  const ends = before.runs('Ends')[0]
  all.push(ends)
  before.refuse()
  void page.evaluate(() => window.oyakata.stopProcess('s_ends')).catch(() => {})
  // On Windows what a host runs ends with it; elsewhere one that would not end does not.
  const windows = process.platform === 'win32'
  const more = windows ? /Quit Oyakata completely to end it\.$/ : /Oyakata cannot end it\. Its process ID is \d+\.$/
  check('there the line says what ends it, or that Oyakata cannot', await until(async () => (await said(page)).startsWith('"Ends" has not stopped yet. It may still be running. ') && more.test(await said(page)), 25_000), await said(page))
  check('and offers nothing that would do nothing', (await bar(page).getByRole('button', { name: 'Stop again' }).count()) === 0)
  before.allow()
  await quit(app)
  app = null
  check(windows ? 'quitting ends it, as said' : 'quitting does not, as said', windows ? await until(() => !alive(ends)) : alive(ends))
} catch (error) {
  check('the check ran to its end', false, String(error?.stack ?? error))
} finally {
  before.allow()
  if (app) await quit(app).catch((error) => check('the app quits', false, String(error)))
}
// Those of this check alone, by the numbers they wrote themselves.
for (const pid of all) if (pid && alive(pid)) try { process.kill(pid) } catch { /* Ended already. */ }

console.log(failed ? `\n${failed} failed` : '\nAll passed')
process.exit(failed ? 1 : 0)

function rowsOf(page) {
  return page.getByRole('list', { name: 'Sessions that have not stopped' }).getByRole('listitem').count()
}

// End-to-end check that every tab runs from when the app opens, not only the ones in front: a tab
// behind another in a pane and a tab of a workbench not shown start at once (started anew where
// the session host runs nothing of them, as after the computer restarted), and, the app opened
// again on a session host left running, run on there: their statuses show at once, not "Not
// started", without their terminals being made, and a tab shown later is taken up as it ran.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/background-tabs.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The sessions are shells, so no agent's CLI is needed.

import { _electron as electron, chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs } from './testData.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const hostOf = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
/** The shells the session host runs (its children), by their process IDs. */
const shellsOf = (host) =>
  process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${host}" | Where-Object { $_.Name -ne 'conhost.exe' -and $_.Name -ne 'OpenConsole.exe' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' })
        .stdout.split(/\r?\n/)
        .filter(Boolean)
        .map(Number)
        .sort()
    : spawnSync('pgrep', ['-P', String(host)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number).sort()

// One workbench shown, its pane with two tabs (one in front, one behind); one workbench not shown.
const session = (id) => ({ id, vendor: 'shell', cwd: work, title: id, createdAt: 1 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_front'), session('s_behind'), session('s_other')],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_front', tabs: ['s_front', 's_behind'] } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_2', sessionId: 's_other' } },
    ],
    activeWorkbenchId: 'wb_main',
  }),
)
const statusOf = (page, title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title')

// An app that leaves its host running is started here and driven over its debugging port (the
// driver that starts an app ends what the app started with it, the host among them).
let nextPort = 9800 + Math.floor(Math.random() * 150)
const launchKeeping = async () => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
    return !!browser
  }, 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages()[0] ?? null), 20_000)
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  return { proc, browser, page }
}
const quitKeeping = async ({ proc, browser, page }) => {
  await page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  // The debugger socket can linger after Electron has exited. Reopen only after the process ends.
  void browser.close().catch(() => {})
  if (!(await until(() => !alive(proc.pid), 20_000))) {
    proc.kill()
    throw new Error('The app did not quit while leaving its host running')
  }
  await sleep(1000)
}

let host = 0
let shells = []
try {
  // Opened with nothing running: every tab's shell starts, the ones not shown too.
  {
    const run = await launchKeeping()
    check('the host is started', await until(() => (host = hostOf()) > 0, 20_000))
    check('a shell starts for every tab: the one in front, the one behind, the other workbench’s', await until(() => (shells = shellsOf(host)).length === 3, 30_000), String(shells.length))
    for (const title of ['s_behind', 's_other']) check(`${title} shows as started`, await until(async () => (await statusOf(run.page, title)) !== 'Not started', 10_000), String(await statusOf(run.page, title)))
    await quitKeeping(run)
  }
  const keptShells = shellsOf(host)
  check('the host runs on with the three shells after the app went', alive(host) && keptShells.join() === shells.join(), keptShells.join())

  // Opened again: the shells run on, none started again; those not shown show their status at once,
  // their terminals not made, and one shown later is taken up as it ran.
  {
    const run = await launchKeeping()
    check('the app finds the host it left', await until(() => hostOf() === host, 20_000), `${hostOf()} ${host}`)
    for (const title of ['s_behind', 's_other']) check(`${title} shows its status at once, not "Not started"`, await until(async () => !['Not started', null].includes(await statusOf(run.page, title)), 10_000), String(await statusOf(run.page, title)))
    await sleep(2000)
    const reopenedShells = shellsOf(host)
    check('no shell is started again', reopenedShells.join() === shells.join(), `${reopenedShells.join()} / ${shells.join()}`)
    check('only the tab in front has a terminal made', (await run.page.locator('.xterm').count()) === 1, String(await run.page.locator('.xterm').count()))
    await run.page.locator('.pane .tab', { hasText: 's_behind' }).first().click()
    await run.page.waitForTimeout(500)
    const shown = run.page.locator('.pane .xterm').first()
    await shown.click()
    await run.page.keyboard.type(process.platform === 'win32' ? 'Write-Output ("SELF=" + $PID + "=END")' : 'echo "SELF=$$=END"')
    await run.page.keyboard.press('Enter')
    const self = async () => Number(/SELF=(\d+)=END/.exec(await run.page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? ''))?.[1] ?? 0)
    check('the tab behind, shown, is the shell that ran on', await until(async () => shells.includes(await self()), 15_000), String(await self()))
    await quitKeeping(run)
  }
} finally {
  // Opened once more without keeping it: quitting ends the host and its shells.
  const last = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } }).catch(() => null)
  if (last) {
    await last.firstWindow({ timeout: 20_000 }).catch(() => {})
    await sleep(2000)
    await last.close().catch(() => {})
  }
  await until(() => !host || !alive(host), 15_000)
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

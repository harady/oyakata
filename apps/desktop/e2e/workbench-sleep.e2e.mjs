// End-to-end check of putting a workbench to sleep: from its row's menu, a workbench no window shows
// is put to sleep, its sessions stopped and its row saying so; it stays asleep when the app opens
// again, its sessions not started; opened, it wakes, and its sessions start again. Drives a build of
// the app with Playwright.
//
//   pnpm build && node e2e/workbench-sleep.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The sessions are shells, so no agent's CLI is needed.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
const hostOf = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
/** How many shells the session host runs (its children). */
const shells = () => {
  const host = hostOf()
  if (!host) return 0
  return process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${host}" | Where-Object { $_.Name -ne 'conhost.exe' -and $_.Name -ne 'OpenConsole.exe' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).filter(Boolean).length
    : spawnSync('pgrep', ['-P', String(host)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length
}
const waitForShellCount = async (expected, timeout) => {
  let count
  await until(() => {
    count = shells()
    return count === expected
  }, timeout)
  return count
}
const checkShellCount = async (name, expected, timeout) => {
  const count = await waitForShellCount(expected, timeout)
  check(name, count === expected, String(count))
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const session = (id) => ({ id, vendor: 'shell', cwd: work, title: id, createdAt: 1 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_main'), session('s_other_1'), session('s_other_2')],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_main' } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_2', sessionId: 's_other_1', tabs: ['s_other_1', 's_other_2'] } },
    ],
    activeWorkbenchId: 'wb_main',
  }),
)
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const row = (page, name) => page.locator('.workbench-list li', { has: page.locator('.wb-name', { hasText: name }) })

try {
  {
    const app = await launch()
    try {
      const page = await app.firstWindow({ timeout: 20_000 })
      await page.locator('.sidebar').waitFor({ timeout: 20_000 })
      await checkShellCount('every workbench’s sessions run at first', 3, 30_000)
      // The menu of the workbench shown offers no Sleep: shown, it would wake at once.
      await row(page, 'Main').locator('.workbench').click({ button: 'right' })
      check('the workbench shown offers no Sleep', (await page.locator('.workbench-menu .menu-item', { hasText: /^Sleep/ }).count()) === 0)
      await page.keyboard.press('Escape')
      await row(page, 'Other').locator('.workbench').click({ button: 'right' })
      await page.locator('.workbench-menu .menu-item', { hasText: /^Sleep/ }).click()
      check('a workbench put to sleep says so', await until(async () => (await row(page, 'Other').locator('.wb-asleep').count()) === 1), await row(page, 'Other').textContent())
      await checkShellCount('its sessions stop', 1, 15_000)
      check('it is kept asleep', await until(() => saved().workbenches.find((w) => w.id === 'wb_other')?.asleep === true))
      check('the workbench shown runs on', (await row(page, 'Main').locator('.wb-asleep').count()) === 0)
    } finally {
      await app.close()
    }
  }
  await until(() => !hostOf() || shells() === 0, 10_000)
  {
    const app = await launch()
    try {
      const page = await app.firstWindow({ timeout: 20_000 })
      await page.locator('.sidebar').waitFor({ timeout: 20_000 })
      check('opened again, it is still asleep', (await row(page, 'Other').locator('.wb-asleep').count()) === 1)
      await sleep(4000)
      let asleepCount = await waitForShellCount(1)
      if (asleepCount === 1) {
        await sleep(1500)
        asleepCount = shells()
      }
      check('and its sessions are not started', asleepCount === 1, String(asleepCount))
      await row(page, 'Other').locator('.workbench').click()
      check('opened, it wakes', await until(async () => (await row(page, 'Other').locator('.wb-asleep').count()) === 0))
      await checkShellCount('its sessions start again, the tab behind too', 3, 30_000)
      check('it is kept awake', await until(() => saved().workbenches.find((w) => w.id === 'wb_other')?.asleep === undefined))
    } finally {
      await app.close()
    }
  }
} finally {
  await sleep(1500)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

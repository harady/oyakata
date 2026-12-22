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
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
      // The menu of the workbench shown says why it can't sleep: shown, it would wake at once.
      await row(page, 'Main').locator('.workbench').click({ button: 'right' })
      const shownSleep = page.locator('.workbench-menu .menu-item', { hasText: /^Sleep/ })
      check('the workbench shown can’t be put to sleep, and says why', (await shownSleep.getAttribute('aria-disabled')) === 'true' && (await shownSleep.textContent()).includes('while a window shows it'))
      await shownSleep.click({ force: true })
      check('clicking it does nothing', (await row(page, 'Main').locator('.wb-asleep').count()) === 0 && (await page.locator('.workbench-menu').count()) === 1)
      await page.keyboard.press('Escape')
      await row(page, 'Other').locator('.workbench').click({ button: 'right' })
      await page.locator('.workbench-menu .menu-item', { hasText: /^Sleep/ }).click()
      const more = page.locator('.workbench-list .more-sessions button')
      check('a workbench put to sleep goes behind Show more', await until(async () => (await more.textContent().catch(() => '')) === 'Show more (1)') && (await row(page, 'Other').count()) === 0)
      await more.click()
      check('opened, it is listed, saying it sleeps', await until(async () => (await row(page, 'Other').locator('.wb-asleep').count()) === 1), await row(page, 'Other').textContent())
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
      // Show more stays as it was left.
      check('opened again, it is still asleep', await until(async () => (await row(page, 'Other').locator('.wb-asleep').count()) === 1))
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
      check('awake again, nothing is behind Show more', (await page.locator('.workbench-list .more-sessions').count()) === 0)

      // Folding behind Show more keeps the sessions running (Other is the one shown now, so Main is folded).
      await row(page, 'Main').locator('.workbench').click({ button: 'right' })
      await page.locator('.workbench-menu .menu-item', { hasText: /^Move to .Show more./ }).click()
      const folded = page.locator('.workbench-list .more-sessions button')
      check('a workbench moved behind Show more leaves the list', await until(async () => (await folded.count()) === 1) && (await row(page, 'Main').count()) === 0)
      check('and it is saved as one stamp, not asleep', await until(() => { const w = saved().workbenches.find((x) => x.id === 'wb_main'); return typeof w?.foldedAt === 'number' && w.asleep === undefined }))
      await sleep(1500)
      check('its sessions keep running', shells() === 3, String(shells()))
      if ((await folded.getAttribute('aria-expanded')) !== 'true') await folded.click()
      await row(page, 'Main').locator('.workbench').click({ button: 'right' })
      await page.locator('.workbench-menu .menu-item', { hasText: /^Return to the list/ }).click()
      check('returned, it is in the list again', await until(async () => (await row(page, 'Main').count()) === 1 && (await page.locator('.workbench-list .more-sessions').count()) === 0))
      check('and the stamp is gone', await until(() => saved().workbenches.find((x) => x.id === 'wb_main')?.foldedAt === undefined))

      // The order: as arranged until another is chosen, and one dragged by hand stays where it is put.
      const names = () => page.locator('.workbench-list .wb-name').allInnerTexts()
      const sortBy = async (label) => {
        await page.getByRole('button', { name: 'Sort workbenches' }).click()
        await page.getByRole('menuitemradio', { name: label }).click()
      }
      check('listed as arranged', (await names()).join() === 'Main,Other', (await names()).join())
      await row(page, 'Other').dragTo(row(page, 'Main'), { targetPosition: { x: 30, y: 3 } })
      check('dragged to the top, it stays there', await until(async () => (await names()).join() === 'Other,Main'), (await names()).join())
      check('and the order is kept', await until(() => saved().workbenches[0].id === 'wb_other'))
      await sortBy('By name')
      check('listed by name', await until(async () => (await names()).join() === 'Main,Other'), (await names()).join())
      check('the choice is kept', await until(() => saved().settings?.workbenchSort === 'name'))
      await sortBy('Recently used')
      check('listed by last use', await until(async () => (await names()).join() === 'Other,Main'), (await names()).join())
      await sortBy('Manual')
      check('by hand again, as arranged before', await until(async () => (await names()).join() === 'Other,Main') && (await until(() => saved().settings?.workbenchSort === undefined)))
    } finally {
      await app.close()
    }
  }
} finally {
  await sleep(1500)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

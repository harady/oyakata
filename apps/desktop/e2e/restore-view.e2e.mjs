// End-to-end check of what a workbench shows when it is shown again: the tab chosen in each pane
// and the pane in use come back as another workbench is chosen and back, and after the app is
// opened again. State saved before the pane in use was kept shows the first pane in use, as before.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/restore-view.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The sessions are shells, so no agent's CLI is needed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const saved = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  } catch {
    return null
  }
}
const savedWorkbench = (id) => saved()?.workbenches.find((w) => w.id === id)

// Saved before the pane in use was kept: two panes side by side in Main, the left one with two
// tabs (the first in front); two panes in Other.
const session = (id) => ({ id: `s_${id}`, vendor: 'shell', cwd: work, title: id, createdAt: 1 })
const pane = (id, sessionId, tabs) => ({ kind: 'pane', id, sessionId, ...(tabs ? { tabs } : {}) })
const row = (id, children) => ({ kind: 'split', id, direction: 'row', sizes: [0.5, 0.5], children })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: ['left-front', 'left-behind', 'right', 'other-one', 'other-two'].map(session),
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: row('sp_main', [pane('p_left', 's_left-front', ['s_left-front', 's_left-behind']), pane('p_right', 's_right')]) },
      { id: 'wb_other', name: 'Other', layout: row('sp_other', [pane('p_one', 's_other-one'), pane('p_two', 's_other-two')]) },
    ],
    activeWorkbenchId: 'wb_main',
  }),
)
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const workbenchRow = (page, name) => page.locator('.workbench-list li', { has: page.locator('.wb-name', { hasText: name }) })
const paneWith = (page, title) => page.locator('.pane', { has: page.locator('.tab-title', { hasText: title }) })
/** Whether the pane in use (outlined) is the one showing `title`, within a few seconds. */
const inUse = (page, title) => until(async () => (await page.locator('.pane.focused .tab-title', { hasText: title }).count()) === 1, 5_000)
const inUseNow = async (page) => (await page.locator('.pane.focused .tab-title').allTextContents()).join(' | ')
const show = async (page, name, title) => {
  await workbenchRow(page, name).locator('.workbench').click()
  await page.locator('.pane .tab-title', { hasText: title }).first().waitFor({ timeout: 10_000 })
}

try {
  {
    const app = await launch()
    try {
      const page = await app.firstWindow({ timeout: 20_000 })
      await page.locator('.sidebar').waitFor({ timeout: 20_000 })
      await page.locator('.pane .tab-title', { hasText: 'right' }).first().waitFor({ timeout: 20_000 })
      check('state saved before shows the first pane in use, as before', await inUse(page, 'left-front'), await inUseNow(page))

      await paneWith(page, 'left-front').locator('.tab', { hasText: 'left-behind' }).click()
      check('the tab behind is chosen', await until(async () => (await page.locator('.pane .tab.on', { hasText: 'left-behind' }).count()) === 1, 5_000))
      await paneWith(page, 'right').locator('.tab-title', { hasText: 'right' }).click()
      check('the right pane is in use once clicked', await inUse(page, 'right'), await inUseNow(page))

      await show(page, 'Other', 'other-two')
      check('another workbench shows its first pane in use, none noted', await inUse(page, 'other-one'), await inUseNow(page))
      await paneWith(page, 'other-two').locator('.tab-title', { hasText: 'other-two' }).click()
      check('its second pane is in use once clicked', await inUse(page, 'other-two'), await inUseNow(page))

      await show(page, 'Main', 'right')
      check('shown again, a workbench has the pane in use it had', await inUse(page, 'right'), await inUseNow(page))
      check('and the tab chosen in each pane', (await page.locator('.pane .tab.on', { hasText: 'left-behind' }).count()) === 1)
      check('the pane in use is kept for each workbench', await until(() => savedWorkbench('wb_main')?.focusedPaneId === 'p_right' && savedWorkbench('wb_other')?.focusedPaneId === 'p_two'),
        JSON.stringify(saved()?.workbenches.map((w) => [w.id, w.focusedPaneId])))
      check('as is the tab chosen in each pane', await until(() => savedWorkbench('wb_main')?.layout.children[0].sessionId === 's_left-behind'),
        JSON.stringify(savedWorkbench('wb_main')?.layout.children[0]))
    } finally {
      await app.close()
    }
  }
  {
    const app = await launch()
    try {
      const page = await app.firstWindow({ timeout: 20_000 })
      await page.locator('.sidebar').waitFor({ timeout: 20_000 })
      await page.locator('.pane .tab-title', { hasText: 'right' }).first().waitFor({ timeout: 20_000 })
      check('opened again, the pane in use comes back', await inUse(page, 'right'), await inUseNow(page))
      check('and the tab chosen in each pane', await until(async () => (await page.locator('.pane .tab.on', { hasText: 'left-behind' }).count()) === 1, 5_000))
      await show(page, 'Other', 'other-two')
      check('so does that of a workbench not shown, as it is shown', await inUse(page, 'other-two'), await inUseNow(page))
    } finally {
      await app.close()
    }
  }
} finally {
  await sleep(1500)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

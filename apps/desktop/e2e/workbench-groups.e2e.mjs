// End-to-end check of the headings that gather workbenches in the sidebar: a group is made from a
// workbench's menu, others join it by the menu or by dragging onto its heading, it folds (the workbench a
// window shows stays) with a count, is renamed and removed from its heading's menu, and is kept. Drives a
// build of the app with Playwright.
//
//   pnpm build && node e2e/workbench-groups.e2e.mjs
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
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const groupOf = (id) => saved().workbenches.find((w) => w.id === id)?.group

const names = ['Alpha', 'Beta', 'Gamma', 'Delta']
const session = (n) => ({ id: 's_' + n, vendor: 'shell', cwd: work, title: n, createdAt: 1 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: names.map(session),
    workbenches: names.map((n) => ({ id: 'wb_' + n, name: n, layout: { kind: 'pane', id: 'p_' + n, sessionId: 's_' + n } })),
    activeWorkbenchId: 'wb_Alpha',
  }),
)

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const list = page.locator('.workbench-list')
  const row = (name) => list.locator('li', { has: page.locator('.wb-name', { hasText: new RegExp(`^${name}$`) }) })
  const listed = () => list.locator('li .wb-name, li .wb-group-head .wb-name').allInnerTexts()
  const head = (name) => list.locator('.wb-group-head', { has: page.locator('.wb-name', { hasText: new RegExp(`^${name}$`) }) })
  const moveTo = async (workbench, item) => {
    await row(workbench).locator('.workbench').click({ button: 'right' })
    await page.locator('.workbench-menu .menu-item', { hasText: /^Move to group/ }).click()
    await page.locator('.submenu .menu-item', { hasText: item }).click()
  }

  check('with no group, nothing is added to the list', (await list.locator('.wb-group').count()) === 0 && (await listed()).join() === 'Alpha,Beta,Gamma,Delta', (await listed()).join())

  // Enter must not also click the button that gets focus back.
  await row('Beta').locator('.workbench').press('Shift+F10')
  await page.getByRole('menuitemradio', { name: /Rename/ }).press('Enter')
  await list.locator('.wb-edit').press('Enter')
  check('editing a different workbench leaves the current one open', await row('Alpha').locator('.workbench').getAttribute('aria-current') === 'true')

  // A new group from a workbench's menu.
  const field = list.locator('.wb-group input')
  const focused = (button) => button.evaluate((el) => el === document.activeElement)
  await moveTo('Beta', /^New group…/)
  await field.press('Escape')
  check('cancelling a new group returns focus to its workbench', await focused(row('Beta').locator('.workbench')))
  await moveTo('Beta', /^New group…/)
  check('a field for the new name opens', await until(async () => (await field.count()) === 1))
  await field.fill('Games')
  await field.press('Enter')
  check('the group has a heading with the workbench under it', await until(async () => (await listed()).join() === 'Alpha,Gamma,Delta,Games,Beta'), (await listed()).join())
  check('and it is saved', await until(() => groupOf('wb_Beta') === 'Games' && groupOf('wb_Alpha') === undefined))
  check('Enter focuses the new group', await focused(head('Games')))

  // Another joins by the menu.
  await moveTo('Gamma', /^Games$/)
  check('one that joins by the menu is listed under it', await until(async () => (await listed()).join() === 'Alpha,Delta,Games,Beta,Gamma'), (await listed()).join())

  // And one by dragging onto the heading.
  await row('Delta').dragTo(head('Games'))
  check('one dragged onto the heading joins it', await until(async () => (await listed()).join() === 'Alpha,Games,Beta,Gamma,Delta'), (await listed()).join())

  // Folded: the count, and no row (the workbench shown is in no group here).
  await head('Games').click()
  check('folded, its workbenches leave the list and the heading counts them', await until(async () => (await listed()).join() === 'Alpha,Games' && (await head('Games').locator('.wb-count').innerText()) === '3'), (await listed()).join())
  // The one a window shows stays while it is.
  await head('Games').click()
  await row('Gamma').locator('.workbench').click()
  await head('Games').click()
  check('the workbench shown stays under a folded heading', await until(async () => (await listed()).join() === 'Alpha,Games,Gamma'), (await listed()).join())
  await head('Games').click()

  // The heading's menu: rename, then remove.
  await head('Games').click({ button: 'right' })
  await page.locator('.workbench-menu .menu-item', { hasText: /^Rename…/ }).click()
  await field.fill('Play')
  await field.press('Enter')
  check('a group is renamed from its heading', await until(async () => groupOf('wb_Beta') === 'Play' && groupOf('wb_Delta') === 'Play'), String(groupOf('wb_Beta')))
  check('Enter returns focus to the renamed group', await focused(head('Play')))
  await head('Play').press('Shift+F10')
  await page.locator('.workbench-menu .menu-item', { hasText: /^Rename…/ }).press('Enter')
  await field.fill('Discard this name')
  await field.press('Escape')
  check('Escape returns focus to the unchanged group', await focused(head('Play')))
  await head('Play').click({ button: 'right' })
  await page.locator('.workbench-menu .menu-item', { hasText: /^Remove group/ }).click()
  check('removed, its workbenches stay in the list, in no group', await until(async () => (await list.locator('.wb-group').count()) === 0 && (await listed()).length === 4 && groupOf('wb_Beta') === undefined), (await listed()).join())
} finally {
  await app.close()
  await sleep(500)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

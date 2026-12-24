// End-to-end check of making a workbench in the shape of another: from its row's menu a new one is shown,
// its panes at the same sizes, with a New session page for each session, its agent and folder chosen; the
// one it is made from is left as it is. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/workbench-same-shape.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, with a stand-in for the agents.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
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

const userData = tempFolder()
const folder = (name) => {
  const path = join(userData, 'work', name)
  mkdirSync(path, { recursive: true })
  return path
}
const agent = join(userData, 'agent.mjs')
writeFileSync(agent, 'process.stdin.resume()\n')
const session = (id, vendor, name, title) => ({ id, vendor, cwd: folder(name), title, createdAt: 1 })
const sale = {
  id: 'wb_sale', name: 'Winter sale', color: 'violet', group: 'Shop',
  layout: {
    kind: 'split', id: 'n_1', direction: 'row', sizes: [0.4, 0.6],
    children: [
      { kind: 'pane', id: 'p_a', sessionId: 's_app' },
      { kind: 'split', id: 'n_2', direction: 'column', sizes: [0.6, 0.4], children: [{ kind: 'pane', id: 'p_b', sessionId: 's_api' }, { kind: 'pane', id: 'p_c', sessionId: 's_logs' }] },
    ],
  },
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_app', 'claude', 'shop-app', 'Coupon page'), session('s_api', 'codex', 'shop-api', 'Discount sums'), session('s_logs', 'shell', 'shop-logs', 'Logs')],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }, sale, { id: 'wb_later', name: 'Later', group: 'Shop', layout: { kind: 'pane', id: 'p_2', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${agent}"`, codex: `node "${agent}"` } },
}))
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
})
let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const row = (name) => page.locator('.workbench-list .workbench', { has: page.locator('.wb-name', { hasText: name }) })
  const item = page.locator('.workbench-menu .menu-item', { hasText: /^New one in the same shape/ })
  await row('Main').click({ button: 'right' })
  check('one with no session is not offered', (await page.locator('.workbench-menu').count()) === 1 && (await item.count()) === 0)
  await page.keyboard.press('Escape')
  await row('Winter sale').click({ button: 'right' })
  await item.click()
  check('a new workbench is shown', await until(async () => (await page.locator('.workbench-list li.on .wb-name').textContent().catch(() => '')) === 'Workbench 4'))
  check('right below the other, in its group', await until(() => JSON.stringify(saved().workbenches.map((w) => [w.name, w.group ?? ''])) === JSON.stringify([['Main', ''], ['Winter sale', 'Shop'], ['Workbench 4', 'Shop'], ['Later', 'Shop']])), JSON.stringify(saved().workbenches.map((w) => [w.name, w.group ?? ''])))
  const panes = page.locator('.pane')
  check('it has the panes of the other', await until(async () => (await panes.count()) === 3), String(await panes.count()))
  /** What each pane's New session page has chosen: its agent and its folder. */
  const chosen = () => panes.evaluateAll((all) => all.map((pane) => ['Agent', 'Folder'].map((name) => pane.querySelector(`[role="radiogroup"][aria-label="${name}"] [aria-checked="true"]`)?.textContent ?? '')))
  const wanted = [['Claude', 'shop-app'], ['Codex', 'shop-api'], ['Shell', 'shop-logs']]
  const right = (now) => now.length === 3 && wanted.every(([vendor, name], i) => now[i][0].includes(vendor) && now[i][1].includes(name))
  check('with a New session page for each session, its agent and folder chosen', await until(async () => right(await chosen())), JSON.stringify(await chosen()))
  const typedIn = () => page.evaluate(() => [...document.querySelectorAll('.pane')].map((pane) => [pane.classList.contains('focused'), pane.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA']))
  check('the keyboard is in the first pane, the one in use', await until(async () => JSON.stringify(await typedIn()) === JSON.stringify([[true, true], [false, false], [false, false]])), JSON.stringify(await typedIn()))
  const heldIn = (w) => JSON.stringify([w.name, w.layout.sizes, w.layout.children[0].sessionId, w.layout.children[1].sizes, w.layout.children[1].children.map((p) => p.sessionId)])
  const sizes = (w) => JSON.stringify([w?.layout.sizes, w?.layout.children?.[1]?.sizes])
  check('at the same sizes', await until(() => sizes(saved().workbenches.find((w) => w.name === 'Workbench 4')) === sizes(sale)), JSON.stringify(saved().workbenches))
  check('the one it is made from is as it was', heldIn(saved().workbenches.find((w) => w.id === 'wb_sale')) === heldIn(sale) && ['s_app', 's_api', 's_logs'].every((id) => saved().sessions.some((s) => s.id === id)), heldIn(saved().workbenches.find((w) => w.id === 'wb_sale')))
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shots, 'workbench-same-shape.png'), Buffer.from(png, 'base64'))

  // Started again with nothing typed: its pages are there, but for one closed; a New session page opened otherwise is not.
  await panes.nth(1).getByRole('button', { name: /^Close tab/ }).first().click()
  await until(() => saved().sessions.filter((s) => s.draft).length === 2)
  await row('Main').click()
  await page.locator('.pane .empty-new').first().click()
  await until(() => saved().sessions.filter((s) => s.draft).length === 3)
  await row('Workbench 4').click()
  await until(() => saved().workbenches.find((w) => w.id === saved().activeWorkbenchId)?.name === 'Workbench 4')
  await app.close()
  app = await launch()
  page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  const now = () => page.locator('.pane').evaluateAll((all) => all.map((pane) => ['Agent', 'Folder'].map((name) => pane.querySelector(`[role="radiogroup"][aria-label="${name}"] [aria-checked="true"]`)?.textContent ?? '')))
  const kept = (all) => all.length === 3 && all[0][0].includes('Claude') && all[0][1].includes('shop-app') && all[1].join('') === '' && all[2][0].includes('Shell') && all[2][1].includes('shop-logs')
  check('started again, its pages are there as chosen, without the one closed', await until(async () => kept(await now())), JSON.stringify(await now()))
  check('and a New session page opened otherwise is not', await until(() => saved().sessions.filter((s) => s.draft).length === 2 && !saved().workbenches.find((w) => w.id === 'wb_main').layout.sessionId), JSON.stringify(saved()))
} catch (error) {
  check('the check ran to its end', false, String(error?.stack ?? error))
} finally {
  await app.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

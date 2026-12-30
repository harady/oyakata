// End-to-end check of the panes of a workbench as tabs leave for windows of their own and come back:
// every pane is again where it was and as large, however they were split, in whatever order they come
// back, and after a restart. Where the panes were changed meanwhile, that is kept. Undo of a tab moved to
// another workbench does the same.
//
//   pnpm build && node e2e/tab-window-sizes.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(shell, "process.stdout.write('ready\\r\\n')\nprocess.stdin.resume()\n")

const pane = (title, ...more) => ({ kind: 'pane', id: `p_${title}`, sessionId: `s_${title}`, ...(more.length ? { tabs: [title, ...more].map((t) => `s_${t}`) } : {}) })
const split = (id, direction, sizes, ...children) => ({ kind: 'split', id, direction, sizes, children })
const third = 1 / 3
const workbenches = [
  { id: 'wb_even', name: 'Even', layout: split('n_even', 'row', [third, third, third], pane('Ann'), pane('Ben'), pane('Cid')) },
  { id: 'wb_deep', name: 'Deep', layout: split('n_deep', 'row', [0.5, 0.5], pane('Dan'), split('n_col', 'column', [0.5, 0.5], pane('Eve'), split('n_in', 'row', [0.5, 0.5], pane('Fay'), pane('Gus')))) },
  { id: 'wb_both', name: 'Both', layout: split('n_both', 'row', [0.6, 0.4], pane('Hal', 'Ida'), pane('Jon')) },
]
const titles = ['Ann', 'Ben', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Jon']
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: titles.map((title, i) => ({ id: `s_${title}`, vendor: 'shell', cwd: work, title, createdAt: i + 1 })),
  workbenches,
  activeWorkbenchId: 'wb_even',
  settings: { shell: `"${process.execPath}" "${shell}"` },
}))
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}
const launch = () => electron.launch({
  executablePath: electronPath, args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
let app = await launch()

/** Each pane on the page: its tabs, and its place and size in hundredths of the room for all of them. */
const panes = (page) => page.evaluate(() => {
  const all = [...document.querySelectorAll('.pane')].filter((p) => p.getClientRects().length).map((p) => ({ box: p.getBoundingClientRect(), tabs: [...p.querySelectorAll('.tab .tab-title')].map((t) => t.textContent).join('+') }))
  const left = Math.min(...all.map((p) => p.box.left)), top = Math.min(...all.map((p) => p.box.top))
  const width = Math.max(...all.map((p) => p.box.right)) - left, height = Math.max(...all.map((p) => p.box.bottom)) - top
  return all.map((p) => ({ tabs: p.tabs, at: [(p.box.left - left) / width, (p.box.top - top) / height, p.box.width / width, p.box.height / height].map((n) => Math.round(n * 100)) }))
})
/** Within a hundredth or two: the borders between panes take a few pixels. */
const alike = (a, b) => a.length === b.length && a.every((p, i) => p.tabs === b[i].tabs && p.at.every((n, k) => Math.abs(n - b[i].at[k]) <= 2))
const said = (all) => all.map((p) => `${p.tabs} ${p.at.join('/')}`).join(', ')
const tabsIn = (page) => page.locator('.pane .tab .tab-title').allInnerTexts()
const menuOf = async (page, title) => {
  await page.locator('.pane .tab', { hasText: title }).click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Tab', exact: true })
  await menu.waitFor()
  return menu
}
const moveOut = async (page, title) => {
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await (await menuOf(page, title)).getByText('Move to new window', { exact: true }).click()
  const made = await opened
  await made.waitForSelector('.pane .tab')
  await until(async () => !(await tabsIn(page)).includes(title))
  return made
}
const closeFrame = async (page) => { await (await app.browserWindow(page)).evaluate((win) => win.close()).catch(() => {}) }
const goTo = async (page, name) => {
  await page.locator('.workbench-list li', { hasText: name }).locator('.workbench').first().click()
  const first = { Even: 'Ann', Deep: 'Dan', Both: 'Jon' }[name]
  await until(async () => (await tabsIn(page)).includes(first))
}
/** Tabs leave in one order and come back in another, by closing their windows; then all is as before. */
const outAndBack = async (page, name, out, back) => {
  const before = await panes(page)
  const windows = {}
  for (const title of out) windows[title] = await moveOut(page, title)
  for (const title of back) {
    await closeFrame(windows[title])
    await until(async () => (await tabsIn(page)).includes(title))
  }
  check(name, await until(async () => alike(await panes(page), before), 4000), `before: ${said(before)}; after: ${said(await panes(page))}`)
}

try {
  let page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.pane .tab')
  await until(async () => (await panes(page)).length === 3)

  await outAndBack(page, 'the middle of three comes back to three as wide as each other', ['Ben'], ['Ben'])
  await outAndBack(page, 'and so does the first, and the last', ['Ann'], ['Ann'])
  await outAndBack(page, 'two of three come back in the order they left', ['Ben', 'Cid'], ['Ben', 'Cid'])
  await outAndBack(page, 'and in the other', ['Ann', 'Ben'], ['Ben', 'Ann'])

  // Moved to another workbench by the menu, and put back with Undo once a tab left there has been pinned.
  const even = await panes(page)
  await (await menuOf(page, 'Ben')).getByText('Move to workbench', { exact: true }).click()
  await page.getByRole('menuitem', { name: 'Both', exact: true }).or(page.getByRole('menuitemradio', { name: 'Both', exact: true })).first().click()
  await until(async () => (await panes(page)).length === 2)
  await (await menuOf(page, 'Ann')).getByText('Pin tab', { exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click()
  check('Undo of a tab moved to another workbench gives the three back', await until(async () => alike(await panes(page), even), 4000), said(await panes(page)))

  await goTo(page, 'Deep')
  await outAndBack(page, 'a pane above two others comes back above them', ['Eve'], ['Eve'])
  await outAndBack(page, 'with another of them away too', ['Eve', 'Gus'], ['Eve', 'Gus'])
  await outAndBack(page, 'in either order', ['Eve', 'Gus'], ['Gus', 'Eve'])

  await goTo(page, 'Both')
  await outAndBack(page, 'two tabs of one pane share it again, back in the order they left', ['Hal', 'Ida'], ['Hal', 'Ida'])
  await outAndBack(page, 'and in the other order', ['Hal', 'Ida'], ['Ida', 'Hal'])

  // Over a restart, with the middle one of three and one of the deep ones away.
  await goTo(page, 'Deep')
  const deep = await panes(page)
  await moveOut(page, 'Eve')
  await until(async () => saved().workbenches.length === 4)
  check('the app quits with that window open', await closeApp(app, 'tab window sizes'))
  app = await launch()
  await app.firstWindow()
  await until(async () => app.windows().length === 2, 20_000)
  const windowOf = async (title) => {
    for (const p of app.windows()) if ((await tabsIn(p).catch(() => [])).includes(title)) return p
    return null
  }
  await until(async () => (await windowOf('Eve')) !== null && (await windowOf('Dan')) !== null)
  page = await windowOf('Dan')
  page.on('pageerror', (e) => errors.push(e.message))
  await closeFrame(await windowOf('Eve'))
  check('after a restart it comes back above them all the same', await until(async () => alike(await panes(page), deep)), `before: ${said(deep)}; after: ${said(await panes(page))}`)

  // The panes left were changed meanwhile: that is kept, and the tab opens beside its neighbor.
  await goTo(page, 'Even')
  const away = await moveOut(page, 'Ben')
  await page.locator('.pane', { hasText: 'Cid' }).locator('button[aria-label="Pane options"]').click()
  await page.getByRole('menuitem', { name: 'Split down' }).click()
  await until(async () => (await panes(page)).length === 3 && JSON.stringify(saved().workbenches[0].layout).includes('"column"'))
  await closeFrame(away)
  await until(async () => (await tabsIn(page)).includes('Ben'))
  const changed = await panes(page)
  check('split meanwhile, the panes stay split, and it is beside its neighbor again', changed.length === 4 && changed[0].tabs === 'Ann' && changed[1].tabs === 'Ben' && changed[2].tabs === 'Cid', said(changed))
  check('nothing on the pages failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'tab window sizes end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

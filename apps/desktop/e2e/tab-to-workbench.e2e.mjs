// End-to-end check of a session's tab moved to another workbench from its menu: the window stays on the
// workbench it shows, the session runs on as it is, and Undo in the note puts the tab back in its place.
// Also a workbench that shows the session already, a new one, the last tab, one in another window, and a long list.
//
//   pnpm build && node e2e/tab-to-workbench.e2e.mjs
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
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)

// A shell that says which session it runs for, once each time it is started.
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(shell, `process.stdout.write('shell-ready ' + process.env.OYAKATA_SESSION_ID + '\\r\\n')\nprocess.stdin.resume()\n`)
const pane = (id, ...tabs) => ({ kind: 'pane', id, sessionId: tabs[0] ?? null, ...(tabs.length > 1 ? { tabs } : {}) })
const wb = (id, name, color, layout, more = {}) => ({ id, name, color, layout, ...more })
const sessions = ['One', 'Two', 'Three', 'Four', 'Five'].map((title, i) => ({ id: `s_${title.toLowerCase()}`, vendor: 'shell', cwd: work, title, createdAt: i + 1 }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions,
    workbenches: [
      wb('wb_main', 'Main', 'blue', { kind: 'split', id: 'sp_1', direction: 'row', sizes: [0.6, 0.4], children: [pane('p_1', 's_one', 's_two'), pane('p_2', 's_three')] }),
      wb('wb_bugs', 'Bugs', 'red', pane('p_3', 's_four')),
      wb('wb_docs', 'Docs', 'green', pane('p_4', 's_five')),
      wb('wb_nap', 'Nap', 'pink', pane('p_5'), { asleep: true }),
    ],
    activeWorkbenchId: 'wb_main',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const layoutOf = (id) => saved().workbenches.find((w) => w.id === id)?.layout
/** The tabs of each pane of a saved workbench, as `One,Two|Three`. */
const held = (id) => {
  const read = (n) => (n.kind === 'pane' ? [(n.tabs ?? (n.sessionId ? [n.sessionId] : [])).map((s) => s.slice(2)).join()] : n.children.flatMap(read))
  const layout = layoutOf(id)
  return layout ? read(layout).join('|') : 'gone'
}

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const shot = async (page, name) => {
  const w = await app.browserWindow(page)
  const png = await w.evaluate(async (win) => {
    win.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await win.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.pane .tab')
  const text = () => page.locator('.pane .xterm-rows').allInnerTexts().then((all) => all.join('\n'))
  const starts = async (id) => (await text()).split(`shell-ready ${id}`).length - 1
  const shown = async () => (await page.locator('.pane').evaluateAll((all) => all.map((p) => [...p.querySelectorAll('.tab .tab-title')].map((t) => t.textContent).join()))).join('|')
  const row = (name) => page.locator('.workbench-list li', { hasText: name }).locator('.workbench').first()
  const note = page.locator('.archive-undo')
  /** Opens the tab's menu and its list of workbenches. */
  const listFor = async (title) => {
    await page.locator('.pane .tab', { hasText: title }).click({ button: 'right' })
    await page.locator('.tab-menu').getByRole('menuitem', { name: 'Move to workbench', exact: true }).hover()
    const list = page.getByRole('menu', { name: 'Move to workbench', exact: true })
    await list.waitFor()
    return list
  }
  const pick = async (title, to) => (await listFor(title)).locator('.menu-item', { hasText: to }).click()

  await page.locator('.pane .tab', { hasText: 'Two' }).click()
  check('the session runs in its pane', await until(async () => (await starts('s_two')) === 1))
  await until(() => layoutOf('wb_main').children[0].sessionId === 's_two')
  const before = JSON.stringify(layoutOf('wb_main'))
  const bugsBefore = JSON.stringify(layoutOf('wb_bugs'))

  const list = await listFor('Two')
  check('the list has the workbenches in the order of the sidebar, not the one asleep, then a new one', (await list.locator('.mi-label').allInnerTexts()).join() === 'Main,Bugs,Docs,New workbench', (await list.locator('.mi-label').allInnerTexts()).join())
  check('the one shown is marked', (await list.locator('[aria-checked="true"]').innerText()).startsWith('Main'))
  check('each has its color', (await list.locator('.wb-dot').evaluateAll((all) => all.map((d) => d.dataset.color).join())) === 'blue,red,green')
  await shot(page, 'tab-to-workbench-1-menu.png')
  await list.locator('.menu-item', { hasText: 'Main' }).click()
  await page.waitForTimeout(400)
  check('choosing the one shown changes nothing', (await shown()) === 'One,Two|Three' && (await note.count()) === 0, await shown())

  await pick('Two', 'Bugs')
  check('the tab leaves, and the window stays where it is', await until(async () => (await shown()) === 'One|Three') && (await row('Main').getAttribute('aria-current')) !== null, await shown())
  check('the note says where it went', (await note.locator('[role="status"]').innerText()) === 'Moved "Two" to "Bugs"', await note.innerText().catch(() => 'no note'))
  await shot(page, 'tab-to-workbench-2-moved.png')
  await note.getByRole('button', { name: 'Undo' }).click()
  check('Undo puts it back in its pane, at its place and in front', await until(() => JSON.stringify(layoutOf('wb_main')) === before), JSON.stringify(layoutOf('wb_main')))
  check('and out of the other, which is as it was', JSON.stringify(layoutOf('wb_bugs')) === bugsBefore && (await note.count()) === 0)

  await pick('Two', 'Bugs')
  await until(() => held('wb_bugs') === 'four|two')
  await row('Bugs').click()
  check('there it is in a pane beside the largest, which still shows its own', await until(async () => (await shown()) === 'Four|Two'), await shown())
  check('it ran on, not started again', (await until(async () => (await starts('s_two')) === 1)) && (await starts('s_two')) === 1)
  await shot(page, 'tab-to-workbench-3-there.png')

  // Main shows it again: there it is held already.
  await page.waitForTimeout(300)
  await pick('Four', 'Main')
  await until(() => held('wb_main') === 'one|three|four' || held('wb_main').includes('four'))
  await row('Main').click()
  await until(async () => (await shown()).includes('Four'))
  await page.locator('.sessions .session-open, .sessions .session', { hasText: 'Two' }).first().click()
  await until(() => held('wb_main').includes('two'))
  const again = await listFor('Two')
  check('a workbench that has it already says so', (await again.locator('.menu-item', { hasText: 'Bugs' }).innerText()).includes('Already shows it'))
  await shot(page, 'tab-to-workbench-4-already.png')
  await again.locator('.menu-item', { hasText: 'Bugs' }).click()
  check('choosing it only takes the tab out of this one', await until(() => !held('wb_main').includes('two')) && held('wb_bugs') === 'two', `${held('wb_main')} / ${held('wb_bugs')}`)
  check('and the note says that', (await note.locator('[role="status"]').innerText()) === '"Bugs" already shows "Two". It is no longer here.')

  // The last tab, to a new workbench.
  await row('Docs').click()
  await until(async () => (await shown()) === 'Five')
  await pick('Five', 'New workbench')
  const made = () => saved().workbenches.find((w) => w.name === 'Workbench 5')
  check('a new workbench holds only the tab', await until(() => !!made() && held(made().id) === 'five'))
  check('the one it left stays, with an empty pane', await until(async () => held('wb_docs') === '' && (await page.locator('.pane').count()) === 1) && (await row('Docs').getAttribute('aria-current')) !== null)
  await shot(page, 'tab-to-workbench-5-new.png')
  await note.getByRole('button', { name: 'Undo' }).click()
  check('Undo puts it back, and the new workbench goes away', await until(() => held('wb_docs') === 'five' && !made()))

  // To one that another window shows.
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await page.evaluate(() => window.oyakata.openWindow('wb_bugs'))
  const other = await opened
  other.on('pageerror', (e) => errors.push(e.message))
  await other.waitForSelector('.pane .tab')
  await pick('Five', 'Bugs')
  check('one in another window shows the tab at once', await until(async () => (await other.locator('.pane .tab .tab-title').allInnerTexts()).join() === 'Two,Five'), (await other.locator('.pane .tab .tab-title').allInnerTexts()).join())
  check('where it runs on', await until(async () => (await other.locator('.pane .xterm-rows').allInnerTexts()).join('\n').split('shell-ready s_five').length === 2))

  // More workbenches than the window is high.
  await row('Main').click()
  for (let i = 0; i < 40; i++) await page.locator('button[aria-label="New workbench"]').click()
  await row('Main').click()
  await until(async () => (await shown()).includes('Three'))
  const long = await listFor('Three')
  await page.waitForTimeout(300)
  const box = await long.evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return { top, bottom, room: window.innerHeight, scrolls: e.scrollHeight > e.clientHeight, wide: e.scrollWidth > e.clientWidth } })
  check('a long list stays inside the window and scrolls', box.top >= 0 && box.bottom <= box.room && box.scrolls && !box.wide, JSON.stringify(box))
  await long.locator('.menu-item', { hasText: 'New workbench' }).scrollIntoViewIfNeeded()
  await shot(page, 'tab-to-workbench-6-long.png')
  check('nothing on the pages failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'tab to workbench end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

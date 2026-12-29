// End-to-end check of a session's tab dragged to another workbench: held over its row in the sidebar, the
// workbench opens, and the tab goes where it is dropped. Passing over a row, letting go before it opens,
// letting go where nothing takes it and Esc leave all as it was; so do rows that do not open. Also a tab
// dropped among those of another pane, its own closing: a note offers Undo then, and only then.
//
//   pnpm build && node e2e/tab-drag-to-workbench.e2e.mjs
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
      wb('wb_main', 'Main', 'blue', { kind: 'split', id: 'sp_1', direction: 'row', sizes: [0.6, 0.4], children: [pane('p_1', 's_two', 's_one'), pane('p_2', 's_three')] }),
      wb('wb_bugs', 'Bugs', 'red', pane('p_3', 's_four')),
      wb('wb_docs', 'Docs', 'green', pane('p_4', 's_five'), { group: 'Later' }),
      wb('wb_nap', 'Nap', 'pink', pane('p_5'), { asleep: true }),
      wb('wb_away', 'Away', 'teal', pane('p_6')),
      wb('wb_put', 'Put by', 'yellow', pane('p_7'), { foldedAt: 1 }),
    ],
    activeWorkbenchId: 'wb_main',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const layoutOf = (id) => saved().workbenches.find((w) => w.id === id)?.layout
/** A saved layout as text, sizes and all, whatever the order its parts were written in. */
const written = (id) => JSON.stringify(layoutOf(id), (_key, value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value))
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
  const shown = async () => (await page.locator('.pane').evaluateAll((all) => all.map((p) => [...p.querySelectorAll('.tab .tab-title')].map((t) => t.textContent).join()))).join('|')
  const text = () => page.locator('.pane .xterm-rows').allInnerTexts().then((all) => all.join('\n'))
  const row = (name) => page.locator('.workbench-list .workbench, .workbench-list .wb-group-head, .workbench-list .more-sessions > button', { hasText: name }).first()
  const current = () => page.locator('.workbench[aria-current="true"] .wb-name').innerText()
  const says = page.locator('.tab-hold-says')
  const lit = () => page.locator('.workbench-list li.tab-over .wb-name').allInnerTexts().then((all) => all.join())
  const note = page.locator('.archive-undo')
  const middle = async (locator, across = 0.5, down = 0.5) => {
    const b = await locator.boundingBox()
    return [b.x + b.width * across, b.y + b.height * down]
  }
  // As a hand does, it moves a little once there: a page is told of what is over a place only from the second time on.
  const goTo = async ([x, y]) => {
    await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.move(x + 1, y)
  }
  const over = async (name) => goTo(await middle(row(name)))
  /** Takes hold of a tab, a little way off its place. */
  const grab = async (title) => {
    const [x, y] = await middle(page.locator('.pane .tab', { hasText: title }), 0.3)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 8, y + 14, { steps: 4 })
    if (!(await until(still, 5000))) check(`the tab ${title} is taken hold of`, false)
  }
  // What the rows and the words beside the tab have said: they are there for a moment only.
  await page.evaluate(() => {
    window.heldOver = []
    new MutationObserver(() => {
      const says = document.querySelector('.tab-hold-says')
      const row = document.querySelector('.workbench-list li.tab-over .wb-name')
      if (says && row) window.heldOver.push(`${row.textContent}: ${says.textContent}`)
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  const still = async () => (await page.locator('.app.dragging').count()) === 1
  const before = await shown()
  const atRest = async () => (await shown()) === before && (await current()) === 'Main' && !(await still()) && (await says.count()) === 0 && (await note.count()) === 0
  check('the session runs in its pane', await until(async () => (await text()).includes('shell-ready s_two')))
  const main = written('wb_main')
  const used = JSON.stringify(saved().workbenches.map((w) => w.usedAt))

  // Not held long enough.
  await grab('Two')
  await over('Bugs')
  check('over a workbench its row lights up, and says what to do', await until(async () => (await page.evaluate(() => window.heldOver.at(-1))) === 'Bugs: Hold to open', 3000))
  await page.mouse.up()
  await until(async () => !(await still()))
  await grab('Two')
  await goTo(await middle(row('Bugs')))
  await over('Later')
  await page.waitForTimeout(700)
  check('passing over it does not open it, nor does a heading open', (await current()) === 'Main' && (await lit()) === '' && (await says.count()) === 0)
  await over('Bugs')
  await page.mouse.up()
  await page.waitForTimeout(700)
  check('let go before it opens, nothing has happened', await atRest(), `${await shown()} / ${await current()}`)

  // Rows that do not open.
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await page.evaluate(() => window.oyakata.openWindow('wb_away'))
  await opened
  await until(async () => (await page.locator('.wb-elsewhere').count()) === 1)
  await grab('Two')
  await over('Away')
  await page.waitForTimeout(700)
  check('one another window shows does not open', (await current()) === 'Main' && (await lit()) === '')
  await over('Show more')
  await page.waitForTimeout(700)
  check('nor does “Show more”', (await page.locator('.workbench-list li', { hasText: 'Nap' }).count()) === 0)
  await page.mouse.up()
  await row('Show more').click()
  await grab('Two')
  await over('Put by')
  await page.waitForTimeout(700)
  check('nor one behind it, whose row would move', (await current()) === 'Main' && (await lit()) === '')
  await over('Nap')
  await page.waitForTimeout(700)
  check('nor one asleep', (await current()) === 'Main' && (await lit()) === '' && saved().workbenches.find((w) => w.id === 'wb_nap').asleep === true)
  await page.mouse.up()

  // Opened, then thought better of.
  await grab('Two')
  await over('Bugs')
  check('held over it, it opens with the tab still in hand', await until(async () => (await current()) === 'Bugs' && (await shown()) === 'Four' && (await still())) && (await says.count()) === 0, `${await current()} / ${await shown()}`)
  await page.keyboard.press('Escape')
  check('Esc shows the one it came from again, as it was', await until(atRest), `${await current()} / ${await shown()} / ${await still()}`)
  await page.mouse.up()
  await grab('Two')
  await over('Bugs')
  await until(async () => (await current()) === 'Bugs')
  await goTo(await middle(page.locator('.side-new').first()))
  await page.mouse.up()
  check('so does letting go where nothing takes it', await until(atRest), `${await current()} / ${await shown()} / ${await still()}`)
  await grab('Two')
  await over('Bugs')
  await until(async () => (await current()) === 'Bugs')
  await over('Docs')
  check('from there another opens', await until(async () => (await current()) === 'Docs' && (await still())))
  await over('Main')
  check('and the first again', await until(async () => (await current()) === 'Main' && (await still())))
  await page.mouse.up()
  check('let go there, all is as it was', await until(atRest) && written('wb_main') === main && JSON.stringify(saved().workbenches.map((w) => w.usedAt)) === used, `${written('wb_main')} was ${main}; ${JSON.stringify(saved().workbenches.map((w) => w.usedAt))} was ${used}`)

  // Dropped at the side of a pane.
  await grab('Two')
  await over('Bugs')
  await until(async () => (await current()) === 'Bugs')
  await goTo(await middle(page.locator('.pane').first(), 0.9))
  check('there the places to drop it light up as they do for its own tabs', await until(async () => (await page.locator('.zone-right').count()) === 1))
  await shot(page, 'tab-drag-to-workbench-1.png')
  await page.mouse.up()
  check('dropped, it is there, and the window stays there', await until(async () => (await shown()) === 'Four|Two' && (await current()) === 'Bugs' && !(await still())), `${await shown()} / ${await current()}`)
  check('it ran on, not started again', await until(async () => (await text()).split('shell-ready s_two').length === 2))
  check('and has left the one it came from', await until(() => held('wb_main') === 'one|three' && held('wb_bugs') === 'four|two'), `${held('wb_main')} / ${held('wb_bugs')}`)
  check('the note says where it went', (await note.locator('[role="status"]').innerText()) === 'Moved "Two" to "Bugs"')
  await shot(page, 'tab-drag-to-workbench-2.png')
  await note.getByRole('button', { name: 'Undo' }).click()
  check('Undo puts it back where it was', await until(() => written('wb_main') === main && held('wb_bugs') === 'four'), `${held('wb_main')} / ${held('wb_bugs')}`)

  // Among the tabs, the last of the one it leaves.
  await grab('Four')
  await over('Docs')
  await until(async () => (await current()) === 'Docs')
  await goTo(await middle(page.locator('.pane .tab', { hasText: 'Five' }), 0.15))
  await page.mouse.up()
  check('dropped among the tabs, it is one of them, where it was dropped', await until(async () => (await shown()) === 'Four,Five'), await shown())
  check('the one its last tab has left stays, with an empty pane', await until(() => held('wb_bugs') === ''), held('wb_bugs'))

  // In its own workbench, dropped in the middle of another pane: its own, which it was alone in, closes.
  await row('Main').click()
  await until(async () => (await shown()) === before)
  await until(async () => (await note.count()) === 0)
  await grab('Three')
  await goTo(await middle(page.locator('.pane').first()))
  await until(async () => (await page.locator('.zone-center').count()) === 1)
  await page.mouse.up()
  check('added to another pane as its own closes, a note says so', await until(async () => (await shown()) === 'Two,One,Three' && (await note.locator('[role="status"]').innerText()) === 'Added as a tab'), `${await shown()} / ${await note.innerText({ timeout: 1000 }).catch(() => 'no note')}`)
  await shot(page, 'tab-drag-to-workbench-3-stacked.png')
  await note.getByRole('button', { name: 'Undo' }).click()
  check('Undo gives it its pane back, where it was and at its size', await until(() => written('wb_main') === main) && (await shown()) === before && (await note.count()) === 0, written('wb_main'))
  await grab('One')
  await goTo(await middle(page.locator('.pane').nth(1)))
  await until(async () => (await page.locator('.zone-center').count()) === 1)
  await page.mouse.up()
  check('added while its own pane stays, there is no note', await until(async () => (await shown()) === 'Two|Three,One') && (await page.waitForTimeout(400), (await note.count()) === 0), await shown())
  check('nothing on the pages failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'tab drag to workbench end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

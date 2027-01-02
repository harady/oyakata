// End-to-end check of the free layout, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// With OYAKATA_HIDDEN=1 the window is transparent on macOS and off screen elsewhere.
// It stays out of the taskbar and never takes focus. Input goes straight to the page
// without moving the real mouse. Screenshots go to .scratch/e2e/ at the repository root.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// State saved by the earlier fixed-grid version: three shells in a 2×2 grid, a fourth not shown.
const sessions = ['alpha', 'beta', 'gamma', 'delta'].map((name, i) => ({
  id: `s_${name}`,
  vendor: 'shell',
  cwd: repo,
  title: `Shell ${name}`,
  createdAt: i,
}))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 1,
    sessions,
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { cols: 2, rows: 2, panes: ['s_alpha', 's_beta', 's_gamma', null] } }],
    activeWorkbenchId: 'wb_main',
  }),
)

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
  })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).workbenches[0].layout
const panesOfSaved = (n = saved()) => (n.kind === 'pane' ? [n] : n.children.flatMap((c) => panesOfSaved(c)))
/** A compact picture of a layout: panes by session, splits as row(...) / col(...). */
const shape = (n) =>
  n.kind === 'pane'
    ? (n.sessionId ?? '_').replace('s_', '')
    : `${n.direction === 'row' ? 'row' : 'col'}(${n.children.map(shape).join(' ')})`
const stateText = () => readFileSync(join(userData, 'state.json'), 'utf8')
/** Wait for stable bounds and saved state for five looks in a row (5 s at most). */
const settle = async (page, selector = '.sidebar, .pane, .pane .tab') => {
  const look = async () =>
    (await page.evaluate((selector) =>
      [...document.querySelectorAll(selector)].map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [el.className, x, y, width, height].join()
      }).join('\n'), selector)) + stateText()
  let before = await look()
  let same = 0
  for (let i = 0; same < 5 && i < 125; i++) {
    await page.waitForTimeout(40)
    const now = await look()
    same = now === before ? same + 1 : 0
    before = now
  }
  return same === 5
}
/** The saved layout's shape once it matches `want`, or what it is after 5 s: the state file is written a moment after the screen changes, later on a busy computer. */
const savedShape = (want) => savedAs(shape, (got) => got === want)
const savedAs = async (read, right) => {
  let got = ''
  for (let i = 0; i < 100; i++) {
    try {
      got = read(saved())
    } catch {
      got = '(unreadable)'
    }
    if (right(got)) return got
    await new Promise((r) => setTimeout(r, 50))
  }
  return got
}

let app = await launch()
let page = await app.firstWindow()
// Captured by Electron itself after a repaint: CDP screenshots of an off-screen window can be stale.
const shot = async (name, region) => {
  const rect = await region?.boundingBox()
  const area = rect && { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }
  await captureWindow(app, join(shotsDir, name), area)
}

try {
  await page.waitForSelector('.pane')
  await settle(page)
  await shot('1-converted.png')
  check('an old 2×2 grid is converted', (await savedShape('col(row(alpha beta) row(gamma _))')) === 'col(row(alpha beta) row(gamma _))', shape(saved()))

  // Drag the border between alpha and beta 200 px to the right.
  const box = await page.locator('.split-row .divider-row').first().boundingBox()
  const before = await page.locator('.pane').nth(0).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await settle(page)
  const after = await page.locator('.pane').nth(0).boundingBox()
  const grew = after.width - before.width
  check('dragging a border moves it by the dragged distance', Math.abs(grew - 200) < 15, `${Math.round(grew)} px`)

  // Drag the sidebar's edge 100 px to the right, then far past its maximum.
  const sidebarWidth = async () => Math.round((await page.locator('.sidebar').boundingBox()).width)
  const sideBefore = await sidebarWidth()
  const edge = await page.locator('.sidebar-resizer').boundingBox()
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2 + 100, edge.y + 200, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  check('dragging the sidebar edge widens it', Math.abs((await sidebarWidth()) - sideBefore - 100) <= 2, `${sideBefore} -> ${await sidebarWidth()} px`)
  const edge2 = await page.locator('.sidebar-resizer').boundingBox()
  await page.mouse.move(edge2.x + 3, edge2.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge2.x + 900, edge2.y + 200, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  check('the sidebar stops at its maximum', (await sidebarWidth()) <= 520, `${await sidebarWidth()} px`)
  await page.locator('.sidebar-resizer').dblclick()
  await settle(page)
  check('double-clicking the edge restores the default width', (await sidebarWidth()) === 240, `${await sidebarWidth()} px`)
  const edge3 = await page.locator('.sidebar-resizer').boundingBox()
  await page.mouse.move(edge3.x + 3, edge3.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge3.x + 63, edge3.y + 200, { steps: 4 })
  await page.mouse.up()
  await settle(page)
  const sideSet = await sidebarWidth()

  const panesBefore = await page.locator('.pane.pane-new').count()
  await page.locator('.pane').nth(0).locator('button[aria-label="Pane options"]').click()
  await page.getByRole('menuitem', { name: 'Split down' }).click()
  // Only the new pane comes in (a short fade, of opacity and scale only); the others stay as they are.
  const newPanes = await page.evaluate(() => [...document.querySelectorAll('.pane.pane-new')].map((p) => getComputedStyle(p).animationName))
  check('only the pane just made comes in with a short fade', panesBefore === 0 && newPanes.length === 1 && newPanes[0] === 'pane-in', `${panesBefore} → ${JSON.stringify(newPanes)}`)
  await settle(page)
  check('Split down opens an empty pane below', (await savedShape('col(row(col(alpha _) beta) row(gamma _))')) === 'col(row(col(alpha _) beta) row(gamma _))', shape(saved()))
  await shot('2-split.png')

  // A pane above another is collapsed to its header row; its neighbor below takes the room.
  const top = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell alpha' }) })
  const below = page.locator('.split-column .split-column > .split-child').nth(1).locator('.pane')
  const height = async (pane) => Math.round((await pane.boundingBox()).height)
  const beside = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell beta' }) })
  check('a pane beside others has no collapse button', (await beside.getByRole('button', { name: 'Collapse' }).count()) === 0 && (await below.getByRole('button', { name: 'Collapse' }).count()) === 0)
  const [topWas, belowWas] = [await height(top), await height(below)]
  await top.getByRole('button', { name: 'Collapse' }).click()
  await settle(page)
  const [topNow, belowNow] = [await height(top), await height(below)]
  check('a collapsed pane is its header row and the one below takes the room', topNow < 45 && Math.abs(belowNow - (belowWas + topWas - topNow)) <= 2 && !(await top.locator('.pane-body').isVisible()), `${topWas}/${belowWas} -> ${topNow}/${belowNow}`)
  check('collapsing is saved', (await savedAs(() => JSON.stringify(panesOfSaved().filter((p) => p.collapsed).map((p) => p.sessionId)), (got) => got === '["s_alpha"]')) === '["s_alpha"]')
  await shot('2-collapsed.png')
  await top.locator('.tab', { hasText: 'Shell alpha' }).click()
  await settle(page)
  check('pressing its header opens it to the size it had', Math.abs((await height(top)) - topWas) <= 1 && (await top.locator('.pane-body').isVisible()), `${await height(top)} px`)
  await top.getByRole('button', { name: 'Collapse' }).click()
  await top.getByRole('button', { name: 'Expand' }).click()
  await settle(page)
  check('the same button opens it again', Math.abs((await height(top)) - topWas) <= 1, `${await height(top)} px`)

  // One pane fills the workbench; the others are only out of sight.
  const boxOf = async (locator) => JSON.stringify(await locator.boundingBox())
  const [topBox, root] = [await boxOf(top), await page.locator('.layout-root').boundingBox()]
  const [stored, all] = [JSON.stringify(saved()), await page.locator('.pane').count()]
  await top.getByRole('button', { name: 'Maximize' }).click()
  await settle(page)
  const full = await top.boundingBox()
  check('a maximized pane fills the workbench and the others are hidden', full.width >= root.width - 14 && full.height >= root.height - 14 &&
    (await page.locator('.pane:visible').count()) === 1 && (await page.locator('.pane').count()) === all, `${Math.round(full.width)}x${Math.round(full.height)}`)
  await shot('2-maximized.png')
  await top.getByRole('button', { name: 'Restore' }).click()
  await settle(page)
  check('the same button shows them all as they were', (await boxOf(top)) === topBox && (await page.locator('.pane:visible').count()) === all && JSON.stringify(saved()) === stored, await boxOf(top))
  await top.getByRole('button', { name: 'Maximize' }).click()
  await page.locator('.sidebar .session', { hasText: 'Shell beta' }).click()
  await settle(page)
  check('going to a session in another pane shows them all again', (await page.locator('.pane:visible').count()) === all && (await top.getByRole('button', { name: 'Maximize' }).count()) === 1)
  await top.locator('.tab', { hasText: 'Shell alpha' }).click()
  await settle(page)
  check('and coming back does not maximize it again', (await page.locator('.pane:visible').count()) === all)

  const gamma = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell gamma' }) })
  const gBox = await gamma.boundingBox()
  await page.locator('.session', { hasText: 'Shell delta' }).dragTo(gamma, {
    targetPosition: { x: gBox.width - 20, y: gBox.height / 2 },
  })
  await settle(page)
  check('a sidebar drop on a right edge opens a pane there', (await savedShape('col(row(col(alpha _) beta) row(gamma delta _))')) === 'col(row(col(alpha _) beta) row(gamma delta _))', shape(saved()))
  await shot('3-dropped-on-edge.png')

  /** Holds a drag over the middle of `to`, reads what the drop says there, and lets go. */
  const sayInMiddle = async (from, to) => {
    const a = await from.boundingBox()
    const b = await to.boundingBox()
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 })
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 })
    await settle(page)
    const says = await page.locator('.drop-zone-says').allInnerTexts()
    await shot(`4-says-${says.join('-').replace(/\W+/g, '-')}.png`)
    await page.mouse.up()
    await settle(page)
    return says.join('|')
  }
  // A tab dropped in the middle of another pane becomes a tab there; its old pane closes. Over the middle it says so.
  const alpha = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell alpha' }) })
  check('over the middle, a tab says it joins the tabs', (await sayInMiddle(page.locator('.tab', { hasText: 'Shell beta' }), alpha)) === 'Add as a tab')
  check('a tab drop in the middle adds a tab', (await savedShape('col(beta _ row(gamma delta _))')) === 'col(beta _ row(gamma delta _))', shape(saved()))
  const tabbed = page.locator('.pane', { has: page.locator('.tab', { hasText: 'Shell alpha' }) })
  const tabTitles = async () => tabbed.locator('.tab .tab-title').allInnerTexts()
  check('the pane shows a tab row with both', (await tabTitles()).join(',') === 'Shell alpha,Shell beta', (await tabTitles()).join(','))
  const savedTabs = () => JSON.stringify(panesOfSaved().find((p) => p.tabs)?.tabs)
  check('the tabs are saved', savedTabs() === '["s_alpha","s_beta"]', savedTabs())
  await shot('4-tabs.png')
  // The space after the tabs carries both of them. A drag from a tab itself still splits it off below.
  const grip = tabbed.locator('.pane-grip')
  const fromId = panesOfSaved().find((p) => p.sessionId === 's_beta').id
  const running = await tabbed.locator('.xterm').first().elementHandle()
  check('the header leaves room to drag the whole pane', (await grip.boundingBox()).width >= 20)
  await grip.dragTo(gamma)
  await settle(page)
  check('a header dropped in another pane swaps them', (await savedShape('col(gamma _ row(beta delta _))')) === 'col(gamma _ row(beta delta _))', shape(saved()))
  check('the active tab, its pane and the tab order travel together',
    panesOfSaved().find((p) => p.id === fromId)?.sessionId === 's_beta' && savedTabs() === '["s_alpha","s_beta"]' &&
    (await tabTitles()).join(',') === 'Shell alpha,Shell beta')
  check('moving the pane keeps its live terminal', await running.evaluate(el => el.closest('.pane')?.dataset.paneId) === fromId)
  await shot('4-pane-moved.png', tabbed.locator('.pane-head'))
  await grip.dragTo(gamma)
  await settle(page)
  check('the group can be moved back', (await savedShape('col(beta _ row(gamma delta _))')) === 'col(beta _ row(gamma delta _))', shape(saved()))
  // A pane with one tab moves by the same space, without the dots; over the middle it says what it does.
  const delta = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell delta' }) })
  const loneGrip = gamma.locator('.pane-grip')
  check('a pane with one tab has the space to drag it by, with a hand and no dots',
    (await loneGrip.count()) === 1 && (await loneGrip.boundingBox()).width >= 20 &&
    await loneGrip.evaluate((el) => getComputedStyle(el).cursor === 'grab' && getComputedStyle(el, '::after').content === 'none'))
  check('over the middle, a pane says it swaps', (await sayInMiddle(loneGrip, delta)) === 'Swap places')
  check('and a pane with one tab swaps places', (await savedShape('col(beta _ row(delta gamma _))')) === 'col(beta _ row(delta gamma _))', shape(saved()))
  check('dragging the header selects no text', await page.evaluate(() => getSelection().toString() === ''))
  await loneGrip.dragTo(delta)
  await settle(page)
  check('and back', (await savedShape('col(beta _ row(gamma delta _))')) === 'col(beta _ row(gamma delta _))', shape(saved()))
  // Tabs stay legible in each split and leave spare room after short names.
  const tabWidths = await page.locator('.pane .tab[data-vendor]').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)))
  check('short session tabs fit their titles within the tab width limits', tabWidths.length > 0 && tabWidths.every(w => w >= 88 && w < 220), tabWidths.join(','))
  await tabbed.locator('.tab', { hasText: 'Shell alpha' }).click()
  await settle(page)
  check('clicking a tab shows it', (await savedShape('col(alpha _ row(gamma delta _))')) === 'col(alpha _ row(gamma delta _))', shape(saved()))
  await page.keyboard.press('Control+Tab')
  await settle(page)
  check('Ctrl+Tab shows the other tab', (await savedShape('col(beta _ row(gamma delta _))')) === 'col(beta _ row(gamma delta _))', shape(saved()))
  await page.keyboard.press('Control+Shift+Tab')
  await settle(page)
  check('Ctrl+Shift+Tab shows the previous tab (with three tabs: e2e/keys)', (await savedShape('col(alpha _ row(gamma delta _))')) === 'col(alpha _ row(gamma delta _))', shape(saved()))

  for (let i = 0; i < 2; i++) {
    await page.locator('.pane-head.empty button[aria-label="Close pane"]').first().click()
    await settle(page)
  }
  check('closing the empty panes collapses their splits', (await savedShape('col(alpha row(gamma delta))')) === 'col(alpha row(gamma delta))', shape(saved()))

  // A tab dragged to the right edge of its own pane splits off into a new pane there.
  const tBox = await tabbed.boundingBox()
  await tabbed.locator('.tab', { hasText: 'Shell beta' }).dragTo(tabbed, { targetPosition: { x: tBox.width - 20, y: tBox.height / 2 } })
  await settle(page)
  check('a tab dragged to its own edge splits off', (await savedShape('col(row(alpha beta) row(gamma delta))')) === 'col(row(alpha beta) row(gamma delta))', shape(saved()))
  check('a pane with one session keeps one tab', (await page.locator('.tab-row').count()) === 4 && (await tabbed.locator('.tab').count()) === 1)
  await shot('5-final.png')

  check('every pane still has its terminal', (await page.locator('.pane .xterm').count()) === 4)
  check(
    'the window stayed invisible and never took focus',
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      const hidden = process.platform === 'darwin' ? w.getOpacity() === 0 : w.getBounds().x < -10000
      return hidden && BrowserWindow.getFocusedWindow() === null && !w.isFocusable()
    }),
  )

  // The window's size is saved for the next launch.
  // A test run always starts hidden at the default size. (Not taller than a low screen: a Mac keeps a window within it.)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 600))
  const placeSaved = () => JSON.parse(readFileSync(join(userData, 'window.json'), 'utf8')).windows?.[0] ?? {}
  for (let i = 0; i < 100 && !(existsSync(join(userData, 'window.json')) && placeSaved().width === 1000); i++) await page.waitForTimeout(50)
  const place = placeSaved()
  check('the window size is saved for the next launch', place.width === 1000 && place.height === 600, JSON.stringify(place))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900))

  const layoutBefore = shape(saved())
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  // Once all its terminals are back, what it saves on starting has been saved too.
  await page.waitForFunction(() => document.querySelectorAll('.pane .xterm').length === 4, null, { timeout: 15_000 }).catch(() => {})
  await settle(page)
  check('the layout comes back after a restart', shape(saved()) === layoutBefore && (await page.locator('.pane').count()) === 4, layoutBefore)
  check('the sidebar width comes back after a restart', (await sidebarWidth()) === sideSet, `${await sidebarWidth()} px`)

  // Closing a tab keeps the session: drop delta into alpha's pane, then close its tab.
  const alpha2 = page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell alpha' }) })
  await page.locator('.session', { hasText: 'Shell delta' }).dragTo(alpha2)
  await settle(page)
  check('a sidebar drop in the middle adds a tab', (await savedShape('col(row(delta beta) gamma)')) === 'col(row(delta beta) gamma)', shape(saved()))
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  check('closing a tab takes the session out of the pane', (await savedShape('col(row(alpha beta) gamma)')) === 'col(row(alpha beta) gamma)', shape(saved()))
  check('the session is still in the sidebar', (await page.locator('.session', { hasText: 'Shell delta' }).count()) === 1)

  // The panes made the same size, once: from a tab's right-click menu, and with Ctrl+Shift+B.
  const sizesOf = (n) => (n.kind === 'pane' ? [] : [n.sizes.map((s) => Math.round(s * 100) / 100), ...n.children.flatMap(sizesOf)])
  const uneven = JSON.stringify(sizesOf(saved()))
  await page.locator('.pane', { has: page.locator('.tab-title', { hasText: 'Shell alpha' }) }).locator('button[aria-label="Pane options"]').click()
  const evenItem = page.getByRole('menuitem', { name: 'Make the panes the same size' })
  check('the pane’s options offer to make the panes the same size', (await evenItem.count()) === 1)
  await evenItem.click()
  const even = '[[0.5,0.5],[0.5,0.5]]'
  const savedSizes = (right) => savedAs((layout) => JSON.stringify(sizesOf(layout)), right)
  check('it does (two rows half and half, the two panes in the first half and half)', uneven !== even && (await savedSizes((got) => got === even)) === even, `${uneven} → ${JSON.stringify(sizesOf(saved()))}`)
  await settle(page)
  const widths = await page.evaluate(() => [...document.querySelectorAll('.split-row > .split-child')].slice(0, 2).map((el) => Math.round(el.getBoundingClientRect().width)))
  check('and the panes show as wide as each other', Math.abs(widths[0] - widths[1]) <= 2, widths.join(' / '))
  // Uneven again by a drag; the key evens them out too.
  const border = await page.locator('.split-row .divider-row').first().boundingBox()
  await page.mouse.move(border.x + border.width / 2, border.y + border.height / 2)
  await page.mouse.down()
  await page.mouse.move(border.x + border.width / 2 - 150, border.y + border.height / 2, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  check('(dragged uneven again)', (await savedSizes((got) => got !== even)) !== even)
  await page.locator('.pane').first().click()
  await page.keyboard.press(command('Control+Shift+B'))
  check('Ctrl+Shift+B makes them the same size', (await savedSizes((got) => got === even)) === even, JSON.stringify(sizesOf(saved())))

  // A border dragged far past where it stops leaves the pane beyond it room, and follows the pointer back.
  const paneWidth = async (title) => Math.round((await page.locator('.pane', { has: page.locator('.tab-title', { hasText: title }) }).boundingBox()).width)
  const rowBorder = page.locator('.split-row .divider-row').first()
  const [alphaWas, betaWas] = [await paneWidth('Shell alpha'), await paneWidth('Shell beta')]
  const rb = await rowBorder.boundingBox()
  const [bx, by] = [rb.x + rb.width / 2, rb.y + rb.height / 2]
  const windowWidth = await page.evaluate(() => window.innerWidth)
  await page.mouse.move(bx, by)
  await page.mouse.down()
  await page.mouse.move(windowWidth - 2, by, { steps: 10 })
  await settle(page)
  const betaLeast = await paneWidth('Shell beta')
  await page.mouse.move(bx + 60, by, { steps: 10 })
  await page.mouse.up()
  await settle(page)
  check('a border dragged far past its stop leaves the pane beyond it room', betaLeast >= 110 && betaLeast < betaWas - 100, `${betaWas} -> ${betaLeast} px`)
  const alphaBack = await paneWidth('Shell alpha')
  check('and, dragged back, it is under the pointer again', Math.abs(alphaBack - alphaWas - 60) < 15, `${alphaWas} -> ${alphaBack} px`)
  // A double click on a border gives the panes along it the same size, and leaves the other splits as they are.
  const cb = await page.locator('.divider-column').first().boundingBox()
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2)
  await page.mouse.down()
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2 + 80, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  await rowBorder.dblclick()
  const rowEven = (got) => { const [column, row] = JSON.parse(got); return JSON.stringify(row) === '[0.5,0.5]' && JSON.stringify(column) !== '[0.5,0.5]' }
  check('a double click on a border makes the panes along it the same size, and only those', rowEven(await savedSizes(rowEven)), JSON.stringify(sizesOf(saved())))

  // A tab dragged to the outer edge of the whole layout makes a pane across all of it; elsewhere nothing changes.
  const dragToEdge = async (title, edge) => {
    const row = page.locator('.session', { hasText: title })
    const from = await row.boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 40, from.y + from.height / 2 + 10, { steps: 4 })
    const band = page.locator(`.edge-drop-${edge}`)
    await band.waitFor({ timeout: 5000 })
    const box = await band.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 })
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2 + 1)
    const shadowShown = await page.locator(`.edge-shadow-${edge}`).waitFor({ timeout: 3000 }).then(() => true, () => false)
    await page.mouse.up()
    await settle(page)
    return shadowShown
  }
  check('no edge bands without a drag', (await page.locator('.edge-drop').count()) === 0)
  const shadowed = await dragToEdge('Shell delta', 'right')
  check('over the right edge a shadow shows where the pane will be', shadowed)
  check('dropped there, it is a pane the whole height on the right', (await savedShape('row(col(row(alpha beta) gamma) delta)')) === 'row(col(row(alpha beta) gamma) delta)', shape(saved()))
  check('and the bands go when the drag ends', (await page.locator('.edge-drop').count()) === 0)
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  await dragToEdge('Shell delta', 'bottom')
  check('the bottom edge makes a pane the whole width', (await savedShape('col(row(alpha beta) gamma delta)')) === 'col(row(alpha beta) gamma delta)', shape(saved()))
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  check('closing it leaves the panes as they were', (await savedShape('col(row(alpha beta) gamma)')) === 'col(row(alpha beta) gamma)', shape(saved()))

  // A session dragged from the sidebar to a point found once the drag is on (the bands show only then).
  const dragSessionTo = async (title, where) => {
    const from = await page.locator('.session', { hasText: title }).boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 40, from.y + from.height / 2 + 10, { steps: 4 })
    await page.locator('.edge-drop-top').waitFor({ timeout: 5000 })
    const { x, y } = await where()
    await page.mouse.move(x, y, { steps: 8 })
    await page.mouse.move(x + 1, y)
    await page.mouse.up()
    await settle(page)
  }
  // The top panes' tab rows run along the layout's top, so its top band is above them, over the foot of the top bar.
  let topBand = null
  let tabRowsTop = 0
  let barFoot = 0
  await dragSessionTo('Shell delta', async () => {
    topBand = await page.locator('.edge-drop-top').boundingBox()
    tabRowsTop = await page.locator('.pane-head.tabbed').evaluateAll((heads) => Math.min(...heads.map((h) => h.getBoundingClientRect().top)))
    const bar = await page.locator('.topbar').boundingBox()
    barFoot = bar.y + bar.height
    await shot('layout-top-band.png')
    return { x: topBand.x + topBand.width / 2, y: topBand.y + topBand.height / 2 }
  })
  check(
    'the top band is above the tab rows, over the foot of the top bar',
    topBand.y + topBand.height <= tabRowsTop + 0.5 && topBand.y < barFoot,
    `band ${Math.round(topBand.y)}–${Math.round(topBand.y + topBand.height)}, tab rows from ${Math.round(tabRowsTop)}, top bar to ${Math.round(barFoot)}`,
  )
  check('dropped there, it is a pane the whole width on top', (await savedShape('col(delta row(alpha beta) gamma)')) === 'col(delta row(alpha beta) gamma)', shape(saved()))
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  // A tab row takes a tab into its pane even at its ends, where the outer bands run.
  const paneOf = (title) => page.locator('.pane', { has: page.locator('.tab-title', { hasText: title }) })
  await dragSessionTo('Shell delta', async () => {
    const head = await paneOf('Shell alpha').locator('.pane-head.tabbed').boundingBox()
    return { x: head.x + 6, y: head.y + 3 }
  })
  check(
    'a tab dropped at the top-left corner of a tab row goes into that pane',
    (await paneOf('Shell alpha').locator('.tab-title', { hasText: 'Shell delta' }).count()) === 1 && (await page.locator('.pane').count()) === 3,
    shape(saved()),
  )
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  await dragSessionTo('Shell delta', async () => {
    const head = await paneOf('Shell beta').locator('.pane-head.tabbed').boundingBox()
    return { x: head.x + head.width - 9, y: head.y + 3 }
  })
  check(
    'and at the top-right corner of one',
    (await paneOf('Shell beta').locator('.tab-title', { hasText: 'Shell delta' }).count()) === 1 && (await page.locator('.pane').count()) === 3,
    shape(saved()),
  )
  await page.getByRole('button', { name: 'Close tab Shell delta' }).click()
  await settle(page)
  check('the panes are as they were again', (await savedShape('col(row(alpha beta) gamma)')) === 'col(row(alpha beta) gamma)', shape(saved()))

  const plus =alpha2.getByRole('button', { name: 'New session in this pane', exact: true })
  await plus.click({ button: 'right' })
  const newTabMenu = page.getByRole('menu', { name: 'New tab options' })
  const newTabActions = await newTabMenu.getByRole('menuitem').allTextContents()
  const expectedNewTabActions = ['New session', 'Open terminal here', 'New browser tab', 'Open another computer…']
  if (process.platform === 'win32') expectedNewTabActions.push('Open terminal with…')
  check('the pane plus offers a session, terminal and browser tab', expectedNewTabActions.every((label) =>
    newTabActions.some((action) => action.includes(label))) && newTabActions.length === expectedNewTabActions.length)
  await shot('layout-new-tab-menu.png', newTabMenu)
  const newTabSearch = newTabMenu.getByRole('searchbox')
  const searchWords = await newTabSearch.evaluate((el) => {
    const style = getComputedStyle(el)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = `${style.fontSize} ${style.fontFamily}`
    return { words: el.placeholder, width: pen.measureText(el.placeholder).width, room: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) }
  })
  check('its search box says what it finds, in full', /^Search sessions, tabs, (files, )?URLs…$/.test(searchWords.words) && searchWords.width <= searchWords.room, JSON.stringify(searchWords))
  await newTabSearch.fill('Shell beta')
  await newTabMenu.getByRole('menuitem', { name: 'Find sessions and tabs' }).click()
  const tabSearch = page.getByRole('dialog', { name: 'Jump to a session' })
  const tabQuery = tabSearch.getByRole('textbox')
  check('the new-tab search passes its term to the existing jump palette', await tabQuery.inputValue() === 'Shell beta')
  await tabQuery.press('Enter')
  await page.locator('.pane.focused .tab-title', { hasText: 'Shell beta' }).waitFor()
  await plus.click({ button: 'right' })
  await newTabMenu.getByRole('menuitem', { name: 'New browser tab' }).click()
  const blank = alpha2.locator('.web-tab.on')
  await blank.waitFor()
  await page.keyboard.press(command('Control+Backquote'))
  const terminalTab = alpha2.locator('.tab.on', { hasText: 'Shell alpha' })
  check('the terminal shortcut selects the existing terminal from a browser tab', await terminalTab.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+Backquote'))
  check('pressing it again returns to the previous browser tab', await blank.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await alpha2.locator('.tab', { hasText: 'Shell alpha' }).click()
  const switchBrowser = async () => {
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'View', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Switch to the browser or back', exact: true }).click()
  }
  await switchBrowser()
  check('the View menu switches to the existing browser tab', await blank.isVisible() && (await alpha2.locator('.web-tab').count()) === 1)
  await switchBrowser()
  check('the same menu command returns to the original terminal', await terminalTab.isVisible())
  await alpha2.locator('.web-tab').click()
  await plus.focus()
  await plus.press('ArrowDown')
  await newTabMenu.getByRole('menuitem', { name: 'New browser tab' }).click()
  await alpha2.locator('.web-tab').nth(1).waitFor()
  check('the new-tab menu also opens with the keyboard', await alpha2.locator('.web-tab').count() === 2)
  // Opened at the window's bottom-right corner, a tab's menu moves back just enough to show whole.
  const win = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  await alpha2.locator('.tab', { hasText: 'Shell alpha' }).evaluate((tab, at) => tab.dispatchEvent(new MouseEvent('contextmenu',
    { bubbles: true, cancelable: true, button: 2, clientX: at.width - 2, clientY: at.height - 2 })), win)
  const cornerSelector = '.tab-menu[aria-label="Tab"]'
  const cornerMenu = page.locator(cornerSelector)
  await cornerMenu.waitFor()
  // The editor list can add a row after the menu opens. Let it grow and move back into view.
  if (await page.evaluate(async () => (await window.oyakata.editors()).length > 0)) {
    await cornerMenu.getByText('Open in', { exact: true }).waitFor()
  }
  check('the corner menu stops moving', await settle(page, cornerSelector))
  const cornerBox = await cornerMenu.boundingBox()
  check('a menu opened at the window corner shows whole, by the corner', !!cornerBox &&
    cornerBox.x + cornerBox.width <= win.width && cornerBox.y + cornerBox.height <= win.height &&
    cornerBox.x + cornerBox.width >= win.width - 8 && cornerBox.y + cornerBox.height >= win.height - 8,
    JSON.stringify({ cornerBox, win }))
  await page.keyboard.press('Escape')
  await cornerMenu.waitFor({ state: 'detached' })
  await alpha2.locator('.web-tab').first().click({ button: 'right' })
  const tabActions = page.getByRole('menu', { name: 'Tab actions' })
  await tabActions.getByRole('menuitem', { name: 'Close tabs to the right' }).click()
  await alpha2.locator('.web-tab').nth(1).waitFor({ state: 'detached' })
  check('closing to the right keeps the selected tab and the tabs to its left', await alpha2.locator('.web-tab').count() === 1 &&
    await alpha2.locator('.tab', { hasText: 'Shell alpha' }).count() === 1)
  const webTab = alpha2.locator('.web-tab')
  const shellTab = alpha2.getByRole('tab').filter({ hasText: 'Shell alpha' })
  await webTab.dragTo(shellTab, { targetPosition: { x: 2, y: 8 } })
  check('a browser tab can be dragged before a session tab', await alpha2.getByRole('tab').first().evaluate(el => el.classList.contains('web-tab')))
  await webTab.click({ button: 'right' })
  await tabActions.getByRole('menuitem', { name: 'Pin tab', exact: true }).click()
  check('the browser tab has its own pin', await webTab.getByRole('img', { name: 'Pinned' }).isVisible())
  await webTab.click({ button: 'right' })
  await tabActions.getByRole('menuitem', { name: 'Unpin tab', exact: true }).click()
  await shellTab.dragTo(webTab, { targetPosition: { x: 2, y: 8 } })
  await alpha2.locator('.web-tab').click({ button: 'right' })
  await tabActions.getByRole('menuitem', { name: 'Close tabs to the left' }).click()
  await page.locator('.pane .tab', { hasText: 'Shell alpha' }).waitFor({ state: 'detached' })
  check('closing to the left keeps the browser tab and leaves the session running', await page.locator('.web-tab').count() === 1 &&
    await page.locator('.session', { hasText: 'Shell alpha' }).count() === 1 &&
    await page.locator('.pane .tab', { hasText: 'Shell alpha' }).count() === 0)
  const workbenchList = page.getByRole('region', { name: 'Workbenches', exact: true })
  const workbenchToggle = workbenchList.locator('.section-toggle')
  if ((await workbenchToggle.getAttribute('aria-expanded')) === 'false') await workbenchToggle.click()
  await page.locator('.pane .tab', { hasText: 'Shell gamma' }).click()
  await switchBrowser()
  await page.locator('.pane.focused .web-tab.on').waitFor()
  await page.locator('.web-tab.on').focus()
  await page.keyboard.press(command('Control+Alt+0'))
  await workbenchList.locator('.workbench[aria-current="true"]', { hasText: 'Workbench 2' }).waitFor({ timeout: 5000 })
  await page.locator('.sidebar .session', { hasText: 'Shell delta' }).click()
  await switchBrowser()
  await page.locator('.pane.focused .web-tab.on').waitFor()
  await page.locator('.web-tab.on').focus()
  await page.keyboard.press(command('Control+Alt+1'))
  check('numbered workbench shortcuts create and switch between existing workbenches',
    await workbenchList.locator('.workbench[aria-current="true"]', { hasText: 'Main' }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  await switchBrowser()
  check('the first workbench returns to its original pane after using another workbench',
    await page.locator('.pane.focused .tab.on', { hasText: 'Shell gamma' }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+Alt+2'))
  await workbenchList.locator('.workbench[aria-current="true"]', { hasText: 'Workbench 2' }).waitFor({ timeout: 5000 })
  await switchBrowser()
  check('the second workbench also returns to its own original tab',
    await page.locator('.pane.focused .tab.on', { hasText: 'Shell delta' }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+Alt+1'))
  const otherWorkbench = workbenchList.locator('.workbench', { has: page.getByText('Workbench 2', { exact: true }) })
  const activeWorkbench = workbenchList.locator('.workbench[aria-current="true"]', { hasText: 'Main' })
  await page.evaluate(() => {
    window.oyakataTestDialogs.length = 0
    window.oyakataTestSayNoTo = 'Workbench 2'
  })
  // The empty browser focuses its address when switching back. The key belongs to text there.
  await page.getByRole('combobox', { name: 'Address' }).focus()
  await otherWorkbench.hover()
  await page.keyboard.press(command('Control+Shift+Backspace'))
  check('an address field keeps its editing shortcut', await page.evaluate(() => window.oyakataTestDialogs.length) === 0)
  await activeWorkbench.focus()
  await otherWorkbench.hover()
  await page.keyboard.press(command('Control+Shift+Backspace'))
  const removalAsked = await page.evaluate(() => window.oyakataTestDialogs.at(-1) ?? '')
  check('the shortcut asks about the hovered workbench and cancel leaves it', removalAsked.includes('Workbench 2') && await otherWorkbench.isVisible())
  await page.evaluate(() => { window.oyakataTestSayNoTo = null })
  await otherWorkbench.hover()
  await page.keyboard.press(command('Control+Shift+Backspace'))
  await otherWorkbench.waitFor({ state: 'detached', timeout: 5000 })
  check('confirming removes the hovered workbench while the current one stays active', await activeWorkbench.isVisible())

  const beta = page.locator('.pane .tab', { hasText: 'Shell beta' })
  await beta.click()
  await page.keyboard.press(command('Control+Alt+W'))
  await beta.waitFor({ state: 'detached', timeout: 5000 })
  check('without editor tabs, Ctrl+Alt+W takes the selected session out of the split without stopping it',
    (await page.locator('.pane').count()) === 2 &&
    await page.locator('.sidebar .session', { hasText: 'Shell beta' }).isVisible())

  // Move a new session across panes before sending its first message.
  const pair = page.locator('.pane')
  await pair.first().locator('.tab-new').click()
  const draft = page.locator('.new-page textarea').first()
  await draft.fill('A message in progress')
  const draftPane = page.locator('.pane', { has: draft })
  const beforeDraft = await draftPane.boundingBox()
  await draftPane.locator('.pane-grip').dragTo(pair.last())
  await settle(page)
  const afterDraft = await draftPane.boundingBox()
  check('an unsent message moves with the pane', await draft.inputValue() === 'A message in progress' &&
    (beforeDraft.x !== afterDraft.x || beforeDraft.y !== afterDraft.y))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

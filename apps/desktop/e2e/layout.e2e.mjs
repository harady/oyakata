// End-to-end check of the free layout, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// The app runs with OYAKATA_HIDDEN=1: its window stays off screen, out of the
// taskbar, and never takes focus, and input goes straight to the page (the
// real mouse is not used). So it can run while you work. Screenshots are saved
// to .scratch/e2e/ at the repository root.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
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
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1' },
  })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).workbenches[0].layout
/** A compact picture of a layout: panes by session, splits as row(...) / col(...). */
const shape = (n) =>
  n.kind === 'pane'
    ? (n.sessionId ?? '_').replace('s_', '')
    : `${n.direction === 'row' ? 'row' : 'col'}(${n.children.map(shape).join(' ')})`
const settle = (page) => page.waitForTimeout(900)

let app = await launch()
let page = await app.firstWindow()
// Captured by Electron itself after a repaint: CDP screenshots of an off-screen window can be stale.
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForSelector('.pane')
  await settle(page)
  await shot('1-converted.png')
  check('an old 2×2 grid is converted', shape(saved()) === 'col(row(alpha beta) row(gamma _))', shape(saved()))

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

  await page.locator('.pane').nth(0).locator('button[aria-label="Split down"]').click()
  await settle(page)
  check('Split down opens an empty pane below', shape(saved()) === 'col(row(col(alpha _) beta) row(gamma _))', shape(saved()))
  await shot('2-split.png')

  const gamma = page.locator('.pane', { has: page.locator('.p-title', { hasText: 'Shell gamma' }) })
  const gBox = await gamma.boundingBox()
  await page.locator('.session', { hasText: 'Shell delta' }).dragTo(gamma, {
    targetPosition: { x: gBox.width - 20, y: gBox.height / 2 },
  })
  await settle(page)
  check('a sidebar drop on a right edge opens a pane there', shape(saved()) === 'col(row(col(alpha _) beta) row(gamma delta _))', shape(saved()))
  await shot('3-dropped-on-edge.png')

  const alpha = page.locator('.pane', { has: page.locator('.p-title', { hasText: 'Shell alpha' }) })
  await page.locator('.pane-head', { hasText: 'Shell beta' }).dragTo(alpha)
  await settle(page)
  check('a header drop in the middle swaps the two panes', shape(saved()) === 'col(row(col(beta _) alpha) row(gamma delta _))', shape(saved()))

  for (let i = 0; i < 2; i++) {
    await page.locator('.pane-head.empty button[aria-label="Close pane"]').first().click()
    await settle(page)
  }
  check('closing the empty panes collapses their splits', shape(saved()) === 'col(row(beta alpha) row(gamma delta))', shape(saved()))
  await shot('4-final.png')

  check('every pane still has its terminal', (await page.locator('.pane .xterm').count()) === 4)
  check(
    'the window stayed off screen and never took focus',
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      return BrowserWindow.getFocusedWindow() === null && w.getBounds().x < -10000 && !w.isFocusable()
    }),
  )

  const layoutBefore = shape(saved())
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.pane')
  await settle(page)
  check('the layout comes back after a restart', shape(saved()) === layoutBefore && (await page.locator('.pane').count()) === 4, layoutBefore)
  check('the sidebar width comes back after a restart', (await sidebarWidth()) === sideSet, `${await sidebarWidth()} px`)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

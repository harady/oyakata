// End-to-end check of a session's tab moved to a window of its own: the window shows that session
// alone, running on as it was; its menu, or closing the window, puts the tab back in the pane it came
// from (alone there, in a pane opened again where its own was); a tab dragged out of the window does the same; the window is there again after a restart; split, it is a workbench like any other and stays.
//
//   pnpm build && node e2e/tab-window.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const claudeHome = join(userData, 'claude-home')

// A shell that says which session it runs for, then says back each line typed into it.
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(
  shell,
  `process.stdout.write('shell-ready ' + process.env.OYAKATA_SESSION_ID + '\\r\\n')
process.stdin.on('data', (d) => {
  for (const line of d.toString().split(/\\r?\\n|\\r/)) if (line.trim()) process.stdout.write('said: ' + line.trim() + '\\r\\n')
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
      { id: 's_three', vendor: 'shell', cwd: work, title: 'Three', createdAt: 3 },
    ],
    workbenches: [
      {
        id: 'wb_main',
        name: 'Main',
        layout: {
          kind: 'split', id: 'sp_1', direction: 'row', sizes: [0.5, 0.5], children: [
            { kind: 'pane', id: 'p_1', sessionId: 's_one', tabs: ['s_one', 's_two'] },
            { kind: 'pane', id: 'p_2', sessionId: 's_three' },
          ],
        },
      },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}
const termText = async (page) => (await page.locator('.pane .xterm-rows').first().innerText().catch(() => '')).replace(/\s+$/gm, '')
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome },
  })
let app = await launch()
const shot = async (page, name) => {
  const index = app.windows().indexOf(page)
  const png = await app.evaluate(async ({ BrowserWindow }, i) => {
    const w = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[i]
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  }, index)
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
const text = (page) => page.locator('.pane .xterm-rows').allInnerTexts().then((all) => all.join('\n'))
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
  return made
}
const closeFrame = async (page) => {
  const w = await app.browserWindow(page)
  await w.evaluate((win) => win.close()).catch(() => {})
}
/** The first pane holds its two tabs again, Two in front, and no other workbench is left. */
const isBack = (page) => async () =>
  app.windows().length === 1 && (await tabsIn(page)).join() === 'One,Two,Three' &&
  (await page.locator('.pane').first().locator('.tab.on').innerText()).includes('Two') && saved().workbenches.length === 1
try {
  const first = await app.firstWindow()
  const errors = []
  app.on('window', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  first.on('pageerror', (e) => errors.push(e.message))
  await first.waitForSelector('.pane .tab')
  await first.locator('.pane .tab', { hasText: 'Two' }).click()
  check('the session runs in its pane', await until(async () => (await text(first)).includes('shell-ready s_two')))

  let second = await moveOut(first, 'Two')
  check('its tab moves to a window of its own', await until(async () => (await tabsIn(second)).join() === 'Two' && (await tabsIn(first)).join() === 'One,Three'), `${await tabsIn(second)} / ${await tabsIn(first)}`)
  check('with what it printed, not started again', await until(async () => (await text(second)).split('shell-ready s_two').length === 2))
  await second.locator('.pane .xterm').click()
  await second.keyboard.type('typed in its window\r')
  check('it can be typed in there', await until(async () => (await text(second)).includes('said: typed in its window')))
  await shot(second, 'tab-window-1.png')
  await shot(first, 'tab-window-2-left.png')
  const there = await menuOf(second, 'Two')
  check('there the menu moves it back, not out again', (await there.getByText('Move back to main window', { exact: true }).count()) === 1 && (await there.getByText('Move to new window', { exact: true }).count()) === 0)
  await shot(second, 'tab-window-3-menu.png')
  await there.getByText('Move back to main window', { exact: true }).click()
  check('moved back, it is in its pane again, in front, and the window is gone', await until(isBack(first)), `${app.windows().length} / ${await tabsIn(first)}`)
  check('running on', await until(async () => (await text(first)).includes('said: typed in its window')))

  second = await moveOut(first, 'Two')
  await closeFrame(second)
  check('closing the window puts the tab back too', await until(isBack(first)), `${app.windows().length} / ${await tabsIn(first)} / ${saved().workbenches.length}`)

  // Over a restart, the window opens again and still knows where its tab came from.
  second = await moveOut(first, 'Two')
  await until(async () => saved().workbenches.length === 2)
  check('the app quits with the window open', await closeApp(app, 'tab window'))
  check('leaving the tab in it', saved().workbenches.length === 2 && saved().workbenches[1].from?.paneId === 'p_1', JSON.stringify(saved().workbenches.map((w) => w.from)))
  app = await launch()
  await app.firstWindow()
  check('the next launch opens both', await until(async () => app.windows().length === 2, 20_000))
  const windowOf = async (title) => {
    for (const p of app.windows()) if ((await tabsIn(p).catch(() => [])).includes(title)) return p
    return null
  }
  check('each with its tabs', await until(async () => (await windowOf('Two')) !== null && (await windowOf('One')) !== null && (await windowOf('One')) !== (await windowOf('Two'))))
  let main = await windowOf('One')
  main.on('pageerror', (e) => errors.push(e.message))
  await closeFrame(await windowOf('Two'))
  check('closed then, the tab goes back all the same', await until(isBack(main)), `${app.windows().length} / ${await tabsIn(main)}`)

  // A tab alone in its pane: the pane closes as it leaves, and opens again where it was, at its size.
  const saidLayout = () => JSON.stringify(saved().workbenches[0].layout)
  /** Three is alone in a pane right of the one with One and Two, half and half, as at the start. */
  const threeInPlace = (page) => async () => {
    const l = saved().workbenches[0].layout
    return app.windows().length === 1 && saved().workbenches.length === 1 && l.kind === 'split' && l.direction === 'row' &&
      l.children.length === 2 && l.children[1].kind === 'pane' && l.children[1].sessionId === 's_three' && !l.children[1].tabs &&
      Math.abs(l.sizes[0] - 0.5) < 0.01 && (await page.locator('.pane').count()) === 2 &&
      (await page.locator('.pane').nth(1).locator('.tab .tab-title').allInnerTexts()).join() === 'Three'
  }
  second = await moveOut(main, 'Three')
  check('alone in its pane, its pane closes as it leaves', await until(async () => (await main.locator('.pane').count()) === 1), saidLayout())
  await (await menuOf(second, 'Three')).getByText('Move back to main window', { exact: true }).click()
  check('moved back, it is in a pane of its own where that was', await until(threeInPlace(main)), saidLayout())
  second = await moveOut(main, 'Three')
  await closeFrame(second)
  check('closing its window does the same', await until(threeInPlace(main)), saidLayout())
  second = await moveOut(main, 'Three')
  await until(async () => saved().workbenches.length === 2)
  check('the app quits with that window open', await closeApp(app, 'tab window alone'))
  app = await launch()
  await app.firstWindow()
  await until(async () => app.windows().length === 2, 20_000)
  await until(async () => (await windowOf('Three')) !== null && (await windowOf('One')) !== null)
  main = await windowOf('One')
  main.on('pageerror', (e) => errors.push(e.message))
  await closeFrame(await windowOf('Three'))
  check('and so does closing it after a restart', await until(threeInPlace(main)), saidLayout())

  // Dragged out: the pointer is said by the test, as the real one belongs to whoever uses the computer.
  const dropAt = async (page, title, where, dropEffect = 'none') => {
    const w = await app.browserWindow(page)
    await app.evaluate((_electron, at) => { globalThis.oyakataTestPointer = at }, await w.evaluate((win, by) => { const b = win.getBounds(); return { x: b.x + 200, y: by === null ? b.y + 200 : b.y - by } }, where))
    await page.locator('.pane .tab', { hasText: title }).evaluate((tab, effect) => {
      const data = new DataTransfer()
      tab.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
      const end = new DragEvent('dragend', { bubbles: true, dataTransfer: data })
      Object.defineProperty(end.dataTransfer, 'dropEffect', { value: effect })
      tab.dispatchEvent(end)
    }, dropEffect)
  }
  await dropAt(main, 'Two', null)
  await dropAt(main, 'Two', 8)
  await dropAt(main, 'Two', 100, 'move')
  await main.waitForTimeout(800)
  check('a tab let go inside the window, just past its edge, or taken by a pane stays', app.windows().length === 1 && saved().workbenches.length === 1)
  const dragged = app.waitForEvent('window', { timeout: 15_000 })
  await dropAt(main, 'Two', 100)
  second = await dragged
  await second.waitForSelector('.pane .tab')
  check('let go outside, it gets a window of its own', await until(async () => (await tabsIn(second)).join() === 'Two' && (await tabsIn(main)).join() === 'One,Three'))
  await dropAt(second, 'Two', 100)
  await second.waitForTimeout(800)
  check('dragged out of that one, it stays', app.windows().length === 2)
  await closeFrame(second)
  check('and goes back as one moved from the menu does', await until(isBack(main)))

  // Where it came from sleeps: closing its window does not wake that, and leaves it a workbench.
  second = await moveOut(main, 'Two')
  await main.getByRole('button', { name: 'New workbench' }).click()
  await until(async () => saved().workbenches.length === 3)
  await main.locator('.workbench-list li', { hasText: 'Main' }).locator('.workbench').click({ button: 'right' })
  await main.locator('.workbench-menu').getByText('Sleep', { exact: true }).click()
  const asleep = () => saved().workbenches.find((w) => w.id === 'wb_main')?.asleep
  check('the workbench it came from sleeps', await until(async () => !!asleep()))
  await closeFrame(second)
  await until(async () => app.windows().length === 1)
  await main.waitForTimeout(1500)
  check('closing the window then does not wake it, and leaves the tab a workbench', !!asleep() && saved().workbenches.some((w) => w.name === 'Two') && saved().workbenches.length === 3, JSON.stringify(saved().workbenches.map((w) => [w.name, !!w.asleep])))
  // Opened again in a window, once the other is awake, it goes back.
  await main.getByRole('button', { name: 'Show more' }).first().click()
  await main.locator('.workbench-list li', { hasText: 'Main' }).locator('.workbench').click()
  await until(async () => !asleep() && (await tabsIn(main)).includes('One'))
  const reopened = app.waitForEvent('window', { timeout: 15_000 })
  await main.evaluate((id) => window.oyakata.openWindow(id), saved().workbenches.find((w) => w.name === 'Two').id)
  second = await reopened
  await second.waitForSelector('.pane .tab')
  await closeFrame(second)
  check('awake, closing its window puts the tab back again', await until(async () => app.windows().length === 1 && (await tabsIn(main)).sort().join() === 'One,Three,Two' && saved().workbenches.length === 2))

  // Made more of, it is a workbench like any other.
  second = await moveOut(main, 'Two')
  await second.locator('.pane').first().locator('button[aria-label="Pane options"]').click()
  await second.getByRole('menuitem', { name: 'Split right' }).click()
  // By its name: until the window's own is saved, the last one is the new workbench made above, split from the start.
  check('it can be split', await until(async () => (await second.locator('.pane').count()) === 2 && saved().workbenches.find((w) => w.name === 'Two')?.layout.kind === 'split'))
  await closeFrame(second)
  check('split, closing its window leaves it a workbench', await until(async () => app.windows().length === 1) && saved().workbenches.length === 3 && (await tabsIn(main)).join() === 'One,Three', `${saved().workbenches.length} / ${await tabsIn(main)}`)
  check('nothing on the pages failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'tab window end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

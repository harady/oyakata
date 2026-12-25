// End-to-end check of a New session page with another window open: a change made in the other
// window (a session renamed there) reaches this one, and the page stays, with what was typed and
// chosen on it; so it does when another tab of its pane was looked at. Each window takes the
// other's changes from the state they share, and a page not started yet was dropped from it there
// and sent back without it, closing its tab here. Started again, the app shows a page with a task
// typed on it as it was left, and none that was empty.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/draft-windows.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)

// A shell that only says it is ready.
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(shell, `process.stdout.write('shell-ready\\r\\n')\nprocess.stdin.resume()\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
      { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { shell: `"${process.execPath}" "${shell}"` },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn().catch(() => false)) return true
  return false
}

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
  })
let app = await launch()
try {
  const first = await app.firstWindow()
  await first.waitForSelector('.sidebar')
  const opened = app.waitForEvent('window')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  const second = await opened
  await second.waitForSelector('.sidebar')
  check('a second window shows the other workbench', app.windows().length === 2)

  // Auto-fix turned on or off in one window is told to the other, which shows it in its menus.
  await second.evaluate(() => { window.autoFixChanges = 0; window.oyakata.onAutoFixChanged(() => window.autoFixChanges++) })
  const told = (times) => until(async () => (await second.evaluate(() => window.autoFixChanges)) === times, 5_000)
  await first.evaluate((root) => window.oyakata.autoFixOn('s_one', root, 7), work)
  check('the other window is told that Auto-fix went on', await told(1))
  await first.evaluate(() => window.oyakata.autoFixOff('s_one'))
  check('and that it went off', await told(2))

  // A New session page in the first window's pane, with a task typed and an agent chosen.
  await first.locator('.pane .tab-new').first().click()
  const page = first.locator('.new-page')
  check('+ opens a New session page in the pane', await until(async () => (await page.count()) === 1))
  await page.getByRole('radio', { name: /Codex/ }).click()
  await page.getByRole('textbox').first().fill('half-written task')
  const kept = async () =>
    (await page.count()) === 1 &&
    (await page.getByRole('textbox').first().inputValue()) === 'half-written task' &&
    (await page.getByRole('radio', { name: /Codex/ }).getAttribute('aria-checked')) === 'true'
  check('it holds what was typed and chosen', await until(kept))
  const tabs = () => first.locator('.pane .tab-title').allInnerTexts()
  const tabsBefore = await tabs()

  // A change made in the second window reaches the first.
  const title = second.locator('.pane .tab-title').first()
  const edit = second.getByRole('textbox', { name: 'Session name' })
  const renameInOtherWindow = async (name) => {
    await title.dblclick()
    await edit.fill(name)
    await edit.press('Enter')
    return until(async () => (await first.locator('.sidebar').innerText()).includes(name))
  }
  check('a change made in the other window reaches this one', await renameInOtherWindow('Renamed in the second'))
  // Send another change once the first window has applied the preceding one.
  const renamedAgain = await renameInOtherWindow('Renamed again')
  check('the New session page is still there', renamedAgain && (await page.count()) === 1, JSON.stringify(await tabs()))
  check('its tab is still there', JSON.stringify(await tabs()) === JSON.stringify(tabsBefore), `${JSON.stringify(tabsBefore)} then ${JSON.stringify(await tabs())}`)
  check('with what was typed and chosen on it', await kept().catch(() => false))

  // Another tab of the pane looked at, which takes the page away meanwhile, and back.
  await first.locator('.pane .tab', { hasText: 'One' }).first().click()
  check('another tab is shown in its place', await until(async () => (await page.count()) === 0))
  await first.locator('.pane .tab', { hasText: 'New session' }).first().click()
  check('back on its tab, the page has what was typed and chosen', await until(() => kept().catch(() => false)))

  // In a narrow pane its tab, the tab's ×, +, the space to drag the pane by and Cancel are all there, whole.
  const narrowPane = (width) => first.locator('.pane').first().evaluate((e, width) => { e.style.maxWidth = width }, width)
  const covered = () => first.locator('.pane-head').first().evaluate((head) => {
    const edge = head.getBoundingClientRect()
    return ['.tab.on .tab-title', '.tab.on .tab-x', '.tab-new', '.pane-grip', '.draft-cancel', '.pane-more'].filter((s) => {
      const e = head.querySelector(s)
      const at = e?.getBoundingClientRect()
      return !at?.width || (s.endsWith('title') && at.width < 60) || at.left < edge.left || at.right > edge.right || !e.contains(document.elementFromPoint(at.right - 2, (at.top + at.bottom) / 2))
    })
  })
  for (const width of ['300px', '205px']) {
    await narrowPane(width)
    check(`in a pane ${width} wide, its name can be read, its × and Cancel pressed, and the pane dragged`, await until(async () => (await covered()).length === 0, 5_000), (await covered()).join())
  }
  await narrowPane('')

  // An empty pane's page too.
  first.on('dialog', (d) => void d.accept())
  await first.locator('.pane .tab', { hasText: 'One' }).first().hover()
  await first.getByRole('button', { name: 'Close tab One' }).click()
  check('closing the other tab leaves the page as the pane’s only one', await until(async () => (await page.count()) === 1 && (await first.locator('.pane .tab-title').count()) <= 1))
  const renamedThird = await renameInOtherWindow('Renamed a third time')
  check('a page alone in its pane stays too', renamedThird && (await kept().catch(() => false)))

  // The other window's page, with nothing typed on it.
  await second.locator('.pane .tab-new').first().click()
  const savedPages = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.filter((s) => s.draft).length
  await second.locator('.new-page').waitFor()
  await second.locator('.new-page').getByRole('textbox').first().focus()
  await second.keyboard.press(command('Control+w'))
  check('the keyboard alone gives a page up', await until(async () => (await second.locator('.new-page').count()) === 0))
  await second.locator('.pane .tab-new').first().click()
  check('both windows have a page', (await until(async () => (await second.locator('.new-page').count()) === 1)) && (await until(async () => savedPages() === 2)))

  // Quit and started again: the page with a task on it is as it was left, the empty one is gone.
  // Both windows open again, in either order.
  const restart = async () => {
    await app.close()
    app = await launch()
    check('both windows open again', await until(async () => app.windows().length === 2, 40_000))
    await Promise.all(app.windows().map((w) => w.waitForSelector('.sidebar')))
  }
  const withPage = async () => {
    const found = []
    for (const w of app.windows()) if ((await w.locator('.new-page').count()) === 1) found.push(w.locator('.new-page'))
    return found
  }
  await restart()
  check('started again, the page is there with its task and its agent', await until(async () => {
    const [back, ...others] = await withPage()
    return !!back && !others.length &&
      (await back.getByRole('textbox').first().inputValue()) === 'half-written task' &&
      (await back.getByRole('radio', { name: /Codex/ }).getAttribute('aria-checked')) === 'true'
  }))
  check('and the page left empty is gone', await until(async () => savedPages() === 1), String(savedPages()))

  // Its task taken out, it is not shown another time.
  await (await withPage())[0].getByRole('textbox').first().fill('')
  await restart()
  check('with its task taken out, the app opens without it', (await until(async () => savedPages() === 0)) && (await withPage()).length === 0)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

// End-to-end check of the keyboard shortcuts, the shortcut sheet and the jump
// palette, driving a build of the app with Playwright.
//
//   pnpm build && node e2e/keys.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The shells are real; the Claude Code
// session runs a small stand-in that only waits, so its chips and its chat
// view can be opened by keys.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { COMMAND, command, mac, shownKeys } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const waiter = join(userData, 'waiting-agent.mjs')
writeFileSync(waiter, "process.stdout.write('stand-in agent ready\\r\\n'); process.stdin.resume()\n")
// Use a repository with no worktree named after the search query.
const project = join(userData, 'project')
execFileSync('git', ['init', '--quiet', '-b', 'main', project], { cwd: userData, windowsHide: true })
const shell = (name, i) => ({ id: `s_${name}`, vendor: 'shell', cwd: project, title: `Shell ${name}`, createdAt: i, lastActiveAt: RECENT + 100 + i })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      shell('alpha', 1),
      shell('beta', 2),
      { id: 's_claude', vendor: 'claude', cwd: project, title: 'Agent work', createdAt: 3, lastActiveAt: RECENT + 103 },
      { ...shell('gamma', 4), cwd: appDir },
      ...Array.from({ length: 4 }, (_, i) => shell(`extra-${i}`, i + 5)),
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_alpha', tabs: ['s_alpha', 's_beta', 's_claude'] } },
      { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_docs', sessionId: 's_gamma' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${waiter}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const mainPane = () => saved().workbenches[0].layout
const panes = (n) => (n.kind === 'pane' ? [n] : n.children.flatMap(panes))
const settle = (page) => page.waitForTimeout(700)
// The state reaches its file a moment after a change, later when the machine is busy:
// wait for the change looked for, up to a limit, rather than for a fixed time.
const until = async (ok, ms = 10_000) => {
  const end = Date.now() + ms
  for (;;) {
    try {
      if (ok()) return true
    } catch {
      // Not written yet.
    }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}

const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    CODEX_HOME: join(userData, 'codex-home'),
    GROK_HOME: join(userData, 'grok-home'),
    OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home'),
  },
})
let app = await launch()
let page = await app.firstWindow()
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
  await page.waitForSelector('.pane .xterm')
  // Shortcuts are the app's even while a terminal has the keyboard.
  await page.locator('.pane .xterm').first().click()
  await settle(page)

  // Tabs (alpha, beta, Agent work): next, previous, and back to the one shown before.
  const shown = async (key, want) => {
    await page.keyboard.press(key)
    await until(() => mainPane().sessionId === want)
    return mainPane().sessionId
  }
  let at = await shown('Control+Tab', 's_beta')
  check('with no tab shown before yet, Ctrl+Tab shows the next one', at === 's_beta', at)
  at = await shown('Control+Shift+Tab', 's_alpha')
  check('Ctrl+Shift+Tab shows the previous tab', at === 's_alpha', at)
  at = await shown(command('Control+Shift+BracketLeft'), 's_claude')
  check('Ctrl+Shift+[ shows the previous tab, round to the last', at === 's_claude', at)
  at = await shown(command('Control+Shift+BracketRight'), 's_alpha')
  check('Ctrl+Shift+] shows the next tab, round to the first', at === 's_alpha', at)
  await shown(command('Control+Shift+BracketRight'), 's_beta')
  at = await shown('Control+Tab', 's_alpha')
  check('Ctrl+Tab goes back to the tab shown before, not the next one', at === 's_alpha', at)
  at = await shown('Control+Tab', 's_beta')
  check('and again to the one before that', at === 's_beta', at)

  await shown(command('Control+Shift+BracketRight'), 's_claude')
  await page.keyboard.press(command('Control+Shift+F11'))
  await page.locator('.chat').waitFor({ timeout: 5_000 })
  await page.keyboard.press(command('Control+Alt+BracketRight'))
  await settle(page)
  check('the only chat stays open when cycling tabs of its kind', mainPane().sessionId === 's_claude')
  await shown(command('Control+Shift+BracketLeft'), 's_beta')
  at = await shown(command('Control+Alt+BracketRight'), 's_alpha')
  check('Ctrl+Alt+] wraps around and skips the chat tab', at === 's_alpha', at)
  at = await shown(command('Control+Alt+BracketLeft'), 's_beta')
  check('Ctrl+Alt+[ wraps backward to the previous terminal tab', at === 's_beta', at)
  await shown(command('Control+Shift+BracketRight'), 's_claude')
  await page.keyboard.press(command('Control+Shift+F11'))
  await page.locator('.chat').waitFor({ state: 'detached', timeout: 5_000 })
  await shown(command('Control+Shift+BracketLeft'), 's_beta')

  // Panes: split right and down, close the focused one.
  await page.keyboard.press(command('Control+Backslash'))
  check('Ctrl+\\ splits the pane right', await until(() => panes(mainPane()).length === 2 && mainPane().direction === 'row'))
  await settle(page)
  await page.keyboard.press(command('Control+Shift+Backslash'))
  // The new pane took the focus, so it is the one split.
  check('Ctrl+Shift+\\ splits the focused pane down', await until(() => panes(mainPane()).length === 3 && mainPane().children[1]?.direction === 'column'))
  await settle(page)
  // The newest pane has the focus, so it is the one closed.
  await page.keyboard.press(command('Control+Shift+KeyW'))
  check('Ctrl+Shift+W closes the focused pane', await until(() => panes(mainPane()).length === 2 && panes(mainPane())[0].sessionId === 's_beta'))
  await page.locator('.pane').nth(1).click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+KeyW'))
  check('until one is left', await until(() => panes(mainPane()).length === 1 && mainPane().sessionId === 's_beta'))
  await page.keyboard.press(command('Control+Shift+KeyW'))
  await settle(page)
  check('the last pane stays', panes(mainPane()).length === 1)
  // Split over and over: the new pane takes the focus and is split again, until it has no room left.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press(command('Control+Backslash'))
    await settle(page)
  }
  const widths = await page.locator('.pane').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)))
  check('splitting again and again stops while each pane has room to type in', widths.length > 1 && widths.length < 9 && widths.every((w) => w >= 140), widths.join(', '))
  // The new panes are closed, the last one first, so the first pane and its tabs stay.
  for (let i = 0; i < 8 && panes(mainPane()).length > 1; i++) {
    await page.locator('.pane').last().click({ position: { x: 40, y: 80 } })
    await page.keyboard.press(command('Control+Shift+KeyW'))
    await settle(page)
  }
  check('and closing them leaves the first', await until(() => panes(mainPane()).length === 1 && mainPane().sessionId === 's_beta'))

  // New session, and closing a tab.
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+KeyN'))
  await page.locator('.new-page').waitFor({ timeout: 5_000 })
  check('Ctrl+N opens the New session page', true)
  await page.keyboard.press(command('Control+KeyW'))
  await settle(page)
  check('Ctrl+W closes it', (await page.locator('.new-page').count()) === 0)
  // The items and the schedule are tabs too, which Ctrl+W closes.
  const tabsOfMain = () => panes(mainPane()).flatMap((p) => p.tabs ?? (p.sessionId ? [p.sessionId] : []))
  for (const [name, tab] of [['Items', 'items:'], ['Scheduled', 'scheduled:']]) {
    await page.locator('.sidebar').getByRole('button', { name: new RegExp('^' + name + '$') }).first().click()
    await until(() => tabsOfMain().includes(tab))
    await settle(page)
    await page.keyboard.press(command('Control+KeyW'))
    check(`Ctrl+W closes the ${name} tab`, await until(() => !tabsOfMain().includes(tab)))
  }
  await page.locator('.pane .tab', { hasText: 'Shell beta' }).click()
  await until(() => mainPane().sessionId === 's_beta')
  await settle(page)
  // Held down: the key repeats, but only one tab closes.
  await page.keyboard.down(COMMAND)
  for (let i = 0; i < 4; i++) await page.keyboard.down('KeyW')
  await page.keyboard.up('KeyW')
  await page.keyboard.up(COMMAND)
  await until(() => !(mainPane().tabs ?? [mainPane().sessionId]).includes('s_beta'))
  await settle(page)
  const left = mainPane().tabs ?? [mainPane().sessionId]
  check('Ctrl+W closes the tab; the session stays', !left.includes('s_beta') && saved().sessions.some((s) => s.id === 's_beta'), left.join(','))
  check('held down, it closes that one only', left.join(',') === 's_alpha,s_claude', left.join(','))

  // The agent's tab: chat or terminal, and its chips' menus.
  await page.locator('.pane .tab', { hasText: 'Agent work' }).click()
  await settle(page)
  await page.keyboard.press(command('Control+Shift+F11'))
  await page.locator('.chat').waitFor({ timeout: 5_000 })
  check('Ctrl+Shift+F11 shows the agent as a chat', true)
  await settle(page)
  check('with the keyboard in its message box', await page.evaluate(() => document.activeElement?.matches('.composer-box textarea') === true))
  await page.keyboard.press(command('Control+Shift+F11'))
  await page.locator('.chat').waitFor({ state: 'detached', timeout: 5_000 })
  check('and again as its terminal', true)
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.press(command('Control+Shift+KeyI'))
  const modelMenu = page.locator('.options-menu[aria-label="Model and effort"]')
  check('Ctrl+Shift+I opens the model menu', await modelMenu.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('and no longer the developer tools', !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened())))
  check('with the keyboard on the current choice', await page.evaluate(() => document.activeElement?.closest('.options-menu') !== null))
  await page.keyboard.press('ArrowDown')
  check('the arrows move between the choices', await page.evaluate(() => document.activeElement?.classList.contains('menu-item') === true))
  await page.keyboard.press('Escape')
  await settle(page)
  check('Esc closes the menu', (await modelMenu.count()) === 0)
  check('and gives the keyboard back to the terminal', await page.evaluate(() => document.activeElement?.closest('.xterm') !== null))
  await page.keyboard.press(command('Control+Shift+KeyE'))
  const effortMenu = page.locator('.options-menu.submenu[aria-label="Effort"]')
  check('Ctrl+Shift+E opens the effort list', await effortMenu.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  await page.waitForFunction(() => !!document.activeElement?.closest('.options-menu[aria-label="Effort"]'), null, { timeout: 5_000 })
  // Close Effort and open Permissions in the same task, before any delayed focus callback.
  const restoredBeforeOpen = await page.evaluate((onMac) => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
    const inTerminal = !!document.activeElement?.closest('.xterm')
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'M', code: 'KeyM', ctrlKey: !onMac, metaKey: onMac, shiftKey: true, bubbles: true, cancelable: true,
    }))
    return inTerminal
  }, mac)
  check('closing Effort gives the terminal focus before the next shortcut', restoredBeforeOpen)
  const permissionMenu = page.locator('.options-menu[aria-label="Permission mode"]')
  check('Ctrl+Shift+M opens the permission menu', await permissionMenu.waitFor({ timeout: 5_000 }).then(() => true, () => false))
  check('the permission menu takes focus when it opens', await page.evaluate(() =>
    !!document.activeElement?.closest('.options-menu[aria-label="Permission mode"]')))
  await page.keyboard.press('Escape')

  check('closing the permission menu restores the same terminal', await page.waitForFunction(
    () => !!document.activeElement?.closest('.xterm') && !document.querySelector('.options-menu[aria-label="Permission mode"]'),
    null, { timeout: 5_000 }).then(() => true, () => false))
  // The shortcut sheet.
  await page.keyboard.press(command('Control+Slash'))
  const sheet = page.locator('.shortcut-sheet')
  await sheet.waitFor({ timeout: 5_000 })
  const sheetText = await sheet.innerText()
  check('Ctrl+/ shows every shortcut', sheetText.includes('Split right') && sheetText.includes(shownKeys('Ctrl+\\')) && sheetText.includes('Jump to a session'))
  await shot('keys-1-sheet.png')
  const shortcutSearch = sheet.getByRole('searchbox', { name: 'Search keyboard shortcuts' })
  const shortcutRows = sheet.locator('.shortcut-row')
  const shortcutCount = await shortcutRows.count()
  check('the shortcut search takes focus on open', await shortcutSearch.evaluate((input) => input === document.activeElement))
  await page.keyboard.insertText('  SPLIT RIGHT  ')
  check('search finds an action regardless of case and hides unrelated groups',
    (await sheet.locator('section').count()) === 1 && (await shortcutRows.count()) === 1 &&
    (await shortcutRows.first().locator('dt').innerText()) === 'Split right' &&
    (await shortcutRows.first().locator('kbd').innerText()) === shownKeys('Ctrl+\\'))
  await shortcutSearch.fill('no matching action')
  check('an unmatched search shows an empty message', (await shortcutRows.count()) === 0 &&
    (await sheet.getByRole('status').innerText()) === 'No keyboard shortcuts found')
  await shortcutSearch.clear()
  check('clearing the search restores all shortcuts', (await shortcutRows.count()) === shortcutCount)
  const byKey = sheet.getByRole('button', { name: 'Search by keystroke' })
  await byKey.click()
  const keyBox = sheet.getByRole('textbox', { name: 'Press a shortcut' })
  await page.keyboard.press(command('Control+KeyW'))
  check('a pressed key looks up its action without closing the tab',
    (await keyBox.inputValue()) === shownKeys('Ctrl+W') && (await shortcutRows.count()) === 1 &&
    (await shortcutRows.first().innerText()).includes('Close tab'))
  await page.keyboard.press(command('Control+Enter'))
  check('a shared shortcut lists both actions', (await shortcutRows.count()) === 2)
  await page.keyboard.press('ArrowUp')
  check('the up arrow looks up what it does in the chat box', (await shortcutRows.count()) === 1 && (await shortcutRows.first().locator('kbd').innerText()) === 'Up')
  await page.keyboard.press('F11')
  check('a window shortcut is looked up without changing full screen',
    (await keyBox.inputValue()) === 'F11' && !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())))
  await page.keyboard.press('Escape')
  check('Escape can be looked up while capturing keys', (await keyBox.inputValue()) === 'Esc' &&
    (await shortcutRows.first().innerText()).includes('Stop the agent'))
  await shot('keys-keystroke-search.png')
  await page.keyboard.press('Tab')
  check('Tab can reach the mode toggle', await byKey.evaluate((button) => button === document.activeElement))
  await byKey.click()
  check('switching back restores text search', await shortcutSearch.isVisible() && (await shortcutRows.count()) === shortcutCount)
  // Changing the keys of a shortcut from the sheet.
  await shortcutSearch.fill('Split right')
  const splitRow = shortcutRows.first()
  await splitRow.getByRole('button', { name: /^Change keys for/ }).click()
  await page.keyboard.press(command('Control+KeyN'))
  check('keys another shortcut has are refused with its name',
    (await sheet.getByRole('status').innerText()).includes('already used for "New session"') && (await splitRow.locator('kbd').count()) === 0)
  await page.keyboard.press('Shift+KeyK')
  check('keys without Ctrl or Alt are refused', (await sheet.getByRole('status').innerText()).includes(mac ? 'Command or Option' : 'Ctrl or Alt'))
  await page.keyboard.press(command('Control+Shift+KeyK'))
  check('free keys replace the shown ones', (await splitRow.locator('kbd').innerText()) === shownKeys('Ctrl+Shift+K'))
  check('and are saved as a choice', await until(() => saved().settings?.shortcutKeys?.splitRight === 'Ctrl+Shift+K'))
  await splitRow.getByRole('button', { name: 'Reset' }).click()
  check('Reset gives the first keys back', (await splitRow.locator('kbd').innerText()) === shownKeys('Ctrl+' + '\\') &&
    await until(() => saved().settings?.shortcutKeys === undefined))
  await shortcutSearch.clear()
  await page.keyboard.press('Escape')
  check('Esc closes it', (await sheet.count()) === 0)

  // While the settings are open, keys act on them, not on the sessions behind.
  await page.keyboard.press(command('Control+Comma'))
  const settings = page.locator('.modal.settings')
  await settings.waitFor({ timeout: 5_000 })
  const behind = JSON.stringify(mainPane())
  await page.keyboard.press(command('Control+KeyW'))
  await settle(page)
  check('Ctrl+W does nothing behind the open settings', JSON.stringify(mainPane()) === behind)
  await page.keyboard.press('Escape')
  check('Esc closes the settings', (await settings.count()) === 0)
  if (mac) {
    const pickSettings = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === 'Settings…').click())
    await pickSettings()
    check('Settings… in the menu at the top of the screen opens them', await settings.waitFor({ timeout: 5_000 }).then(() => true, () => false))
    await page.keyboard.press('Escape')
    await page.keyboard.press(command('Control+Slash'))
    await sheet.waitFor({ timeout: 5_000 })
    await pickSettings()
    await settle(page)
    check('but not over another dialog', (await settings.count()) === 0)
    await page.keyboard.press('Escape')
  }

  // The jump palette: find a session in another workbench and go there.
  await page.keyboard.press(command('Control+Shift+KeyJ'))
  const palette = page.locator('.jump-palette')
  await palette.waitFor({ timeout: 5_000 })
  const sessionRows = palette.getByRole('option').filter({ has: page.locator('.palette-mark[class*="ts-"]') })
  check('with nothing typed, it lists six recent sessions', (await sessionRows.count()) === 6)
  await palette.getByRole('button', { name: 'Show more', exact: true }).click()
  check('show more reveals the other sessions without adding digit shortcuts',
    (await sessionRows.count()) > 6 && (await palette.locator('kbd.palette-digit').count()) === 6)
  await palette.getByRole('button', { name: 'Show less', exact: true }).click()
  check('show less restores six rows and focuses the search', (await sessionRows.count()) === 6 && (await palette.locator('input:focus').count()) === 1)
  await page.keyboard.press('Tab')
  const projectMenu = palette.getByRole('menu', { name: 'Projects' })
  check('Tab opens the project filter with the keyboard on its first choice', await projectMenu.getByRole('menuitemcheckbox', { name: /^desktop\b/ }).evaluate((row) => row === document.activeElement))
  await page.keyboard.press('Enter')
  const desktopFilter = palette.getByRole('button', { name: 'Remove desktop project filter' })
  check('a project filter shows a removable chip and scopes the recent sessions', await desktopFilter.isVisible() &&
    (await sessionRows.count()) === 1 && (await sessionRows.first().innerText()).includes('Shell gamma'))
  await shot('keys-3-project-filter.png')
  await palette.locator('input').fill('Shell alpha')
  check('typing does not return a session from another project', (await sessionRows.count()) === 0)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  check('Escape closes only the filter menu and returns focus to the search', (await projectMenu.count()) === 0 && (await palette.locator('input:focus').count()) === 1)
  await desktopFilter.click()
  check('removing the chip restores results from other projects', (await sessionRows.count()) === 1 && (await sessionRows.first().innerText()).includes('Shell alpha'))
  await palette.locator('input').fill('gamma')
  await page.keyboard.press(command('Control+1'))
  check('digit shortcuts do not jump from search results', (await palette.count()) === 1)
  const create = palette.getByRole('option', { name: /^Create worktree gamma\b/ })
  await create.waitFor({ timeout: 10_000 })
  const rows = await sessionRows.allInnerTexts()
  check('typing finds one session alongside the worktree action', rows.length === 1 && rows[0].includes('Shell gamma') && rows[0].includes('Docs'), rows.join(' | '))
  check('the session remains selected when the worktree action arrives',
    (await sessionRows.first().getAttribute('aria-selected')) === 'true' && (await create.getAttribute('aria-selected')) === 'false')
  await shot('keys-2-jump.png')
  await page.keyboard.press('Enter')
  check('Enter shows Shell gamma in its workbench', await until(() => {
    const state = saved()
    return state.activeWorkbenchId === 'wb_docs' && state.workbenches.find((w) => w.id === 'wb_docs')?.layout.sessionId === 's_gamma'
  }) && (await palette.count()) === 0 && await page.locator('.pane .tab.on', { hasText: 'Shell gamma' }).isVisible(),
  saved().activeWorkbenchId)
  await page.keyboard.press(command('Control+Shift+KeyJ'))
  await palette.locator('input').fill('Agent work')
  await page.keyboard.press('Enter')
  check('and back to a session in the first workbench', await until(() => saved().activeWorkbenchId === 'wb_main' && mainPane().sessionId === 's_claude'))

  // A workbench by its name.
  await page.keyboard.press(command('Control+Shift+KeyJ'))
  await palette.locator('input').fill('docs')
  const found = palette.getByRole('option').first()
  check('a workbench is found by its name, under a heading of its own', (await palette.locator('.palette-section').first().innerText()).toLowerCase() === 'workbenches' && /^Docs\s.*session/s.test((await found.innerText()).trim()), await found.innerText())
  await page.keyboard.press('Enter')
  check('Enter goes to it, as it was left', await until(() => saved().activeWorkbenchId === 'wb_docs' && saved().workbenches.find((w) => w.id === 'wb_docs').layout.sessionId === 's_gamma') && (await palette.count()) === 0)
  await page.waitForTimeout(400)
  check('with the keyboard in it', await page.evaluate(() => !!document.activeElement?.closest('.pane')))
  await page.keyboard.press(command('Control+Shift+KeyJ'))
  await palette.locator('input').fill('Main')
  await page.keyboard.press('Enter')
  check('and back the same way', await until(() => saved().activeWorkbenchId === 'wb_main' && mainPane().sessionId === 's_claude'))

  // Behind "Show more", then asleep, where the list of the sidebar does not show it.
  const docs = () => saved().workbenches.find((w) => w.id === 'wb_docs')
  for (const [put, there] of [['Move to “Show more”', () => docs().foldedAt !== undefined], ['Sleep', () => docs().asleep === true]]) {
    const row = page.locator('.workbench-list li .workbench', { hasText: 'Docs' })
    if (!await row.count()) await page.locator('.workbench-list').getByRole('button', { name: /^Show more/ }).click()
    await row.click({ button: 'right' })
    await page.locator('.workbench-menu .menu-item', { hasText: put }).click()
    check(`"${put}" takes it out of the sidebar's list`, await until(there), JSON.stringify(docs()))
    await page.keyboard.press(command('Control+Shift+KeyJ'))
    await palette.locator('input').fill('docs')
    if (put === 'Sleep') check('its row says it sleeps', (await palette.getByRole('option').first().innerText()).includes('Sleeping'))
    await page.keyboard.press('Enter')
    check('and choosing it by its name goes there, awake', await until(() => saved().activeWorkbenchId === 'wb_docs' && !docs().asleep) && await page.locator('.pane .tab.on', { hasText: 'Shell gamma' }).isVisible(), JSON.stringify(docs()))
    await page.keyboard.press(command('Control+Shift+KeyJ'))
    await palette.locator('input').fill('Main')
    await page.keyboard.press('Enter')
    await until(() => saved().activeWorkbenchId === 'wb_main')
  }

  // The tab menu: close the pane's other tabs.
  await page.locator('.pane .tab.on').click({ button: 'right' })
  const items = await page.locator('.tab-menu .menu-item .mi-label').allInnerTexts()
  check(
    'the tab menu offers closing the other tabs, and those to the left',
    items.includes('Close other tabs') && items.includes('Close tabs to the left') && !items.includes('Close tabs to the right'),
    items.join(','),
  )
  await page.locator('.tab-menu .menu-item', { hasText: 'Close tabs to the left' }).click()
  check('which leaves this one', await until(() => (mainPane().tabs ?? [mainPane().sessionId]).join(',') === 's_claude'))

  // Settings moved to other keys, and its old ones given to the jump palette.
  const menuKeys = () => app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.items[0].submenu.items.find((i) => i.label === 'Settings…')?.accelerator ?? null)
  const menuHas = async (keys) => {
    if (!mac) return true // Only macOS has the menu at the top of the screen.
    const end = Date.now() + 5_000
    while ((await menuKeys()) !== keys && Date.now() < end) await page.waitForTimeout(100)
    return (await menuKeys()) === keys
  }
  const rowOf = async (label) => {
    const search = page.locator('.shortcut-sheet').getByRole('searchbox')
    await search.fill(label)
    return page.locator('.shortcut-row').filter({ has: page.locator('dt').getByText(label, { exact: true }) })
  }
  const rebind = async (label, keys) => {
    await (await rowOf(label)).getByRole('button', { name: /^Change keys for/ }).click()
    await page.keyboard.press(command(keys))
  }
  check('the settings have their usual keys in the menu', await menuHas('Command+,'))
  await page.keyboard.press(command('Control+Slash'))
  await rebind('Settings', 'Control+Shift+KeyY')
  await rebind('Jump to a session', 'Control+Comma')
  check('the old keys of a moved shortcut can be given to another', await until(() => saved().settings?.shortcutKeys?.settings === 'Ctrl+Shift+Y' && saved().settings.shortcutKeys.jump === 'Ctrl+,'))
  check('and the menu lets go of them', await menuHas(null))
  await page.keyboard.press('Escape')
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm, .pane .chat')
  check('also after a restart', await menuHas(null))
  await page.keyboard.press(command('Control+Comma'))
  check('where they open the jump palette, not the settings', await page.locator('.jump-palette').waitFor({ timeout: 5_000 }).then(() => true, () => false) && (await page.locator('.modal.settings').count()) === 0)
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+Slash'))
  await (await rowOf('Jump to a session')).getByRole('button', { name: 'Reset' }).click()
  await (await rowOf('Settings')).getByRole('button', { name: 'Reset' }).click()
  check('Reset gives the settings their keys back', await until(() => saved().settings?.shortcutKeys === undefined) && await menuHas('Command+,'))
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+Comma'))
  check('which open them again', await page.locator('.modal.settings').waitFor({ timeout: 5_000 }).then(() => true, () => false))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

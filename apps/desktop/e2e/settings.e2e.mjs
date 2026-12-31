// End-to-end check of the settings screen, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The only session is a plain shell, so no
// agent is started; the New sessions group runs the read-only sign-in checks
// for the vendors that are installed.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { waitInPage } from './waitInPage.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const project = join(userData, 'project')
const claudeSkill = join(project, '.claude', 'skills', 'review-guide')
const sharedSkill = join(project, '.agents', 'skills', 'test-guide')
for (const path of [claudeSkill, sharedSkill]) mkdirSync(path, { recursive: true })
for (const path of [claudeSkill, sharedSkill]) writeFileSync(join(path, 'SKILL.md'), '# Example skill\n')
writeFileSync(join(project, '.mcp.json'), JSON.stringify({ mcpServers: {
  bibliography: { type: 'http', url: 'https://example.invalid', headers: { Authorization: 'fixture-private-value' } },
} }))
writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'review@examples': true, 'docs@examples': true } }))
writeFileSync(join(project, 'AGENTS.md'), '# Project rules\n')
writeFileSync(join(project, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'review@examples': false } }))

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_shell', vendor: 'shell', cwd: project, title: 'Shell', createdAt: 0 }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

// The vendors' own settings come from empty test folders, so no default of this computer's shows.
for (const dir of ['claude-home', 'codex-home', 'grok-home']) mkdirSync(join(userData, dir))
const env = { ...process.env }
for (const key of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_MODEL', 'CLAUDE_CODE_EFFORT_LEVEL']) delete env[key]
const systemRoom = join(userData, 'system-room.json')
writeFileSync(systemRoom, JSON.stringify({ busy: 0.35, freeMB: 4096, totalMB: 8192 }))

// A stand-in for "claude mcp ...", on PATH as Claude Code is installed (see fakeClaudeMcp.mjs): no real
// server is started and no sign-in opens. The project's own file (.mcp.json) is still the app's.
const fakeServers = join(userData, 'mcp-fake.json')
writeFileSync(fakeServers, JSON.stringify([
  { name: 'bibliography', target: 'https://example.invalid/mcp (HTTP)', state: 'auth' },
  { name: 'notes-tool', target: 'node notes.js', state: 'ok' },
]))
copyFileSync(join(appDir, 'e2e', 'fakeClaudeMcp.mjs'), join(userData, 'fake-claude.mjs'))
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
writeFileSync(join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${join(userData, 'fake-claude.mjs')}' "$@"\n`,
  { mode: 0o755 })

const launchOptions = {
  executablePath: electronPath,
  args: [appDir],
  env: {
    ...env,
    [pathKey]: `${userData}${process.platform === 'win32' ? ';' : ':'}${process.env[pathKey] ?? ''}`,
    OYAKATA_USER_DATA: userData,
    FAKE_MCP_FILE: fakeServers,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_TEST_SYSTEM_ROOM: systemRoom,
    CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
    CODEX_HOME: join(userData, 'codex-home'),
    GROK_HOME: join(userData, 'grok-home'),
  },
}
const app = await electron.launch(launchOptions)
let closed = false
const page = await app.firstWindow()
const shot = async (name, region) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }, region) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage(region)).toPNG().toString('base64')
  }, region)
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
// The color actually painted near the bottom left of the terminal, where no text is.
const termBackground = async () => {
  const box = await page.locator('.pane .pane-body').boundingBox()
  const point = { x: Math.round(box.x + 12), y: Math.round(box.y + box.height - 12) }
  return app.evaluate(async ({ BrowserWindow }, p) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    const img = await wc.capturePage({ x: p.x, y: p.y, width: 1, height: 1 })
    const [b, g, r] = img.toBitmap()
    return `rgb(${r}, ${g}, ${b})`
  }, point)
}
const termFontSize = () => page.evaluate(() => getComputedStyle(document.querySelector('.pane .xterm-rows')).fontSize)

try {
  await page.waitForSelector('.pane .xterm-rows')

  // The ☰ menu in the top bar takes the place of a menu bar.
  if (process.platform === 'win32') {
    check('there is no native menu bar', await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null))
    // The window buttons are drawn over the top bar (Window Controls Overlay), and the top bar leaves room for them.
    const wco = await page.evaluate(() => {
      const o = navigator.windowControlsOverlay
      if (!o) return null
      const r = o.getTitlebarAreaRect()
      return { visible: o.visible, right: window.innerWidth - (r.x + r.width), height: r.height }
    })
    check('the window buttons are drawn over the top bar', wco?.visible === true && wco.height === 36, JSON.stringify(wco))
    check('the top bar leaves room for them', wco !== null && wco.right > 0 && wco.right <= 146, JSON.stringify(wco))
  }
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  const menuGroups = await page.locator('.app-menu-pop[aria-label="Menu"] > .app-menu-item > span:first-child').allInnerTexts()
  check('the menu has File, Edit, View, Window and Help', menuGroups.join(',') === 'File,Edit,View,Window,Help', menuGroups.join(','))
  await waitInPage(page, async () => (await window.oyakata.sessionResources()).processes.some((row) => row.id === 's_shell'))
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
  const resources = page.getByRole('dialog', { name: 'Resource manager' })
  await resources.getByText('35%', { exact: true }).waitFor()
  const processRow = resources.getByRole('row').filter({ has: page.getByRole('button', { name: 'Shell', exact: true }) })
  check('the resource manager shows system load and a running shell process',
    await resources.getByText('4 of 8 GiB', { exact: true }).isVisible() &&
    /^\d+$/.test(await processRow.getByRole('cell').nth(4).innerText()))
  writeFileSync(systemRoom, JSON.stringify({ busy: 0.61, freeMB: 3072, totalMB: 8192 }))
  await resources.getByRole('button', { name: 'Refresh' }).click()
  await resources.getByText('61%', { exact: true }).waitFor()
  check('refresh reads the updated system resources', await resources.getByText('3 of 8 GiB', { exact: true }).isVisible())
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'running sessions'; globalThis.oyakataTestDialogs = [] })
  await resources.getByRole('button', { name: 'Stop all' }).click()
  await page.waitForTimeout(300)
  const stopAsked = await page.evaluate(() => { const asked = globalThis.oyakataTestDialogs.join(); globalThis.oyakataTestSayNoTo = null; return asked })
  check('Stop all asks first, and declining leaves the session running', /^Stop \d+ running sessions\?/.test(stopAsked) && await processRow.isVisible(), stopAsked)
  await shot('settings-resource-manager.png', await resources.boundingBox())
  await processRow.getByRole('button', { name: 'Shell', exact: true }).click()
  check('a session in the resource manager returns to its terminal', !await resources.isVisible() && await page.locator('.pane .xterm-rows').isVisible())
  // Accepting stops the running processes and the list reads again.
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Resource manager…' }).click()
  await resources.getByRole('button', { name: 'Stop all' }).click()
  await resources.getByText('No session processes are running.', { exact: true }).waitFor()
  check('Stop all stops the running sessions and the list reads again',
    await page.evaluate(async () => (await window.oyakata.sessionResources()).processes.length === 0) && await resources.getByRole('button', { name: 'Stop all' }).isDisabled())
  await resources.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.locator('.app-menu-item', { hasText: 'File' }).hover()
  await page.locator('.app-menu-sub').waitFor()
  // (Open a file and Find text in project files are there while the pane in use shows a session's folder, as here.)
  const fileItems = (await page.locator('.app-menu-sub .app-menu-item > span:first-child').allInnerTexts()).join(',')
  check('pointing at a group opens it to the side', fileItems === 'New session,Jump to a session…,Open a file…,Find text in project files…,Settings…,Quit completely', fileItems)
  await shot('settings-0-menu.png')
  await page.locator('.app-menu-sub').getByRole('menuitem', { name: /Settings/ }).click()
  await page.locator('.modal.settings').waitFor()
  check('File → Settings… opens the settings, and the menu closes', (await page.locator('.app-menu-pop').count()) === 0)
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+,'))
  await page.locator('.modal.settings').waitFor()
  check('Ctrl+, opens the settings', true)
  await page.keyboard.press('Escape')
  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel())
  await page.keyboard.press(command('Control+='))
  await page.waitForTimeout(200)
  check('Ctrl+= zooms in', (await zoom()) > 0, String(await zoom()))
  await page.keyboard.press(command('Control+0'))
  await page.waitForTimeout(200)
  check('Ctrl+0 goes back to the actual size', (await zoom()) === 0, String(await zoom()))

  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal.settings')
  await modal.waitFor()
  const groups = await modal.locator('.settings-nav button').allInnerTexts()
  check('settings groups are listed in order', groups.join(',') === 'General,Appearance,New sessions,Agents,Phone,Terminal,Browser', groups.join(','))
  check('General opens first', (await modal.locator('.settings-nav [aria-current=page]').innerText()) === 'General')
  // The dialog grows with the window, up to what is comfortable to read, in the middle of it. A row has
  // its name and description on the left and its control at the right end, or under them when there is no room.
  const windowSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
  const laidOut = () => page.evaluate(() => {
    const host = document.querySelector('.settings-page')
    const wrong = []
    let rows = 0
    for (const row of host.querySelectorAll('.setting')) {
      if (!row.getClientRects().length) continue
      rows++
      const box = row.getBoundingClientRect()
      const about = row.querySelector(':scope > .setting-about').getBoundingClientRect()
      const control = row.querySelector(':scope > .setting-control')?.getBoundingClientRect()
      const said = row.querySelector('.setting-name').textContent
      if (about.bottom > box.bottom) wrong.push(`${said}: below its line`)
      if (!control) continue
      const beside = control.left >= about.right
      if (control.right > box.right + 1) wrong.push(`${said}: too wide`)
      else if (beside ? Math.abs(control.right - box.right) > 1 : control.top < about.bottom || Math.abs(control.left - box.left) > 1) wrong.push(`${said}: out of place`)
    }
    return { rows, wrong, sideways: host.scrollWidth - host.clientWidth }
  })
  for (const [width, height, expected] of [[800, 500, [760, 425]], [1280, 800, [1000, 680]], [1920, 1080, [1000, 860]]]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
    await page.waitForFunction((w) => Math.abs(innerWidth - w) < 40, width)
    const at = await modal.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return { width: box.width, height: box.height, left: box.left, right: innerWidth - box.right, top: box.top, bottom: innerHeight - box.bottom, window: [innerWidth, innerHeight] }
    })
    const fits = [Math.min(1000, Math.max(at.window[0] * 0.9, Math.min(760, at.window[0] - 32))), Math.min(860, at.window[1] * 0.85)]
    check(`at ${width} × ${height} the settings take their share of the window, in the middle`,
      Math.abs(at.width - fits[0]) < 1 && Math.abs(at.height - fits[1]) < 1 && Math.abs(fits[0] - expected[0]) < 20 && (Math.abs(fits[1] - expected[1]) < 20 || (process.platform === 'darwin' && at.window[1] < height)) && // a Mac keeps the window within its screen
      Math.abs(at.left - at.right) < 1 && Math.abs(at.top - at.bottom) < 1, JSON.stringify(at))
    for (const group of groups) {
      await modal.locator('.settings-nav').getByRole('button', { name: group, exact: true }).click()
      const layout = await laidOut()
      check(`and each row of ${group} has its control at the end, or under its name`, layout.rows > 0 && !layout.wrong.length && layout.sideways <= 0, JSON.stringify(layout))
    }
  }
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), windowSize)
  await modal.locator('.settings-nav').getByRole('button', { name: 'General', exact: true }).click()
  const search = modal.getByRole('searchbox', { name: 'Search settings' })
  await search.fill('privacy')
  await modal.getByRole('button', { name: 'Share usage data General' }).click()
  const usageCounts = modal.getByRole('checkbox', { name: 'Share usage data' })
  check('sharing defaults on while a test run never collects', await usageCounts.isChecked()
    && !existsSync(join(userData, 'telemetry-counts.json')))
  await usageCounts.uncheck()
  // Whether notifications arrive: one to try, and what is said when the computer refuses it.
  await search.fill('notifications')
  await modal.getByRole('button', { name: 'Notifications General', exact: true }).click()
  const trying = modal.locator('.notification-try')
  const answers = (answer) => app.evaluate((_electron, a) => { globalThis.oyakataTestNotifying = a }, answer)
  check('nothing is said of notifications while none was refused', (await trying.innerText()).trim() === 'Send a test notification', await trying.innerText())
  await trying.getByRole('button', { name: 'Send a test notification' }).click()
  await trying.getByText(/^Sent\./).waitFor()
  await answers('failed')
  await trying.getByRole('button', { name: 'Send a test notification' }).click()
  await trying.getByText(/did not show the last notification/).waitFor()
  await shot('notifications-refused.png')
  if (process.platform === 'linux') check('Linux has no page of settings to open', await trying.getByRole('button').count() === 1)
  else {
    await trying.getByRole('button', { name: 'Open notification settings' }).click()
    check("the computer's own settings open from there", /notifications/i.test(await app.evaluate(async () => {
      for (let i = 0; i < 50 && !globalThis.oyakataTestOpened; i++) await new Promise((r) => setTimeout(r, 100))
      return String(globalThis.oyakataTestOpened)
    })))
  }
  await modal.locator('.settings-nav').getByRole('button', { name: 'Terminal', exact: true }).click()
  await modal.locator('.settings-nav').getByRole('button', { name: 'General', exact: true }).click()
  await trying.getByText(/did not show the last notification/).waitFor()
  await answers('unsupported')
  await trying.getByRole('button', { name: 'Send a test notification' }).click()
  await trying.getByText(/has nothing that shows notifications/).waitFor()
  check('and none where there is nothing to turn on', await trying.getByRole('button').count() === 1)
  await answers('sent')
  // The line over the window: once seen, it does not come back after it went by itself.
  const missed = (now) => app.evaluate(({ BrowserWindow }, now) => BrowserWindow.getAllWindows()[0].webContents.send('notify:request-missed', now), now)
  const offLine = page.locator('.notifications-off')
  await missed(true)
  await offLine.waitFor()
  await trying.hover()
  check('using the window with the line on it counts as seeing it', await page.waitForFunction(() => localStorage.getItem('oyakata.notificationsOffSaid') === 'seen', null, { timeout: 5000 }).then(() => true, () => false))
  await missed(false)
  await offLine.waitFor({ state: 'detached' })
  await missed(true)
  await page.waitForTimeout(500)
  check('and it does not come a second time in the same run', (await offLine.count()) === 0)
  await search.fill('MCP servers')
  await modal.getByRole('button', { name: 'Project tools Agents', exact: true }).click()
  const tools = modal.getByRole('region', { name: 'Project tools' })
  check('project configuration stays unread until requested', !await tools.getByText('bibliography', { exact: true }).isVisible())
  await tools.getByRole('button', { name: 'Show project tools' }).click()
  await tools.getByText('bibliography', { exact: true }).waitFor()
  check('project tool entries list server names, skills and plugin declarations', await tools.getByText('bibliography', { exact: true }).isVisible() &&
    await tools.getByText('review-guide', { exact: false }).isVisible() && await tools.getByText('test-guide', { exact: false }).isVisible() &&
    await tools.getByText('review@examples · Disabled in project').isVisible() && await tools.getByText('docs@examples · Enabled in project').isVisible())
  const inventory = await page.evaluate((folder) => window.oyakata.projectTools(folder), project)
  check('only inventory metadata reaches the page, and other folders are refused', !JSON.stringify(inventory).includes('fixture-private-value') &&
    !JSON.stringify(inventory).includes('example.invalid') &&
    await page.evaluate((folder) => window.oyakata.projectTools(folder), userData) === null)
  // Instruction files and memory, listed beside the tools.
  const instructions = tools.locator('.instruction-files')
  await instructions.getByRole('button', { name: 'Open AGENTS.md' }).waitFor()
  check('the project instruction files are listed, to open when there and to create when not',
    await instructions.getByRole('button', { name: 'Open AGENTS.md' }).isVisible() && await instructions.getByRole('button', { name: 'Create CLAUDE.md' }).isVisible() &&
    !await instructions.getByText('CLAUDE.local.md', { exact: true }).isVisible())
  check('only the folders of sessions are read or written', await page.evaluate((folder) => Promise.all([window.oyakata.instructionFiles(folder), window.oyakata.createInstructionFile(folder, 'CLAUDE.md')]), userData)
    .then(([list, made]) => list === null && made === false))
  check('an AGENTS.md that is there is never written over', await page.evaluate((folder) => window.oyakata.createInstructionFile(folder, 'AGENTS.md'), project) === false &&
    readFileSync(join(project, 'AGENTS.md'), 'utf8') === '# Project rules\n')
  check('a missing one is made empty', await page.evaluate((folder) => window.oyakata.createInstructionFile(folder, 'CLAUDE.md'), project) === true &&
    readFileSync(join(project, 'CLAUDE.md'), 'utf8') === '')
  // MCP servers: how each stands, and changes made through the CLI's own commands.
  const claude = tools.locator('.mcp-servers:not(.codex-mcp)')
  await claude.getByRole('button', { name: 'Check servers' }).click()
  const row = (name) => tools.locator('.mcp-rows li', { has: page.getByText(name, { exact: true }) })
  await row('bibliography').getByText('Sign-in needed').waitFor().catch(async (error) => {
    // Whether it is still checking, or what it says went wrong.
    console.log(`  the servers were not listed: ${await claude.innerText().catch(() => 'the section is gone')}`)
    throw error
  })
  check('each server shows how it stands', await row('notes-tool').getByText('Connected').isVisible())
  await row('bibliography').getByRole('button', { name: 'Sign in' }).click()
  await row('bibliography').getByText('Connected').waitFor()
  check('a server that needs sign-in signs in through the CLI', JSON.parse(readFileSync(fakeServers, 'utf8')).find((s) => s.name === 'bibliography').state === 'ok')
  await row('bibliography').getByRole('button', { name: 'Turn off' }).click()
  await row('bibliography').getByText('Off', { exact: true }).waitFor()
  const localFile = join(project, '.claude', 'settings.local.json')
  const afterOff = JSON.parse(readFileSync(localFile, 'utf8'))
  check("a project server turns off in the folder's own local settings, leaving the rest", afterOff.disabledMcpjsonServers?.join() === 'bibliography' && afterOff.enabledPlugins?.['review@examples'] === false)
  await row('bibliography').getByRole('button', { name: 'Turn on' }).click()
  await row('bibliography').getByText('Connected').waitFor()
  check('and turns back on', !('disabledMcpjsonServers' in JSON.parse(readFileSync(localFile, 'utf8'))))
  await claude.getByText('Add a server', { exact: true }).click()
  await claude.getByLabel('Name', { exact: true }).fill('added-one')
  await claude.getByLabel('Command', { exact: true }).fill('node')
  await claude.getByLabel('Arguments', { exact: true }).fill('server.js "two words"')
  await claude.getByRole('button', { name: 'Add server', exact: true }).click()
  await row('added-one').waitFor()
  check('once added, it says that a new chat has it', await claude.getByText('Added. Use it in a new chat').isVisible())
  const added = JSON.parse(readFileSync(fakeServers, 'utf8')).find((s) => s.name === 'added-one')
  check('adding a server runs the CLI with the command kept apart from the options', added?.args.join('|') === '--scope|local|--transport|stdio|added-one|--|node|server.js|two words')
  // A hidden window keeps its questions for the check to read, and says yes unless told not to (see main.tsx).
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'added-one' })
  await row('added-one').getByRole('button', { name: 'Remove' }).click()
  await page.waitForTimeout(500)
  check('removing one asks first', (await page.evaluate(() => globalThis.oyakataTestDialogs)).some((asked) => asked.includes('added-one')) && await row('added-one').isVisible() && JSON.parse(readFileSync(fakeServers, 'utf8')).some((s) => s.name === 'added-one'))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await row('added-one').getByRole('button', { name: 'Remove' }).click()
  await row('added-one').waitFor({ state: 'detached' })
  check('removing one goes through the CLI too', !JSON.parse(readFileSync(fakeServers, 'utf8')).some((s) => s.name === 'added-one') && !await row('added-one').isVisible())
  await search.fill('memory usage')
  await modal.getByRole('button', { name: 'Memory usage General', exact: true }).click()
  const memory = modal.getByRole('region', { name: 'Memory usage' })
  check('memory is sampled on request', !await memory.getByText(/GiB free of/).isVisible())
  await memory.getByRole('button', { name: 'Measure memory usage' }).click()
  check('a memory sample shows the computer and app readings', await memory.getByText(/GiB free of/).waitFor().then(() => true, () => false) &&
    await memory.getByText(/Oyakata windows and services: \d+ MiB/).isVisible())
  check('using these read-only tools adds no settings', !Object.keys(saved().settings ?? {}).some((key) => /memory|projectTools/.test(key)))
  for (const [name, group, at] of [['Default zoom', 'Browser', 'browser-zoom'], ['Terminal URL clicks', 'Terminal', 'terminal-url-click'], ['Theme', 'Appearance', 'theme']]) {
    await search.fill(name)
    await modal.getByRole('button', { name: `${name} ${group}`, exact: true }).click()
    check(`search opens ${name} in ${group}`, (await modal.locator('.settings-nav [aria-current=page]').innerText()) === group &&
      (await modal.locator(`[data-setting="${at}"]:focus`).count()) === 1)
  }
  await search.fill('not-a-setting')
  check('a search with no matches says so', await modal.getByText('No settings found', { exact: true }).isVisible())
  await search.fill('ＳＥＳＳＩＯＮＳ start')
  const result = modal.getByRole('button', { name: 'Start sessions in New sessions' })
  check('search finds a setting in a different group by name', await result.isVisible())
  await shot('settings-search.png')
  await search.press('Enter')
  check('enter opens and focuses the matched setting',
    (await modal.locator('.settings-nav [aria-current=page]').innerText()) === 'New sessions' &&
    (await modal.locator('[data-setting="session-view"]:focus').count()) === 1 &&
    (await search.inputValue()) === '')
  const waitUntil = async (fn, window = page) => {
    for (let i = 0; i < 40; i++) {
      if (fn()) return true
      await window.waitForTimeout(200)
    }
    return false
  }
  check('the opt-out is saved', await waitUntil(() => saved().shareUsageCounts === false))
  // Running without asking is allowed (nothing stored) until the Agents setting is turned off.
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  const allowSkipping = modal.getByRole('checkbox', { name: 'Allow agents to run without asking' })
  check('running without asking is allowed by default', (await allowSkipping.isChecked()) && saved().settings?.allowSkippingPermissions === undefined)
  await allowSkipping.uncheck()
  check('turning it off is kept, as false', await waitUntil(() => saved().settings?.allowSkippingPermissions === false))
  await allowSkipping.check()
  check('and on again keeps nothing', await waitUntil(() => saved().settings?.allowSkippingPermissions === undefined))
  // An unconfigured profile uses the running turn. All three explicit choices are saved.
  const followUps = modal.getByRole('radiogroup', { name: 'Messages sent while an agent works' })
  check('messages join the running turn by default', (await followUps.getByRole('radio', { checked: true }).innerText()) === 'Into the turn' && saved().settings?.followUps === undefined)
  const followUpSetting = modal.locator('[data-setting="follow-ups"]')
  await followUpSetting.scrollIntoViewIfNeeded()
  const bounds = await followUpSetting.boundingBox()
  await shot('settings-follow-ups-default.png', { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) })
  await followUps.getByRole('radio', { name: 'After the turn' }).click()
  check('queuing is kept when chosen', await waitUntil(() => saved().settings?.followUps === 'queue'))
  await followUps.getByRole('radio', { name: 'Into the turn' }).click()
  check('going into the turn is kept', await waitUntil(() => saved().settings?.followUps === 'steer'))
  await followUps.getByRole('radio', { name: 'Per agent' }).click()
  check('per agent is kept when chosen', await waitUntil(() => saved().settings?.followUps === 'agent'))
  // Putting a session away when its pull request ends is off until turned on, and then kept as true.
  await modal.getByRole('button', { name: 'New sessions', exact: true }).click()
  const archiveFinished = modal.getByRole('checkbox', { name: 'Archive when the pull request is finished' })
  check('archiving finished pull requests is off by default', !(await archiveFinished.isChecked()) && saved().settings?.archiveFinishedPullRequests === undefined)
  await archiveFinished.check()
  check('turning it on is kept', await waitUntil(() => saved().settings?.archiveFinishedPullRequests === true))
  await archiveFinished.uncheck()
  check('and off again keeps nothing', await waitUntil(() => saved().settings?.archiveFinishedPullRequests === undefined))
  // Leaving the sessions of detached worktrees out of the sidebar: off until turned on, then kept as true.
  const hideDetached = modal.getByRole('checkbox', { name: 'Hide detached worktrees' })
  check('hiding detached worktrees is off by default', !(await hideDetached.isChecked()) && saved().settings?.hideDetachedWorktrees === undefined)
  await hideDetached.check()
  check('turning it on is kept', await waitUntil(() => saved().settings?.hideDetachedWorktrees === true))
  await hideDetached.uncheck()
  check('and off again keeps nothing', await waitUntil(() => saved().settings?.hideDetachedWorktrees === undefined))
  await modal.getByRole('button', { name: 'General', exact: true }).click()
  for (const label of ['When you quit', 'Install a downloaded update']) {
    await search.fill(label)
    await modal.getByRole('button', { name: 'Install a downloaded update when you quit General', exact: true }).click()
    check(`search finds the update setting by “${label}”`, (await modal.locator('[data-setting="install-update"]:focus').count()) === 1)
  }
  await search.fill('Update from')
  await modal.getByRole('button', { name: 'Update from General', exact: true }).click()
  check('search opens the fold where updates come from', (await modal.locator('details.update-from[open] [data-setting="update-source"]:focus').count()) === 1)
  await modal.locator('.update-from > summary').click()
  await modal.getByRole('button', { name: 'General', exact: true }).click()
  await modal.locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  check('the theme follows the system at first', (await modal.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Match the system' }).getAttribute('aria-checked')) === 'true')
  await modal.locator('.settings-nav').getByRole('button', { name: 'General', exact: true }).click()
  // Updates: a development build shows its version and never checks. The version is read once the group opens.
  await page.waitForFunction(() => /\d/.test(document.querySelector('.modal .update-version')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
  check('the version is shown', /^\d+\.\d+\.\d+$/.test(await modal.locator('.update-version').innerText()))
  check('a development build says it does not update', /Development builds do not update/.test(await modal.locator('.update-status').innerText()))
  check('updates come from GitHub Releases at first', (await modal.locator('.update-from > summary').innerText()) === 'Update from (GitHub Releases)' && !await modal.getByRole('button', { name: 'Use a folder…' }).first().isVisible())
  const channelSetting = modal.locator('[data-setting="update-channel"]')
  const automatic = modal.getByRole('combobox', { name: 'Automatic updates' })
  check('automatic downloads are the default', await automatic.inputValue() === 'download')
  await automatic.selectOption('notify')
  check('notify only is saved', await waitUntil(() => saved().settings?.updateMode === 'notify'))
  const offer = async (kind, more = {}) => app.evaluate(({ BrowserWindow }, status) => {
    BrowserWindow.getAllWindows()[0].webContents.send('update:status', status)
  }, { kind, version: '1.2.3', ...more })
  /** What the top bar says of an update, once it says that (or after 5 seconds). */
  const topBarSays = async (words) => {
    const read = () => page.locator('.update-ready').allInnerTexts().then((all) => all.join())
    for (let i = 0; i < 25 && await read() !== words; i++) await page.waitForTimeout(200)
    return read()
  }
  await offer('available')
  await modal.getByRole('button', { name: 'Download update', exact: true }).waitFor()
  check('the top bar offers the download too', await page.getByRole('button', { name: 'Update 1.2.3 available · Download' }).isVisible())
  await offer('ready', { missingRoom: 612e6 })
  const needsRoom = page.getByRole('button', { name: 'Free up 650 MB to update · Restart' })
  await needsRoom.waitFor()
  check('the top bar says how much space an update is short of', await needsRoom.getAttribute('title') === 'Oyakata did not restart: there is not enough disk space to install the update.')
  check('so do the settings', await modal.locator('.update-status').innerText() === 'Not enough disk space to install 1.2.3. Free up 650 MB, then restart.')
  await shot('settings-update-no-room.png')
  await offer('ready', { missingRoom: 612e6, missingOn: 'D:' })
  check('with two drives, the top bar says which one', await topBarSays('Free up 650 MB on D: to update · Restart') === 'Free up 650 MB on D: to update · Restart')
  check('and so do the settings', await modal.locator('.update-status').innerText() === 'Not enough space on D: to install 1.2.3. Free up 650 MB, then restart.')
  await offer('ready', { notBegun: true })
  const notBegun = page.getByRole('button', { name: 'Update not installed · Restart' })
  await notBegun.waitFor()
  check('the top bar says that an update was not installed, and that it can be tried again', await notBegun.getAttribute('title') === 'The update could not be installed, so Oyakata started again in the same version. Press to try again.')
  await shot('settings-update-not-begun.png')
  await offer('downloading', { percent: 12, again: true })
  check('the top bar says that an update is downloaded again', await topBarSays('Downloading update 1.2.3 again…') === 'Downloading update 1.2.3 again…')
  await shot('settings-update-again.png')
  await offer('downloading', { percent: 12 })
  check('a first download stays out of the top bar', await topBarSays('') === '')
  await offer('none')
  await automatic.selectOption('off')
  check('off is saved', await waitUntil(() => saved().settings?.updateMode === 'off'))
  await automatic.selectOption('download')
  const channelWords = async () => [...await channelSetting.locator('option').allTextContents(), await channelSetting.locator('.hint').innerText()].join(' | ')
  check('the update channels say which one to pick and what it gives', await channelWords() === 'Stable (recommended) | Latest | Each version a day after it is out, if no serious problem was found.', await channelWords())
  await channelSetting.locator('select').selectOption('latest')
  check('Latest says it may still have problems', (await channelSetting.locator('.hint').innerText()) === 'Each new version as soon as it is out. It may still have problems.')
  await channelSetting.locator('select').selectOption('stable')
  const onQuit = modal.getByRole('checkbox', { name: 'Install a downloaded update when you quit' })
  check('updates are installed on quit at first', await onQuit.isChecked())
  await shot('settings-1-general.png')
  await onQuit.uncheck()
  check('turning it off is saved', await waitUntil(() => saved().settings?.installUpdatesOnQuit === false))
  await onQuit.check()

  // Theme: the app, the terminals and the window frame turn dark at once.
  await modal.locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  const lightBg = await termBackground()
  await modal.getByRole('radio', { name: 'Dark' }).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  check('the app turns dark', true)
  await page.waitForTimeout(200)
  const darkBg = await termBackground()
  // Seen through the settings backdrop, so compared by brightness rather than exact color.
  const brightness = (c) => c.match(/\d+/g).map(Number).reduce((a, b) => a + b, 0) / 3
  check('the terminal turns dark too', brightness(lightBg) > 128 && brightness(darkBg) < 48, `${lightBg} → ${darkBg}`)
  const source = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  check('the window frame follows', source === 'dark', source)

  const accent = modal.getByLabel('Accent color')
  const density = modal.getByLabel('Interface density')
  const sidebarRow = page.locator('.sidebar .session').first()
  const sidebarHeight = () => sidebarRow.evaluate((row) => row.getBoundingClientRect().height)
  const standardHeight = await sidebarHeight()
  check('settings saved without appearance options keep the default accent and spacing',
    (await accent.inputValue()) === '' && (await density.inputValue()) === '' &&
    (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())) === '#ededed')
  const diffColors = modal.getByLabel('Diff colors')
  /** The colors a count of added and removed lines is drawn in. */
  const countColors = (window) => window.evaluate(() => {
    const counts = document.createElement('span')
    counts.className = 'line-counts'
    counts.innerHTML = '<span class="added">+1</span><span class="removed">-1</span>'
    document.body.appendChild(counts)
    const colors = [...counts.children].map((c) => getComputedStyle(c).color).join(' / ')
    counts.remove()
    return colors
  })
  check('added is green and removed is red by default', (await diffColors.inputValue()) === '' &&
    (await countColors(page)) === 'rgb(114, 199, 154) / rgb(242, 137, 127)', await countColors(page))
  await diffColors.selectOption('blue-orange')
  check('blue and orange, in the dark theme, at once and saved', await waitUntil(async () =>
    saved().settings?.diffColors === 'blue-orange' && (await countColors(page)) === 'rgb(96, 165, 250) / rgb(251, 146, 60)'), await countColors(page))
  await accent.selectOption('blue')
  await density.selectOption('compact')
  await page.waitForFunction(() => document.documentElement.dataset.accent === 'blue' &&
    document.documentElement.dataset.density === 'compact')
  check('the chosen accent colors a selected control',
    (await modal.getByRole('radio', { name: 'Dark' }).evaluate((button) => getComputedStyle(button).backgroundColor)) === 'rgb(134, 180, 240)')
  check('compact spacing fits shorter sidebar rows',
    (await sidebarHeight()) < standardHeight && (await sidebarHeight()) >= 24)
  check('both appearance choices are saved', await waitUntil(() =>
    saved().settings?.accentColor === 'blue' && saved().settings?.interfaceDensity === 'compact'))
  const { x, y, width, height } = await modal.boundingBox()
  await shot('settings-appearance.png', { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })

  check('General leaves terminal text size to its own group', await modal.locator('[data-setting="terminal-text-size"]').count() === 0)
  await search.fill('Terminal text size')
  await modal.getByRole('button', { name: 'Terminal text size Terminal', exact: true }).click()
  check('search opens the Terminal group and focuses text size',
    (await modal.locator('.settings-nav [aria-current=page]').innerText()) === 'Terminal' &&
    (await modal.locator('[data-setting="terminal-text-size"]:focus').count()) === 1)

  // Terminal text size.
  const before = await termFontSize()
  await modal.getByRole('button', { name: 'Larger' }).click()
  await modal.getByRole('button', { name: 'Larger' }).click()
  await page.waitForTimeout(200)
  check('the terminal text grows', (await termFontSize()) === '15px', `${before} → ${await termFontSize()}`)
  const sizeGroup = modal.getByRole('group', { name: 'Terminal text size' })
  const sizeInput = sizeGroup.getByRole('spinbutton', { name: 'Terminal text size' })
  check('the size is shown', (await sizeInput.inputValue()) === '15')
  await sizeInput.fill('')
  await sizeInput.pressSequentially('19')
  check('typing keeps the intermediate digits until committed', (await sizeInput.inputValue()) === '19' && (await termFontSize()) === '15px')
  await sizeInput.press('Enter')
  check('Enter applies the typed value', (await termFontSize()) === '19px')
  await sizeInput.fill('99')
  await sizeInput.press('Tab')
  check('losing focus applies the closest allowed size', (await sizeInput.inputValue()) === '22' && (await termFontSize()) === '22px')
  await sizeGroup.getByRole('button', { name: 'Reset' }).click()
  check('Reset restores the default size', (await sizeInput.inputValue()) === '13')
  await sizeInput.fill('15')
  await sizeInput.press('Enter')
  // Lines a terminal keeps to scroll back to: 5,000 unless more are chosen.
  const scrollback = modal.getByRole('radiogroup', { name: 'Terminal scrollback' })
  check('a terminal keeps 5,000 lines by default', (await scrollback.getByRole('radio', { checked: true }).innerText()) === '5,000 lines')
  await scrollback.getByRole('radio', { name: '10,000 lines' }).click()
  check('more can be chosen', (await scrollback.getByRole('radio', { checked: true }).innerText()) === '10,000 lines')
  await shot('settings-2-dark.png')

  await modal.getByRole('button', { name: 'Appearance', exact: true }).click()
  const interfaceFont = modal.getByRole('textbox', { name: 'Interface font' })
  const editorFont = modal.getByRole('textbox', { name: 'Editor font' })
  await interfaceFont.fill('Georgia')
  await interfaceFont.press('Enter')
  check('the interface font applies immediately', (await page.evaluate(() => getComputedStyle(document.body).fontFamily)).startsWith('Georgia'))
  await modal.locator('[data-setting="app-font"]').getByRole('button', { name: 'Reset' }).click()
  check('reset restores the system font', (await interfaceFont.inputValue()) === '' &&
    !(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).startsWith('Georgia'))
  await interfaceFont.fill('Arial')
  await interfaceFont.press('Enter')
  await editorFont.fill('Courier New')
  await editorFont.press('Enter')
  await shot('settings-5-fonts.png')

  await modal.locator('.settings-nav').getByRole('button', { name: 'Agents', exact: true }).click()
  const statusHooks = modal.getByRole('checkbox', { name: 'Agent status hooks' })
  check('old settings enable status hooks', await statusHooks.isChecked())
  await statusHooks.uncheck()
  check('turning status hooks off is saved', await waitUntil(() => saved().settings?.agentStatusHooks === false))
  const standIn = join(userData, 'status-stand-in.cjs')
  writeFileSync(standIn, 'setInterval(() => {}, 1000)\n')
  const probeId = 's_status_probe'
  const probe = await page.evaluate(({ cwd, script, sessionId }) => window.oyakata.spawn({
    cwd, sessionId, vendor: 'claude', command: `node "${script}"`, cols: 80, rows: 25,
  }), { cwd: userData, script: standIn, sessionId: probeId })
  const probeSettings = join(userData, 'session-hooks', probeId, 'claude-settings.json')
  check('a new terminal uses activity with only the approval hook',
    probe.ok && probe.statusSource === 'activity' &&
    Object.keys(JSON.parse(readFileSync(probeSettings, 'utf8')).hooks).join(',') === 'PermissionRequest')
  await page.evaluate((id) => window.oyakata.stopProcess(id), probeId)
  await statusHooks.check()
  check('turning status hooks back on clears the override', await waitUntil(() => saved().settings?.agentStatusHooks === undefined))
  if (process.platform === 'win32') {
    const preset = modal.getByLabel('Shell preset')
    const shell = modal.getByRole('textbox', { name: 'Shell and its arguments' })
    const kept = async (command) => {
      for (const end = Date.now() + 5_000; Date.now() < end; await page.waitForTimeout(100)) {
        if (saved().settings?.shell === command) return true
      }
      return false
    }
    check('the shell preset starts at the system default', (await preset.inputValue()) === '')
    await preset.selectOption('powershell.exe -NoLogo')
    check('Windows PowerShell is a preset', (await shell.inputValue()) === 'powershell.exe -NoLogo' && await kept('powershell.exe -NoLogo'))
    await preset.selectOption('cmd.exe')
    check('Command Prompt is a preset', (await shell.inputValue()) === 'cmd.exe' && await kept('cmd.exe'))
    const gitBash = await page.evaluate(() => window.oyakata.findGitBash())
    if (gitBash) {
      const command = `"${gitBash}" --login -i`
      await preset.selectOption(command)
      check('Git Bash is a preset, started by the path found on this computer', (await shell.inputValue()) === command && await kept(command))
    } else {
      check('Git Bash is offered only where it is installed', (await preset.locator('option').allTextContents()).every((label) => label !== 'Git Bash'))
    }
    await shell.fill('cmd.exe /Q')
    await shell.press('Enter')
    check('a shell with custom arguments stays editable', (await preset.inputValue()) === 'custom' && await kept('cmd.exe /Q'))
    await shell.evaluate((element) => element.closest('.shell-row')?.scrollIntoView({ block: 'center' }))
    await shot('settings-windows-shell.png')
    await preset.selectOption('')
    check('restoring the system default clears the command', (await shell.inputValue()) === '' && await kept(undefined))
  }

  // New sessions: the agent the New session page starts with, and that agent's defaults.
  await modal.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  const startIn = modal.getByLabel('Start sessions in')
  check('new sessions start in chat by default', (await startIn.inputValue()) === 'chat')
  await startIn.selectOption('terminal')
  // One agent apart from the rest.
  await modal.locator('.settings-nav').getByRole('button', { name: 'Agents' }).click()
  const claudeView = modal.locator('[data-setting="agent-claude"]').getByLabel('Start sessions in')
  check('each agent goes by the global setting at first', (await claudeView.inputValue()) === '')
  await claudeView.selectOption('chat')
  check('one agent’s own choice is saved', await waitUntil(() => saved().settings?.sessionViews?.claude === 'chat'))
  await claudeView.selectOption('')
  check('going back to the global setting is not saved', await waitUntil(() => !('sessionViews' in saved().settings)))
  await claudeView.selectOption('chat')
  await modal.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  await modal.getByLabel('Agent', { exact: true }).selectOption('codex')
  const codexBox = modal.locator('.defaults-row:not(.project-defaults)', { hasText: 'Codex' })
  await codexBox.getByLabel('Model').fill('gpt-test-model')
  await codexBox.getByLabel('Permissions').selectOption('read-only')
  await shot('settings-3-new-sessions.png')
  await page.waitForTimeout(500)
  const s = saved().settings
  check('interface and editor fonts persist independently of the terminal', s.appFontFamily === 'Arial' &&
    s.editorFontFamily === 'Courier New' && s.terminalFontFamily === undefined)
  check('choosing terminal is saved', s.defaultSessionView === 'terminal')
  check('everything is saved at once', s.theme === 'dark' && s.terminalFontSize === 15 && s.terminalScrollback === 10000 && s.defaultVendor === 'codex', JSON.stringify(s))
  check(
    'the agent’s defaults are saved',
    JSON.stringify(s.newSessionDefaults?.codex) === JSON.stringify({ model: 'gpt-test-model', permission: 'read-only' }),
  )
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const form = page.locator('.new-page')
  await form.waitFor()
  check('the page starts with the chosen agent', (await form.locator('[aria-label="Agent"] [aria-checked="true"] .pi-label').innerText()) === 'Codex')
  check('and with its default model', (await form.locator('.model-chip').innerText()) === 'gpt-test-model')
  check('and its default permissions', (await form.locator('.permission-chip').innerText()) === 'Read only')
  check('terminal becomes the primary start action', (await form.locator('button.start').innerText()).includes('Start in the terminal'))
  check('chat is still available for this session', (await form.locator('.new-foot .link-button:not(.new-bot)').innerText()).includes('Start chat'))
  await form.getByRole('radio', { name: /^Claude/ }).click()
  check('an agent with its own choice starts that way on the New session page', (await form.locator('button.start').innerText()).includes('Start chat'), await form.locator('button.start').innerText())
  await form.getByRole('radio', { name: /^Codex/ }).click()
  await shot('settings-4-form-defaults.png')
  await form.getByRole('radio', { name: /^Claude/ }).click()
  check('another agent starts from its own defaults', (await form.locator('.model-chip').innerText()) === 'Default model')
  const shellChoice = form.getByRole('radio', { name: /^Shell/ })
  await shellChoice.press('Shift+F10')
  const agentMenu = form.getByRole('menu', { name: 'Agent options' })
  check('the agent menu opens from the keyboard', await agentMenu.isVisible())
  // The arrows go round its items, as in every other menu, and leave the agent row as it was.
  await page.keyboard.press('ArrowDown')
  check('ArrowDown stays on the agent menu’s item', await agentMenu.getByRole('menuitem', { name: 'Set as default' }).evaluate((el) => document.activeElement === el))
  check('and picks no other agent', (await form.getByRole('radio', { name: /^Claude/ }).getAttribute('aria-checked')) === 'true')
  await page.keyboard.press('Escape')
  check('Escape returns the focus to the agent row', !await agentMenu.isVisible() && await shellChoice.evaluate((el) => document.activeElement === el))
  await shellChoice.click({ button: 'right' })
  await shot('settings-4-agent-default.png')
  await agentMenu.getByRole('menuitem', { name: 'Set as default' }).click()
  check('making an agent the default leaves the open draft selected as it was', (await form.getByRole('radio', { name: /^Claude/ }).getAttribute('aria-checked')) === 'true')
  await page.locator('.pane', { has: form }).getByRole('button', { name: 'Cancel' }).click()

  // Back to the system theme.
  await page.getByRole('button', { name: 'Settings' }).click()
  await modal.locator('.settings-nav').getByRole('button', { name: 'New sessions' }).click()
  check('the default set from the form appears in Settings', (await modal.getByLabel('Agent', { exact: true }).inputValue()) === 'shell')
  await modal.locator('.settings-nav').getByRole('button', { name: 'Appearance' }).click()
  await modal.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Match the system' }).click()
  await page.waitForTimeout(500)
  check('returning to the system theme stores nothing', !('theme' in saved().settings))
  check('the window frame follows the system again', (await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)) === 'system')

  // Language: Japanese turns the app's own words into Japanese at once; "Match the system" goes back (English here).
  await modal.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: '日本語' }).click()
  await page.waitForTimeout(500)
  check('choosing 日本語 is saved', saved().settings.language === 'ja')
  const jaNav = await page.locator('.modal.settings .settings-nav button').allInnerTexts()
  check('the settings speak Japanese', jaNav.join(',') === '一般,外観,新しいセッション,エージェント,スマートフォン,ターミナル,ブラウザー', jaNav.join(','))
  check('so does the sidebar', (await page.locator('.side-new').innerText()).includes('新しいセッション'))
  check('the page says it is Japanese', (await page.evaluate(() => document.documentElement.lang)) === 'ja')
  await modal.locator('.settings-nav').getByRole('button', { name: '一般', exact: true }).click()
  check('the update channels are in Japanese', await channelWords() === '安定版（おすすめ） | 最新版 | 出てから 1 日たち、大きな問題が見つからなかったバージョンを受け取ります。', await channelWords())
  const updateModeRow = modal.locator('[data-setting="update-mode"]')
  check('the Japanese update label and note match the choices',
    await updateModeRow.locator('.setting-name').innerText() === '自動アップデート' &&
    (await updateModeRow.locator('.setting-note').innerText()).includes('［アップデートの通知のみ］'))
  check('the automatic update choices are in Japanese', (await modal.locator('#update-mode option').allTextContents()).join(',') === '自動的にダウンロード,アップデートの通知のみ,オフ')
  await shot('settings-5-japanese.png')
  await channelSetting.scrollIntoViewIfNeeded()
  await offer('ready', { missingRoom: 612e6 })
  check('the space an update is short of is said in Japanese', await topBarSays('アップデートには、あと 650 MB の空き容量が必要です · 再起動') === 'アップデートには、あと 650 MB の空き容量が必要です · 再起動')
  check('the settings give the amount to free in Japanese', await modal.locator('.update-status').innerText() === '1.2.3 をインストールするための空き容量が、ディスクに足りません。あと 650 MB 空けてから再起動してください。')
  await modal.locator('.update-status').scrollIntoViewIfNeeded()
  await shot('settings-update-no-room-ja.png')
  await offer('ready', { missingRoom: 612e6, missingOn: 'D:' })
  check('and on which drive', await topBarSays('アップデートには、D: にあと 650 MB の空き容量が必要です · 再起動') === 'アップデートには、D: にあと 650 MB の空き容量が必要です · 再起動')
  check('the Japanese settings also name the drive', await modal.locator('.update-status').innerText() === '1.2.3 をインストールするための空き容量が、D: に足りません。あと 650 MB 空けてから再起動してください。')
  await shot('settings-update-no-room-drive-ja.png')
  await offer('downloading', { percent: 12, again: true })
  check('and that it is downloaded again', await topBarSays('アップデート 1.2.3 をもう一度ダウンロード中…') === 'アップデート 1.2.3 をもう一度ダウンロード中…')
  await shot('settings-update-again-ja.png')
  await offer('none')
  await channelSetting.scrollIntoViewIfNeeded()
  await shot('settings-update-channel-ja.png')
  await modal.getByRole('searchbox', { name: '設定を検索' }).fill('巻き戻し')
  await modal.getByRole('button', { name: 'ターミナルの巻き戻し ターミナル', exact: true }).click()
  check('Japanese search opens Terminal with the saved scrollback selected',
    (await modal.locator('[data-setting="terminal-scrollback"]:focus').count()) === 1 &&
    (await modal.locator('[data-setting="terminal-scrollback"] [aria-checked=true]').innerText()).includes('10,000'))
  await modal.getByRole('button', { name: 'ターミナル', exact: true }).click()
  await shot('settings-terminal-ja.png', { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
  await modal.getByRole('searchbox', { name: '設定を検索' }).fill('終了するとき')
  await modal.getByRole('button', { name: '終了するときに、ダウンロード済みのアップデートをインストール 一般', exact: true }).click()
  check('the update setting is also searchable by its Japanese name', (await modal.locator('[data-setting="install-update"]:focus').count()) === 1)
  await modal.getByRole('searchbox', { name: '設定を検索' }).fill('開始形式')
  await modal.getByRole('button', { name: 'セッションの開始形式 新しいセッション' }).click()
  check('a Japanese search opens the corresponding setting', (await modal.locator('[data-setting="session-view"]:focus').count()) === 1)
  await modal.getByRole('button', { name: '外観', exact: true }).click()
  await page.locator('.modal.settings').getByRole('radiogroup', { name: '言語' }).getByRole('radio', { name: 'システムに合わせる' }).click()
  await page.locator('.side-new', { hasText: 'New session' }).waitFor().catch(() => {})
  check('back to the system language stores nothing, and shows English here', await waitUntil(() => !('language' in saved().settings)) && (await page.locator('.side-new').innerText()).includes('New session'))

  // Started again with the dark theme saved: the window is made dark before the page has
  // read anything, so it does not show white first.
  await page.locator('.modal.settings').getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click()
  await page.waitForTimeout(500)
  await app.close()
  closed = true
  const again = await electron.launch(launchOptions)
  try {
    // electron.launch does not wait for the window; this does.
    const first = await again.firstWindow()
    const made = await again.evaluate(({ BrowserWindow, nativeTheme }) => ({ background: BrowserWindow.getAllWindows()[0]?.getBackgroundColor(), source: nativeTheme.themeSource }))
    check('started with the dark theme saved, the window is made dark', made.background?.toLowerCase() === '#141414' && made.source === 'dark', JSON.stringify(made))
    // The page is told the theme in its address, so it has it before anything is read or drawn;
    // when its document has loaded (before the saved state is read) it is dark already.
    await first.waitForLoadState('domcontentloaded')
    const start = await first.evaluate(() => ({ asked: new URLSearchParams(location.search).get('theme'), theme: document.documentElement.dataset.theme ?? '(none)', background: getComputedStyle(document.body).backgroundColor }))
    const brightness = (c) => c.match(/\d+/g).slice(0, 3).map(Number).reduce((a, b) => a + b, 0) / 3
    check('and the page is given the theme and draws dark from the start', start.asked === 'dark' && start.theme === 'dark' && brightness(start.background) < 48, JSON.stringify(start))
    // Reloading from the ☰ menu tells the page the theme in use then, not the one it started with.
    await first.getByRole('button', { name: 'Settings' }).click()
    check('the opt-out survives a restart', !await first.getByRole('checkbox', { name: 'Share usage data' }).isChecked())
    await first.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
    check('both font choices survive an app restart', (await first.getByRole('textbox', { name: 'Interface font' }).inputValue()) === 'Arial' &&
      (await first.getByRole('textbox', { name: 'Editor font' }).inputValue()) === 'Courier New')
    check('both appearance choices survive an app restart', (await first.getByLabel('Accent color').inputValue()) === 'blue' &&
      (await first.getByLabel('Interface density').inputValue()) === 'compact')
    await first.locator('.modal.settings').getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).click()
    await first.waitForFunction(() => document.documentElement.dataset.theme === 'light')
    check('the accent follows the light palette',
      (await first.getByRole('radio', { name: 'Light' }).evaluate((button) => getComputedStyle(button).backgroundColor)) === 'rgb(42, 93, 159)')
    check('blue and orange survive a restart, darker in the light theme',
      (await first.getByLabel('Diff colors').inputValue()) === 'blue-orange' && (await countColors(first)) === 'rgb(29, 78, 216) / rgb(166, 75, 6)', await countColors(first))
    await first.getByLabel('Diff colors').selectOption({ label: 'Red & green' })
    check('red and green again is not saved', await waitUntil(() => saved().settings && !('diffColors' in saved().settings), first))
    await first.getByLabel('Accent color').selectOption({ label: 'Default' })
    await first.getByLabel('Interface density').selectOption({ label: 'Standard' })
    check('restoring the appearance defaults clears both settings', await waitUntil(() =>
      saved().settings?.accentColor === undefined && saved().settings?.interfaceDensity === undefined, first))
    await first.keyboard.press('Escape')
    await first.waitForTimeout(500)
    await first.evaluate(() => window.oyakata.menuAction('reload'))
    await first.waitForURL(/theme=light/, { timeout: 10_000 }).catch(() => {})
    check('a reload is told the theme in use then', new URL(first.url()).searchParams.get('theme') === 'light', first.url())
    // The state is the main process's: a change is kept there at once, so a reload right after it
    // (before it is written) finds it.
    await first.waitForSelector('.sidebar')
    await first.getByRole('button', { name: 'Settings' }).click()
    await first.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
    await first.locator('.modal.settings').getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click()
    await first.waitForTimeout(120)
    await first.evaluate(() => window.oyakata.menuAction('reload'))
    await first.waitForURL(/theme=dark/, { timeout: 10_000 }).catch(() => {})
    await first.waitForSelector('.sidebar')
    check('a change reloaded at once is kept', new URL(first.url()).searchParams.get('theme') === 'dark' && (await first.evaluate(() => document.documentElement.dataset.theme)) === 'dark', first.url())
    await first.getByRole('button', { name: 'New session', exact: true }).click()
    check('the agent chosen as default is selected after the app restarts',
      (await first.locator('.new-page').getByRole('radio', { name: /^Shell/ }).getAttribute('aria-checked')) === 'true')
  } finally {
    await again.close()
  }
} finally {
  if (!closed) await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

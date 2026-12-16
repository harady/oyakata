// End-to-end check of dragging the tab of a window made for it into another window: the other window
// takes it where it takes its own tabs, the window it leaves closes, the session runs on and an
// unsent message stays; let go elsewhere, nothing changes; a sleeping workbench is not woken.
//
//   pnpm build && node e2e/tab-drag-back.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus. The drags
// are events made here, as the real pointer belongs to whoever uses the computer.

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
// Claude Code, as far as a chat nobody writes to goes.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, `if (process.argv[2] === 'auth') console.log('{"loggedIn":true}')
else if (process.argv[2] === '--version') console.log('2.1.0 (Claude Code)')
else process.stdin.resume()
`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: work, title: 'One', createdAt: 1 },
      { id: 's_two', vendor: 'shell', cwd: work, title: 'Two', createdAt: 2 },
      { id: 's_three', vendor: 'shell', cwd: work, title: 'Three', createdAt: 3 },
      { id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 4, view: 'chat', chatOnly: true, launch: { permission: 'default' }, chosenPermission: 'default' },
    ],
    workbenches: [
      { id: 'wb_asleep', name: 'Asleep', asleep: true, layout: { kind: 'pane', id: 'p_0', sessionId: 's_three' } },
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
      { id: 'wb_two', name: 'Two', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' }, from: { workbenchId: 'wb_main', paneId: 'p_1' } },
      { id: 'wb_chat', name: 'Chat', layout: { kind: 'pane', id: 'p_3', sessionId: 's_chat' }, from: { workbenchId: 'wb_main', paneId: 'p_1' } },
    ],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${agent}"` }, shell: `"${process.execPath}" "${shell}"` },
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
const open = async (page, id) => {
  const opened = app.waitForEvent('window', { timeout: 15_000 })
  await page.evaluate((wb) => window.oyakata.openWindow(wb), id)
  const made = await opened
  await made.waitForSelector('.pane .tab')
  return made
}
const drag = (page, title, type) =>
  page.locator('.pane .tab', { hasText: title }).evaluate((tab, name) => void tab.dispatchEvent(new DragEvent(name, { bubbles: true, dataTransfer: new DataTransfer() })), type)
/** Drops on the first element found, at this part of its width. */
const drop = (page, selector, across) =>
  page.locator(selector).first().evaluate((el, part) => {
    const r = el.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, clientX: r.left + r.width * part, clientY: r.top + r.height / 2, dataTransfer: new DataTransfer() }
    el.dispatchEvent(new DragEvent('dragover', at))
    el.dispatchEvent(new DragEvent('drop', at))
  }, across)
const places = (page) => page.locator('.drop-target').count()
const asleep = () => saved().workbenches.find((w) => w.id === 'wb_asleep')?.asleep === true
try {
  const main = await app.firstWindow()
  const errors = []
  main.on('pageerror', (e) => errors.push(e.message))
  await main.waitForSelector('.pane .tab')
  const two = await open(main, 'wb_two')
  const chat = await open(main, 'wb_chat')
  await until(async () => (await text(two)).includes('shell-ready s_two'))
  await two.locator('.pane .xterm').click()
  await two.keyboard.type('typed before\r')
  await until(async () => (await text(two)).includes('said: typed before'))

  await drag(main, 'One', 'dragstart')
  await two.waitForTimeout(400)
  check('a tab of an ordinary window is not offered to the others', (await places(two)) === 0)
  await drag(main, 'One', 'dragend')

  await drag(two, 'Two', 'dragstart')
  check('while a moved tab is dragged, the other windows have places to drop it', await until(async () => (await places(main)) === 1 && (await places(chat)) === 1))
  await drag(two, 'Two', 'dragend')
  check('let go elsewhere, those go and nothing has moved', await until(async () => (await places(main)) === 0 && (await places(chat)) === 0) && app.windows().length === 3 && saved().workbenches.length === 4)

  // Onto the tabs, before the first.
  await drag(two, 'Two', 'dragstart')
  await until(async () => (await places(main)) === 1)
  await drop(main, '.pane .tab', 0.1)
  check('dropped on the tabs, it is one of them, where it was dropped, and its window is gone', await until(async () => (await tabsIn(main)).join() === 'Two,One' && app.windows().length === 2 && saved().workbenches.length === 3), `${await tabsIn(main)} / ${app.windows().length}`)
  check('the third window offers no place any more', (await places(chat)) === 0 && (await places(main)) === 0)
  check('its session runs on', await until(async () => (await text(main)).includes('said: typed before') && (await text(main)).split('shell-ready s_two').length === 2))
  await main.locator('.pane .xterm').first().click()
  await main.keyboard.type('typed after\r')
  check('and can be typed in', await until(async () => (await text(main)).includes('said: typed after')))

  // A chat with a message begun, onto the side of a pane.
  const box = (page) => page.locator('.pane .chat textarea')
  await box(chat).fill('not sent yet')
  await drag(chat, 'Chat', 'dragstart')
  await until(async () => (await places(main)) === 1)
  await drop(main, '.drop-target', 0.95)
  check('dropped on the side of a pane, it gets a pane there', await until(async () => (await main.locator('.pane').count()) === 2 && app.windows().length === 1 && (await main.locator('.pane').nth(1).locator('.tab-title').innerText()) === 'Chat'), `${await tabsIn(main)} / ${app.windows().length}`)
  check('with the message begun', await until(async () => (await box(main).inputValue()) === 'not sent yet'))
  await shot(main, 'tab-drag-back.png')
  await main.waitForTimeout(800)
  check('the sleeping workbench sleeps on', asleep() && saved().workbenches.map((w) => w.name).join() === 'Asleep,Main', JSON.stringify(saved().workbenches.map((w) => [w.name, !!w.asleep])))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'tab drag back end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

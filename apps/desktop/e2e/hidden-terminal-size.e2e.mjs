// End-to-end check of a terminal drawn in two windows, out of sight in one of them: shown there later,
// it has all its lines. The app's window draws the sessions of every workbench from the start, at a
// size of its own; another window that shows one sets the size its program prints for.
//
//   pnpm build && node e2e/hidden-terminal-size.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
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
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
      { id: 'wb_two', name: 'Second', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' } },
      { id: 'wb_three', name: 'Third', layout: { kind: 'pane', id: 'p_3', sessionId: 's_three' } },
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
const termText = async (page) => (await page.locator('.pane .xterm-rows').first().innerText().catch(() => '')).replace(/\s+$/gm, '')
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome },
  })
let app = await launch()
const text = (page) => page.locator('.pane .xterm-rows').allInnerTexts().then((all) => all.join('\n'))
const lines = (id, n) => [`shell-ready ${id}`, ...Array.from({ length: n }, (_, i) => [`line ${i}`, `said: line ${i}`]).flat()]
const drawn = async (page) => (await text(page)).split('\n').map((l) => l.trim()).filter(Boolean)
try {
  const main = await app.firstWindow()
  await main.waitForSelector('.pane .tab')
  check('the window draws a terminal of another workbench from the start', await until(async () => (await main.locator('.xterm').count()) === 3))
  // Once, and with the other window's page loaded again meanwhile, which draws its terminal anew.
  for (const [id, title, wb, reload] of [['s_two', 'Two', 'wb_two', false], ['s_three', 'Three', 'wb_three', true]]) {
    const opened = app.waitForEvent('window', { timeout: 15_000 })
    await main.evaluate((w) => window.oyakata.openWindow(w), wb)
    const other = await opened
    await until(async () => (await text(other)).includes(`shell-ready ${id}`))
    await other.locator('.pane .xterm').click()
    // Each once the one before is answered: the terminal echoes what is typed on its own, between the letters of an answer still being printed.
    for (let i = 0; i < 3; i++) {
      await other.keyboard.type(`line ${i}\r`)
      await until(async () => (await drawn(other)).at(-1) === `said: line ${i}`)
    }
    const all = lines(id, 3).slice(-40).join()
    check(`another window shows ${title}`, await until(async () => (await drawn(other)).slice(-40).join() === all), (await drawn(other)).slice(-3).join(' | '))
    if (reload) {
      await other.evaluate(() => window.oyakata.menuAction('reload'))
      await other.waitForTimeout(1500)
      check('and again, its page loaded again', await until(async () => (await drawn(other)).slice(-40).join() === all))
    }
    await main.locator('.sidebar .session', { hasText: title }).click()
    await main.locator('.pane .tab', { hasText: title }).waitFor()
    check(`shown in the first window too, ${title} has the same lines${reload ? ', after the reload' : ''}`, await until(async () => (await drawn(main)).slice(-40).join() === all, 4000), JSON.stringify((await drawn(main)).slice(0, 6)))
    await main.locator('.pane .xterm').first().click()
    await main.keyboard.type('from the first\r')
    check('what is typed there shows in both', await until(async () => (await drawn(main)).at(-1) === 'said: from the first' && (await drawn(other)).at(-1) === 'said: from the first'), `${(await drawn(main)).at(-1)} / ${(await drawn(other)).at(-1)}`)
  }
} finally {
  check('the app closes at the end', await closeApp(app, 'hidden terminal size end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

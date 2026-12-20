// F6 and Shift+F6 take the keyboard round the areas of the window: the sidebar, the conversation,
// its message box and the side panel. A dialog keeps the keyboard to itself, and a full-screen
// program in a shell (vim, say) keeps the key. Nothing here touches the mouse but one click on a tab.
//
// Runs hidden like keyboard-only.e2e.mjs. No real agent is started: the Claude Code command is a
// small stand-in, and the shell is a script that shows a full-screen screen.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
setInterval(() => {}, 1000)
`

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await wait(100)
  }
  return false
}

const userData = tempFolder()
const project = join(userData, 'projects', 'frontend')
mkdirSync(project, { recursive: true })
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, standIn)
// A shell that writes down the keys it is sent, as a program that takes F6 itself would read them.
const received = join(userData, 'keys-received.log')
const shell = join(userData, 'key-shell.mjs')
writeFileSync(shell, `
import { appendFileSync } from 'node:fs'
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdout.write('A SHELL WAITING\\r\\n')
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(received)}, JSON.stringify(d) + '\\n'))
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_one', vendor: 'claude', cwd: project, title: 'First chat', createdAt: 1, view: 'chat', chatOnly: true },
    { id: 's_shell', vendor: 'shell', cwd: project, title: 'Full screen shell', createdAt: 2 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: 's_one', tabs: ['s_one', 's_shell'] } }],
  activeWorkbenchId: 'wb_main',
  settings: {
    shell: `"${process.execPath}" "${shell}"`,
    commands: { claude: `node "${fake}"`, codex: 'sample-not-installed', grok: 'sample-not-installed', antigravity: 'sample-not-installed' },
  },
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  const box = page.locator('.pane .chat .composer-box textarea')
  await box.waitFor()
  await wait(1000)
  /** The area the keyboard is in, as the window's own parts name them. */
  const area = () => page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'nowhere'
    if (el.closest('.sidebar')) return 'sidebar'
    if (el.closest('.right-side')) return 'side'
    if (el.closest('.composer-box')) return 'composer'
    if (el.closest('.pane')) return 'conversation'
    return 'elsewhere'
  })
  const goes = async (keys, expected) => {
    for (const [key, want] of keys.map((k, i) => [k, expected[i]])) {
      await page.keyboard.press(key)
      const ok = await until(async () => (await area()) === want, 3000)
      if (!ok) return `${key} should reach ${want}, the keyboard is in ${await area()}`
    }
    return ''
  }

  await box.focus()
  await page.keyboard.press(command('Control+Shift+L'))
  await page.locator('.right-side').waitFor()
  await box.focus()

  // Round: message box, side panel, sidebar, conversation, message box.
  const forward = await goes(['F6', 'F6', 'F6', 'F6'], ['side', 'sidebar', 'conversation', 'composer'])
  check('F6 goes round the four areas in order', forward === '', forward)
  const backward = await goes(['Shift+F6', 'Shift+F6', 'Shift+F6', 'Shift+F6'], ['conversation', 'sidebar', 'side', 'composer'])
  check('Shift+F6 goes round the other way', backward === '', backward)

  // A ring shows where the keyboard is in the conversation, which is not a control.
  await page.keyboard.press('Shift+F6')
  await until(async () => (await area()) === 'conversation')
  const ring = await page.evaluate(() => {
    const el = document.activeElement
    if (!el?.classList.contains('chat-list')) return `not the conversation: ${el?.className}`
    const s = getComputedStyle(el)
    return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? 'ring' : 'no ring'
  })
  check('the conversation shows a ring while it has the keyboard', ring === 'ring', ring)
  await page.keyboard.press('F6')
  await until(async () => (await area()) === 'composer')
  check('the conversation does not stay a place to click into', await page.evaluate(() => !document.querySelector('.chat-list')?.hasAttribute('tabindex')))

  // Each area gives the keyboard back to the control that had it.
  await page.keyboard.press('F6')
  await until(async () => (await area()) === 'side')
  await page.keyboard.press('F6')
  await until(async () => (await area()) === 'sidebar')
  await page.keyboard.press('Tab')
  const second = await page.evaluate(() => {
    document.activeElement?.setAttribute('data-was-here', 'yes')
    return document.activeElement?.textContent?.slice(0, 40) ?? ''
  })
  await page.keyboard.press('F6')
  await until(async () => (await area()) === 'conversation')
  await page.keyboard.press('Shift+F6')
  await until(async () => (await area()) === 'sidebar')
  check('the sidebar gives the keyboard back to the row it was on', await page.evaluate(() => document.activeElement?.getAttribute('data-was-here') === 'yes'), second)

  // A dialog keeps the keyboard.
  await box.focus()
  await page.keyboard.press(command('Control+,'))
  const settings = page.locator('.modal.settings')
  await settings.waitFor()
  await until(() => settings.evaluate((el) => el.contains(document.activeElement)))
  await page.keyboard.press('F6')
  await page.keyboard.press('Shift+F6')
  await wait(300)
  check('F6 does not take the keyboard out of the settings', await settings.evaluate((el) => el.contains(document.activeElement)), await area())
  await page.keyboard.press('Escape')
  await until(async () => (await settings.count()) === 0)

  // A shell with a full-screen program keeps F6; one at its prompt does not.
  await page.locator('.tab-row .tab', { hasText: 'Full screen shell' }).click()
  const typing = page.locator('.pane .xterm-helper-textarea')
  await typing.first().waitFor({ state: 'attached' })
  await page.locator('.pane .xterm-rows').getByText(/A SHELL WAITING/).waitFor({ timeout: 30_000 })
  // The window of the app shows what the terminal is sent, so the full-screen screen is sent the way a
  // program turns it on (a pseudo-terminal of an older Windows keeps that from reaching the app).
  const screen = (data) => app.evaluate(({ BrowserWindow }, text) => BrowserWindow.getAllWindows()[0].webContents.send('pty:data', 's_shell', text, false), data)
  const inTerminal = () => page.evaluate(() => !!document.activeElement?.closest('.xterm'))
  const focusTerminal = () => page.evaluate(() => document.querySelector('.pane .xterm-helper-textarea')?.focus())
  await focusTerminal()
  check('the keyboard is in the terminal', await inTerminal())
  // At its prompt a shell does not keep F6.
  await page.keyboard.press('F6')
  check('F6 leaves a shell that is at its prompt', await until(async () => !(await inTerminal())), await area())
  await focusTerminal()
  await screen('\x1b[?1049h\x1b[HA FULL SCREEN PROGRAM')
  await page.locator('.pane .xterm-rows').getByText(/A FULL SCREEN PROGRAM/).waitFor({ timeout: 10_000 })
  await wait(300)
  await page.keyboard.press('F6')
  await wait(500)
  check('F6 stays in a terminal that shows a full-screen program', await inTerminal(), await area())
  check('and reaches the program', await until(async () => existsSync(received) && readFileSync(received, 'utf8').includes('[17~')), existsSync(received) ? readFileSync(received, 'utf8').slice(0, 200) : 'no keys received')
  await screen('\x1b[?1049l')
  await wait(500)
  await page.keyboard.press('F6')
  check('once the program is gone F6 leaves the terminal', await until(async () => !(await inTerminal())), await area())
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

// The keyboard alone: where it goes when a conversation starts, when a card is answered, and when
// the settings open and close. Nothing here touches the mouse; keys go straight to the page.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small
// stand-in that asks for a permission.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const standIn = `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let rest = ''
let asked = false
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user' || asked) continue
    asked = true
    out({ type: 'control_request', request_id: 'w1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, tool_use_id: 'toolu_w1' } })
  }
})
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
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_one', vendor: 'claude', cwd: project, title: 'First chat', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p1', sessionId: 's_one' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${fake}"`, codex: 'sample-not-installed', grok: 'sample-not-installed', antigravity: 'sample-not-installed' } },
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await wait(1500)
  /** Where the keyboard is, as text. */
  const focused = () => page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'nowhere'
    return `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`
  })
  const inBox = () => page.evaluate(() => document.activeElement?.matches('.chat .composer-box textarea') ?? false)

  // A new session, started with Enter: the keyboard goes to the chat's message box.
  await page.keyboard.press(command('Control+n'))
  await page.locator('.new-page textarea').first().waitFor()
  await page.keyboard.type('please run the tests')
  await page.keyboard.press('Enter')
  check('a chat started with Enter has the keyboard in its message box', await until(inBox), await focused())

  // A permission card answered with the keyboard: Enter on Yes, and the keyboard is back in the box.
  const card = page.locator('.composer .approval')
  await card.waitFor({ timeout: 20_000 })
  let onYes = false
  for (let i = 0; i < 8 && !onYes; i++) {
    await page.keyboard.press('Shift+Tab')
    onYes = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Yes')
  }
  check('Shift+Tab from the message box reaches the Yes button of the card', onYes)
  await page.keyboard.press('Enter')
  check('answering the card with Enter takes it away', await until(async () => (await card.count()) === 0))
  check('and leaves the keyboard in the message box, not nowhere', await until(inBox), await focused())

  // The settings: the keyboard goes in, stays in, and goes back.
  await page.keyboard.press(command('Control+,'))
  const settings = page.locator('.modal.settings')
  await settings.waitFor()
  check('opening the settings with the keyboard puts it inside them', await until(() => settings.evaluate((el) => el.contains(document.activeElement))), await focused())
  let outside = 0
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    if (!(await settings.evaluate((el) => el.contains(document.activeElement)))) outside++
  }
  check('Tab goes round inside the settings and never reaches the chat behind', outside === 0, `${outside} stops outside`)
  let outsideBack = 0
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Shift+Tab')
    if (!(await settings.evaluate((el) => el.contains(document.activeElement)))) outsideBack++
  }
  check('and so does Shift+Tab', outsideBack === 0, `${outsideBack} stops outside`)
  await page.keyboard.press('Escape')
  check('Esc closes the settings', await until(async () => (await settings.count()) === 0))
  check('and the keyboard goes back to the message box', await until(inBox), await focused())

  // The New session page: where the keyboard is seen, Ctrl+N when it is open, and Ctrl+W to leave it.
  await page.keyboard.press(command('Control+n'))
  const newPage = page.locator('.new-page')
  await newPage.waitFor()
  await page.keyboard.press('Shift+Tab')
  const ring = await page.evaluate(() => {
    const el = document.activeElement
    if (!el?.classList.contains('pick-item')) return `not a list item: ${el?.className}`
    const s = getComputedStyle(el)
    return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? 'ring' : 'no ring'
  })
  check('a folder or agent of the New session page shows where the keyboard is', ring === 'ring', ring)
  await page.keyboard.press(command('Control+n'))
  check('Ctrl+N with the page open takes the keyboard back to its message box', await until(() => page.evaluate(() => document.activeElement?.matches('.new-page textarea') ?? false)), await focused())
  await page.keyboard.press(command('Control+w'))
  check('Ctrl+W closes the page without starting a session', await until(async () => (await newPage.count()) === 0))
  check('and the keyboard goes to the message box of the chat shown then', await until(inBox), await focused())

  // The jump palette: Tab does not leave it.
  await page.keyboard.press(command('Control+j'))
  const palette = page.locator('.palette')
  await palette.waitFor()
  let outsidePalette = 0
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    if (!(await palette.evaluate((el) => el.contains(document.activeElement)))) outsidePalette++
  }
  check('Tab goes round inside the jump palette and never reaches the app behind', outsidePalette === 0, `${outsidePalette} stops outside`)
  await page.keyboard.press('Escape')
  check('Esc closes the jump palette', await until(async () => (await palette.count()) === 0))

  // A session tab's menu (and from it the quick commands) opens from the keyboard.
  const tab = page.locator('.tab.on').first()
  await tab.focus()
  await page.keyboard.press('Shift+F10')
  const tabMenu = page.locator('.tab-menu:not(.quick-commands-menu)')
  await tabMenu.waitFor()
  check('Shift+F10 on a tab opens its menu with the keyboard inside it', await until(() => tabMenu.evaluate((el) => el.contains(document.activeElement))), await focused())
  await page.keyboard.press('Escape')
  check('Esc closes the tab menu', await until(async () => (await tabMenu.count()) === 0))
  check('and the keyboard goes back to the tab', await until(() => tab.evaluate((el) => el === document.activeElement)), await focused())
  await page.keyboard.press('Shift+F10')
  await tabMenu.waitFor()
  // The arrows move in it as in every other menu, into the workbench list and back.
  const onItem = () => page.evaluate(() => document.activeElement?.closest('.menu-item')?.textContent?.trim() ?? '')
  const firstItem = await onItem()
  await page.keyboard.press('ArrowDown')
  const nextItem = await onItem()
  check('ArrowDown moves to the next item of the tab menu', nextItem !== '' && nextItem !== firstItem, `${firstItem} -> ${nextItem}`)
  await page.keyboard.press('ArrowUp')
  check('and ArrowUp back', (await onItem()) === firstItem, await onItem())
  const moveTo = tabMenu.locator('.menu-item', { hasText: /^Move to workbench/ }).first()
  await moveTo.focus()
  await page.keyboard.press('ArrowRight')
  const workbenchList = tabMenu.getByRole('menu', { name: 'Move to workbench' })
  check('ArrowRight opens Move to workbench with the keyboard inside it', await until(() => workbenchList.evaluate((el) => el.contains(document.activeElement)).catch(() => false)), await focused())
  await page.keyboard.press('ArrowLeft')
  check('and ArrowLeft goes back to it', await until(() => moveTo.evaluate((el) => el === document.activeElement)), await focused())
  // The Terminal group holds it; Enter opens that group, as a click does.
  const terminalGroup = tabMenu.locator('.menu-item', { hasText: /^Terminal/ }).first()
  if ((await terminalGroup.count()) > 0) {
    await terminalGroup.focus()
    await page.keyboard.press('Enter')
  }
  const quick = tabMenu.locator('.menu-item', { hasText: /quick commands/i })
  const hasQuick = (await quick.count()) > 0
  check('the tab menu lists the quick commands', hasQuick)
  if (hasQuick) {
    await quick.focus()
    await page.keyboard.press('Enter')
    const qc = page.locator('.quick-commands-menu')
    await qc.waitFor()
    check('the quick commands window takes the keyboard', await until(() => qc.evaluate((el) => el.contains(document.activeElement))), await focused())
    await page.keyboard.press('Escape')
    check('Esc closes the quick commands window', await until(async () => (await qc.count()) === 0))
  }
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

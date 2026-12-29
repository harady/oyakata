// Lines chosen in a file go to the session that is shown as a terminal: put into its input box as
// one paste, never with Enter. Where it could press a key instead (something is asked, no box is
// shown, or a paste is not taken as one), nothing is put in and the text is copied.
//
//   pnpm build && node e2e/reference-terminal.e2e.mjs
//
// Runs hidden like the other checks, with a stand-in that draws what it is told to and writes down
// what reaches it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'work')
mkdirSync(join(work, 'src'), { recursive: true })
// The second line holds what ends a paste, and a key.
writeFileSync(join(work, 'src', 'reference.ts'), 'const first = 10\nconst second = 20 //\x1b[201~\x03\nconst third = 30\n')
const got = join(userData, 'got.txt')
const show = join(userData, 'show.txt')
writeFileSync(got, '')
writeFileSync(show, 'box')
const standIn = join(userData, 'listening-agent.mjs')
// Claude Code's screens, by name. All but the last take a paste as one.
writeFileSync(standIn, `import { appendFileSync, readFileSync } from 'node:fs'
process.stdin.setRawMode(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(got)}, d))
const rule = '─'.repeat(40)
const box = (...inside) => [rule, ...inside, rule]
const screens = {
  box: ['box', ...box('❯ ')],
  busy: ['busy', '✻ Working… (esc to interrupt)', ...box('❯ a draft written meanwhile', '  on two lines')],
  asks: ['asks', 'Do you want to proceed?', '❯ 1. Yes', '  2. No', '', 'Enter to select · Esc to cancel'],
  list: ['list', ...box('❯ 1. Default', '  2. Another')],
  blank: [],
  plain: ['plain', ...box('❯ ')],
}
let shown
setInterval(() => {
  const name = readFileSync(${JSON.stringify(show)}, 'utf8')
  if (name === shown || !screens[name]) return
  shown = name
  process.stdout.write((name === 'plain' ? '\\x1b[?2004l' : '\\x1b[?2004h') + '\\x1b[2J\\x1b[H' + screens[name].join('\\r\\n'))
}, 100)
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_term', vendor: 'claude', cwd: work, title: 'In a terminal', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_term' } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${standIn}'` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn().catch(() => false)) return true
    await page.waitForTimeout(100)
  }
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude') } })
const page = await app.firstWindow()
page.on('pageerror', (e) => console.log('pageerror', e.message))

try {
  const drawn = () => page.locator('.pane .xterm .xterm-rows').first().innerText()
  await page.waitForSelector('.pane .xterm')
  const showing = async (name) => {
    writeFileSync(show, name)
    return until(page, async () => name === 'blank' ? !(await drawn()).trim() : (await drawn()).startsWith(name), 30000)
  }
  check('the stand-in runs in the terminal', await showing('box'))

  // What it says is kept, in place of a box that would stop the run.
  await page.evaluate(() => { window.__said = []; window.alert = (m) => { window.__said.push(String(m)) } })
  const said = () => page.evaluate(() => window.__said)
  const quote = async (item) => {
    writeFileSync(got, '')
    // The keys for finding a file are the terminal's while it has the keyboard: opened from the list.
    const side = page.locator('.right-side')
    if (!await side.isVisible()) await page.keyboard.press(command('Control+Shift+L'))
    await side.locator('.file-row[data-path="src"]').waitFor()
    const row = side.locator('.file-row[data-path="src/reference.ts"]')
    if (!await row.isVisible()) await side.locator('.file-row[data-path="src"]').click()
    await row.click()
    const line = page.locator('.pane .file-editor .view-line').filter({ hasText: 'first' })
    await line.click()
    await page.keyboard.press(command('Control+Home'))
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await line.click({ button: 'right', position: { x: 12, y: 8 } })
    const action = page.getByRole('menuitem', { name: item })
    await action.waitFor()
    await page.waitForTimeout(100)
    await action.click()
  }
  // What was typed there, without what the terminal answers by itself.
  const received = () => readFileSync(got, 'utf8').replace(/\x1b\[[?>]?[\d;]*[cnR]|\x1b\[[IO]/g, '')

  const whole = '\x1b[200~> @src/reference.ts#L1-2\r> const first = 10\r> const second = 20 //[201~\r\r\x1b[201~'
  for (const name of ['box', 'busy']) {
    check(`the stand-in shows: ${name}`, await showing(name))
    await quote(/Quote selection in chat/)
    check(`${name}: the selected lines arrive as one paste, with what would end it taken out and no Enter`,
      await until(page, async () => received() === whole), JSON.stringify(received()))
    check(`${name}: the terminal is shown again, with the keyboard`, await until(page, () => page.evaluate(() => !!document.activeElement?.closest('.pane .xterm'))))
  }
  await captureWindow(app, join(shotsDir, 'reference-terminal.png'))

  for (const name of ['asks', 'list', 'blank', 'plain']) {
    check(`the stand-in shows: ${name}`, await showing(name))
    for (const item of [/Quote selection in chat/, /Reference selection in chat/]) {
      const before = (await said()).length
      await quote(item)
      await until(page, async () => (await said()).length > before)
      await page.waitForTimeout(500)
      const last = (await said()).at(-1)
      check(`${name}, ${item.source}: nothing reaches it, and the copy is told of`,
        (await said()).length > before && received() === '' && last?.includes('the message was copied') === true, JSON.stringify([received(), last]))
    }
  }
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

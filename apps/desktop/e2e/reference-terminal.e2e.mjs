// Lines chosen in a file go to the session that is shown as a terminal: put into its box as one
// paste, never with Enter. A program that does not take a paste as one gets the file and lines only.
// One that is asking something gets nothing: what is typed there could answer it.
//
//   pnpm build && node e2e/reference-terminal.e2e.mjs
//
// Runs hidden like the other checks, with a stand-in that writes down what reaches it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
writeFileSync(join(work, 'src', 'reference.ts'), 'const first = 10\nconst second = 20\nconst third = 30\n')
const got = join(userData, 'got.txt')
const plain = join(userData, 'plain.flag')
const ask = join(userData, 'ask.flag')
writeFileSync(got, '')
const standIn = join(userData, 'listening-agent.mjs')
// It takes a paste as one until the flag is there.
writeFileSync(standIn, `import { appendFileSync, existsSync } from 'node:fs'
process.stdin.setRawMode(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(got)}, d))
process.stdout.write('\\x1b[?2004hstand-in agent ready\\r\\n')
let shown = ''
setInterval(() => {
  const plain = existsSync(${JSON.stringify(plain)})
  const ask = existsSync(${JSON.stringify(ask)})
  const now = plain + ' ' + ask
  if (now === shown || (!shown && now === 'false false')) return
  shown = now
  const screen = ask ? 'Do you want to proceed?\\r\\n> 1. Yes\\r\\n  2. No\\r\\n\\r\\nEnter to select · Esc to cancel' : 'waiting'
  process.stdout.write((plain ? '\\x1b[?2004l' : '\\x1b[?2004h') + '\\x1b[2J\\x1b[H' + (plain ? 'plain\\r\\n' : 'marked\\r\\n') + screen)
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
  check('the stand-in runs in the terminal', await until(page, async () => (await drawn()).includes('ready'), 30000))

  // What it says is kept, in place of a box that would stop the run.
  await page.evaluate(() => { window.__said = []; window.alert = (m) => { window.__said.push(String(m)) } })
  const said = () => page.evaluate(() => window.__said)
  const quote = async (item = /Quote selection in chat/) => {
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

  await quote()
  const whole = '\x1b[200~> @src/reference.ts#L1-2\r> const first = 10\r> const second = 20\r\r\x1b[201~'
  check('the selected lines reach the terminal as one paste, and no Enter after it',
    await until(page, async () => received() === whole), JSON.stringify(received()))
  check('the terminal is shown again, with the keyboard', await until(page, () => page.evaluate(() => !!document.activeElement?.closest('.pane .xterm'))))
  await captureWindow(app, join(shotsDir, 'reference-terminal.png'))

  const whileAsked = async (kind) => {
    writeFileSync(ask, '')
    check(`the stand-in asks something (${kind})`, await until(page, async () => (await drawn()).includes('proceed')))
    for (const item of [/Quote selection in chat/, /Reference selection in chat/]) {
      writeFileSync(got, '')
      const before = (await said()).length
      await quote(item)
      await until(page, async () => (await said()).length > before)
      await page.waitForTimeout(500)
      const last = (await said()).at(-1)
      check(`${item.source}: nothing reaches the one asking, and the copy is told of`,
        received() === '' && last?.includes('the message was copied') === true, JSON.stringify([received(), last]))
    }
    rmSync(ask)
    check(`the question is gone (${kind})`, await until(page, async () => (await drawn()).includes('waiting')))
  }
  await whileAsked('marked')

  writeFileSync(plain, '')
  check('the stand-in no longer takes a paste as one', await until(page, async () => (await drawn()).includes('plain')))
  writeFileSync(got, '')
  await quote()
  check('a program that does not take a paste as one gets the file and lines only, with no Enter',
    await until(page, async () => received() === '@src/reference.ts#L1-2 '), JSON.stringify(received()))
  await whileAsked('unmarked')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

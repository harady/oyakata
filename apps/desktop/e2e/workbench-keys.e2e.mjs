// Switching workbench with Ctrl+Alt+<number> from a terminal: the pane the keyboard was in goes
// away with the workbench, and the keyboard must land in the one now shown, not on the page.
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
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
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const session = (id, title) => ({ id, vendor: 'shell', cwd: work, title, createdAt: 1 })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_one', 'One'), session('s_two', 'Two')],
  workbenches: [
    { id: 'wb_one', name: 'First', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } },
    { id: 'wb_two', name: 'Second', layout: { kind: 'pane', id: 'p_2', sessionId: 's_two' } },
  ],
  activeWorkbenchId: 'wb_one',
}))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.locator('.pane .xterm').waitFor({ timeout: 30_000 })
  const here = () => page.evaluate(() => {
    const e = document.activeElement
    return e && e !== document.body ? `${e.tagName.toLowerCase()}.${(e.className?.toString() ?? '').slice(0, 30)}` : 'body'
  })
  const shown = () => page.locator('.workbench-list button.workbench[aria-current=true]').innerText()
  await page.locator('.xterm-helper-textarea').first().focus()
  check('the keyboard starts in the terminal', (await here()).includes('xterm-helper-textarea'), await here())
  await page.keyboard.press(command('Control+Alt+2'))
  check('the second workbench is shown', await until(async () => (await shown()).startsWith('Second')), await shown())
  check('the keyboard is in it, not left on the page', await until(async () => (await here()) !== 'body'), await here())
  await page.keyboard.press(command('Control+Alt+1'))
  check('and back in the first', await until(async () => (await shown()).startsWith('First') && (await here()) !== 'body'), `${await shown()} / ${await here()}`)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

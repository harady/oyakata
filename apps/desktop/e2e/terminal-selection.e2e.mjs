// End-to-end check of selecting text in a terminal, now that a terminal's selection is drawn only
// when there is one and not while the terminal is unseen (see xtermQuietSelection.ts): text dragged
// over is selected and drawn; it stays drawn as the terminal scrolls on; hidden in a tab behind
// another and shown again, it is drawn still; and cleared, it goes. Drives a build of the app with
// Playwright, whose mouse moves on the page only.
//
//   pnpm build && node e2e/terminal-selection.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. The sessions are shells.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const session = (id, title) => ({ id, vendor: 'shell', cwd: work, title, createdAt: 1 })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_a', 'First'), session('s_b', 'Second')],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_a', tabs: ['s_a', 's_b'] } }],
    activeWorkbenchId: 'wb',
  }),
)
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const term = page.locator('.pane .pane-body:not(.hidden) .xterm').first()
  await term.waitFor({ timeout: 20_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .pane-body:not(.hidden) .xterm-rows')?.textContent ?? '')
  /** How many boxes the selection is drawn with in the terminal shown. */
  const drawn = () => page.evaluate(() => document.querySelector('.pane .pane-body:not(.hidden) .xterm-selection')?.children.length ?? 0)
  const type = async (line) => {
    await term.click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }
  await until(async () => /\S/.test(await text()), 20_000)
  await sleep(1500)
  // A screenful and more, so it has scrolled.
  await type(process.platform === 'win32' ? '1..60 | ForEach-Object { "row $_ of the output" }' : 'for i in $(seq 1 60); do echo "row $i of the output"; done')
  check('the output is shown', await until(async () => /row 60 of the output/.test(await text())), (await text()).slice(-120))
  // The change is tied to the version of xterm the app pins: a new version it no longer fits shows here.
  check('the selection redraws are quieted (it fits this version of xterm)', (await page.evaluate(() => document.querySelector('.pane .pane-body:not(.hidden) .xterm')?.closest('[data-quiet-selection]')?.getAttribute('data-quiet-selection'))) === 'on')
  check('nothing is selected at first', (await drawn()) === 0, String(await drawn()))

  // A command that waits, then prints more: text is selected meanwhile, and the terminal then scrolls.
  await type(process.platform === 'win32' ? 'Start-Sleep 4; 1..3 | ForEach-Object { "more $_ after" }' : 'sleep 4; for i in $(seq 1 3); do echo "more $i after"; done')
  await sleep(800)
  // Drag over two rows near the top of the screen.
  const box = await term.boundingBox()
  await page.mouse.move(box.x + 20, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 60, { steps: 6 })
  await page.mouse.up()
  check('text dragged over is selected and drawn', await until(async () => (await drawn()) > 0, 3000), String(await drawn()))
  check('as the terminal scrolls on, the selection stays drawn', (await until(async () => /more 3 after/.test(await text()), 15_000)) && (await sleep(500), (await drawn()) > 0), String(await drawn()))

  await page.locator('.pane .tab', { hasText: 'Second' }).click()
  await sleep(500)
  await page.locator('.pane .tab', { hasText: 'First' }).click()
  check('hidden in a tab behind and shown again, the selection is drawn still', await until(async () => (await drawn()) > 0, 5000), String(await drawn()))

  // Typing clears a selection in xterm: the drawing goes with it.
  await term.click()
  await page.keyboard.type('x')
  check('cleared, it goes', await until(async () => (await drawn()) === 0, 5000), String(await drawn()))
} finally {
  await app.close()
  await sleep(1000)
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

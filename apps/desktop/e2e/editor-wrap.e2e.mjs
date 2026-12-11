// End-to-end check of the file editor's wrapping and font: a long line wraps at first; Alt+Z turns
// wrapping off (in every editor), and the choice is kept; the editor draws with the terminals'
// font, and takes a new one at once. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/editor-wrap.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
// One line far longer than the pane is wide.
writeFileSync(join(work, 'long.txt'), `${'word '.repeat(400)}end`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await sleep(150)
  }
  return false
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings ?? {}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.locator('.file-row[data-path="long.txt"]').click()
  const lines = page.locator('.pane .file-editor .view-lines')
  await lines.waitFor({ timeout: 15_000 })
  /** How many rows the one line of the file is drawn on. */
  const rows = () => page.locator('.pane .file-editor .view-lines .view-line').count()
  check('a long line wraps at first', await until(async () => (await rows()) > 1), String(await rows()))
  const font = () => lines.evaluate((e) => getComputedStyle(e).fontFamily)
  check('the editor draws with the terminals’ font', /Cascadia Mono/.test(await font()), await font())

  // Alt+Z: no wrapping, and kept.
  await lines.click()
  await page.keyboard.press('Alt+z')
  check('Alt+Z turns wrapping off', await until(async () => (await rows()) === 1), String(await rows()))
  check('and the choice is kept', await until(async () => saved().editorWordWrap === false), JSON.stringify(saved()))
  await page.keyboard.press('Alt+z')
  check('Alt+Z again turns it back on, and nothing is kept of the default', await until(async () => (await rows()) > 1 && !('editorWordWrap' in saved())), JSON.stringify(saved()))

  // A new terminal font in Settings: the editor takes it at once.
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.locator('.settings').getByRole('button', { name: 'Terminal', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Terminal font' })
  await box.fill('Consolas, monospace')
  await box.press('Enter')
  await page.keyboard.press('Escape')
  check('a new terminal font reaches the editor at once', await until(async () => /^Consolas/.test(await font())), await font())
} finally {
  await app.close().catch(() => {})
  await sleep(1000)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

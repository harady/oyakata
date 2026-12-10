// End-to-end check of OSC 52: a program in a terminal (here, the shell itself) puts text on the
// clipboard by writing the sequence; a request to read the clipboard back is not answered; with
// the setting turned off, nothing is copied. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/terminal-osc52.e2e.mjs
//
// Runs hidden like layout.e2e.mjs; a test run's copies stay in the app (oyakataTestClipboard).

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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
const until = async (test, ms = 10_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await sleep(200)
  }
  return false
}
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_1', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_1' } }],
    activeWorkbenchId: 'wb',
  }),
)
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  const term = page.locator('.pane .xterm').first()
  await term.waitFor({ timeout: 20_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  await until(async () => /\S/.test(await text()), 20_000)
  await sleep(1500)
  const clipboard = () => app.evaluate(() => globalThis.oyakataTestClipboard ?? '')
  /** Has the shell write an OSC 52 sequence (its text given as base64, or `?`). */
  const osc52 = async (payload, mark) => {
    await term.click()
    const line =
      process.platform === 'win32'
        ? `[Console]::Write([char]27 + "]52;c;${payload}" + [char]7); Write-Output "${mark}"`
        : `printf '\\033]52;c;${payload}\\a'; echo "${mark}"`
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
    await until(async () => new RegExp(`^${mark}$`, 'm').test((await text()).replace(/\s+$/gm, '')) || (await text()).includes(`${mark}PS`) || (await text()).split(mark).length > 2, 10_000)
    await sleep(500)
  }
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')

  await osc52(b64('copied 日本語'), 'DONE1')
  check('a program in a terminal puts text on the clipboard with OSC 52', (await clipboard()) === 'copied 日本語', JSON.stringify(await clipboard()))
  // A reply would come into the shell as typed input: the next prompt would not be clean.
  const before = (await text()).split('DONE2').length
  await osc52('?', 'DONE2')
  const after = (await text()).split('DONE2').slice(-1)[0] ?? ''
  check('a request to read the clipboard back is not answered', (await clipboard()) === 'copied 日本語' && !/52;|]52/.test(after) && (await text()).split('DONE2').length > before, JSON.stringify(after.slice(0, 120)))

  // Turned off in the settings: nothing is copied.
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.locator('.settings').getByRole('button', { name: 'Terminal', exact: true }).click()
  const box = page.getByRole('checkbox', { name: /Let programs in a terminal copy to the clipboard/ })
  check('the setting is on at first', await box.isChecked())
  await box.uncheck()
  await page.keyboard.press('Escape')
  await sleep(400)
  await osc52(b64('should not be copied'), 'DONE3')
  check('turned off, nothing is copied', (await clipboard()) === 'copied 日本語', JSON.stringify(await clipboard()))
} finally {
  await app.close().catch(() => {})
  await sleep(1000)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

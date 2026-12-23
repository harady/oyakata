// End-to-end check of OSC 52: a program in a terminal (here, the shell itself) puts text on the
// clipboard by writing the sequence; a request to read the clipboard back is not answered; with
// the setting turned off, nothing is copied. Also what Shift+Enter sends: in an agent's terminal it
// goes in as Alt+Enter (ESC, Enter: a new line in the agents' prompts), in a shell it stays an Enter.
// Drives a build of the app with Playwright.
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
// Stands in for an agent's screen: shows the bytes it is typed, in hex (a bare Enter is 0d).
const keys = join(userData, 'keys.mjs')
writeFileSync(keys, "process.stdin.setRawMode(true)\nprocess.stdin.resume()\nconsole.log('KEYS-READY')\nprocess.stdin.on('data', (d) => { console.log('KEY:' + Buffer.from(d).toString('hex')); if (d.toString() === 'q') process.exit(0) })\n")
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_1', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 },
      { id: 's_2', vendor: 'aider', cwd: work, title: 'Agent', createdAt: 2 },
      { id: 's_3', vendor: 'shell', cwd: work, title: 'Beside', createdAt: 3 },
    ],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [{ kind: 'pane', id: 'p', sessionId: 's_1' }, { kind: 'pane', id: 'p_2', sessionId: 's_2', tabs: ['s_2', 's_3'] }] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { aider: `node '${keys}'` } },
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

  // Shift+Enter: the agent's terminal is sent Alt+Enter once, a shell's terminal the same Enter as before.
  const sent = async (index) => [...(await page.locator('.pane .xterm-rows').nth(index).innerText()).matchAll(/KEY:([0-9a-f]+)/g)].map((m) => m[1])
  const agent = page.locator('.pane .xterm').nth(1)
  check('an agent stand-in started in its terminal', await until(async () => (await page.locator('.pane .xterm-rows').nth(1).innerText()).includes('KEYS-READY'), 20_000))
  await agent.click()
  await page.keyboard.press('Shift+Enter')
  await until(async () => (await sent(1)).length >= 1, 5_000)
  await page.keyboard.press('Enter')
  await until(async () => (await sent(1)).length >= 2, 5_000)
  await sleep(500)
  check('Shift+Enter in an agent terminal goes in as Alt+Enter, once, and Enter stays an Enter', JSON.stringify(await sent(1)) === JSON.stringify(['1b0d', '0d']), JSON.stringify(await sent(1)))
  await page.keyboard.press('Alt+Enter')
  await until(async () => (await sent(1)).length >= 3, 5_000)
  check('and Alt+Enter itself is the same', JSON.stringify(await sent(1)) === JSON.stringify(['1b0d', '0d', '1b0d']), JSON.stringify(await sent(1)))
  // Its tab is left while words are being put together with an input method (the app shows another
  // by itself, so the keyboard is not moved first): back there, nothing is being put together any more.
  const cdp = await page.context().newCDPSession(page)
  await agent.click()
  await cdp.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 })
  const showTab = (name) => page.evaluate((title) => [...document.querySelectorAll('.pane .tab')].find((tab) => tab.textContent.includes(title)).click(), name)
  await showTab('Beside')
  await sleep(500)
  await showTab('Agent')
  await sleep(500)
  await agent.click()
  const soFar = (await sent(1)).length
  await page.keyboard.press('Shift+Enter')
  await until(async () => (await sent(1)).length > soFar, 5_000)
  await sleep(500)
  check('Shift+Enter is a new line again after its tab was left with words half put together', (await sent(1)).at(-1) === '1b0d', JSON.stringify(await sent(1)))
  // The agent ends and leaves a shell in the same pane: the session keeps its vendor, but its status is
  // exited, and Shift+Enter there is an Enter again.
  await page.keyboard.type('q')
  await sleep(1500)
  await page.keyboard.type(`node '${keys}'`)
  await page.keyboard.press('Enter')
  const lastRun = async () => { const text = await page.locator('.pane .xterm-rows').nth(1).innerText(); const i = text.lastIndexOf('KEYS-READY'); return i < 0 ? null : [...text.slice(i).matchAll(/KEY:([0-9a-f]+)/g)].map((m) => m[1]) }
  check('the stand-in runs again in the shell the agent left in its pane', await until(async () => (await lastRun()) !== null && (await page.locator('.pane .xterm-rows').nth(1).innerText()).split('KEYS-READY').length >= 3, 15_000))
  await page.keyboard.press('Shift+Enter')
  await until(async () => ((await lastRun()) ?? []).length >= 1, 5_000)
  await sleep(500)
  check('Shift+Enter in that shell is an Enter again', JSON.stringify(await lastRun()) === JSON.stringify(['0d']), JSON.stringify(await lastRun()))
  const shell = page.locator('.pane .xterm').first()
  await shell.click()
  await page.keyboard.type(`node '${keys}'`)
  await page.keyboard.press('Enter')
  check('the same stand-in runs in the shell', await until(async () => (await page.locator('.pane .xterm-rows').first().innerText()).includes('KEYS-READY'), 15_000))
  await page.keyboard.press('Shift+Enter')
  await until(async () => (await sent(0)).length >= 1, 5_000)
  await sleep(500)
  check('Shift+Enter in a shell terminal is still an Enter', JSON.stringify(await sent(0)) === JSON.stringify(['0d']), JSON.stringify(await sent(0)))
} finally {
  await app.close().catch(() => {})
  await sleep(1000)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

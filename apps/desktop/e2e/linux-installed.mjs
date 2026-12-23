// Run inside a container, as a user that is not root, by scripts/linux-distro-check.sh (started from
// .github/workflows/linux-distros.yml): the app is already installed, as a person installs it. It starts the
// installed program on its own data folder, as a first start, looks at the first screen, then opens a shell
// session and types a command into it. The program is driven through the debugging port it is started
// with, because a released app cannot be driven by Playwright's own launcher.
//
//   APP_EXE=/opt/Oyakata/oyakata node --experimental-strip-types e2e/linux-installed.mjs
//
// APP_EXE is the program inside the package, or an AppImage (started with its own unpacking in place of FUSE).
// PICTURES is a folder to save a picture of each screen in.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden } from '../src/shared/hiddenChild.ts'

const { APP_EXE: exe, PICTURES: pictures } = process.env
assert(exe && existsSync(exe), 'APP_EXE names no program')
const data = join(homedir(), '.config', 'Oyakata')
const work = join(homedir(), 'sample')
mkdirSync(work, { recursive: true })
if (pictures) mkdirSync(pictures, { recursive: true })
assert(!existsSync(data), 'Expected a clean home')
const env = { ...process.env, OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1', APPIMAGE_EXTRACT_AND_RUN: '1' }

async function until(test, reason, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) if (await test()) return
  throw Error(reason)
}

async function visit(check) {
  const app = spawnHidden(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  app.stderr.on('data', (chunk) => { log = (log + chunk).slice(-16384) })
  const port = () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]
  let browser, page
  try {
    await until(port, 'The installed app did not open', 90)
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port())
    const context = browser.contexts()[0]
    // A first start can open a hidden page (previous.html) that closes again on its own. Wait for the window's own page.
    await until(() => (page = context.pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url()))), 'The window did not open')
    page.setDefaultTimeout(30_000)
    await page.locator('.sidebar').waitFor()
    await check(page)
  } catch (error) {
    console.log('On screen:', JSON.stringify((await page?.locator('body').innerText().catch(() => ''))?.slice(0, 1500)))
    console.log('Program said:', JSON.stringify(log.slice(-1500)))
    throw error
  } finally {
    try {
      await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
      await until(() => app.exitCode !== null, 'App did not quit', 30)
    } finally {
      await browser?.close()
      if (app.exitCode === null) app.kill()
    }
  }
}

const problems = []
const check = async (label, test) => {
  try {
    await test()
    console.log('PASS', label)
  } catch (error) {
    problems.push(label)
    console.log('FAIL', label, '-', String(error.message).slice(0, 600))
  }
}
const shoot = (page, name) => pictures ? page.screenshot({ path: join(pictures, name + '.png') }).catch(() => {}) : undefined

await check('the first start shows its first screen', () => visit(async (page) => {
  await page.locator('.new-page').getByRole('radio', { name: /^Codex/ }).waitFor()
  await shoot(page, 'first-screen')
}))

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  settings: { trustedFolders: [work] },
  sessions: [{ id: 's_shell', vendor: 'shell', title: 'Shell here', cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
}))

await check('a terminal takes a command', () => visit(async (page) => {
  const rows = page.locator('.pane .xterm-rows').first()
  await rows.waitFor()
  await until(async () => /[>$#]\s*$/.test((await rows.innerText()).trimEnd()), 'The shell shows no prompt', 60)
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type("echo linux''-works")
  await page.keyboard.press('Enter')
  await until(async () => (await rows.innerText()).includes('linux-works'), 'The command did not answer', 30)
  await shoot(page, 'terminal')
}))

console.log(problems.length ? `FAILED: ${problems.join('; ')}` : 'All checks passed')
process.exit(problems.length ? 1 : 0)

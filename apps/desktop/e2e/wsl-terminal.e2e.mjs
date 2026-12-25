// End-to-end check of a session in WSL: a shell session whose folder is in a distribution of WSL
// (wsl://<name>/<path>) starts in the session host there, which the app sends and starts, in the
// user's login shell, in that folder; what is typed reaches it, and what it prints comes back. Then
// the app closes leaving its sessions running, and opened again, takes up the same shell where it ran on. Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-terminal
//
// Needs WSL with a distribution of WSL 2 set up, named by OYAKATA_E2E_WSL. Never one found by itself:
// starting a distribution that was never set up asks for a user, and what is typed would become it.
// Without the name it says so and passes: the screen checks run it on a Windows machine that sets
// Ubuntu up first (see .github/workflows/screen-checks.yml).

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const distribution = process.platform === 'win32' ? process.env.OYAKATA_E2E_WSL || null : null
if (!distribution) {
  console.log('skipped: no distribution of WSL named (OYAKATA_E2E_WSL)')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const inWsl = (...args) => execFileSync('wsl.exe', ['-d', distribution, '--', ...args], { encoding: 'utf8', env: { ...process.env, WSL_UTF8: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
// A folder of the user's own there, made for the check.
const home = inWsl('sh', '-c', 'printf %s "$HOME"')
const folder = inWsl('mktemp', '-d', `${home}/oyakata-check-XXXXXX`)
const place = `wsl://${distribution}${folder}`
const folderName = folder.split('/').pop()
// The end of a prompt of bash's, after the folder.
const PROMPT_END = '\x24'
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_wsl', vendor: 'shell', cwd: place, title: 'In WSL', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_wsl' } }],
  activeWorkbenchId: 'wb_main',
  settings: {},
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1' } })

let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const text = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const type = async (line) => {
    await page.locator('.pane .xterm').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }
  // The first time, Node and the host are sent there: some minutes on a slow network.
  check('a terminal shows in the pane', await until(() => page.locator('.pane .xterm').count().then((n) => n > 0), 60_000))
  // Typed before its shell is up, a line is lost: typed once its prompt names the folder.
  const ready = () => until(async () => (await text()).includes(folderName + PROMPT_END), 240_000)
  check('the shell there is ready', await ready(), (await text()).slice(-400))
  await type('echo "AT=$(pwd)|$(uname -s)|$(id -un)|$((6*7))=END"')
  const said = async () => /AT=([^|]*)\|([^|]*)\|([^|]*)\|42=END/.exec(await text())
  check('it is a shell in WSL, in the folder, as the user, that answers', await until(async () => {
    const m = await said()
    return !!m && m[1] === folder && m[2] === 'Linux' && m[3] !== 'root'
  }, 240_000), (await text()).slice(-400))
  await type('echo "SELF=$$=END"')
  check('its process says who it is', await until(async () => /SELF=\d+=END/.test(await text())))
  const self = /SELF=(\d+)=END/.exec(await text())?.[1]

  // A picture pasted is sent there, and its path there typed.
  await page.locator('.pane .xterm').first().click()
  await page.keyboard.type('wc -c ')
  await page.locator('.pane .xterm-helper-textarea').first().evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([new Uint8Array(1234)], 'shot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  check('a picture pasted is typed as a path there', await until(async () => /\/attached-[0-9a-f]+\/pasted-/.test(await text()), 60_000), (await text()).slice(-400))
  await page.keyboard.press('Enter')
  check('and is there', await until(async () => /1234 \S*\/attached-/.test(await text())), (await text()).slice(-400))

  // Closed leaving its sessions running (as an update does), and opened again: the same shell,
  // run on in the host there.
  check('the app closes by itself', await closeApp(app, 'first', 30_000, { leaves: true }))
  // Longer than a distribution that nothing keeps up goes on (some fifteen seconds): see src/main/wslHold.ts.
  await new Promise((r) => setTimeout(r, 45_000))
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  check('opened again, the terminal shows', await until(() => page.locator('.pane .xterm').count().then((n) => n > 0), 60_000))
  check('with what it printed before', await until(async () => (await text()).includes(`SELF=${self}=END`), 60_000), (await text()).slice(-400))
  check('the shell there is ready again', await ready(), (await text()).slice(-400))
  // What it printed shows before the app is joined to it again: a line typed meanwhile is lost,
  // and typed again till the shell answers.
  for (let tries = 0; tries < 4; tries++) {
    await type('echo "AGAIN=$$=END"')
    if (await until(async () => /AGAIN=\d+=END/.test(await text()), 15_000)) break
  }
  check('it is the same shell, taken up where it ran on', await until(async () => new RegExp(`AGAIN=${self}=END`).test(await text()), 60_000), `SELF=${self} ${(await text()).slice(-400)}`)

  // The host there ends (as when the machine stops): the pane says the connection went.
  execFileSync('wsl.exe', ['-d', distribution, '--exec', 'pkill', '-f', '/[.]oyakata/host/.*/host[.]js'], { env: { ...process.env, WSL_UTF8: '1' }, windowsHide: true, stdio: 'ignore' })
  check('the connection going is told', await until(async () => (await text()).includes('was lost'), 30_000), (await text()).slice(-400))
} finally {
  check('the app closes by itself', await closeApp(app, 'second', 30_000, { leaves: true }))
  try {
    inWsl('rm', '-rf', '--', folder)
  } catch {
    // Left in a machine thrown away after the run.
  }
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
// What keeps WSL up may still hold what Playwright waits for (see closeApp).
process.exit(0)

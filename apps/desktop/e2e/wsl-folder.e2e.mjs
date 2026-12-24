// End-to-end check of a folder in WSL chosen by its path as Windows writes it (\\wsl.localhost\…), in
// the system's own dialog on the New session page or typed where a machine is given: it is opened in its
// distribution, one that is stopped is not started for it, and one that is not there is refused with why.
// Hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e wsl-folder
//
// On Windows only. With OYAKATA_E2E_WSL (see wsl-terminal.e2e.mjs) a folder made there is opened; on a
// machine for checks (CI) that distribution is stopped first. Without it, one that happens to be
// stopped is looked at, and stays so.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

if (process.platform !== 'win32') {
  console.log('skipped: WSL is on Windows only')
  process.exit(0)
}
const distribution = process.env.OYAKATA_E2E_WSL || null
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const wsl = (...args) => execFileSync('wsl.exe', args, { encoding: 'utf8', env: { ...process.env, WSL_UTF8: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** The distributions of WSL 2 that are stopped now. */
const stopped = () => {
  try {
    return wsl('-l', '-v').split(/\r?\n/).slice(1).map((line) => line.replace('*', ' ').trim().split(/\s+/)).filter(([name, state, version]) => version === '2' && state === 'Stopped' && !name.startsWith('docker-desktop')).map(([name]) => name)
  } catch {
    return []
  }
}
let folder = '/home/me/my app'
let made = null
if (distribution) {
  // Not in /tmp, which is emptied when the distribution starts again.
  made = wsl('-d', distribution, '--exec', 'sh', '-c', 'mktemp -d "$HOME/oyakata-check-XXXXXX"')
  folder = `${made}/my app`
  wsl('-d', distribution, '--exec', 'mkdir', '-p', folder)
  if (process.env.CI) {
    // The checks before this one put the app's parts there, and with those the question is not asked again.
    // Stopped at once, so that nothing they left running puts any there anew.
    wsl('-d', distribution, '--exec', 'sh', '-c', 'rm -rf "$HOME/.oyakata"')
    wsl('--terminate', distribution)
  }
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_gone', vendor: 'shell', cwd: join(userData, 'gone'), title: 'Gone', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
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

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane', { timeout: 40_000 })
  await page.getByRole('button', { name: 'New session', exact: true }).first().click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  const card = draft.getByRole('region', { name: 'Folder', exact: true })
  const panel = draft.locator('.far-folder')
  const chosen = () => card.getByRole('radio', { checked: true }).evaluateAll((all) => all.map((el) => el.title).join())
  const choose = async (path) => {
    await app.evaluate(({ dialog }, at) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [at] }) }, path)
    await card.getByRole('button', { name: 'Choose a folder…' }).click()
  }
  const asWindows = (name, path, host = 'wsl.localhost') => `\\\\${host}\\${name}${path.replaceAll('/', '\\')}`

  const first = await chosen()
  await choose(asWindows('No-Such-Linux', '/home/me'))
  check('a distribution that is not there is refused, with why', await until(async () => /no WSL 2 distribution named No-Such-Linux/.test(await card.getByRole('alert').innerText())), await card.innerText())
  check('and nothing else is chosen', (await chosen()) === first, await chosen())

  const idle = distribution && process.env.CI ? distribution : stopped()[0]
  if (idle) {
    await choose(asWindows(idle.toUpperCase(), folder, 'wsl$'))
    check('for one that is stopped, it says so and what connecting does', await until(async () => (await panel.innerText()).includes(`${idle} is stopped. Connect starts it and opens ${folder}.`)), await panel.innerText().catch(() => 'no panel'))
    check('the reason before is gone', (await card.getByRole('alert').count()) === 0)
    await captureWindow(app, join(shotsDir, 'wsl-folder-stopped.png')).catch(() => {})
    await new Promise((r) => setTimeout(r, 2000))
    check('it is not started for that', stopped().includes(idle), stopped().join())
  } else console.log('no distribution is stopped: that part is left out')

  if (distribution) {
    if (!idle) await choose(asWindows(distribution, folder))
    else await panel.getByRole('button', { name: 'Connect', exact: true }).click()
    const agree = panel.getByRole('button', { name: 'Put them there and connect' })
    check('nothing is put there before it is agreed to', await until(() => agree.isVisible(), 90_000), await panel.innerText().catch(() => 'no panel'))
    await agree.click()
    const place = `wsl://${distribution}${folder}`
    check('then the folder is chosen, in the distribution', await until(async () => (await chosen()) === place, 240_000), `${await chosen()} | ${await panel.innerText().catch(() => '')}`)
    check('and the panel is closed', (await panel.count()) === 0)
    await captureWindow(app, join(shotsDir, 'wsl-folder-chosen.png')).catch(() => {})

    await choose(asWindows(distribution, '/tmp'))
    check('once connected to, another is chosen at once', await until(async () => (await chosen()) === `wsl://${distribution}/tmp`, 60_000), await chosen())

    await choose(asWindows(distribution, `${folder} gone`))
    check('one that is not there says so', await until(async () => /no such folder/.test(await panel.locator('.clone-error').innerText()), 60_000), await panel.innerText().catch(() => 'no panel'))
    const path = panel.getByLabel(`Folder on ${distribution}`)
    check('with its path to put right', (await path.inputValue()) === `${folder} gone`, await path.inputValue())
    await path.fill(asWindows(distribution, folder))
    await path.press('Enter')
    check('a path as Windows writes it is taken there too', await until(async () => (await path.inputValue()) === folder), await path.inputValue())
    await panel.getByRole('button', { name: 'Back', exact: true }).click()
    await panel.getByLabel('SSH address').fill(asWindows(distribution, folder))
    await panel.getByRole('button', { name: 'Connect', exact: true }).click()
    check('and where a machine is given', await until(async () => (await chosen()) === place, 60_000), await chosen())
  }

  // Where only a folder of this computer can be, it is refused with why; its distribution is not even looked for.
  const refused = async (what, pick, said) => {
    await app.evaluate(({ dialog }, at) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [at] }) }, asWindows(idle ?? 'No-Such-Linux', folder))
    await pick()
    check(`${what} does not take one in WSL, and says so`, await until(async () => (await said.innerText()).includes('A folder in WSL cannot be used here.')), await said.innerText().catch(() => 'nothing said'))
  }
  const before = stopped().join()
  await page.locator('.s-title', { hasText: 'Gone' }).first().click()
  const gone = page.locator('.pane-gone')
  await refused('a session whose folder is gone', () => gone.getByRole('button', { name: 'Choose the folder…' }).click(), gone.getByRole('alert'))
  check('which keeps its folder', (await gone.innerText()).includes(join(userData, 'gone')))
  await page.getByRole('button', { name: 'New bot' }).first().click()
  const bot = page.locator('dialog[open]')
  await refused('a bot', () => bot.getByRole('button', { name: 'Add folder…' }).click(), bot.getByRole('alert'))
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Scheduled', exact: true }).first().click()
  await page.getByRole('button', { name: 'New task' }).first().click()
  // A scheduled task takes one, as a new session does: at once when connected to, else once the person connects.
  const task = page.locator('.scheduled-edit')
  await task.getByRole('button', { name: 'Other folder…' }).click()
  const taken = distribution
    ? async () => (await task.locator('select', { has: page.locator('option[value="?"]') }).inputValue()) === `wsl://${distribution}${folder}`
    : idle
      ? async () => (await task.locator('.far-folder').innerText()).includes(`${idle} is stopped. Connect starts it`)
      : async () => /no WSL 2 distribution named No-Such-Linux/.test(await page.locator('.scheduled-problem').innerText())
  check('a scheduled task takes one in WSL', await until(taken, 60_000), await task.innerText())
  check('and nothing was started for them', stopped().join() === before, `${before} | ${stopped().join()}`)
} finally {
  await closeApp(app)
  if (made) wsl('-d', distribution, '--exec', 'rm', '-r', made)
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll passed')
process.exit(failed ? 1 : 0)

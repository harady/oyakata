// Install, pressed by someone who has just installed Oyakata: the agent's own installer from its maker,
// then found, and on to the maker's sign-in screen. The real installers and the released files, on
// GitHub's fresh machines (.github/workflows/install-button.yml), with no account and no key.
// It ends with 1 when Oyakata is at fault, and with 2 when the maker's installer does not work outside Oyakata either.
//   AGENT=claude|codex  CHECK_ROOT=<a folder for pictures and data>  APP_EXE=<the installed app>
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { setupLine, VENDORS } from '@oyakata/core'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, LOCALAPPDATA, SystemRoot, AGENT: agent, APP_EXE: exe } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root && exe, 'Only on a GitHub-hosted machine: it installs programs')
const vendor = VENDORS.find((one) => one.id === agent)
assert(vendor, 'AGENT is not one Oyakata knows')
const windows = process.platform === 'win32'
const home = homedir()
const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })

// What an app opened from the Start menu or the Dock has: nothing of the job's own.
const kept = new Set((windows ? 'APPDATA COMPUTERNAME COMSPEC HOMEDRIVE HOMEPATH LOCALAPPDATA NUMBER_OF_PROCESSORS OS PATHEXT PROCESSOR_ARCHITECTURE PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 PUBLIC SYSTEMDRIVE SYSTEMROOT TEMP TMP USERDOMAIN USERNAME USERPROFILE WINDIR' : 'HOME USER LOGNAME LANG TMPDIR DISPLAY XAUTHORITY XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS').split(' '))
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => kept.has(name.toUpperCase())))
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en' })
/** The PATH Windows keeps, which an installer may have added to. */
const windowsPath = () => spawnSyncHidden(join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"], { encoding: 'utf8' }).stdout.trim()
if (!windows) {
  env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
  env.SHELL = process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  // A new user's home: none of the startup files this machine's image comes with, and on Linux the system's own.
  for (const file of ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile', '.bash_login']) if (existsSync(join(home, file))) renameSync(join(home, file), join(home, file + '.image'))
  if (process.platform === 'linux') for (const file of ['.bashrc', '.profile']) copyFileSync(join('/etc/skel', file), join(home, file))
}

async function until(test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    const found = await Promise.resolve(test()).catch(() => null)
    if (found) return found
  }
  return null
}
let opened = 0
async function withApp(name, use) {
  const port = 9300 + ++opened
  // The Start menu gives each start the PATH of that moment.
  if (windows) env.PATH = windowsPath()
  const app = spawnHidden(exe, ['--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1', '--lang=en-US'], { env: { ...env, OYAKATA_USER_DATA: join(root, 'data') }, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] })
  let printed = ''
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (text) => { printed += text })
  let browser, page
  try {
    browser = await until(() => chromium.connectOverCDP('http://127.0.0.1:' + port), 60)
    assert(browser, 'The app did not open')
    page = await until(() => browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url())))
    page.setDefaultTimeout(15000)
    await page.locator('.sidebar').waitFor({ timeout: 60000 })
    await use(page)
    await page.screenshot({ path: join(shots, name + '.png') })
  } catch (error) {
    await page?.screenshot({ path: join(shots, name + '-failed.png') }).catch(() => {})
    console.log(printed.slice(-2500))
    throw error
  } finally {
    await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    const ended = () => app.exitCode !== null || app.signalCode !== null
    await until(ended, 15)
    await browser?.close().catch(() => {})
    // A command still waiting in a terminal is asked about before the app quits.
    if (!ended()) { app.kill(); if (!await until(ended, 15)) app.kill('SIGKILL') }
    await wait(3000)
  }
}
const terminal = async (page) => (await page.locator('.xterm-rows:visible').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
const button = (page, name) => page.locator('.new-page .agent-next button').filter({ hasText: new RegExp('^' + name + '$') }).first()
/** The New session page with the agent chosen; what it says about the agent, once it has looked. */
async function newSession(page) {
  await page.getByRole('button', { name: 'New session', exact: true }).first().click()
  const row = page.locator('.new-page .agent[data-vendor="' + agent + '"]')
  await row.waitFor()
  if (await row.getAttribute('aria-checked') !== 'true') await row.click()
  await wait(6000)
}
const missing = async (page) => await button(page, 'Install').isVisible()
/** Enter in the terminal that is showing: the command is there, waiting for it. */
async function enter(page) {
  await wait(5000)
  await page.locator('.xterm:visible').last().click()
  await page.keyboard.press('Enter')
}

/** The same command in a terminal of the system's own: whether the maker's installer works here at all. */
function worksOutside() {
  const line = setupLine(agent, 'install', process.platform, vendor.command)
  const options = { env, cwd: home, encoding: 'utf8', timeout: 300000 }
  const ran = windows
    ? spawnSyncHidden(join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], options)
    : spawnSyncHidden(env.SHELL, ['-lc', 'set -o pipefail; ' + line], options)
  console.log('Outside Oyakata, ' + line + ' ended with', ran.status ?? ran.error?.code, '\n' + ((ran.stdout ?? '') + (ran.stderr ?? '')).slice(-1500))
  return ran.status === 0
}

let installed = false
try {
  await withApp('installed', async (page) => {
    await newSession(page)
    assert(await missing(page), vendor.label + ' is on this machine before the check starts')
    await button(page, 'Install').click()
    await enter(page)
    // Until it says so, or is back at the prompt without having said so.
    let last = '', since = Date.now()
    await until(async () => {
      const now = await terminal(page)
      if (now !== last) { last = now; since = Date.now() }
      if (/\[y\/N\]:?\s*$/i.test(now)) { await page.keyboard.press('Enter'); await wait(2000) }
      return /installed successfully|successfully installed|installation complete/i.test(now) || (Date.now() - since > 8000 && /(^PS [^>]*>|[$%#])$/.test(now.split('\n').at(-1).trim()))
    }, 360)
    await wait(4000)
    console.log(await terminal(page))
    await page.screenshot({ path: join(shots, 'installer.png') })
    await newSession(page)
    if (await missing(page)) { await button(page, 'Check again').click(); await wait(9000) }
    assert(!await missing(page), vendor.label + ' is not found after its installer ended')
    installed = true
    console.log('ok found after Install')
  })
  await withApp('signing-in', async (page) => {
    await newSession(page)
    assert(!await missing(page), vendor.label + ' is not found after Oyakata was opened again')
    console.log('ok found after opening Oyakata again')
    await button(page, 'Sign in').click()
    await enter(page)
    const reached = await until(async () => /Select login method|Choose the text style|auth\.openai\.com|Paste code|Let's get started|Browser didn't open/i.test(await terminal(page)), 40)
    console.log(await terminal(page))
    assert(reached, 'Sign in did not reach the sign-in screen of ' + vendor.label)
    console.log('ok Sign in reaches the sign-in screen of', vendor.label)
  })
} catch (error) {
  console.log('FAILED:', String(error?.message ?? error).slice(0, 900))
  if (!installed && !worksOutside()) {
    console.log('::error::The installer of ' + vendor.label + ' does not work outside Oyakata either: its maker\'s server, or a change in how it is installed.')
    process.exit(2)
  }
  console.log('::error::' + vendor.label + ': ' + String(error?.message ?? error).split('\n')[0].slice(0, 300))
  process.exit(1)
}
process.exit(0)

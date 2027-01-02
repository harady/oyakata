// The installed app on one of GitHub's fresh machines, used as someone who has just installed it: shared by
// install-button.mjs and agent-version.mjs. AGENT, CHECK_ROOT and APP_EXE are given by the workflows.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { setupLine, VENDORS } from '@oyakata/core'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, SystemRoot, AGENT: agent, APP_EXE: exe } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root && exe, 'Only on a GitHub-hosted machine: it installs programs')
export const vendor = VENDORS.find((one) => one.id === agent)
assert(vendor, 'AGENT is not one Oyakata knows')
export { agent, root }
export const windows = process.platform === 'win32'
export const home = homedir()
export const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })

// What an app opened from the Start menu or the Dock has: nothing of the job's own.
const kept = new Set((windows ? 'APPDATA COMPUTERNAME COMSPEC HOMEDRIVE HOMEPATH LOCALAPPDATA NUMBER_OF_PROCESSORS OS PATHEXT PROCESSOR_ARCHITECTURE PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 PUBLIC SYSTEMDRIVE SYSTEMROOT TEMP TMP USERDOMAIN USERNAME USERPROFILE WINDIR' : 'HOME USER LOGNAME LANG TMPDIR DISPLAY XAUTHORITY XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS').split(' '))
export const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => kept.has(name.toUpperCase())))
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

export async function until(test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    const found = await Promise.resolve(test()).catch(() => null)
    if (found) return found
  }
  return null
}
let opened = 0
export async function withApp(name, use) {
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
export const terminal = async (page) => (await page.locator('.xterm-rows:visible').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
export const button = (page, name) => page.locator('.new-page .agent-next button').filter({ hasText: new RegExp('^' + name + '$') }).first()
/** The New session page with the agent chosen; what it says about the agent, once it has looked. */
export async function newSession(page) {
  await page.getByRole('button', { name: 'New session', exact: true }).first().click()
  const row = page.locator('.new-page .agent[data-vendor="' + agent + '"]')
  await row.waitFor()
  if (await row.getAttribute('aria-checked') !== 'true') await row.click()
  await wait(6000)
}
export const missing = async (page) => await button(page, 'Install').isVisible()
/**
 * Enter in the terminal that is showing, once the command of `step` waits there for it. A shell that is slow to
 * start gets its command later, and an Enter before that only brings a new prompt.
 */
export async function enter(page, step) {
  const line = setupLine(agent, step, process.platform, vendor.command).replace(/\s+/g, '')
  // A long command goes on in the next row, wherever the row ends.
  assert(await until(async () => (await terminal(page)).replace(/\s+/g, '').endsWith(line), 60), 'The command to ' + step + ' is not in the terminal')
  await wait(1000)
  await page.locator('.xterm:visible').last().click()
  await page.keyboard.press('Enter')
}

/** Runs a line in a shell of the system's own, outside the app, as in a terminal opened now. */
export function outside(line) {
  if (windows) env.PATH = windowsPath()
  // An installer may ask whether to start the agent now: no.
  const options = { env, cwd: home, encoding: 'utf8', timeout: 300000, input: 'n\n' }
  return windows
    ? spawnSyncHidden(join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], options)
    : spawnSyncHidden(env.SHELL, ['-lc', 'set -o pipefail; ' + line], options)
}
/** The line that installs one version, as each maker's installer takes it. */
function installLine(version) {
  const line = setupLine(agent, 'install', process.platform, vendor.command)
  if (!version) return line
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Not a version')
  if (agent === 'codex') return windows ? "$env:CODEX_RELEASE = '" + version + "'; " + line : 'export CODEX_RELEASE=' + version + '; ' + line
  assert(agent === 'claude', 'No version can be named for ' + vendor.label)
  return windows ? '& ([scriptblock]::Create((' + line.replace(/ \| iex$/, '') + '))) ' + version : line + ' -s -- ' + version
}
/** The maker's own command, outside the app: whether the installer works here at all. */
export function worksOutside(version) {
  const line = installLine(version)
  const ran = outside(line)
  console.log('Outside Oyakata, ' + line + ' ended with', ran.status ?? ran.error?.code, '\n' + ((ran.stdout ?? '') + (ran.stderr ?? '')).slice(-1500))
  return ran.status === 0
}

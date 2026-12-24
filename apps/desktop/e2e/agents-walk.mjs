// A trial, not a check: on a fresh GitHub-hosted machine, any agent's Install button with its real
// installer: is it found (at once, after opening the app again, after installing again), and what
// does a start show with no account? NODE=none takes Node.js away first. No account is used.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { setupLine, VENDORS } from '@oyakata/core'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, LOCALAPPDATA, SystemRoot, AGENT: agent, APP_KIND: kind, WAY: way, APP_DIR: appDir, APP_EXE } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && root)
const windows = process.platform === 'win32'
const home = homedir()
const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|term$|shell$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|claude|codex|anthropic|openai|node$|twice$|script$|version$|agent$|way$|app_|check_root$|path$|psmodulepath$)/i.test(name)))
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en' })
env.PATH = windows ? [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';') : process.platform === 'darwin' ? '/usr/bin:/bin:/usr/sbin:/sbin' : '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
if (!windows) {
  env.SHELL = process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  // A new user's home: none of the startup files the runner's image comes with.
  for (const file of ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile', '.bash_login']) if (existsSync(join(home, file))) renameSync(join(home, file), join(home, `${file}.image`))
  // A new user of Ubuntu has these.
  if (process.platform === 'linux') for (const file of ['.bashrc', '.profile']) copyFileSync(join('/etc/skel', file), join(home, file))
}
const exe = kind === 'installed' ? APP_EXE ?? join(LOCALAPPDATA, 'Programs', 'oyakata', 'Oyakata.exe') : createRequire(join(appDir, 'package.json'))('electron')
const base = kind === 'installed' ? [] : [...(process.platform === 'linux' ? ['--no-sandbox'] : []), appDir]
const log = (...all) => console.log(...all)
let failed = 0
const check = (name, ok) => { log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++ }
async function until(test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    const found = await Promise.resolve(test()).catch(() => null)
    if (found) return found
  }
  return null
}
let pictures = 0
let count = 0
async function visit(label, use) {
  log(`\n=== ${label}`)
  const port = 9300 + ++count
  const app = spawnHidden(exe, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--lang=en-US', ...base], { env: { ...env, OYAKATA_USER_DATA: join(root, 'data') }, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] })
  let printed = ''
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (text) => { printed += text })
  app.on('exit', (code, signal) => log(`(the app of ${label} ended: ${code ?? signal})`))
  let browser, page
  try {
    browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 60)
    assert(browser, 'The app did not open')
    page = await until(() => browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url())))
    page.setDefaultTimeout(15000)
    await page.locator('.sidebar').waitFor({ timeout: 60000 })
    const form = page.locator('.new-page')
    const t = {
      page, form,
      shot: (what) => page.screenshot({ path: join(shots, `${String(++pictures).padStart(2, '0')}-${label}-${what}.png`) }).catch((e) => log('no picture', e.message)),
      note: async () => (await form.locator('.agent-next:visible').allInnerTexts()).join(' / ').replace(/\s+/g, ' '),
      terminal: async () => (await page.locator('.xterm-rows:visible').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ').replace(/\n\s*\n+/g, '\n').trim(),
      async open() {
        await page.getByRole('button', { name: 'New session', exact: true }).first().click()
        await form.waitFor()
        await wait(1500)
        const row = form.locator(`.agent[data-vendor="${agent}"]`)
        await until(async () => await row.count() || await page.locator('.other-agents button.agent').filter({ has: page.getByText(vendor.label, { exact: true }) }).count(), 30)
        if (!await row.count()) {
          // One not found here is in a list of its own, folded.
          const others = page.locator('.other-agents')
          if (!await others.evaluate((e) => e.open)) await others.locator('summary').click()
          await others.locator('button.agent').filter({ has: page.getByText(vendor.label, { exact: true }) }).click()
        } else if (await row.getAttribute('aria-checked') !== 'true') await row.click()
        await wait(6000)
      },
      async setCommand(line) {
        await page.getByRole('button', { name: /Settings$/ }).last().click()
        await page.locator('.settings-nav button', { hasText: 'Agents' }).first().click()
        const field = page.locator(`#agent-command-${agent}`)
        await field.fill(line)
        await page.keyboard.press('Tab')
        await wait(6000)
        await field.scrollIntoViewIfNeeded()
        await t.shot('settings')
        await page.keyboard.press('Escape')
        await wait(800)
        log('SET THE COMMAND to', line)
      },
      heard: (words) => page.getByText(`Heard: ${words}`, { exact: true }).filter({ visible: true }).first().isVisible(),
      async start(words, how = 'button.start') {
        await form.locator('.pick-item.more[role=radio]').first().click()
        await wait(1200)
        if (words) await form.locator('textarea').fill(words)
        await form.locator(how).first().click()
        for (let i = 0; i < 2; i++) {
          const trust = page.locator('.folder-trust button.primary:visible').first()
          if (await until(() => trust.isVisible(), 4)) await trust.click()
        }
      },
    }
    await wait(5000)
    await use(t)
  } catch (error) {
    failed++
    log('STOPPED:', String(error?.message ?? error).slice(0, 900))
    await page?.screenshot({ path: join(shots, `${label}-stopped.png`) }).catch(() => {})
  } finally {
    await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    const ended = () => app.exitCode !== null || app.signalCode !== null
    await until(ended, 20)
    await browser?.close().catch(() => {})
    if (!ended()) { log(`NOTE ${label}: it did not end by itself in 20 seconds`); app.kill(); if (!await until(ended, 20)) app.kill('SIGKILL') }
    await wait(3000)
    if (!windows) log(spawnSyncHidden('/bin/ps', ['-axo', 'pid,ppid,etime,args'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /oyakata/i.test(l) && !/install-walk|runner\/work\/oyakata\/oyakata\/\.git/.test(l)).map((l) => 'LEFT ' + l.slice(0, 220)).join('\n'))
    log(printed.split('\n').filter((l) => !/dbus|DevTools|^$/.test(l)).join('\n').slice(-1200))
  }
}

if (kind === 'installed' && windows) assert.equal(spawnSyncHidden(join(root, 'setup.exe'), ['/S'], { env, timeout: 180000 }).status, 0, 'Installation failed')

const ps = (line) => spawnSyncHidden('powershell.exe', ['-NoProfile', '-Command', line], { env, encoding: 'utf8' }).stdout.trim()
const kept = () => ps("[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')")
if (windows) {
  // As the installer of Node.js leaves it: global programs go in %APPDATA%\npm, which is on the PATH.
  ps("[Environment]::SetEnvironmentVariable('NPM_CONFIG_PREFIX',$null,'Machine'); [Environment]::SetEnvironmentVariable('NPM_CONFIG_PREFIX',$null,'User'); [Environment]::SetEnvironmentVariable('Path',[Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:APPDATA + '\\npm','User')")
  if (process.env.NODE === 'none') for (const who of ['Machine', 'User']) ps("[Environment]::SetEnvironmentVariable('Path',(([Environment]::GetEnvironmentVariable('Path','" + who + "') -split ';' | Where-Object { $_ -and -not (Test-Path (Join-Path $_ 'node.exe')) -and $_ -notmatch 'npm' }) -join ';'),'" + who + "')")
  // An app opened from the Start menu has the PATH Windows keeps.
  env.PATH = kept() + ';' + join(LOCALAPPDATA, 'Microsoft', 'WindowsApps')
  log('PATH KEPT:', ps('foreach ($c in "node","npm","winget","git") { (Get-Command $c -ErrorAction SilentlyContinue).Source }').replace(/\s+/g, ' '))
} else log('LOGIN SHELL:', spawnSyncHidden(env.SHELL, ['-lc', 'echo "$PATH"; command -v node npm; npm prefix -g'], { env, encoding: 'utf8', cwd: home }).stdout.trim().replace(/\n/g, ' | '))
const vendor = VENDORS.find((v) => v.id === agent)
const line = setupLine(agent, 'install', process.platform, vendor.command)
const said = []
/** Until the shell is back at its prompt; a question is answered as someone who goes on would. */
async function installerEnds(t, label) {
  let last = '', since = Date.now(), asked = ''
  return until(async () => {
    const now = await t.terminal()
    if (now !== last) { last = now; since = Date.now(); return false }
    if (Date.now() - since < 5000) return false
    const tail = now.split('\n').at(-1).trim()
    if (/^(PS [^>]*>|[^\s]*[@~][^$%#]*[$%#])$/.test(tail)) return true
    if (/(\[?y(es)?\/n(o)?\]?|\[Y\] Yes|password|choose|select|press|continue|\?)/i.test(now.split('\n').slice(-3).join(' ')) && now !== asked && Date.now() - since > 8000) {
      asked = now
      said.push(tail)
      log('ASKS (' + label + '):', now.split('\n').slice(-4).join(' / ').slice(-300))
      if (/password/i.test(tail)) return 'password'
      if (/\[Y\] Yes/.test(now.split('\n').slice(-3).join(' '))) await t.page.keyboard.type('Y')
      await t.page.keyboard.press('Enter')
    }
    return false
  }, 420)
}
const found = async (t) => {
  await t.open()
  const again = t.form.locator('.agent-next button', { hasText: /^Check again$/ })
  if (await again.count()) { await again.first().click(); await wait(9000) }
  return !/not installed|not found/.test(await t.note())
}
await visit('install', async (t) => {
  await t.open()
  log('NOTE before:', await t.note())
  await t.form.locator('.agent-next button', { hasText: /^Install$/ }).first().click()
  await wait(5000)
  await t.page.locator('.xterm:visible').last().click()
  await t.page.keyboard.press('Enter')
  const end = await installerEnds(t, 'install')
  const text = await t.terminal()
  log(text.split('\n').slice(-22).join('\n').slice(-2600))
  await t.shot('installed')
  check('the installer ended by itself', end === true)
  const ok = await found(t)
  log('NOTE after:', await t.note() || '(none)')
  await t.shot('after')
  check('FOUND at once', ok)
  log('FOLDERS OFFERED:', (await t.form.locator('.pick-item[role=radio]:not(.agent)').allInnerTexts()).join(' ; ').replace(/\s+/g, ' '), '| SIDEBAR:', (await t.page.locator('.sidebar').innerText()).split(/projects/i).at(-1).replace(/\s+/g, ' ').slice(0, 200))
  if (!ok) return
  const start = t.form.locator('button.start')
  await t.form.locator('.pick-item.more[role=radio]').first().click()
  await wait(1500)
  const signIn = t.form.locator('.agent-next button', { hasText: /^Sign in$/ })
  log('START says:', (await start.innerText()).trim(), '| can be pressed:', await start.isEnabled(), '| Sign in button:', await signIn.count() > 0)
  if (await start.isEnabled()) {
    await start.click()
    for (let i = 0; i < 2; i++) { const trust = t.page.locator('.folder-trust button.primary:visible').first(); if (await until(() => trust.isVisible(), 3)) await trust.click() }
    await wait(20000)
    await t.shot('started')
    log('STARTED:', ((await t.terminal()) + '\n' + (await t.page.locator('.pane:not(:has(.empty-pane))').first().innerText())).replace(/\n\s*\n+/g, '\n').slice(0, 1500))
  }
  await t.open()
  if (await signIn.count()) {
    await signIn.first().click()
    await wait(5000)
    await t.page.locator('.xterm:visible').last().click()
    await t.page.keyboard.press('Enter')
    await wait(15000)
    await t.shot('sign-in')
    log('SIGN-IN:', (await t.terminal()).slice(-900))
  }
})
await visit('opened-again', async (t) => {
  check('FOUND after opening the app again', await found(t))
  log('NOTE:', await t.note() || '(none)')
  await t.shot('again')
})
if (process.env.TWICE === 'yes') {
  const twice = windows ? spawnSyncHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], { env: { ...env, PATH: kept() }, cwd: home, encoding: 'utf8', timeout: 400000, input: 'n\r\n' }) : spawnSyncHidden(env.SHELL, ['-lic', line], { env, cwd: home, encoding: 'utf8', timeout: 400000, input: 'n\n' })
  log('INSTALLED TWICE, exit', twice.status, (twice.stdout ?? '').slice(-500), (twice.stderr ?? '').slice(-300))
  await visit('after-twice', async (t) => check('FOUND after installing again', await found(t)))
}
log('SUMMARY |', agent, '|', process.platform, '|', failed ? failed + ' FAILED' : 'ALL PASSED', '| questions:', said.join(' ; ') || 'none')
process.exit(failed ? 1 : 0)

// A trial, not a check: the app on a computer with no Git. On macOS, does anything it runs bring up
// the window that offers Apple's developer tools? What do the places that need Git say?
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { standInModels } from './standInModels.mjs'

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

const run = (file, args, more = {}) => { const r = spawnSyncHidden(file, args, { encoding: 'utf8', env, ...more }); return ((r.stdout ?? '') + (r.stderr ?? '')).trim() + ' [' + (r.status ?? r.error?.code) + ']' }
const mac = process.platform === 'darwin'
// One folder of files, and one that is already a repository (made while Git was still here).
const work = join(home, 'work')
const repo = join(home, 'repo')
for (const dir of [work, repo]) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'notes.md'), '# Notes\n') }
for (const args of [['init', '-q'], ['add', 'notes.md'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'First']]) log('repo', args[0], run('git', args, { cwd: repo, env: process.env }))
writeFileSync(join(repo, 'notes.md'), '# Notes\n\nMore\n')
if (mac) {
  for (const dir of ['/Library/Developer/CommandLineTools', '/usr/local/bin/git', '/opt/homebrew/bin/git']) if (existsSync(dir)) log('moved', dir, run('/usr/bin/sudo', ['mv', dir, dir + '.away']))
  log(run('/bin/sh', ['-c', 'for x in /Applications/Xcode*.app; do sudo mv "$x" "$x.away"; done; sudo rm -f /var/db/xcode_select_link; ls /Applications | grep -i xcode']))
  log('xcode-select -p:', run('/usr/bin/xcode-select', ['-p']))
} else {
  const ps = (line) => run('powershell.exe', ['-NoProfile', '-Command', line])
  for (const who of ['Machine', 'User']) ps("[Environment]::SetEnvironmentVariable('Path',(([Environment]::GetEnvironmentVariable('Path','" + who + "') -split ';' | Where-Object { $_ -and -not (Test-Path (Join-Path $_ 'git.exe')) }) -join ';'),'" + who + "')")
  log('git:', ps('(Get-Command git -ErrorAction SilentlyContinue).Source'))
}
/** The windows of Apple's installer that are up, and how often the stand-in for Git asked for it. */
const offers = () => mac ? run('/bin/ps', ['-axo', 'pid,lstart,comm']).split('\n').filter((l) => /Command Line Developer Tools/i.test(l)).map((l) => l.trim()).join(' ; ') : ''
const clear = () => { if (mac) for (const line of offers().split(' ; ').filter(Boolean)) log('  closed', run('/usr/bin/sudo', ['/bin/kill', '-9', line.split(' ')[0]])) }
// What the app itself ran, looked at five times a second.
if (mac) {
  writeFileSync(join(root, 'watch.sh'), 'while :; do ps -axo pid,ppid,args | grep -E "(^|/| )(git|xcrun|xcodebuild|make) " | grep -v grep; sleep 0.2; done | awk \'!seen[$0]++ { print; fflush() }\' > "$1"\n')
  spawnHidden('/bin/sh', [join(root, 'watch.sh'), join(shots, 'ran.txt')], { stdio: 'ignore', detached: true }).unref()
}
let before = ''
const step = async (t, name, seconds = 4) => {
  await wait(seconds * 1000)
  const now = offers()
  check(name + ': no offer of developer tools', !now)
  if (now) log('  OFFER:', now)
  const red = await t.page.evaluate(() => [...document.querySelectorAll('[role=alert], .error, .problem, .warn, .hint, .note, .empty, .agent-next')].filter((e) => e.offsetParent && e.innerText.trim()).map((e) => e.className + ': ' + e.innerText.trim().replace(/\s+/g, ' ').slice(0, 200)))
  const git = (await t.page.evaluate(() => document.body.innerText)).split('\n').filter((l) => /\bgit\b/i.test(l) && l.length < 300)
  log('  SAYS:', [...new Set(red)].join(' | ') || '(nothing)', '\n  GIT:', [...new Set(git)].join(' | ') || '(nothing)')
  await t.shot(name.replace(/\W+/g, '-'))
  clear()
}
await visit('nogit', async (t) => {
  await step(t, 'first screen', 6)
  if (!await t.form.count()) await t.page.getByRole('button', { name: 'New session', exact: true }).first().click()
  await t.form.locator('.agent[data-vendor="shell"]').click()
  await t.form.locator('.pick-item.more[role=radio]').first().click()
  await step(t, 'no project chosen')
  await t.form.locator('button.start').click()
  await step(t, 'a terminal with no project', 8)
  for (const own of ['work', 'repo']) {
  // A folder of the person's own, as given from outside.
  log('--- folder', own)
  await t.page.locator('.xterm:visible').last().click()
  await t.page.keyboard.type((windows ? `cd ~/${own}; ` : `cd ~/${own} && `) + 'oyakata open .')
  await t.page.keyboard.press('Enter')
  await step(t, own + ' opened', 8)
  if (await t.form.locator('.agent[data-vendor="shell"]').count()) {
    await t.form.locator('.agent[data-vendor="shell"]').click()
    await step(t, own + ' chosen with Shell')
    const start = t.form.locator('button.start')
    if (await start.isEnabled()) await start.click()
    await step(t, own + ' a terminal in it', 8)
  }
  if (!await t.page.locator('.right-side').isVisible()) await t.page.locator('.side-toggle').first().click()
  await step(t, own + ' the side panel', 6)
  const tabs = t.page.locator('.right-side-tabs [role=tab]')
  const names = await tabs.allInnerTexts()
  log('TABS:', names.join(' ; '))
  for (let i = 0; i < names.length; i++) { await tabs.nth(i).click().catch(() => {}); await step(t, own + ' panel ' + (names[i].trim() || i), 5) }
  await t.page.locator('.side-toggle').first().click()
  }
  await t.page.getByRole('button', { name: 'Scheduled', exact: true }).first().click()
  await step(t, 'scheduled')
  await t.page.locator('.side-section.bots .bots-new').click()
  await step(t, 'new bot')
  await t.page.keyboard.press('Escape')
  await t.page.getByRole('button', { name: /Settings$/ }).last().click()
  await step(t, 'settings')
  await t.page.keyboard.press('Escape')
})
// The first answer, in a chat in the repository: the real CLI, talking to a stand-in on this machine.
log('installer of Claude Code:', run('/bin/bash', ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'], { timeout: 180000 }).slice(-300))
log('  OFFER after it:', offers() || 'none')
clear()
const models = await standInModels()
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }))
writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark' }))
await visit('chat', async (t) => {
  await t.page.getByRole('button', { name: 'New session', exact: true }).first().click()
  await t.form.waitFor()
  await wait(6000)
  await t.form.locator('.agent[data-vendor="claude"]').click()
  await t.form.locator('.pick-item[title]', { hasText: 'repo' }).first().click()
  await step(t, 'a chat in the repository chosen')
  await t.form.locator('textarea').fill('Say hello')
  await t.form.locator('button.start').first().click()
  for (let i = 0; i < 3 && !await until(() => t.heard('Say hello'), 20); i++) {
    const trust = t.page.locator('.folder-trust button.primary:visible').first()
    if (await trust.isVisible()) await trust.click()
  }
  check('the first answer shows', await t.heard('Say hello'))
  await step(t, 'the first answer')
  if (!await t.page.locator('.right-side').isVisible()) await t.page.locator('.side-toggle').first().click()
  const tabs = t.page.locator('.right-side-tabs [role=tab]')
  for (const name of ['Files', 'Changes']) {
    const tab = tabs.filter({ hasText: name }).first()
    if (await tab.count()) await tab.click()
    else log('no tab called', name, await tabs.allInnerTexts())
    await step(t, 'beside the chat, ' + name)
  }
  for (let minute = 1; minute <= 10; minute++) await step(t, 'left alone, minute ' + minute, 60)
})
models.close()
await visit('again', async (t) => step(t, 'opened again', 10))
if (mac) {
  log('AS A CONTROL, git itself:', run('/usr/bin/git', ['--version'], { timeout: 20000 }))
  await wait(4000)
  log('  OFFER from git itself:', offers() || 'none')
  await wait(1000)
  spawnSyncHidden('/usr/sbin/screencapture', ['-x', join(shots, '00-control.png')], { timeout: 20000 })
  clear()
  await wait(2000)
}
log('SUMMARY | nogit |', process.platform, '|', failed ? failed + ' FAILED' : 'ALL PASSED')
process.exit(failed ? 1 : 0)

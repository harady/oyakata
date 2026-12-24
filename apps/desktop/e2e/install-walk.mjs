// A trial, not a check: on a fresh GitHub-hosted machine, the Install button with the agent's real
// installer, then Check again, up to the vendor's own sign-in screen; then, with a stand-in for the
// model, a chat and a terminal. No account is used.
//   APP_KIND=installed (CHECK_ROOT/setup.exe on Windows, else APP_EXE) or source (APP_DIR, built)
//   WAY=found (the app finds it) or set-command (the program's place is set in Settings → Agents)
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|term$|shell$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|claude|codex|anthropic|openai|version$|agent$|way$|app_|check_root$|path$|psmodulepath$)/i.test(name)))
Object.assign(env, { DO_NOT_TRACK: '1', OYAKATA_LANGUAGE: 'en' })
env.PATH = windows ? [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';') : '/usr/bin:/bin:/usr/sbin:/sbin'
if (!windows) {
  env.SHELL = process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  // A new user's home: none of the startup files the runner's image comes with.
  for (const file of ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile', '.bash_login']) if (existsSync(join(home, file))) renameSync(join(home, file), join(home, `${file}.image`))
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
        if (await form.locator(`.agent[data-vendor="${agent}"][aria-checked="true"]`).count() === 0) await form.locator(`.agent[data-vendor="${agent}"]`).click()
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
    log(printed.slice(-2500))
  }
}

if (kind === 'installed' && windows) assert.equal(spawnSyncHidden(join(root, 'setup.exe'), ['/S'], { env, timeout: 180000 }).status, 0, 'Installation failed')
const file = join(home, '.local', 'bin', windows ? 'claude.exe' : 'claude')

await visit('install', async (t) => {
  await t.open()
  log('NOTE before:', await t.note())
  check('it says the agent is not installed', /not installed|not found/.test(await t.note()))
  await t.form.locator('.agent-next button', { hasText: /^Install$/ }).first().click()
  await wait(5000)
  await t.page.locator('.xterm:visible').last().click()
  await t.page.keyboard.press('Enter')
  const done = await until(async () => {
    const said = await t.terminal()
    if (/\[y\/N\]:?\s*$/i.test(said)) { await t.page.keyboard.press('Enter'); await wait(2000) }
    return /installed successfully|successfully installed|Installation complete/i.test(said)
  }, 240)
  await wait(4000)
  log(await t.terminal())
  await t.shot('installed')
  check("the agent's own installer finished", !!done)
  await t.open()
  const again = t.form.locator('.agent-next button', { hasText: /^Check again$/ })
  if (await again.count()) { await again.first().click(); await wait(9000) }
  log('NOTE after installing and Check again:', await t.note())
  await t.shot('after-check-again')
  if (way === 'found') check('it is found', !/not installed|not found/.test(await t.note()))
  else {
    log(/not installed|not found/.test(await t.note()) ? 'It is not found, as reported' : 'It is found with nothing done')
    // Someone whose folder has a space in its name writes the path in quotes.
    if (windows) {
      const spaced = 'C:\\Users\\Public\\Ada Example\\claude.exe'
      mkdirSync('C:\\Users\\Public\\Ada Example')
      copyFileSync(file, spaced)
      for (const line of [spaced, `"${spaced}"`]) {
        await t.setCommand(line)
        await t.open()
        log(`  with ${line}: NOTE`, await t.note())
      }
    }
    await t.setCommand(windows ? `"${file}"` : file)
    await t.open()
    log('NOTE with the command set:', await t.note())
    check('it is found with the command set', !/not installed|not found/.test(await t.note()))
  }
  await t.shot('found')
  const signIn = t.form.locator('.agent-next button', { hasText: /^Sign in$/ })
  check('it offers to sign in', await signIn.count() > 0)
  await signIn.first().click()
  await wait(5000)
  log('SIGN-IN LINE:', await t.terminal())
  await t.page.locator('.xterm:visible').last().click()
  await t.page.keyboard.press('Enter')
  const own = await until(async () => /Select login method|Choose the text style|auth\.openai\.com|Paste code|Let's get started|Browser didn't open/i.test(await t.terminal()), 40)
  log(await t.terminal())
  await t.shot('sign-in')
  check("the vendor's own sign-in is reached", !!own)
})

const models = await standInModels()
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }))
const claudeJson = join(home, '.claude.json')
const had = existsSync(claudeJson) ? JSON.parse(readFileSync(claudeJson, 'utf8')) : {}
writeFileSync(claudeJson, JSON.stringify({ ...had, hasCompletedOnboarding: true, theme: 'dark' }))
mkdirSync(join(home, '.codex'), { recursive: true })
writeFileSync(join(home, '.codex', 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'stand-in-key' }))
writeFileSync(join(home, '.codex', 'config.toml'), `model_provider = "standin"\n\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${models.url}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n`)
await visit('opened-again', async (t) => {
  await t.open()
  const again = t.form.locator('.agent-next button', { hasText: /^Check again$/ })
  if (await again.count()) { await again.first().click(); await wait(9000) }
  log('NOTE:', await t.note() || '(none)')
  check('it is found after opening the app again', !/not installed|not found/.test(await t.note()))
  await t.start('Say hello')
  check('a chat answers', !!await until(() => t.heard('Say hello'), 60))
  await t.shot('chat')
  await t.open()
  await t.form.getByRole('button', { name: /Start in the terminal/ }).click().catch((e) => log(e.message.slice(0, 200)))
  await wait(10000)
  const said = await t.terminal()
  log('TERMINAL:\n' + said.slice(0, 900))
  check('it starts in a terminal', /Claude Code|Codex|Trust this folder/i.test(said) && !/not recognized|not found/i.test(said))
  await t.shot('terminal')
})
models.close()
log(failed ? `\n${failed} FAILED` : '\nALL PASSED')
process.exit(failed ? 1 : 0)

// A trial, not a check: a fresh GitHub-hosted Windows machine, from the home page's button to the first
// answer, with a picture of each step and a count of what the person presses. No one is signed in; at
// the end the agents' own CLIs talk to a stand-in on the machine.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { spawnHidden, spawnSyncHidden } from '../src/shared/hiddenChild.ts'
import { standInModels } from './standInModels.mjs'

const { RUNNER_ENVIRONMENT, GITHUB_ACTIONS, CHECK_ROOT: root, LOCALAPPDATA, SystemRoot, AGENT: agent, VERSION: version } = process.env
assert(GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted' && process.platform === 'win32' && root)
const home = homedir()
const exe = join(LOCALAPPDATA, 'Programs', 'oyakata', 'Oyakata.exe')
const shots = join(root, 'shots')
mkdirSync(shots, { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ci$|oyakata_|git_|node_|github_|gh_|actions_|runner_|npm_|pnpm_|claude|codex|anthropic|openai|path$|psmodulepath$)/i.test(name)))
const bare = [join(SystemRoot, 'System32'), join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), SystemRoot].join(';')
Object.assign(env, { DO_NOT_TRACK: '1', PATH: bare })
const log = (...all) => console.log(...all)
const start0 = Date.now()
const clock = () => `${((Date.now() - start0) / 1000).toFixed(0)}s`
async function until(test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    const found = await Promise.resolve(test()).catch(() => null)
    if (found) return found
  }
  return null
}
const ps = (file, args, more = {}) => spawnSyncHidden('powershell.exe', ['-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { env, encoding: 'utf8', timeout: 120000, ...more })
const desktopFile = join(root, 'desktop.ps1')
writeFileSync(desktopFile, `param($shot)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen(0, 0, 0, 0, $bmp.Size)
$bmp.Save($shot)
Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.ProcessName): $($_.MainWindowTitle)" }
`)
let pictures = 0
const name = (what) => join(shots, `${version}-${agent}-${String(++pictures).padStart(2, '0')}-${what}.png`)
const desktop = (what) => log(clock(), 'on the desktop:', ps(desktopFile, [name(what)]).stdout?.trim().replace(/\r?\n/g, ' | '))

// 1. The home page.
{
  const edge = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await (await edge.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage()
  await page.goto('https://oyakata.pages.dev/')
  await wait(1500)
  await page.screenshot({ path: name('home') })
  await page.locator('a.btn.primary[href="#download"]:visible').first().click()
  await wait(1200)
  await page.screenshot({ path: name('home-download') })
  const begun = Date.now()
  const got = page.waitForEvent('download')
  await page.locator('a[href="/download/windows"]:visible').first().click()
  const file = await got
  const saved = await file.path()
  log(`HOME PAGE gives ${file.suggestedFilename()}, ${(statSync(saved).size / 1e6).toFixed(0)} MB in ${((Date.now() - begun) / 1000).toFixed(0)}s, after 2 presses`)
  await wait(500)
  await page.goto('https://oyakata.pages.dev/start/')
  await wait(1000)
  await page.screenshot({ path: name('start-guide'), fullPage: true })
  log('START GUIDE:\n' + await page.locator('body').innerText())
  await edge.close()
}

// 2. The installer, opened as a file that came from the internet.
{
  const setup = join(home, 'Downloads', `Oyakata-Setup-${version}.exe`)
  mkdirSync(join(home, 'Downloads'), { recursive: true })
  copyFileSync(join(root, 'setup.exe'), setup)
  writeFileSync(`${setup}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://github.com/\r\n')
  const begun = Date.now()
  spawnHidden('explorer.exe', [setup], { env, stdio: 'ignore' })
  await wait(4000)
  desktop('installer-opened')
  let here = await until(() => existsSync(exe), 25)
  if (!here) {
    desktop('installer-waiting')
    log('The installer did not go on by itself (a question of Windows). Started without the mark of the internet instead.')
    spawnHidden(join(root, 'setup.exe'), [], { env, stdio: 'ignore' })
    await wait(4000)
    desktop('installer-running')
    here = await until(() => existsSync(exe), 90)
  }
  const list = join(root, 'list.ps1')
  writeFileSync(list, `Get-Process | Where-Object { $_.Path -eq '${exe}' -and $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id }`)
  const opened = await until(() => ps(list, []).stdout?.trim(), 90)
  log(`INSTALLED after ${((Date.now() - begun) / 1000).toFixed(0)}s; the app opened by itself:`, !!opened)
  await wait(12000)
  desktop('opened-by-itself')
  for (let i = 0; i < 2; i++) {
    const quit = join(root, 'quit.ps1')
    writeFileSync(quit, `Get-Process | Where-Object { $_.Path -eq '${exe}' } | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch {} }`)
    ps(quit, [])
    await wait(1500)
  }
}

let count = 0
async function visit(label, use) {
  log(`\n=== ${label}`)
  const port = 9300 + ++count
  const app = spawnHidden(exe, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--lang=en-US'], { env: { ...env, OYAKATA_USER_DATA: join(root, 'data') }, cwd: home, stdio: 'ignore' })
  let browser, page
  try {
    browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 60)
    assert(browser, 'The app did not open')
    page = await until(() => browser.contexts()[0].pages().find((one) => !/^$|^about:blank$|\/previous\.html$/.test(one.url())))
    page.setDefaultTimeout(15000)
    let presses = 0
    const begun = Date.now()
    const form = page.locator('.new-page')
    await page.locator('.sidebar').waitFor({ timeout: 60000 })
    if (!await until(() => form.isVisible(), 8)) { log('The app opened on what was open before; pressing New session'); await page.getByRole('button', { name: 'New session', exact: true }).first().click(); await form.waitFor() }
    const t = {
      page, form,
      at: () => `${((Date.now() - begun) / 1000).toFixed(1)}s, ${presses} presses`,
      shot: (what) => page.screenshot({ path: name(`${label}-${what}`) }).catch((e) => log('no picture', e.message)),
      async press(locator, what) {
        await locator.click()
        presses++
        log(t.at(), 'PRESSED', what)
      },
      async key(key, what) {
        await page.keyboard.press(key)
        presses++
        log(t.at(), 'KEY', key, what)
      },
      async write(words) {
        await form.locator('textarea').fill(words)
        presses++
        log(t.at(), 'WROTE', words)
      },
      note: async () => (await form.locator('.agent-next:visible').allInnerTexts()).join(' / '),
      terminal: async () => (await page.locator('.xterm-rows:visible').allInnerTexts()).join('\n').replace(/\u00a0/g, ' ').replace(/\n\s*\n+/g, '\n').trim(),
      async everything(what) {
        const seen = await page.evaluate(() => {
          const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0 && getComputedStyle(e).visibility !== 'hidden' }
          const all = [...document.querySelectorAll('button, a[href], select, input, textarea, summary, [role=radio], [role=button]')].filter(shown)
          return { size: [innerWidth, innerHeight], pressable: all.length, names: all.map((e) => (e.innerText || e.getAttribute('aria-label') || e.title || e.placeholder || e.tagName).replace(/\s+/g, ' ').slice(0, 40)), words: document.body.innerText.split(/\s+/).length }
        })
        log(`${what}: window ${seen.size.join('x')}, ${seen.pressable} things to press in view, ${seen.words} words\n  ${seen.names.join(' ; ')}`)
      },
      async newSession() {
        await t.press(page.getByRole('button', { name: 'New session', exact: true }).first(), 'New session')
        await form.waitFor()
        await wait(2500)
      },
      answered: (words) => page.getByText(`Heard: ${words}`, { exact: true }).filter({ visible: true }).first().isVisible(),
      asks: async () => (await page.locator('[role=alertdialog]:visible, .composer-note:visible, .approval:visible, dialog[open], .chat .notice:visible').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' || '),
      trust: () => page.locator('.folder-trust button.primary:visible').first(),
      async follow(what, done, seconds) {
        let last
        const end = await until(async () => {
          const now = await t.asks()
          if (now !== last) { last = now; log(t.at(), `${what}: on screen:`, now || '(nothing asked)'); if (now) await t.shot(`${what}-asks`) }
          return done()
        }, seconds)
        log(t.at(), `${what}:`, end ? 'reached' : 'NOT reached')
        return !!end
      },
    }
    await wait(6000)
    await use(t)
  } catch (error) {
    log('STOPPED:', String(error?.message ?? error).slice(0, 900))
    await page?.screenshot({ path: name(`${label}-stopped`) }).catch(() => {})
  } finally {
    await page?.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
    await until(() => app.exitCode !== null, 15)
    await browser?.close().catch(() => {})
    if (app.exitCode === null) app.kill()
    await wait(2000)
  }
}
const startButton = (t) => t.form.locator('button.start').first()

// 3. Nothing installed: what the first screen says, its Install button, and starting with no sign-in.
await visit('clean', async (t) => {
  await t.shot('first-screen')
  await t.everything('FIRST SCREEN')
  log(await t.page.locator('body').innerText())
  if (await t.form.locator(`.agent[data-vendor="${agent}"][aria-checked="true"]`).count() === 0) await t.press(t.form.locator(`.agent[data-vendor="${agent}"]`), agent)
  await wait(2500)
  await t.shot('agent-chosen')
  log('NOTE:', await t.note(), '| start can be pressed:', await startButton(t).isEnabled().catch(() => 'no such button'))
  await t.press(t.form.locator('.agent-next button', { hasText: /^Install$/ }).first(), 'Install')
  await wait(5000)
  await t.shot('install-terminal')
  log('TERMINAL:\n' + await t.terminal())
  await t.page.locator('.xterm:visible').last().click()
  const begun = Date.now()
  await t.key('Enter', '(run the installer)')
  const file = agent === 'claude' ? join(home, '.local', 'bin', 'claude.exe') : null
  await wait(8000)
  await t.shot('installing')
  const done = await until(async () => {
    const said = await t.terminal()
    return (file ? existsSync(file) : /installed|complete|success/i.test(said.slice(-1200))) && /(PS [^\n]*>|\[y\/N\]:)\s*$/i.test(said)
  }, 180)
  if (/\[y\/N\]:\s*$/i.test(await t.terminal())) await t.key('Enter', '(no, do not start it now)')
  log(`INSTALL ${done ? 'finished' : 'not seen to finish'} after ${((Date.now() - begun) / 1000).toFixed(0)}s\n` + await t.terminal())
  await t.shot('installed')
  await t.newSession()
  if (await t.form.locator(`.agent[data-vendor="${agent}"][aria-checked="true"]`).count() === 0) await t.press(t.form.locator(`.agent[data-vendor="${agent}"]`), agent)
  await wait(6000)
  log('NOTE after installing:', await t.note(), '| start can be pressed:', await startButton(t).isEnabled().catch(() => '?'))
  await t.shot('back-after-install')
  const again = t.form.locator('.agent-next button', { hasText: /^Check again$/ })
  if (await again.count()) {
    await t.press(again.first(), 'Check again')
    await wait(8000)
    log('NOTE after Check again:', await t.note())
    await t.shot('after-check-again')
  }
  const signIn = t.form.locator('.agent-next button', { hasText: /^Sign in$/ })
  if (await signIn.count()) {
    await t.press(signIn.first(), 'Sign in')
    await wait(5000)
    log('TERMINAL:\n' + await t.terminal())
    await t.page.locator('.xterm:visible').last().click()
    await t.key('Enter', '(run the sign-in)')
    await wait(12000)
    await t.shot('sign-in')
    log('SIGN-IN:\n' + await t.terminal())
    desktop('sign-in-desktop')
    await t.newSession()
  }
  await t.press(t.form.locator('.pick-item.more[role=radio]').first(), 'no project')
  await wait(1500)
  await t.write('Say hello')
  await t.shot('unsigned-ready')
  if (!await startButton(t).isEnabled()) return log('Start cannot be pressed')
  await t.press(startButton(t), await startButton(t).innerText())
  if (await t.follow('unsigned', () => t.trust().isVisible(), 25)) {
    await t.press(t.trust(), 'trust')
    await t.follow('unsigned-after-trust', () => false, 20)
  }
  await t.shot('unsigned-end')
  log('SCREEN:\n' + await t.page.locator('body').innerText())
})

// 4. Signed in (as good as: the CLI's own settings name the stand-in), from opening the app to the first answer.
const models = await standInModels()
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }))
const claudeJson = join(home, '.claude.json')
const had = existsSync(claudeJson) ? JSON.parse(readFileSync(claudeJson, 'utf8')) : {}
writeFileSync(claudeJson, JSON.stringify({ ...had, hasCompletedOnboarding: true, theme: 'dark' }))
mkdirSync(join(home, '.codex'), { recursive: true })
if (agent === 'codex') writeFileSync(join(home, '.codex', 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'stand-in-key' }))
writeFileSync(join(home, '.codex', 'config.toml'), `model_provider = "standin"

[model_providers.standin]
name = "Stand-in"
base_url = "${models.url}/v1"
wire_api = "responses"
experimental_bearer_token = "stand-in"
`)
await visit('signed-in', async (t) => {
  await t.shot('first-screen')
  await t.everything('FIRST SCREEN, SIGNED IN')
  if (await t.form.locator(`.agent[data-vendor="${agent}"][aria-checked="true"]`).count() === 0) await t.press(t.form.locator(`.agent[data-vendor="${agent}"]`), agent)
  await wait(1500)
  log('NOTE:', await t.note() || '(none)')
  await t.press(t.form.locator('.pick-item.more[role=radio]').first(), 'no project')
  await wait(1500)
  await t.write('Say hello')
  await t.shot('ready')
  await t.press(startButton(t), await startButton(t).innerText())
  for (let i = 0; i < 3; i++) {
    const got = await t.follow('chat', async () => (await t.answered('Say hello')) || (await t.trust().isVisible() && await t.trust().isEnabled()), 60)
    if (!got || await t.answered('Say hello')) break
    await wait(400)
    await t.press(t.trust(), 'trust')
    await wait(800)
  }
  log(t.at(), 'FIRST ANSWER shows:', await t.answered('Say hello'))
  await wait(2500)
  await t.shot('first-answer')
  await t.everything('CHAT')
  log(await t.page.locator('body').innerText())
})
models.close()
log('\nTHE WHOLE WALK took', clock())
process.exit(0)

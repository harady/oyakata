// End-to-end check of an agent at work that does not move: its row, here and on a phone, says for how
// long in place of "Working", and says "Working" again once it moves. Nothing is announced or stopped.
//
//   pnpm build && node e2e/quiet-sessions.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, in English and then in Japanese, with a stand-in for Claude Code.
// A minute is half a second here.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeStandIn } from './featureStandIns.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const WORDS = {
  en: { working: 'Working', minutes: /Quiet [345]\dm/, hours: /Quiet \dh/, title: /No activity for \d+ (min|h)\. A long task can look like this too\./ },
  ja: { working: '作業中', minutes: /[345]\d分動きなし/, hours: /\d時間動きなし/, title: /\d+ (分|時)間、動きがありません。長い作業でも、こうなることがあります。/ },
}

async function run(language) {
  const words = WORDS[language]
  const userData = tempFolder()
  const homes = { CLAUDE_CONFIG_DIR: 'claude', CODEX_HOME: 'codex', GROK_HOME: 'grok' }
  for (const [k, name] of Object.entries(homes)) mkdirSync((homes[k] = join(userData, name)), { recursive: true })
  const clock = join(userData, 'clock')
  writeFileSync(clock, '0')
  writeFileSync(`${clock}-from`, String(Date.now()))
  const shop = join(userData, 'shop')
  mkdirSync(shop)
  const list = [
    { id: 's_talks', title: 'Orders page', story: [[{ say: 'I will look at it.' }, { talks: true }, { hold: true }]] },
    // Its command runs on, and it says only that.
    { id: 's_long', title: 'Nightly build', story: [[{ say: 'I will build it.' }, { beats: true }, { say: 'The first half is built.', at: 1 }, { hold: true }]] },
    { id: 's_still', title: 'Stock count', story: [[{ say: 'I will count.' }, { hold: true }]] },
  ]
  const standIn = claudeStandIn({ stories: Object.fromEntries(list.map((s) => [s.id, s.story])), clock })
  const hold = '\n    if (s.hold) return'
  if (!standIn.includes(hold)) throw new Error('The stand-in changed')
  const agent = join(userData, 'claude.mjs')
  writeFileSync(agent, standIn.replace(hold, () => `
    if (s.talks) setInterval(() => more('.'), 200)
    if (s.beats) setInterval(() => process.stdout.write(JSON.stringify({ type: 'tool_progress', tool_use_id: 't1', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: 30, session_id: id }) + '\\n'), 200)${hold}`))
  const port = 20000 + Math.floor(Math.random() * 20000)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true,
    sessions: list.map((s, i) => ({ id: s.id, vendor: 'claude', cwd: shop, title: s.title, createdAt: Date.now() - 60_000 + i, view: 'chat', chatOnly: true })),
    workbenches: [{ id: 'wb', name: 'Shop', layout: { kind: 'pane', id: 'p', sessionId: 's_talks', tabs: list.map((s) => s.id) } }], activeWorkbenchId: 'wb',
    settings: { theme: 'light', commands: { claude: process.platform === 'win32' ? `node "${agent}"` : `node '${agent}'` }, mobile: true },
  }))
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !/^(CLAUDE_CODE_|ANTHROPIC_)/.test(k)))
  const app = await electron.launch({
    executablePath: electronPath, args: [appDir],
    env: { ...clean, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_MOBILE_PORT: String(port), OYAKATA_TEST_QUIET_MINUTE_MS: '500', ...homes },
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.locator('.sidebar').waitFor()
    const shot = async (name, phone = false) => {
      const png = await app.evaluate(async ({ BrowserWindow }, phone) => {
        const c = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http:') === phone).webContents
        c.invalidate()
        await new Promise((r) => setTimeout(r, 500))
        return (await c.capturePage()).toPNG().toString('base64')
      }, phone)
      writeFileSync(join(shots, `quiet-sessions-${language}-${name}.png`), Buffer.from(png, 'base64'))
    }
    const badge = (id) => page.locator(`.sidebar .session[data-session-id="${id}"] .status`).first()
    const says = async (id) => (await badge(id).locator('.st-word').innerText()).trim()
    for (const s of list) {
      await page.locator('.pane .tab', { hasText: s.title }).first().click()
      const box = page.locator('.pane .composer textarea:visible').first()
      await until(() => box.isEnabled(), 90_000)
      await box.fill('Please go on.')
      await box.press('Enter')
      check(`${language}: ${s.title} is at work`, await until(async () => (await says(s.id)) === words.working, 40_000))
    }
    for (const s of list.slice(1)) {
      check(`${language}: ${s.title} says for how long it has not moved`, await until(async () => words.minutes.test(await says(s.id)), 40_000), await says(s.id))
    }
    await shot('1-sidebar')
    // Of words that do not fit, a row keeps the mark alone.
    const whole = (id) => badge(id).evaluate((el) => el.getBoundingClientRect().right >= el.querySelector('.st-word').getBoundingClientRect().right)
    check(`${language}: the words fit beside the name`, (await whole('s_long')) && (await whole('s_still')))
    check(`${language}: it is still shown as at work`, (await badge('s_still').getAttribute('class')).includes('st-working'))
    check(`${language}: its tooltip says that a long task looks so too`, words.title.test(await badge('s_still').getAttribute('title')), await badge('s_still').getAttribute('title'))
    check(`${language}: one that goes on talking says it works`, (await says('s_talks')) === words.working, await says('s_talks'))

    const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
    const opened = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = new BrowserWindow({ width: 390, height: 700, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
      w.once('ready-to-show', () => w.showInactive())
      void w.loadURL(url)
    }, `http://127.0.0.1:${port}/#pair=${code}`)
    const phone = await opened
    const onPhone = async (title) => (await phone.locator('.phone-session', { hasText: title }).first().locator('.status').innerText()).trim()
    await phone.locator('.phone-session').first().waitFor()
    const either = (text) => words.minutes.test(text) || words.hours.test(text)
    check(`${language}: the phone says so too`, await until(async () => either(await onPhone('Stock count'))), await onPhone('Stock count'))
    check(`${language}: and that the other works`, (await onPhone('Orders page')).includes(words.working), await onPhone('Orders page'))
    check(`${language}: after an hour, in hours`, await until(async () => words.hours.test(await says('s_still')), 40_000), await says('s_still'))
    check(`${language}: these fit too`, await whole('s_still'))
    await shot('2-phone', true)

    writeFileSync(clock, '1')
    check(`${language}: one that moves again works`, await until(async () => (await says('s_long')) === words.working, 5000), await says('s_long'))
    check(`${language}: on the phone too`, await until(async () => (await onPhone('Nightly build')).includes(words.working), 5000), await onPhone('Nightly build'))
    check(`${language}: nothing is announced`, (await app.evaluate(() => (globalThis.oyakataTestNotifications ?? []).length)) === 0)
  } finally {
    await closeApp(app)
  }
}

for (const language of ['en', 'ja']) await run(language)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

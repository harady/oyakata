// End-to-end check of the usage bar along the bottom of the window: each
// vendor's share and meters, the detail list, Used and Left, a signed-out
// vendor, and a narrow window. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The readings come from a fixture file
// (OYAKATA_USAGE_FIXTURE), so no vendor is asked and no real numbers appear.

import { getPriority } from 'node:os'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'
import { shortenMainWaits } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const MIN = 60_000
const fixture = join(userData, 'usage-fixture.json')
// Times are relative to now: `resetsAt` is how long until the reset, `readAt` how long ago it was read.
const claude = {
  vendor: 'claude',
  state: 'ok',
  // Not on the minute, where a moment's difference would say another one.
  readAt: -3 * MIN - 5_000,
  // Not on the minute either: the window's clock reading a moment behind the one that dated these would say a minute more.
  windows: [
    { label: '5h', usedPercent: 34, resetsAt: 130 * MIN - 5_000 },
    { label: 'Week', usedPercent: 85, resetsAt: (2 * 1440 + 4 * 60) * MIN },
  ],
}
const codex = (state = 'ok') => ({
  vendor: 'codex',
  state,
  readAt: -1 * MIN,
  plan: 'Plus',
  windows: state === 'ok' ? [{ label: 'Week', usedPercent: 27, resetsAt: 5 * 1440 * MIN }, { label: '5h', usedPercent: 3, resetsAt: 200 * MIN }] : [],
})
writeFileSync(fixture, JSON.stringify([claude, codex()]))
// Claude Code's settings folder is a temporary one, so a stand-in answers the sign-in check as signed in.
const fakeClaude = join(userData, 'fake-claude.mjs')
// Asked for text, it names the plan in its own words (a name the app does not know), beside the account,
// and takes longer over it than over `/usage`: the usage it said meanwhile is kept.
// Asked for `/usage`, it prints what Claude Code prints (a model's week besides the week of all) and records how it was asked.
const claudeRan = join(userData, 'claude-ran')
// The model's week resets in three days, said with the year, as Claude Code says one that is not this year's.
const modelResets = new Date(Math.floor(Date.now() / 86_400_000 + 3) * 86_400_000 + 11 * 3600_000)
const modelResetsSaid = `${modelResets.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}, 11am (UTC)`
writeFileSync(fakeClaude, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('-p')) appendFileSync(${JSON.stringify(claudeRan)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n')
if (args[0] === '--version') process.stdout.write('2.1.345 (Claude Code)\\n')
else if (args.includes('-p')) process.stdout.write('You are currently using your subscription to power your Claude Code usage\\n\\nCurrent week (all models): 16% used · day 7 of 7 · resets Dec 12, 11am (Asia/Tokyo)\\nCurrent week (Fable): 7% used · resets ${modelResetsSaid}\\n')
else if (args.includes('--text')) setTimeout(() => process.stdout.write('Login method: Claude Orbit account\\nEmail: someone@example.com\\n'), 6000)
else process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: 'max' }) + '\\n')\n`)
const fakeCodex = join(userData, 'fake-codex.mjs')
// Asked as `app-server`, it answers the usage questions and records that it was started.
const codexRan = join(userData, 'codex-ran')
const codexOffline = join(userData, 'codex-offline')
writeFileSync(fakeCodex, `
import { appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
if (process.argv[2] !== 'app-server') process.stdout.write('Logged in using ChatGPT\\n')
else {
  appendFileSync(${JSON.stringify(codexRan)}, 'run\\n')
  const results = { 1: {}, 2: { account: { planType: 'plus' } }, 3: { rateLimits: { primary: { usedPercent: 61, windowDurationMins: 10080 } } } }
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id } = JSON.parse(line)
    if (id === 3 && existsSync(${JSON.stringify(codexOffline)})) {
      console.log(JSON.stringify({ id, error: { code: -32000, message: 'sample connection failure' } }))
    } else if (id) console.log(JSON.stringify({ id, result: results[id] }))
  }).on('close', () => process.exit(0))
}
`)
const codexRuns = () => (existsSync(codexRan) ? readFileSync(codexRan, 'utf8').trim().split('\n').length : 0)
// Grok Build and Antigravity are here and signed in. Grok's check runs \`grok models\`; Antigravity's
// stand-in records the calls from live reads, outside the usage fixture.
const fakeGrok = join(userData, 'fake-grok.mjs')
writeFileSync(fakeGrok, `process.stdout.write('You are logged in with grok.com.\\n')\n`)
const fakeAgy = join(userData, 'fake-agy.mjs')
const agyRan = join(userData, 'agy-ran')
const agyHelper = join(userData, 'agy-helper')
const agyHome = join(userData, 'agy-home')
mkdirSync(agyHome)
writeFileSync(fakeAgy, `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { getPriority } from 'node:os'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(agyRan)}, JSON.stringify({ args, priority: getPriority(), autoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE }) + '\\n')
// The installed version: the file, once written (the CLI updated in place), else as launched.
const installed = ${JSON.stringify(join(userData, 'agy-version'))}
if (args[0] === '--version') console.log('agy ' + (existsSync(installed) ? readFileSync(installed, 'utf8') : process.env.OYAKATA_TEST_AGY_VERSION))
else {
  if (process.platform === 'win32') {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true, detached: true })
    writeFileSync(${JSON.stringify(agyHelper)}, String(child.pid))
    child.unref()
  }
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 0.12 }] },
  ] } } }))
}
`)
// GitHub Copilot, asked for a moment in its headless form: records its folder and how it was started, and answers.
const fakeCopilot = join(userData, 'fake-copilot.mjs')
const copilotRan = join(userData, 'copilot-ran')
writeFileSync(fakeCopilot, `
import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(copilotRan)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n')
const say = (m) => { const b = JSON.stringify({ jsonrpc: '2.0', ...m }); process.stdout.write('Content-Length: ' + Buffer.byteLength(b) + '\\r\\n\\r\\n' + b) }
let text = ''
process.stdin.on('data', (d) => {
  text += d
  for (let m; (m = /^Content-Length: (\\d+)\\r\\n\\r\\n/.exec(text)) && text.length >= m[0].length + Number(m[1]); ) {
    const { id, method } = JSON.parse(text.slice(m[0].length, m[0].length + Number(m[1])))
    text = text.slice(m[0].length + Number(m[1]))
    if (method === 'connect') say({ id, result: { ok: true } })
    else say({ id, result: { quotaSnapshots: { premium_interactions: { isUnlimitedEntitlement: false, entitlementRequests: 300, usedRequests: 75, remainingPercentage: 75, hasQuota: true } } } })
  }
}).on('end', () => process.exit(0))
`)
const copilotRuns = () => (existsSync(copilotRan) ? readFileSync(copilotRan, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: repo, title: 'One', createdAt: Date.now() }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${fakeClaude}"`, codex: `node "${fakeCodex}"`, grok: `node "${fakeGrok}"`, antigravity: `node "${fakeAgy}"`, copilot: `node "${fakeCopilot}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const launch = (fixturePath = fixture, agyVersion = '1.1.11') => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USAGE_FIXTURE: fixturePath, OYAKATA_ANTIGRAVITY_HOME: agyHome, OYAKATA_TEST_AGY_VERSION: agyVersion },
})
let app = await launch()
const page = await app.firstWindow()
const shot = (name) => captureWindow(app, join(shotsDir, name))
// The words as seen: parts are spaced by CSS, so each innermost element's text is joined with a space here.
const text = (locator) =>
  locator.evaluate((el) => {
    const words = []
    const walk = (n) => {
      if (n.children.length === 0) {
        const t = n.textContent.replace(/\s+/g, ' ').trim()
        if (t) words.push(t)
      } else [...n.children].forEach(walk)
    }
    walk(el)
    return words.join(' ')
  })

try {
  await page.waitForSelector('.pane .xterm-rows')
  const bar = page.locator('footer.usage-bar')
  await bar.locator('.usage-vendor[data-vendor="codex"] .usage-win').first().waitFor()
  const claudePart = bar.locator('.usage-vendor[data-vendor="claude"]')
  const codexPart = bar.locator('.usage-vendor[data-vendor="codex"]')
  check('the bar shows both vendors', (await bar.locator('.usage-vendor').count()) === 2)
  check('Claude shows both windows', (await text(claudePart)) === 'Claude 5h 34% Week ! 85%', await text(claudePart))
  check('Codex shows both windows', (await text(codexPart)) === 'Codex Week 27% 5h 3%', await text(codexPart))
  check('a window at 80% or more is marked', (await claudePart.evaluate((el) => el.classList.contains('warn'))) && (await claudePart.locator('.usage-pct.lv-warn').count()) === 1)
  const meterWidth = await claudePart.locator('.usage-meter.lv-warn > .usage-fill').evaluate((el) => el.style.width)
  check('the meter is as full as the share', meterWidth === '85%', meterWidth)
  // A tick where the window's time has got to (a week that resets in 2d 4h has run 69% of it), and the pointer says so.
  const tickAt = await claudePart.locator('.usage-meter.lv-warn > .usage-tick').evaluate((el) => parseFloat(el.style.left))
  check('the week has a tick at the share of its time gone', Math.abs(tickAt - 68.5) < 1, String(tickAt))
  check('every window of a known length has one', (await claudePart.locator('.usage-tick').count()) === 2)
  const paceTitle = await claudePart.locator('.usage-win').nth(1).getAttribute('title')
  check('the pointer says the share and the time gone', paceTitle === '85% used · Week: 69% elapsed', String(paceTitle))
  check('the bar sits at the bottom of the window', await bar.evaluate((el) => Math.abs(el.getBoundingClientRect().bottom - window.innerHeight) < 2))
  await shot('usage-1-bar.png')

  await bar.locator('.usage-summary').click()
  const panel = page.getByRole('dialog', { name: 'Usage' })
  await panel.waitFor()
  const cards = await panel.locator('.usage-card strong').allTextContents()
  check('the list puts the fullest vendor first', cards.join(',') === 'Claude,Codex', cards.join(','))
  const claudeCard = panel.locator('.usage-card[data-vendor="claude"]')
  check('a card says when it was read', (await text(claudeCard.locator('.usage-read'))) === 'Read 3 min ago', await text(claudeCard.locator('.usage-read')))
  const rows = await claudeCard.locator('.usage-row').evaluateAll((rs) => rs.map((r) => r.textContent.replace(/\s+/g, ' ').trim()))
  // When it resets: the day and time, and how long until then.
  check('each window has its share and reset time', /^5h34% usedResets \w{3} \d\d:\d\d \(in 2h 10m\) · 57% elapsed \| Week85% usedResets \w{3} \d\d:\d\d \(in 2d 4h\) · 69% elapsed$/.test(rows.join(' | ')), rows.join(' | '))
  check('the reset time is on one line', await claudeCard.locator('.usage-reset').first().evaluate((el) => el.getClientRects().length === 1 && getComputedStyle(el).whiteSpace === 'nowrap'))
  check('the plan is shown', (await text(panel.locator('.usage-card[data-vendor="codex"] .usage-plan'))) === 'Plus')
  await shot('usage-2-panel.png')
  await claudeCard.getByRole('button', { name: 'Open the Claude usage page in your browser' }).click()
  // A hidden run records what would have been opened instead of handing it to the browser.
  let opened
  for (let i = 0; i < 30 && !opened; i++) {
    opened = await app.evaluate(() => globalThis.oyakataTestOpened)
    if (!opened) await page.waitForTimeout(100)
  }
  check('the card opens the vendor’s own usage page', opened === 'https://claude.ai/code#settings/usage', String(opened))
  check('and the list stays open', (await panel.count()) === 1)

  await panel.getByRole('button', { name: 'Left' }).click()
  check('Left puts the tick at the time left', Math.abs((await claudeCard.locator('.usage-row').nth(1).locator('.usage-tick').evaluate((el) => parseFloat(el.style.left))) - 31.5) < 1)
  check('Left shows what remains', (await text(claudeCard.locator('.usage-row').nth(1).locator('.usage-pct'))) === '15% left')
  check('the bar follows', (await text(claudePart)) === 'Claude 5h 66% left Week 15% left', await text(claudePart))
  await panel.getByRole('button', { name: 'Compact', exact: true }).click()
  check('Compact shows just the tightest window for each provider in the bar',
    (await text(claudePart)) === 'Claude Week 15% left' && (await codexPart.locator('.usage-win').count()) === 1)
  check('Compact keeps the share and reset time in the popover',
    (await claudeCard.locator('.usage-row').count()) === 1
    && (await text(claudeCard.locator('.usage-row .usage-pct'))) === '15% left'
    && (await text(claudeCard.locator('.usage-reset'))).startsWith('Resets '))
  check('omitting a window in Compact does not make it look expired', (await claudeCard.locator('.usage-state').count()) === 0)
  await shot('usage-7-compact.png')
  await page.reload()
  await bar.locator('.usage-summary .usage-win').first().waitFor()
  check('Compact is remembered on reload', (await text(claudePart)) === 'Claude Week 15% left', await text(claudePart))
  await bar.locator('.usage-summary').click()
  await panel.getByRole('button', { name: 'Detailed', exact: true }).click()
  check('Detailed restores both windows', (await claudePart.locator('.usage-win').count()) === 2 && (await claudeCard.locator('.usage-row').count()) === 2)
  await panel.getByRole('button', { name: 'Used' }).click()

  // Codex signs out: the refresh button reads again.
  writeFileSync(fixture, JSON.stringify([claude, codex('signed-out')]))
  await panel.getByRole('button', { name: 'Refresh' }).click()
  await page.waitForFunction(() => document.querySelector('.usage-vendor[data-vendor="codex"]')?.textContent?.includes('Not signed in'))
  check('a signed-out vendor says so, with no numbers', (await text(codexPart)) === 'Codex Not signed in', await text(codexPart))
  check('its card says what to do', (await text(panel.locator('.usage-card[data-vendor="codex"] .usage-state'))).startsWith('Not signed in. Sign in'))
  check('the signed-out vendor goes last', (await panel.locator('.usage-card strong').allTextContents()).join(',') === 'Claude,Codex')
  await page.keyboard.press('Escape')
  check('Escape closes the list', (await page.getByRole('dialog', { name: 'Usage' }).count()) === 0)

  // The choice of Used or Left is remembered.
  await bar.locator('.usage-summary').click()
  await panel.getByRole('button', { name: 'Left' }).click()
  await page.mouse.click(300, 200)
  check('a click elsewhere closes the list', (await page.getByRole('dialog', { name: 'Usage' }).count()) === 0)
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  await bar.locator('.usage-vendor[data-vendor="claude"] .usage-win').first().waitFor()
  check('Left is remembered', (await text(claudePart)).includes('15% left'), await text(claudePart))

  // A narrow bar: the small meters go, then all but the fullest window. The
  // window has a minimum width, so the bar is narrowed on its own.
  const narrow = (px) => bar.evaluate((el, w) => (el.style.width = w), px)
  await narrow('560px')
  await page.waitForTimeout(300)
  check('narrow: no small meters', (await bar.locator('.usage-meter.small').evaluateAll((ms) => ms.filter((m) => m.offsetParent !== null).length)) === 0)
  check('narrow: both windows still read', (await text(claudePart)).includes('66% left'))
  await narrow('420px')
  await page.waitForTimeout(300)
  const visibleWins = await claudePart.locator('.usage-win').evaluateAll((ws) => ws.filter((w) => w.offsetParent !== null).length)
  check('narrower: only the fullest window', visibleWins === 1, String(visibleWins))
  await shot('usage-3-narrow.png')

  // Grok Build, once read, with its two windows (the week's credits, the month's spending): the
  // Antigravity shows Gemini's fuller window, and a group past normal beside it, with all its windows inside the panel.
  await narrow('')
  const agy = { vendor: 'antigravity', state: 'ok', readAt: -2 * MIN, windows: [
    { label: 'Gemini · 5h', usedPercent: 25, resetsAt: 90 * MIN },
    { label: 'Gemini · Week', usedPercent: 30, resetsAt: 6 * 1440 * MIN },
    { label: 'Claude/GPT · 5h', usedPercent: 45, resetsAt: 130 * MIN },
    { label: 'Claude/GPT · Week', usedPercent: 88, resetsAt: 4 * 1440 * MIN },
  ] }
  const grokUsage = {
    vendor: 'grok',
    state: 'ok',
    readAt: -2 * MIN,
    plan: 'SuperGrok',
    windows: [
      { label: 'Week', usedPercent: 40, resetsAt: 4 * 1440 * MIN },
      { label: 'Month', usedPercent: 70, resetsAt: 20 * 1440 * MIN },
    ],
  }
  writeFileSync(fixture, JSON.stringify([claude, codex(), agy, grokUsage]))
  await bar.locator('.usage-summary').click()
  await panel.getByRole('button', { name: 'Used' }).click()
  await panel.getByRole('button', { name: 'Refresh' }).click()
  const grokPart = bar.locator('.usage-vendor[data-vendor="grok"]')
  check('Grok Build joins the bar once read', await grokPart.waitFor({ timeout: 10000 }).then(() => true, () => false))
  check('the bar shows the window with the least left', (await text(grokPart)).endsWith('Month 70%'), await text(grokPart))
  const grokRows = await panel.locator('.usage-card[data-vendor="grok"] .usage-row-label').allTextContents()
  check('the list shows every window', grokRows.join(',') === 'Week,Month', grokRows.join(','))
  check('Grok Build’s plan is shown', (await text(panel.locator('.usage-card[data-vendor="grok"] .usage-plan'))) === 'SuperGrok')
  const agyPart = bar.locator('.usage-vendor[data-vendor="antigravity"]')
  check('Antigravity leads with Gemini and adds the group that is past normal', (await text(agyPart)) === 'Antigravity Gemini 30% Claude/GPT ! 88%', await text(agyPart))
  check('Antigravity has a pace tick and title in the bar', (await agyPart.locator('.usage-tick').count()) === 2 &&
    (await agyPart.locator('.usage-win').nth(1).getAttribute('title')) === '88% used · Claude/GPT · Week: 43% elapsed',
    String(await agyPart.locator('.usage-win').nth(1).getAttribute('title')))
  const agyCard = panel.locator('.usage-card[data-vendor="antigravity"]')
  const agyResets = await agyCard.locator('.usage-reset').allTextContents()
  check('Antigravity detail shows ticks and elapsed percentage for each window',
    (await agyCard.locator('.usage-tick').count()) === 4 &&
    agyResets.length === 4 && agyResets.every((r) => /· \d+% elapsed$/.test(r)), agyResets.join(' | '))
  // Not used yet, a window of five hours has no reset time: Claude's says what starts it, Antigravity's nothing.
  const unused = { usedPercent: 0, resetsAt: null }
  const unusedWindows = (reading, label) => ({ ...reading, windows: reading.windows.map((w) => (w.label === label ? { ...w, ...unused } : w)) })
  writeFileSync(fixture, JSON.stringify([unusedWindows(claude, '5h'), codex(), unusedWindows(agy, 'Claude/GPT · 5h'), grokUsage]))
  await panel.getByRole('button', { name: 'Refresh' }).click()
  const resetOf = (vendor, label) => panel.locator(`.usage-card[data-vendor="${vendor}"] .usage-row`).filter({ has: page.getByText(label, { exact: true }) }).locator('.usage-reset')
  for (let i = 0; i < 100 && (await text(resetOf('claude', '5h'))) !== 'Starts with your first message'; i++) await page.waitForTimeout(100)
  check('a five hour window of Claude not used yet says what starts it', (await text(resetOf('claude', '5h'))) === 'Starts with your first message', await text(resetOf('claude', '5h')))
  check('its week still says when it resets', /^Resets /.test(await text(resetOf('claude', 'Week'))), await text(resetOf('claude', 'Week')))
  check('one of Antigravity says nothing', (await text(resetOf('antigravity', 'Claude/GPT · 5h'))) === '', await text(resetOf('antigravity', 'Claude/GPT · 5h')))
  await captureWindow(app, join(shotsDir, 'usage-not-started.png'))
  writeFileSync(fixture, JSON.stringify([claude, codex(), agy, grokUsage]))
  await panel.getByRole('button', { name: 'Refresh' }).click()
  await panel.getByRole('button', { name: 'Compact' }).click()
  const agyRows = await panel.locator('.usage-card[data-vendor="antigravity"] .usage-row-label').allTextContents()
  check('Antigravity detail shows the four windows even in compact mode', agyRows.join(',') === 'Gemini · 5h,Gemini · Week,Claude/GPT · 5h,Claude/GPT · Week', agyRows.join(','))
  const agyShares = await panel.locator('.usage-card[data-vendor="antigravity"] .usage-pct').allTextContents()
  check('Antigravity detail shows what is used for each group', agyShares.join(',') === '25% used,30% used,45% used,88% used', agyShares.join(','))
  await panel.getByRole('button', { name: 'Left' }).click()
  check('and follows Left too, in the bar and the list', (await text(agyPart)) === 'Antigravity Gemini 70% left Claude/GPT 12% left' &&
    (await panel.locator('.usage-card[data-vendor="antigravity"] .usage-pct').allTextContents()).join(',') === '75% left,70% left,55% left,12% left')
  await panel.getByRole('button', { name: 'Used' }).click()
  await panel.getByRole('button', { name: 'Detailed' }).click()
  const pageButtons = await panel.locator('.usage-card').evaluateAll((cs) => cs.map((c) => `${c.dataset.vendor}:${c.querySelectorAll('.usage-page').length}`).sort().join(','))
  check('each vendor with a usage page on the web has the button', pageButtons === 'antigravity:0,claude:1,codex:1,grok:1', pageButtons)
  check('the usage fixture does not run the Antigravity CLI', !existsSync(agyRan))
  await shot('usage-4-more.png')

  const menu = page.getByRole('menu', { name: 'Subscription usage' })
  const vendorChoice = (name) => menu.getByRole('menuitemcheckbox', { name, exact: true })
  await bar.click({ button: 'right' })
  await menu.waitFor()
  const choices = (await menu.locator('.mi-label').allTextContents()).join(',')
  check('right-click lists the installed agents with usage controls', choices === 'Claude,Codex,Grok Build,Antigravity', choices)
  await vendorChoice('Claude').click()
  check('unchecking Claude hides its usage', (await claudePart.count()) === 0 && (await vendorChoice('Claude').getAttribute('aria-checked')) === 'false')
  await shot('usage-5-visibility.png')
  await vendorChoice('Codex').click()
  await vendorChoice('Grok Build').click()
  await vendorChoice('Antigravity').click()
  check('all vendor summaries can be hidden', (await bar.locator('.usage-summary').count()) === 0)
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('hidden vendors stay hidden after reload', (await bar.locator('.usage-summary').count()) === 0)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  const options = page.locator('.modal.settings').getByRole('group', { name: 'Subscription usage' })
  check('settings reflects the choices made from the usage bar', !(await options.getByRole('checkbox', { name: 'Claude' }).isChecked()) &&
    !(await options.getByRole('checkbox', { name: 'Codex' }).isChecked()) && !(await options.getByRole('checkbox', { name: 'Grok Build' }).isChecked()))
  await options.getByRole('checkbox', { name: 'Codex' }).check()
  check('settings immediately restores a hidden summary', await codexPart.count() === 1)
  await shot('usage-6-settings.png')
  await page.keyboard.press('Escape')
  await bar.click({ button: 'right' })
  check('the usage bar menu reflects the change from settings', await vendorChoice('Codex').getAttribute('aria-checked') === 'true')
  await vendorChoice('Codex').click()
  await page.keyboard.press('Escape')
  await bar.click({ button: 'right' })
  await vendorChoice('Claude').click()
  await page.keyboard.press('Escape')
  check('the empty bar can restore a hidden vendor', (await claudePart.count()) === 1 && (await codexPart.count()) === 0 && (await menu.count()) === 0)
  await closeApp(app)
  app = await launch()
  const reopened = await app.firstWindow()
  const reopenedBar = reopened.getByRole('contentinfo', { name: 'Subscription usage' })
  await reopenedBar.locator('.usage-vendor[data-vendor="claude"]').waitFor()
  check('usage visibility is kept after restarting the app', (await reopenedBar.locator('.usage-vendor').count()) === 1)
  await reopened.evaluate(() => localStorage.setItem('oyakata.usageHidden.claude', 'true'))
  await closeApp(app)

  app = await launch('')
  const signedOut = await app.firstWindow()
  // Each answer arrives after the change that follows it, as can happen: the bar keeps the newer.
  await app.evaluate(({ ipcMain }) => {
    const read = ipcMain._invokeHandlers.get('usage:read')
    globalThis.readUsageAtOnce = read
    ipcMain._invokeHandlers.set('usage:read', async (...args) => {
      const answer = await read(...args)
      await new Promise((resolve) => setTimeout(resolve, 500))
      return answer
    })
  })
  await signedOut.evaluate(() => localStorage.removeItem('oyakata.usageHidden.antigravity'))
  await signedOut.reload()
  const agyUnavailable = signedOut.locator('.usage-vendor[data-vendor="antigravity"]')
  // When it does not show, what tells why: whether the window counts as in front (a reading of Antigravity is
  // asked only then), what the bar shows, and what readings are saved.
  if (!(await agyUnavailable.waitFor({ timeout: 15000 }).then(() => true, () => false))) {
    const win = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), minimized: w.isMinimized(), focused: w.isFocused() })))
    const shown = await signedOut.evaluate(() => ({ hidden: document.hidden, vendors: [...document.querySelectorAll('.usage-vendor')].map((el) => el.getAttribute('data-vendor')), agyHidden: localStorage.getItem('oyakata.usageHidden.antigravity') }))
    let saved = null
    try { saved = JSON.parse(readFileSync(join(userData, 'usage.json'), 'utf8')).map((r) => `${r.vendor}:${r.state}`) } catch {}
    check('the signed-out Antigravity shows on the bar within 15 s', false, JSON.stringify({ win, shown, saved }))
  }
  // Past the time the answers were held.
  await signedOut.waitForTimeout(1500)
  check('an answer that arrives after a newer change does not take its place', (await agyUnavailable.count()) === 1)
  await app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('usage:read', globalThis.readUsageAtOnce))
  check('no CLI starts when the account is signed out', (await text(agyUnavailable)).includes('Not signed in') && !existsSync(agyRan))
  const codexSaved = () => {
    try { return JSON.parse(readFileSync(join(userData, 'usage.json'), 'utf8')).find((r) => r.vendor === 'codex') } catch { return undefined }
  }
  await signedOut.evaluate(() => window.dispatchEvent(new Event('focus')))
  await signedOut.locator('.usage-summary').click()
  await signedOut.getByRole('button', { name: 'Refresh' }).click()
  await signedOut.getByRole('button', { name: 'Refresh' }).waitFor()
  await signedOut.keyboard.press('Escape')
  await signedOut.getByRole('button', { name: 'Settings' }).click()
  await signedOut.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Appearance', exact: true }).click()
  const visible = signedOut.locator('.modal.settings').getByRole('group', { name: 'Subscription usage' })
  await visible.waitFor()
  check('hidden agents are not asked on startup, focus or refresh', !existsSync(claudeRan) && !codexSaved() && codexRuns() === 0)
  await visible.getByRole('checkbox', { name: 'Claude' }).check()
  await visible.getByRole('checkbox', { name: 'Codex' }).check()
  await signedOut.keyboard.press('Escape')
  for (let i = 0; i < 200 && codexSaved()?.state !== 'ok'; i++) await signedOut.waitForTimeout(100)
  check('Codex is asked for its usage through its app-server', codexSaved()?.windows[0]?.usedPercent === 61 && codexRuns() === 1, `${codexRuns()} ${JSON.stringify(codexSaved())}`)
  const usageFile = () => readFileSync(join(userData, 'usage.json'), 'utf8')
  for (let i = 0; i < 200 && !usageFile().includes('Orbit'); i++) await signedOut.waitForTimeout(100)
  check("the plan is named in Claude Code's own words", JSON.parse(usageFile()).find((r) => r.vendor === 'claude')?.plan === 'Orbit', usageFile())
  check('and nothing else of that answer is kept', !usageFile().includes('example.com'))
  // Claude Code is asked for its own /usage, in the app's data folder (no project), and what it says is kept.
  const claudeSaved = () => JSON.parse(usageFile()).find((r) => r.vendor === 'claude')
  for (let i = 0; i < 300 && !claudeSaved()?.windows?.some((w) => w.label === 'Fable · Week'); i++) await signedOut.waitForTimeout(100)
  check("Claude Code's own /usage is read: the week, and a model's week", claudeSaved()?.windows?.map((w) => `${w.label} ${w.usedPercent}`).join(',') === 'Week 16,Fable · Week 7', usageFile())
  check('and when it resets, said with its year', claudeSaved()?.windows?.[1]?.resetsAt === modelResets.getTime(), `${modelResetsSaid} ${usageFile()}`)
  const claudeCalls = existsSync(claudeRan) ? readFileSync(claudeRan, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
  check('it is asked without saving a session, from the data folder', claudeCalls.length === 1 && claudeCalls[0].args.join(' ') === '-p /usage --no-session-persistence --setting-sources project,local' &&
    realpathSync(claudeCalls[0].cwd) === realpathSync(userData), JSON.stringify(claudeCalls))
  check('and the plan stays beside what it read', claudeSaved()?.plan === 'Orbit', usageFile())
  await closeApp(app)

  writeFileSync(join(agyHome, 'antigravity-oauth-token'), '')
  app = await launch('')
  const live = await app.firstWindow()
  const agyLive = live.locator('.usage-vendor[data-vendor="antigravity"] .usage-pct')
  await agyLive.waitFor({ timeout: 40000 }).catch(async (error) => {
    console.error('Antigravity CLI invocations:', existsSync(agyRan) ? readFileSync(agyRan, 'utf8') : 'none')
    throw error
  })
  if (process.platform === 'win32') {
    const helperPid = Number(readFileSync(agyHelper, 'utf8'))
    const helperAlive = () => {
      try { process.kill(helperPid, 0); return true } catch { return false }
    }
    for (let i = 0; i < 20 && helperAlive(); i++) await live.waitForTimeout(100)
    check('the completed usage command leaves no detached helper', !helperAlive())
    if (helperAlive()) process.kill(helperPid)
  }
  check('a Codex reading saved moments ago is not asked for again after a restart', codexRuns() === 1, String(codexRuns()))
  await live.locator('.usage-summary').click()
  await live.getByRole('button', { name: 'Refresh' }).click()
  await live.waitForTimeout(400)
  const calls = readFileSync(agyRan, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  check('opening the bar and refreshing within five minutes do not restart the CLI', calls.length === 2, JSON.stringify(calls))
  // Lower than this check's own, which need not be 0: a hosted Mac starts it at -10.
  const usual = process.platform === 'win32' ? 0 : getPriority()
  check('both invocations are low priority with updates disabled', calls.every((call) => call.autoUpdate === 'true' && call.priority > usual))
  check('the installed version is checked and quota uses print mode', calls[0]?.args.join(' ') === '--version' &&
    calls[1]?.args.join(' ') === '-p /usage --output-format json --print-timeout 20s')

  // The press may have asked Codex too. Pressing again shares that reading and waits for it: one that
  // ended after the clock is moved below would count as new there.
  await live.evaluate((command) => window.oyakata.readUsage({ codex: command }, true), `node "${fakeCodex}"`)

  const fakeAgyCommand = `node "${fakeAgy}"`
  const callCount = () => readFileSync(agyRan, 'utf8').trim().split('\n').length
  const refreshAgy = (force) => live.evaluate(({ command, force }) => window.oyakata.readUsage({ antigravity: command }, false, force), { command: fakeAgyCommand, force })
  await app.evaluate(({ BrowserWindow }) => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 10 * 60_000
    BrowserWindow.getAllWindows()[0].hide()
  })
  await refreshAgy(true)
  await live.waitForTimeout(400)
  check('a hidden workbench does not read quota even on request', callCount() === 2)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].showInactive() })
  await refreshAgy(false)
  await live.waitForTimeout(400)
  check('automatic refresh waits fifteen minutes', callCount() === 2)
  await refreshAgy(true)
  await live.getByText('88%').first().waitFor()
  // The bar does not wait for this reading, and starting the CLI is slow on a busy machine: wait for
  // the invocation itself, then for a moment to see that no second one (a version check) follows.
  for (let i = 0; i < 300 && callCount() < 3; i++) await live.waitForTimeout(100)
  await live.waitForTimeout(400)
  const afterRefresh = readFileSync(agyRan, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  check('a manual refresh after five minutes reuses the checked CLI version',
    afterRefresh.length === 3 && afterRefresh[2]?.args.join(' ') === '-p /usage --output-format json --print-timeout 20s',
    JSON.stringify(afterRefresh.map((call) => call.args)))
  // The clock is ten minutes on by now, so whatever Codex said before is old.
  const codexBefore = codexRuns()
  await live.evaluate((command) => Promise.all([1, 2].map(() => window.oyakata.readUsage({ codex: command }))), `node "${fakeCodex}"`)
  check('an old Codex reading is asked for again, once for two askers', codexRuns() === codexBefore + 1, `${codexBefore} -> ${codexRuns()}`)
  const lastGood = codexSaved().readAt
  const readCodexAgain = async (delay) => {
    await app.evaluate((_, ms) => {
      const now = Date.now.bind(Date)
      Date.now = () => now() + ms
    }, delay)
    await live.evaluate((command) => window.oyakata.readUsage({ codex: command }, true), `node "${fakeCodex}"`)
  }
  writeFileSync(codexOffline, '')
  await readCodexAgain(3 * 60_000)
  const stale = live.locator('footer .usage-vendor[data-vendor="codex"] .usage-win.stale')
  await stale.waitFor({ timeout: 5000 })
  check('a failed Codex request marks the last reading as stale and keeps the plan',
    codexSaved()?.state === 'unavailable' && codexSaved()?.windows[0]?.usedPercent === 61 &&
    codexSaved()?.plan === 'Plus' && !usageFile().includes('sample connection failure'))
  const attempts = codexRuns()
  await live.evaluate((time) => {
    Date.now = () => time
    window.dispatchEvent(new Event('focus'))
  }, lastGood + 3 * 60_000)
  const age = live.locator('.usage-card[data-vendor="codex"] .usage-read')
  await age.filter({ hasText: 'Read 3 min ago' }).waitFor({ timeout: 5000 })
  check('a failed refresh keeps the original time in the card and on disk', codexSaved()?.readAt === lastGood)
  await readCodexAgain(0)
  check('another press still waits after a failure', codexRuns() === attempts)
  unlinkSync(codexOffline)
  await readCodexAgain(15_000)
  await stale.waitFor({ state: 'detached' })
  check('the next successful Codex reading clears the stale mark', codexSaved()?.state === 'ok')

  const savedUsage = JSON.parse(readFileSync(join(userData, 'usage.json'), 'utf8'))
  check('the last Antigravity reading is saved like the others', savedUsage.some((r) => r.vendor === 'antigravity' && r.state === 'ok'), JSON.stringify(savedUsage.map((r) => r.vendor)))
  await closeApp(app)

  app = await launch('', '1.1.10')
  const old = await app.firstWindow()
  for (let i = 0; i < 180 && callCount() < 4; i++) await old.waitForTimeout(100)
  // The version check's shell can take a while to end on a busy computer, and nothing else is asked
  // while it is under way.
  await old.waitForTimeout(1500)
  check('the saved Antigravity reading is on the bar right after a restart',
    (await old.locator('.usage-vendor[data-vendor="antigravity"]').first().textContent().catch(() => '')).includes('88%'))
  check('a CLI older than 1.1.11 is never asked for quota', callCount() === 4 &&
    JSON.parse(readFileSync(agyRan, 'utf8').trim().split('\n').at(-1)).args[0] === '--version')

  // Updated in place at the same path while the app stays open: the next attempt checks the
  // version again and reads quota, with no restart.
  writeFileSync(join(userData, 'agy-version'), '1.1.11')
  await app.evaluate(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 16 * 60_000
  })
  // Two hidden shells start one after the other, the version check and then the quota. On a busy
  // computer each takes seconds, and the app gives the check alone 12 seconds (agyUsage.ts).
  const askedAt = Date.now()
  for (let i = 0; i < 300 && callCount() < 6; i++) {
    // Asked again now and then: an ask while the check above is still under way only shares it, and
    // one that did start a new check is not followed by another for five minutes.
    if (i % 10 === 0) await old.evaluate((command) => window.oyakata.readUsage({ antigravity: command }, false, true), fakeAgyCommand)
    await old.waitForTimeout(100)
  }
  const afterUpdate = readFileSync(agyRan, 'utf8').trim().split('\n').slice(4).map((line) => JSON.parse(line).args[0])
  check('a CLI updated in place without a restart is checked again and asked for quota', afterUpdate.join(',') === '--version,-p',
    `${afterUpdate.join(',')} in ${((Date.now() - askedAt) / 1000).toFixed(1)} s`)
  // A hidden agent is still needed for an active bot's wake limit, until that bot is paused.
  await old.locator('footer.usage-bar').click({ button: 'right' })
  await old.getByRole('menuitemcheckbox', { name: 'Codex', exact: true }).click()
  await old.keyboard.press('Escape')
  const hiddenCodex = old.locator('.usage-vendor[data-vendor="codex"]')
  await hiddenCodex.waitFor({ state: 'hidden' })
  await app.evaluate(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 16 * 60_000
  })
  const beforeBot = codexRuns()
  const made = await old.evaluate(() => window.oyakata.createBot({ name: 'News', role: 'Read news.', projects: [], vendor: 'codex' }))
  if (!made.ok) throw Error(made.error)
  for (let i = 0; i < 200 && codexRuns() === beforeBot; i++) await old.waitForTimeout(100)
  check('an active bot checks its limit without showing the hidden agent', codexRuns() === beforeBot + 1 && !await hiddenCodex.count())
  const pause = await old.evaluate(id => window.oyakata.updateBot(id, { paused: true }), made.bot.id)
  if (!pause.ok) throw Error(pause.error)
  await old.locator('.side-section.bots').getByText('Paused').first().waitFor()
  await app.evaluate(() => {
    const now = Date.now.bind(Date)
    Date.now = () => now() + 16 * 60_000
  })
  await old.evaluate(() => window.dispatchEvent(new Event('focus')))
  await old.waitForTimeout(1000)
  check('pausing the last bot stops checks for its hidden agent', codexRuns() === beforeBot + 1)
  await closeApp(app)

  // The first check of Grok Build gives no answer (a computer too busy to run it). It is not taken
  // as what Grok Build is: looking at usage checks it again, and it comes back to the bar.
  const hung = join(userData, 'grok-hung')
  writeFileSync(fakeGrok, `
import { existsSync, writeFileSync } from 'node:fs'
if (existsSync(${JSON.stringify(hung)})) process.stdout.write('You are logged in with grok.com.\\n')
else {
  writeFileSync(${JSON.stringify(hung)}, '')
  setInterval(() => {}, 1000)
}
`)
  writeFileSync(fixture, JSON.stringify([claude, codex(), { vendor: 'grok', state: 'ok', readAt: -MIN, windows: [{ label: 'Week', usedPercent: 40, resetsAt: 1440 * MIN }] },
    { vendor: 'copilot', state: 'ok', readAt: -MIN, windows: [{ label: 'Month', usedPercent: 50, resetsAt: null }] },
    { vendor: 'antigravity', state: 'ok', readAt: -MIN, windows: [{ label: 'Gemini · Week', usedPercent: 30, resetsAt: 1440 * MIN }] }]))
  // A second account of one agent, beside the four.
  const withAccount = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  withAccount.settings.accounts = { codex: [{ name: 'Work', folder: join(userData, 'codex-work') }] }
  writeFileSync(join(userData, 'state.json'), JSON.stringify(withAccount))
  app = await launch()
  await shortenMainWaits(app, { 20_000: 4_000 })
  const busy = await app.firstWindow()
  await busy.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('oyakata.usageHidden')).forEach((key) => localStorage.removeItem(key)))
  await busy.reload()
  const busyBar = busy.locator('footer.usage-bar')
  await busyBar.locator('.usage-vendor[data-vendor="claude"]').waitFor()
  // Share the bar's pending check. Opening usage before it times out cannot trigger a retry.
  const result = await busy.evaluate((command) => window.oyakata.checkAgent('grok', command), `node "${fakeGrok}"`)
  await shortenMainWaits(app, {})
  check('the first Grok Build check timed out', result.timedOut === true && existsSync(hung))
  const busyGrok = busyBar.locator('.usage-vendor[data-vendor="grok"]')
  check('while its check gave no answer, Grok Build is not on the bar', existsSync(hung) && (await busyGrok.count()) === 0)
  await busyBar.locator('.usage-summary').click()
  check('looking at usage checks it again, and it is on the bar', await busyGrok.waitFor({ timeout: 15_000 }).then(() => true, () => false))
  await busyBar.locator('.usage-vendor').nth(4).waitFor({ timeout: 15_000 }).catch(() => {})
  const entries = await busyBar.locator('.usage-vendor').evaluateAll((all) => all.map((e) => e.dataset.vendor))
  check('four agents and one more account, without GitHub Copilot, are shown in the short form', entries.length === 5 && !entries.includes('copilot') && (await busyBar.locator('.usage-summary.many').count()) === 1, entries.join(','))
  check('GitHub Copilot, with no session of it here, is neither shown nor asked', (await busyBar.locator('.usage-vendor[data-vendor="copilot"]').count()) === 0 && copilotRuns().length === 0, JSON.stringify(copilotRuns()))
  await closeApp(app)

  const kept = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  kept.sessions.push({ id: 's_copilot', vendor: 'copilot', cwd: repo, title: 'Copilot', createdAt: Date.now() - 3 * 86_400_000 })
  writeFileSync(join(userData, 'state.json'), JSON.stringify(kept))
  app = await launch('')
  const using = await app.firstWindow()
  const copilotPart = using.locator('.usage-vendor[data-vendor="copilot"]')
  await copilotPart.waitFor({ timeout: 30_000 }).catch(() => {})
  check('once a session of it is here, the bar shows its month', (await copilotPart.count()) === 1 && (await text(copilotPart)) === 'GitHub Copilot Month 25%', (await copilotPart.count()) ? await text(copilotPart) : 'not there')
  const asked = copilotRuns()
  check('its CLI is started once, in a folder of its own that is gone after', asked.length === 1 && asked[0].args.join(' ') === '--headless --stdio --no-auto-update --log-level none --log-dir .' &&
    await (async () => { for (let i = 0; i < 50 && existsSync(asked[0].cwd); i++) await using.waitForTimeout(100); return !existsSync(asked[0].cwd) })(), JSON.stringify(asked))
  await using.evaluate(() => window.dispatchEvent(new Event('focus')))
  await using.waitForTimeout(1000)
  check('coming back to the window does not start it again within five minutes', copilotRuns().length === 1)
  await captureWindow(app, join(shotsDir, 'usage-7-copilot.png'))
} finally {
  await closeApp(app).catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

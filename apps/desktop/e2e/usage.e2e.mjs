// End-to-end check of the usage bar along the bottom of the window: each
// vendor's share and meters, the detail list, Used and Left, a signed-out
// vendor, and a narrow window. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The readings come from a fixture file
// (OYAKATA_USAGE_FIXTURE), so no vendor is asked and no real numbers appear.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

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
  readAt: -3 * MIN,
  windows: [
    { label: '5h', usedPercent: 34, resetsAt: 130 * MIN },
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
writeFileSync(fakeClaude, `process.stdout.write(JSON.stringify({ loggedIn: true }) + '\\n')\n`)
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(fakeCodex, `process.stdout.write('Logged in using ChatGPT\\n')\n`)
// Grok Build and Antigravity are here and signed in. Grok's check runs \`grok models\`; Antigravity's
// stand-in says so if it is ever run, and it must not be: the bar does not ask Antigravity.
const fakeGrok = join(userData, 'fake-grok.mjs')
writeFileSync(fakeGrok, `process.stdout.write('You are logged in with grok.com.\\n')\n`)
const fakeAgy = join(userData, 'fake-agy.mjs')
const agyRan = join(userData, 'agy-ran')
writeFileSync(fakeAgy, `require('node:fs').writeFileSync(${JSON.stringify(agyRan)}, 'ran')\nprocess.stdout.write('Fetching available models...\\ngemini-3.8-flash-low\\tGemini 3.8 Flash (Low)\\n')\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: repo, title: 'One', createdAt: Date.now() }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${fakeClaude}"`, codex: `node "${fakeCodex}"`, grok: `node "${fakeGrok}"`, antigravity: `node "${fakeAgy}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USAGE_FIXTURE: fixture },
})
let app = await launch()
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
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
  const meterWidth = await claudePart.locator('.usage-meter.lv-warn > span').evaluate((el) => el.style.width)
  check('the meter is as full as the share', meterWidth === '85%', meterWidth)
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
  check('each window has its share and reset time', /^5h34% usedResets \w{3} \d\d:\d\d \(in 2h 10m\) \| Week85% usedResets \w{3} \d\d:\d\d \(in 2d 4h\)$/.test(rows.join(' | ')), rows.join(' | '))
  check('the reset time is on one line', await claudeCard.locator('.usage-reset').first().evaluate((el) => el.getClientRects().length === 1 && getComputedStyle(el).whiteSpace === 'nowrap'))
  check('the plan is shown', (await text(panel.locator('.usage-card[data-vendor="codex"] .usage-plan'))) === 'Plus')
  await shot('usage-2-panel.png')

  await panel.getByRole('button', { name: 'Left' }).click()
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
  // bar shows the one with the least left, the list both. Antigravity is not on the bar even with
  // a reading, and its CLI is never run for it.
  await narrow('')
  const agy = { vendor: 'antigravity', state: 'ok', readAt: -2 * MIN, windows: [{ label: 'Gemini · Week', usedPercent: 25, resetsAt: 6 * 1440 * MIN }] }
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
  check('Antigravity is not on the bar, even with a reading', (await bar.locator('.usage-vendor[data-vendor="antigravity"]').count()) === 0 && (await panel.locator('.usage-card[data-vendor="antigravity"]').count()) === 0)
  check('Antigravity’s CLI was never run', !existsSync(agyRan))
  await shot('usage-4-more.png')

  const menu = page.getByRole('menu', { name: 'Subscription usage' })
  const vendorChoice = (name) => menu.getByRole('menuitemcheckbox', { name, exact: true })
  await bar.click({ button: 'right' })
  await menu.waitFor()
  const choices = (await menu.locator('.mi-label').allTextContents()).join(',')
  check('right-click lists the installed agents with usage controls', choices === 'Claude,Codex,Grok Build', choices)
  await vendorChoice('Claude').click()
  check('unchecking Claude hides its usage', (await claudePart.count()) === 0 && (await vendorChoice('Claude').getAttribute('aria-checked')) === 'false')
  await shot('usage-5-visibility.png')
  await vendorChoice('Codex').click()
  await vendorChoice('Grok Build').click()
  check('all vendor summaries can be hidden', (await bar.locator('.usage-summary').count()) === 0)
  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('hidden vendors stay hidden after reload', (await bar.locator('.usage-summary').count()) === 0)
  await page.getByRole('button', { name: 'Settings' }).click()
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
  await app.close()
  app = await launch()
  const reopened = await app.firstWindow()
  const reopenedBar = reopened.getByRole('contentinfo', { name: 'Subscription usage' })
  await reopenedBar.locator('.usage-vendor[data-vendor="claude"]').waitFor()
  check('usage visibility is kept after restarting the app', (await reopenedBar.locator('.usage-vendor').count()) === 1)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

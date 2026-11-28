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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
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
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_one', vendor: 'shell', cwd: repo, title: 'One', createdAt: Date.now() }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_one' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node "${fakeClaude}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USAGE_FIXTURE: fixture },
})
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
  check('Claude shows both windows', (await text(claudePart)) === 'Claude Code 5h 34% Week ! 85%', await text(claudePart))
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
  check('the list puts the fullest vendor first', cards.join(',') === 'Claude Code,Codex', cards.join(','))
  const claudeCard = panel.locator('.usage-card[data-vendor="claude"]')
  check('a card says when it was read', (await text(claudeCard.locator('.usage-read'))) === 'Read 3 min ago', await text(claudeCard.locator('.usage-read')))
  const rows = await claudeCard.locator('.usage-row').evaluateAll((rs) => rs.map((r) => r.textContent.replace(/\s+/g, ' ').trim()))
  check('each window has its share and reset time', rows.join(' | ') === '5h34% usedResets in 2h 10m | Week85% usedResets in 2d 4h', rows.join(' | '))
  check('the plan is shown', (await text(panel.locator('.usage-card[data-vendor="codex"] .usage-plan'))) === 'Plus')
  await shot('usage-2-panel.png')

  await panel.getByRole('button', { name: 'Left' }).click()
  check('Left shows what remains', (await text(claudeCard.locator('.usage-row').nth(1).locator('.usage-pct'))) === '15% left')
  check('the bar follows', (await text(claudePart)) === 'Claude Code 5h 66% left Week 15% left', await text(claudePart))
  await panel.getByRole('button', { name: 'Used' }).click()

  // Codex signs out: the refresh button reads again.
  writeFileSync(fixture, JSON.stringify([claude, codex('signed-out')]))
  await panel.getByRole('button', { name: 'Refresh' }).click()
  await page.waitForFunction(() => document.querySelector('.usage-vendor[data-vendor="codex"]')?.textContent?.includes('Not signed in'))
  check('a signed-out vendor says so, with no numbers', (await text(codexPart)) === 'Codex Not signed in', await text(codexPart))
  check('its card says what to do', (await text(panel.locator('.usage-card[data-vendor="codex"] .usage-state'))).startsWith('Not signed in. Sign in'))
  check('the signed-out vendor goes last', (await panel.locator('.usage-card strong').allTextContents()).join(',') === 'Claude Code,Codex')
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
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

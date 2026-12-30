// End-to-end check of the usage breakdown by session: opened from the usage panel, it counts what
// each conversation used from the agents' records (made up here, in temporary Claude Code, Codex and
// Antigravity folders), names a conversation after its session, opens that session, and goes by project folder
// and by model. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs; the usage readings come from a fixture, so no vendor is asked.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const HOUR = 3_600_000
const ago = (ms) => new Date(Date.now() - ms).toISOString()
const claudeHome = join(userData, 'claude-home')
const codexHome = join(userData, 'codex-home')
const CLAUDE_ID = '11111111-2222-4333-8444-555555555555'
const OTHER_ID = '22222222-2222-4333-8444-555555555555'
const EARLIER_ID = '33333333-2222-4333-8444-555555555555'
const THREAD = '019cc17a-f965-7fa2-a767-b2970a6a71af'
const work = (name) => join(userData, 'work', name)

// Claude Code: a conversation of a session here, its subagent, and one that is no session here with a
// model there is no price for. Each reply is written on two lines, as Claude Code does.
const reply = (id, at, model, output, cwd) =>
  JSON.stringify({ type: 'assistant', timestamp: at, cwd, message: { id, model, usage: { input_tokens: 0, output_tokens: output }, content: [] } }) + '\n'
const project = join(claudeHome, 'projects', 'work-frontend')
mkdirSync(join(project, CLAUDE_ID, 'subagents'), { recursive: true })
const twice = (line) => line + line
// What a copy of a conversation starts with: the first one's reply, with the first one's ID on it.
const COPY_ID = '66666666-2222-4333-8444-555555555555'
const copied = (line) => JSON.stringify({ ...JSON.parse(line), sessionId: CLAUDE_ID }) + '\n'
// $20 a million output tokens on Opus 5.5: $40 and $10.
writeFileSync(join(project, CLAUDE_ID + '.jsonl'), twice(reply('m1', ago(2 * HOUR), 'claude-opus-5-5', 2_000_000, work('frontend'))))
// Copied and nothing said in it since: its $40 is the first one's, not used again.
writeFileSync(join(project, COPY_ID + '.jsonl'), copied(reply('m1', ago(2 * HOUR), 'claude-opus-5-5', 2_000_000, work('frontend'))))
writeFileSync(join(project, CLAUDE_ID, 'subagents', 'agent-a.jsonl'), reply('s1', ago(HOUR), 'claude-opus-5-5', 500_000, work('frontend')))
writeFileSync(join(project, OTHER_ID + '.jsonl'), reply('m2', ago(3 * HOUR), 'some-new-model', 1_000, work('docs')))
// Codex: one request, written twice ($10 a million output tokens on gpt-6.2-sol: $20).
const day = join(codexHome, 'sessions', '2026', '12', '20')
mkdirSync(day, { recursive: true })
const count = JSON.stringify({ timestamp: ago(30 * 60_000), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { output_tokens: 2_000_000 }, last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 2_000_000 } } } }) + '\n'
writeFileSync(
  join(day, `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`),
  JSON.stringify({ timestamp: ago(HOUR), type: 'session_meta', payload: { cwd: work('api'), model: 'gpt-6.2-sol' } }) + '\n' + count + count,
)
// Older than a day, in a conversation the session had before: in the week, not in the last 24 hours.
writeFileSync(join(project, EARLIER_ID + '.jsonl'), reply('m3', ago(3 * 24 * HOUR), 'claude-opus-5-5', 1_000_000, work('frontend')))

// Antigravity: a step of a model, in tokens only (its prices are not published); its folder from its own list.
const agyHome = join(userData, 'agy-home')
const AGY_ID = '44444444-2222-4333-8444-555555555555'
const agyLogs = join(agyHome, 'brain', AGY_ID, '.system_generated', 'logs')
mkdirSync(agyLogs, { recursive: true })
mkdirSync(join(agyHome, 'cache'), { recursive: true })
writeFileSync(join(agyLogs, 'transcript.jsonl'), JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: ago(2 * HOUR), model: 'gemini-4-hydrogen-high', input_tokens: 10, cache_read_tokens: 90, output_tokens: 5 }) + '\n' +
  // A checkpoint keeps tokens but names no model.
  JSON.stringify({ step_index: 2, source: 'MODEL', type: 'CHECKPOINT', created_at: ago(2 * HOUR), input_tokens: 15, cache_read_tokens: 0, output_tokens: 5 }) + '\n')
writeFileSync(join(agyHome, 'cache', 'conversation_metadata.json'), JSON.stringify({ conversations: { [AGY_ID]: { summary: { ID: AGY_ID, Title: 'A plan', WorkspaceURIs: [pathToFileURL(work('web')).href], AppDataDir: 'antigravity-cli' } } } }))

const fixture = join(userData, 'usage-fixture.json')
writeFileSync(fixture, JSON.stringify([{ vendor: 'claude', state: 'ok', readAt: -60_000, windows: [{ label: 'Week', usedPercent: 42, resetsAt: 3 * 24 * HOUR }] }]))
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(fakeClaude, `const args = process.argv.slice(2)
if (args[0] === '--version') process.stdout.write('2.1.345 (Claude Code)\\n')
else if (args[0] === 'auth') process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: 'max' }) + '\\n')
else setInterval(() => {}, 1000)
`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_one', vendor: 'shell', cwd: repo, title: 'One', createdAt: Date.now() },
      { id: 's_search', vendor: 'claude', cwd: repo, title: 'Search rebuild', createdAt: Date.now(), vendorSessionId: CLAUDE_ID, earlierVendorSessionIds: [EARLIER_ID] },
    ],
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

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_USAGE_FIXTURE: fixture, OYAKATA_ANTIGRAVITY_HOME: agyHome },
  })
let app = await launch()
let page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
const rowsOf = (dialog) =>
  dialog.locator('.usage-breakdown-row:not(.head)').evaluateAll((rows) =>
    rows.map((r) =>
      [...r.querySelectorAll('[role="cell"]')]
        .map((c) => [...c.querySelectorAll('*')].filter((e) => !e.children.length).map((e) => e.textContent.trim()).concat(c.children.length ? [] : [c.textContent.trim()]).filter(Boolean).join(' '))
        .join(' | '),
    ),
  )
const openBreakdown = async () => {
  const bar = page.locator('footer.usage-bar')
  await bar.locator('.usage-summary').waitFor()
  await bar.locator('.usage-summary').click()
  await page.getByRole('dialog', { name: 'Usage', exact: true }).getByRole('button', { name: 'Usage by session' }).click()
  const dialog = page.getByRole('dialog', { name: 'Usage breakdown' })
  await dialog.waitFor()
  // Read once all is read.
  await dialog.locator('.usage-breakdown-reading').waitFor({ state: 'detached', timeout: 20_000 })
  return dialog
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  let dialog = await openBreakdown()
  check('the usage panel closes as the breakdown opens', (await page.getByRole('dialog', { name: 'Usage', exact: true }).count()) === 0)
  let rows = await rowsOf(dialog)
  check(
    'by session: named after its session (its subagent in it), a conversation with none by its folder, one with no price last',
    JSON.stringify(rows) === JSON.stringify(['Search rebuild frontend |  | $70 | 3.5M | 1 h ago', 'api |  | $20 | 2M | 30 min ago', 'docs | Not in the total or the share | No price | 1K | 3 h ago', 'web | Not in the total or the share | Price not published | 125 | 2 h ago']),
    JSON.stringify(rows),
  )
  check('the total is of those with a price', (await dialog.locator('.usage-breakdown-total').textContent()) === 'Total $90 estimated API cost')
  const share = await dialog.locator('.usage-breakdown-row:not(.head) .usage-fill').first().evaluate((el) => el.style.width)
  check('a share is as long as its part of the total', Math.abs(parseFloat(share) - 77.8) < 0.1, share)
  check('it says Antigravity is in tokens only and Grok Build is not counted', (await dialog.locator('.usage-breakdown-foot').first().textContent()).startsWith("Antigravity's prices are not published") && (await dialog.locator('.usage-breakdown-foot').first().textContent()).includes('Grok Build is not counted'))
  check('it says where the numbers come from, and that they are not a bill', (await dialog.locator('.usage-breakdown-note').textContent()).includes(`conversation records on this ${process.platform === 'darwin' ? 'Mac' : 'computer'}`) && (await dialog.locator('.usage-breakdown-foot').last().textContent()).startsWith('Not a subscription bill'))
  check('and what is not in them', (await dialog.locator('.usage-breakdown-note').textContent()).includes(process.platform === 'win32' ? 'Usage in WSL, on other computers' : 'Usage on other computers'))
  await shot('usage-breakdown-1.png')

  await dialog.getByRole('button', { name: 'Past 24 hours' }).click()
  await page.waitForTimeout(1_500)
  rows = await rowsOf(dialog)
  check('the last 24 hours leave out what was older', rows[0]?.startsWith('Search rebuild frontend |  | $50 |') === true, rows[0])
  await dialog.getByRole('button', { name: 'Past 7 days' }).click()
  await dialog.getByRole('button', { name: 'Project' }).click()
  rows = await rowsOf(dialog)
  check('by project folder', rows.map((r) => r.split(' | ')[0] + ' ' + r.split(' | ')[2]).join(', ') === 'frontend $70, api $20, docs No price, web Price not published', JSON.stringify(rows))
  await dialog.getByRole('button', { name: 'Model' }).click()
  rows = await rowsOf(dialog)
  check('by model', rows.map((r) => r.split(' | ')[0] + ' ' + r.split(' | ')[2]).join(', ') === 'claude-opus-5-5 $70, gpt-6.2-sol $20, some-new-model No price, gemini-4-hydrogen-high Price not published, Model not recorded Price not published', JSON.stringify(rows))
  await dialog.getByRole('button', { name: 'Session' }).click()

  await dialog.getByRole('row', { name: /Search rebuild/ }).click()
  check('a row opens its session and the breakdown closes', await page.locator('.tab[aria-selected="true"]').filter({ hasText: 'Search rebuild' }).waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('the breakdown is closed', (await dialog.count()) === 0)

  // What was counted is kept, readable by the user alone, and only counts.
  const kept = join(userData, 'usage-by-session.json')
  for (let i = 0; i < 50 && !existsSync(kept); i++) await page.waitForTimeout(100)
  const text = existsSync(kept) ? readFileSync(kept, 'utf8') : ''
  check('what was counted is written down as it closes', text.includes(CLAUDE_ID) && text.includes(THREAD))
  if (process.platform !== 'win32') check('readable by the user alone', (statSync(kept).mode & 0o077) === 0)

  // Again in a new run: read from what was kept, with one more reply since.
  await closeApp(app)
  writeFileSync(join(project, CLAUDE_ID + '.jsonl'), twice(reply('m1', ago(2 * HOUR), 'claude-opus-5-5', 2_000_000, work('frontend'))) + reply('m4', ago(60_000), 'claude-opus-5-5', 1_000_000, work('frontend')), { flag: 'w' })
  // And one of twenty days ago, big enough to take a few seconds at the pace records are read.
  const old = new Date(Date.now() - 20 * 24 * HOUR)
  const long = join(project, '55555555-2222-4333-8444-555555555555.jsonl')
  writeFileSync(long, reply('m5', old.toISOString(), 'claude-opus-5-5', 1_000_000, work('frontend')) + ('x'.repeat(1023) + '\n').repeat(200 * 1024))
  utimesSync(long, old, old)
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm-rows')
  dialog = await openBreakdown()
  check('the period is counted, and says so', (await dialog.locator('.usage-breakdown-counted').textContent()) === 'All of this period is counted' && (await dialog.locator('.usage-breakdown-total').textContent()).startsWith('Total $110 '), await dialog.locator('.usage-breakdown-bar').innerText())
  await dialog.getByRole('button', { name: 'Past 30 days' }).click()
  await page.waitForTimeout(300)
  check('while a longer one is not yet, and its total is so far', (await dialog.locator('.usage-breakdown-reading').textContent()) === 'Reading the records… 1 of 2' && (await dialog.locator('.usage-breakdown-total').textContent()).startsWith('Total so far $110 '), await dialog.locator('.usage-breakdown-bar').innerText())
  await shot('usage-breakdown-reading.png')
  await dialog.locator('.usage-breakdown-counted').waitFor({ timeout: 60_000 })
  check('then it is', (await dialog.locator('.usage-breakdown-total').textContent()).startsWith('Total $130 '), await dialog.locator('.usage-breakdown-bar').innerText())
  await dialog.getByRole('button', { name: 'Past 7 days' }).click()
  await dialog.locator('.usage-breakdown-counted').waitFor()
  rows = await rowsOf(dialog)
  check('the next time, what is new is added to what was kept', rows[0]?.startsWith('Search rebuild frontend |  | $90 |') === true, rows[0])
  await page.keyboard.press('Escape')
  check('Esc closes it', await dialog.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))
} finally {
  await closeApp(app).catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

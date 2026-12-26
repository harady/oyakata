// End-to-end check that Auto-fix can be seen: a wrench for the pull request's icon in the sidebar while
// it is on, taking no width from the title, checks failing already put to the agent at once, and what Oyakata wrote shown as its own card
// in the chat, on the phone's page too: a line with the failing checks, never the person's words. Drives a build of the app
// with Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e auto-fix-shows
//
// GitHub is stood in for by files; the agent is a small stand-in that speaks ACP.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = realpathSync(tempFolder())
const file = (name, value) => {
  const path = join(userData, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}

const root = join(userData, 'shop')
const tree = join(userData, 'shop-more')
mkdirSync(root)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
git('init', '-q', '-b', 'main')
git('remote', 'add', 'origin', 'https://github.com/example/shop.git')
git('commit', '-q', '--allow-empty', '-m', 'First')
git('worktree', 'add', '-q', '-b', 'orders-more', tree)

const pull = { number: 48, title: 'Show more orders', url: 'https://github.com/example/shop/pull/48', state: 'OPEN', isDraft: false, headRefName: 'orders-more', updatedAt: '2026-11-30T00:00:00Z' }
const page48 = 'https://github.com/example/shop/actions/runs/11/job/4'
const pulls = file('pulls.json', [pull])
const checks = file('checks.json', { 48: [
  { name: 'test (windows)', bucket: 'fail', state: 'FAILURE', link: page48, workflow: 'CI' },
  { name: 'build', bucket: 'pass', state: 'SUCCESS', link: page48, workflow: 'CI' },
] })
const watched = file('watched.json', [{ ...pull, headRefOid: git('rev-parse', 'main'), baseRefName: 'main', mergeable: 'MERGEABLE', comments: [],
  statusCheckRollup: [{ __typename: 'CheckRun', name: 'test (windows)', status: 'COMPLETED', conclusion: 'FAILURE', workflowName: 'CI', detailsUrl: page48 }] }])

const port = 20000 + Math.floor(Math.random() * 20000)
const sentLog = join(userData, 'sent.log')
const agent = file('agent.mjs', `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'goose', version: '0.1.0' }, agentCapabilities: {}, authMethods: [] } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 'ash-1' } })
    else if (m.method === 'session/prompt') {
      appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m.params.prompt.map((p) => p.text ?? '').join('')) + '\\n')
      out({ method: 'session/update', params: { sessionId: 'ash-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
// A Claude Code conversation, whose chat the phone shows: the same message goes in it below.
const claudeHome = join(userData, 'claude-home')
const conversation = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const claude = file('claude.mjs', `console.log(process.argv[2] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')\n`)
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
file('state.json', {
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_more', vendor: 'goose', cwd: tree, title: 'Show more orders', createdAt: 1, view: 'chat', chatOnly: true, worktree: { root, path: tree, branch: 'orders-more' } },
    { id: 's_claude', vendor: 'claude', cwd: root, title: 'Seen on the phone', createdAt: 2, vendorSessionId: conversation }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_more' } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, commands: { goose: `node '${agent}'`, claude: `node '${claude}'` } },
})

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome, OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: checks, OYAKATA_E2E_WATCHED_PULL_REQUESTS: watched, OYAKATA_E2E_CHECK_LOGS: file('logs.json', {}) },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  const row = page.locator('.sidebar .session', { hasText: 'Show more orders' }).first()
  const badge = row.locator('.s-pr')
  await badge.waitFor({ timeout: 30_000 })
  const box = page.locator('.composer textarea')
  await box.fill('Add a button to show more')
  await box.press('Enter')
  check('the agent answers the person', await until(() => sent().length === 1, 40_000))
  await until(async () => (await page.locator('.chat-list').innerText()).includes('Done.'))
  check('off, the pull request has no wrench', (await badge.locator('.pr-auto-fix').count()) === 0 && !(await badge.getAttribute('title')).includes('Auto-fix'))
  await captureWindow(app, join(shotsDir, 'auto-fix-shows-1-off.png'))

  // As the sidebar narrows, the session's name is what stays, whatever the words of its status are.
  await row.locator('.s-checks').waitFor({ timeout: 20_000 })
  const ended = (status, end) => app.evaluate(({ BrowserWindow }, args) => BrowserWindow.getAllWindows()[0].webContents.send('agent:status', ...args), ['s_more', status, 'hooks', false, end])
  const STATUSES = { 'Needs you': ['needs-approval'], 'In background': ['background'], 'Limit reached': ['waiting', 'limit'], Done: ['waiting'] }
  for (const [width, least] of [[180, 34], [200, 34], [240, 34], [280, 52], [360, 52]]) {
    await page.evaluate((width) => { document.querySelector('.body').style.gridTemplateColumns = `${width}px 1fr` }, width)
    // The row is told its new width as the next frame is drawn, and leaves out by that (rowWidth.ts).
    check(`the row is told its width (${width}px)`, await until(() => row.locator('.s-line').evaluate((line) => {
      const style = getComputedStyle(line)
      const now = line.getBoundingClientRect().width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, side) => sum + parseFloat(style[side]), 0)
      return Math.abs(parseFloat(line.style.getPropertyValue('--row')) - now) < 0.6
    })))
    const found = {}
    for (const [words, as] of Object.entries(STATUSES)) {
      await ended(...as)
      await until(async () => (await row.locator('.st-word').textContent()) === words)
      found[words] = await row.evaluate((e) => {
        const box = (q) => e.querySelector(q)?.getBoundingClientRect()
        const [status, word] = [box('.status'), box('.st-word')]
        const end = status.right - 7
        const mark = box('.st-icon')
        return { title: box('.s-title').width, mark: mark.width > 1 && mark.left >= status.left && mark.right <= status.right, said: e.querySelector('.status').textContent, over: e.scrollWidth - e.clientWidth, number: box('.s-pr-number').width > 1, words: word.right <= end + 0.6 ? 'whole' : word.left >= end ? 'gone' : 'cut' }
      })
      if (width === 240 && words === 'Needs you') await captureWindow(app, join(shotsDir, 'auto-fix-shows-needs-you.png'))
    }
    const all = Object.values(found)
    // Whether the words of a row that needs the person fit at 240px is up to the font: they do in that of Windows.
    const asksShown = process.platform !== 'win32' || found['Needs you'].words === 'whole'
    check(`its mark is there, and a screen reader is told the words (${width}px)`, Object.entries(found).every(([words, f]) => f.mark && f.said.includes(words)), JSON.stringify(found))
    check(`in a sidebar of ${width}px the name stays, and all of the row is within it`, all.every((f) => f.title >= least && f.over <= 0), JSON.stringify(found))
    check('the words of its status are there whole or not at all, those that ask for the person the longest', all.every((f) => f.words !== 'cut') && (width < 240 || asksShown) && (width < 360 || all.every((f) => f.words === 'whole')), JSON.stringify(found))
    check(`the pull request's number ${width < 340 ? 'gives way' : 'is there'}`, all.every((f) => f.number === width >= 340), JSON.stringify(found))
  }
  check('words left out are in the tooltip', (await row.locator('.status').getAttribute('title')) === 'Done')
  await page.evaluate(() => { document.querySelector('.body').style.gridTemplateColumns = '180px 1fr' })
  await row.locator('.s-checks').click()
  const [mark, list] = [await row.locator('.s-checks').boundingBox(), await page.getByRole('dialog').boundingBox()]
  check('the list of the checks still opens under their mark', Math.abs(list.x - mark.x) < 1 && Math.abs(list.y - mark.y - mark.height - 4) < 1, JSON.stringify([mark, list]))
  await page.keyboard.press('Escape')
  await page.evaluate(() => { document.querySelector('.body').style.gridTemplateColumns = '360px 1fr' })

  const toggle = async () => {
    await row.click({ button: 'right' })
    const item = page.getByRole('menuitemcheckbox', { name: /^Auto-fix/ })
    if (!(await item.isVisible().catch(() => false))) await page.getByRole('menuitem', { name: /^Pull request|^GitHub/ }).first().click()
    await item.click()
    await page.keyboard.press('Escape')
  }
  // The row takes its new width as the next frame is drawn.
  await until(async () => (await badge.locator('.s-pr-number').boundingBox()).width > 1)
  const widthOff = (await badge.boundingBox()).width
  const from = Date.now()
  await toggle()
  check('on, it has one, and says so', await until(async () => (await badge.locator('.pr-auto-fix').count()) === 1 && (await badge.getAttribute('title')).includes('Auto-fix is on'), 5_000), await badge.getAttribute('title'))
  check('it takes no more of the row, so the title keeps its width', Math.abs((await badge.boundingBox()).width - widthOff) < 0.5, `${widthOff} then ${(await badge.boundingBox()).width}`)
  check('checks failing already go to the agent at once, not minutes later', await until(() => sent().length === 2, 30_000), JSON.stringify(sent()))
  console.log(`  after ${((Date.now() - from) / 1000).toFixed(1)} s`)
  const card = page.locator('.chat-mail')
  await card.waitFor({ timeout: 10_000 })
  const said = await card.innerText()
  check('the chat says in a line that Oyakata asked, and about which checks', said.includes('Oyakata') && said.includes('asked to fix the failing checks of #48') && said.includes('test (windows)') && !said.includes('Look into'), said)
  check('it is not among the words of the person', (await page.locator('.chat-user').count()) === 1, String(await page.locator('.chat-user').count()))
  await captureWindow(app, join(shotsDir, 'auto-fix-shows-2-card.png'))
  await card.getByRole('button', { name: 'Show the message' }).click()
  check('the whole message is a click away', (await card.innerText()).includes('Look into the failing checks of pull request #48') && (await card.getByRole('button', { name: 'Show less' }).count()) === 1)
  // The phone's page draws the same message the same way.
  writeFileSync(join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`), [
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Add a button to show more' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Done.' }] } },
    { type: 'user', uuid: 'u2', message: { role: 'user', content: sent()[1] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Fixed.' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const base = `http://127.0.0.1:${port}`
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  await phone.locator('.phone-session', { hasText: 'Seen on the phone' }).click()
  const phoneCard = phone.locator('.phone-chat .chat-mail')
  check('the phone shows the card too, within its width', await until(async () => (await phoneCard.innerText()).includes('asked to fix the failing checks of #48') && !(await phoneCard.innerText()).includes('Look into')) && await phoneCard.evaluate((e) => e.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth), await phone.locator('body').innerText())
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, 'auto-fix-shows-3-phone.png'), Buffer.from(png, 'base64'))
  await phoneCard.getByRole('button', { name: 'Show the message' }).click()
  check('and opens the whole message there', await until(async () => (await phoneCard.innerText()).includes('Look into the failing checks')))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500).close())
  // The same words with some of the person's own after them stay as they were sent, nothing hidden.
  await box.fill(`${sent()[1]}\n\nAnd use tabs.`)
  await box.press('Enter')
  check('sent by the person with words added, it is theirs, all of it shown', await until(async () => sent().length === 3 && (await page.locator('.chat-user').count()) === 2 && (await page.locator('.chat-user').last().innerText()).includes('And use tabs.')) && (await card.count()) === 1, String(await card.count()))
  await toggle()
  check('turned off, the wrench goes', await until(async () => (await badge.locator('.pr-auto-fix').count()) === 0, 5_000))
} catch (err) {
  failed++
  console.error(err)
  await captureWindow(app, join(shotsDir, 'auto-fix-shows-error.png')).catch(() => {})
} finally {
  if (!(await closeApp(app, 'the pull request'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)

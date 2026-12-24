// End-to-end check that Auto-fix can be seen: a wrench beside the pull request in the sidebar while it
// is on, checks failing already put to the agent at once, and what Oyakata wrote shown as its own card
// in the chat, a line with the failing checks, never as the person's words. Drives a build of the app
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

const sentLog = join(userData, 'sent.log')
const agent = file('agent.mjs', `import { appendFileSync } from 'node:fs'
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'Ash', version: '0.1.0' }, agentCapabilities: {}, authMethods: [] } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 'ash-1' } })
    else if (m.method === 'session/prompt') {
      appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m.params.prompt.map((p) => p.text ?? '').join('')) + '\\n')
      out({ method: 'session/update', params: { sessionId: 'ash-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
file('state.json', {
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_more', vendor: 'custom-ash', cwd: tree, title: 'Show more orders', createdAt: 1, view: 'chat', chatOnly: true, worktree: { root, path: tree, branch: 'orders-more' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_more' } }],
  activeWorkbenchId: 'wb',
  settings: { customAgents: [{ id: 'custom-ash', label: 'Ash', command: 'node --version', acp: `node '${agent}'` }] },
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: checks, OYAKATA_E2E_WATCHED_PULL_REQUESTS: watched, OYAKATA_E2E_CHECK_LOGS: file('logs.json', {}) },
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

  const toggle = async () => {
    await row.click({ button: 'right' })
    const item = page.getByRole('menuitemcheckbox', { name: /^Auto-fix/ })
    if (!(await item.isVisible().catch(() => false))) await page.getByRole('menuitem', { name: /^Pull request|^GitHub/ }).first().click()
    await item.click()
    await page.keyboard.press('Escape')
  }
  const from = Date.now()
  await toggle()
  check('on, it has one, and says so', await until(async () => (await badge.locator('.pr-auto-fix').count()) === 1 && (await badge.getAttribute('title')).includes('Auto-fix is on'), 5_000), await badge.getAttribute('title'))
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

// End-to-end check that Auto-fix leaves alone an agent the person stopped, after the app was closed and opened
// again too: a conflict on its pull request does not set it to work until the person writes to it. Hidden like
// layout.e2e.mjs.
//
//   pnpm build && pnpm e2e auto-fix-stopped
//
// GitHub is stood in for by files; the agent is a small stand-in that speaks ACP, and works on a message that
// starts with "slow" until it is stopped.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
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
const pulls = file('pulls.json', [pull])
const watched = file('watched.json', [{ ...pull, headRefOid: git('rev-parse', 'main'), baseRefName: 'main', mergeable: 'CONFLICTING', comments: [], statusCheckRollup: [] }])

const sentLog = join(userData, 'sent.log')
const agent = file('agent.mjs', `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let rest = ''
let slow
const turnEnds = (id, stopReason) => out({ id, result: { stopReason } })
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
      if (m.params.prompt.some((p) => p.text?.startsWith('slow'))) { slow = m.id; continue }
      out({ method: 'session/update', params: { sessionId: 'ash-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } } })
      turnEnds(m.id, 'end_turn')
    } else if (m.method === 'session/cancel') {
      if (slow !== undefined) turnEnds(slow, 'cancelled')
      slow = undefined
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: {} })
  }
})
`)
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
file('state.json', {
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_more', vendor: 'goose', cwd: tree, title: 'Show more orders', createdAt: 1, view: 'chat', chatOnly: true, worktree: { root, path: tree, branch: 'orders-more' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_more' } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { goose: `node '${agent}'` } },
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

const start = async () => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}), OYAKATA_E2E_WATCHED_PULL_REQUESTS: watched, OYAKATA_E2E_CHECK_LOGS: file('logs.json', {}) },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  await page.locator('.sidebar .session .s-pr').first().waitFor({ timeout: 30_000 })
  return { app, page }
}
/** Turning Auto-fix on looks at the pull request at once; one that is on looks every two minutes. */
const toggle = async (page) => {
  await page.locator('.sidebar .session', { hasText: 'Show more orders' }).first().click({ button: 'right' })
  const item = page.getByRole('menuitemcheckbox', { name: /^Auto-fix/ })
  if (!(await item.isVisible().catch(() => false))) await page.getByRole('menuitem', { name: /^Pull request|^GitHub/ }).first().click()
  await item.click()
  await page.keyboard.press('Escape')
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const asked = () => sent().filter((m) => m.includes('conflicts with its base branch')).length
const write = async (page, words) => {
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 40_000)
  await box.fill(words)
  await box.press('Enter')
  // The app adds a note of its own to the first one.
  return until(() => sent().some((m) => m.startsWith(words)), 40_000)
}

let { app, page } = await start()
try {
  check('the agent works', await write(page, 'slow build'))
  await page.locator('.composer .stop').click()
  check('the person stops it', await until(async () => (await page.locator('.composer .stop').count()) === 0))
  await toggle(page)
  await pause(8000)
  check('Auto-fix, turned on, does not wake it about the conflict', sent().length === 1, JSON.stringify(sent()))
  if (!(await closeApp(app, 'the first run'))) failed++
  ;({ app, page } = await start())
  await until(() => page.locator('.composer textarea').isEnabled(), 40_000)
  // Off and on again: it looks at once.
  await toggle(page)
  await toggle(page)
  await pause(8000)
  check('nor after the app was closed and opened again', asked() === 0, JSON.stringify(sent()))
  check('the person writes to it', await write(page, 'Go on, please'))
  await until(async () => (await page.locator('.composer .stop').count()) === 0)
  await toggle(page)
  await toggle(page)
  check('from then on it is asked about the conflict', await until(() => asked() === 1, 30_000), JSON.stringify(sent()))
} catch (err) {
  failed++
  console.error(err)
} finally {
  if (!(await closeApp(app, 'the second run'))) failed++
}
console.log(failed ? `${failed} failed` : 'ALL PASS')
process.exit(failed ? 1 : 0)

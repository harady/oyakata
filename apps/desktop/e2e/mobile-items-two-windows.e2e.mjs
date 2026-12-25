// End-to-end check that a phone goes on asking whether an item whose pull request was merged is done
// while a second window of the app, out of sight, has not read that it was: a window reads pull
// requests only while it can be seen.
//
//   pnpm build && node e2e/mobile-items-two-windows.e2e.mjs
//
// gh is stood in for by files; the agents are a stand-in that only draws a prompt. The phone is a
// window of the phone's size with no bridge to the app, which opens the page over HTTP.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const file = (name, value) => {
  const path = join(data, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })
const root = join(data, 'web')
mkdirSync(root)
git(root, 'init', '-q', '-b', 'main')
git(root, 'remote', 'add', 'origin', 'https://github.com/example/web.git')
git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
const worktree = (branch) => {
  const path = join(data, `web-${branch}`)
  git(root, 'worktree', 'add', '-q', '-b', branch, path)
  return { root, path, branch }
}
const search = worktree('search')
const cache = worktree('cache')
const pull = (branch, number, state) => ({ headRefName: branch, number, state, isDraft: false, url: `https://github.com/example/web/pull/${number}`, updatedAt: '2026-11-30T00:00:00Z', title: `Work on ${branch}` })
const pulls = file('pulls.json', { web: [pull('search', 128, 'MERGED'), pull('cache', 129, 'OPEN')] })

const fake = file('fake-agent.mjs', "process.stdout.write('stand-in ready\\r\\n> ')\nsetInterval(() => {}, 1000)\n")
const session = (id, title, cwd, more = {}) => ({ id, vendor: 'claude', cwd, title, createdAt: 1, view: 'terminal', ...more })
const pane = (sessionId) => ({ kind: 'pane', id: `p_${sessionId}`, sessionId })
file('state.json', {
  version: 2,
  sessions: [session('s_search', 'Search work', search.path, { existingWorktree: search }), session('s_cache', 'Cache work', cache.path, { existingWorktree: cache })],
  workbenches: [{ id: 'wb', name: 'Main', layout: pane('s_search') }, { id: 'wb_docs', name: 'Docs', layout: pane('s_cache') }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, defaultSessionView: 'terminal', commands: { claude: `node "${fake}"` }, trustedFolders: [root] },
})
const at = Date.now() - 3_600_000
const active = (n, title, sessionId) => ({ n, title, state: 'active', owner: 'person', links: { sessions: [sessionId], urls: [] }, log: [], createdAt: at + n, updatedAt: at + n, fromPerson: true })
file('items.json', { lastN: 2, items: [active(1, 'Better search', 's_search'), active(2, 'Faster pages', 's_cache')] })
const item = (n) => JSON.parse(readFileSync(join(data, 'items.json'), 'utf8')).items.find((i) => i.n === n)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 40_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: {
    ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: join(data, 'claude-home'),
    OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
  },
})

try {
  const first = await app.firstWindow()
  await first.waitForSelector('.pane .xterm')
  let code = ''
  await until(async () => !!(code = (await first.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const secondOpened = app.waitForEvent('window')
  await first.evaluate(() => window.oyakata.openWindow('wb_docs'))
  const second = await secondOpened
  await second.waitForSelector('.pane .xterm')
  const phoneOpened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, address) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(address)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await phoneOpened
  const row = (title) => phone.locator('.phone-turns .turn-list > li', { has: phone.locator('.turn-row', { hasText: title }) })
  const asked = async (page) => (await page.locator('.sidebar .side-turn').count()) ? (await page.locator('.sidebar .side-turn').innerText()).replace(/\D+/g, '') : '0'

  check('both windows and the phone ask about the item whose pull request was merged', await until(async () => (await asked(first)) === '1' && (await asked(second)) === '1' && (await row('Better search').count()) === 1), `${await asked(first)}, ${await asked(second)}`)

  // The second window goes out of sight; the other pull request is merged, and only the first window reads it.
  await second.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }))
  file('pulls.json', { web: [pull('search', 128, 'MERGED'), pull('cache', 129, 'MERGED')] })
  await first.reload()
  await first.waitForSelector('.pane .xterm')
  check('the window in sight asks about both, and so does the phone', await until(async () => (await asked(first)) === '2' && (await row('Faster pages').count()) === 1), await asked(first))
  check('the one out of sight has not read it', (await asked(second)) === '1', await asked(second))

  await row('Better search').locator('.turn-pick').click()
  const notYet = row('Better search').getByRole('button', { name: 'Not yet' })
  await until(() => notYet.isEnabled())
  await notYet.click()
  check('the first answered on the phone, it is asked nowhere', await until(async () => (await row('Better search').count()) === 0 && (await asked(first)) === '1' && (await asked(second)) === '0'), JSON.stringify(item(1)))
  await new Promise((r) => setTimeout(r, 2_000))
  check('the phone still asks about the other', (await row('Faster pages').count()) === 1, await phone.locator('body').innerText())

  await second.close()
  await new Promise((r) => setTimeout(r, 1_000))
  check('and goes on once the second window is closed', (await row('Faster pages').count()) === 1)
  await row('Faster pages').locator('.turn-pick').click()
  const done = row('Faster pages').getByRole('button', { name: 'Mark as done' })
  await until(() => done.isEnabled())
  await done.click()
  check('its answer is kept', await until(async () => item(2).state === 'done' && (await row('Faster pages').count()) === 0), JSON.stringify(item(2)))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)

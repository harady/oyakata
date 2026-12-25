// End-to-end check of what a phone's "Your turn" asks about items: what comes after one that ended,
// started from there (nothing before it is sent, and once) or left for later, and whether an item
// whose pull request was merged is done. Answered on the phone it leaves the computer, and the other
// way round.
//
//   pnpm build && node e2e/mobile-items-next.e2e.mjs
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
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const data = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const file = (name, value) => {
  const path = join(data, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}
const saved = (name) => JSON.parse(readFileSync(join(data, name), 'utf8'))

// A repository with two worktrees, each on a branch whose pull request was merged.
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
const url = (n) => `https://github.com/example/web/pull/${n}`
const merged = (branch, number, title) => ({ headRefName: branch, number, state: 'MERGED', isDraft: false, url: url(number), updatedAt: '2026-11-30T00:00:00Z', title })
const pulls = file('pulls.json', { web: [merged('search', 128, 'Suggest searches sooner'), merged('cache', 129, 'Keep pages longer')] })

const fake = file('fake-agent.mjs', "process.stdout.write('stand-in ready\\r\\n> ')\nsetInterval(() => {}, 1000)\n")
const session = (id, title, cwd, more = {}) => ({ id, vendor: 'claude', cwd, title, createdAt: 1, view: 'terminal', ...more })
file('state.json', {
  version: 2,
  sessions: [
    session('s_lead', 'Release lead', root),
    session('s_search', 'Search work', search.path, { existingWorktree: search }),
    session('s_cache', 'Cache work', cache.path, { existingWorktree: cache }),
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead', tabs: ['s_lead', 's_search', 's_cache'] } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, defaultSessionView: 'terminal', commands: { claude: `node "${fake}"` }, trustedFolders: [root] },
})
const TITLES = ['Release 1.2', 'Update the guide', 'New pictures', 'Better search', 'Tell people', 'Faster pages']
const at = Date.now() - 3_600_000
const kept = (n, state, more = {}) => ({ n, title: TITLES[n - 1], state, owner: 'person', links: { sessions: [], urls: [] }, log: [], createdAt: at + n, updatedAt: at + n, fromPerson: true, ...more })
file('items.json', { lastN: 6, items: [
  kept(1, 'done', { owner: { session: 's_lead' }, result: 'Sent to everyone', closedAt: at + 7, links: { sessions: ['s_lead'], urls: [] } }),
  kept(2, 'planned', { after: 1, goal: 'With new pictures' }),
  kept(3, 'planned', { after: 1 }),
  kept(4, 'active', { links: { sessions: ['s_search'], urls: [] } }),
  kept(5, 'planned', { after: 4 }),
  kept(6, 'active', { links: { sessions: ['s_cache'], urls: [] } }),
] })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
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
const shot = async (name) => writeFileSync(join(shotsDir, name), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
  const wc = BrowserWindow.getAllWindows().find((w) => w.getSize()[0] < 500).webContents
  wc.invalidate()
  await new Promise((r) => setTimeout(r, 400))
  return (await wc.capturePage()).toPNG().toString('base64')
}), 'base64'))
const item = (n) => saved('items.json').items.find((i) => i.n === n)
const started = () => saved('state.json').sessions.filter((s) => !s.draft).length

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  let code = ''
  await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code ?? ''))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, at) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(at)
  }, `http://127.0.0.1:${port}/#pair=${code}`)
  const phone = await opened
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))

  const turns = phone.locator('.phone-turns')
  const row = (text) => turns.locator('.turn-list > li', { has: phone.locator('.turn-row', { hasText: text }) })
  const next = turns.locator('.turn-next li')
  const nextTitles = async () => (await turns.locator('.turn-next-title').allInnerTexts()).join('|')
  const counted = async () => (await turns.locator('.turn-count').innerText().catch(() => '0')).trim()
  const onComputer = async () => (await page.locator('.sidebar .side-turn').count()) ? (await page.locator('.sidebar .side-turn').innerText()).replace(/\D+/g, '') : '0'

  check('the phone asks as many as the computer', await until(async () => (await counted()) === '3' && (await onComputer()) === '3', 40_000), `${await counted()} and ${await onComputer()}`)
  check('what comes after an item that ended, the first open', await until(async () => (await nextTitles()) === `Next: #2 ${TITLES[1]}|Next: #3 ${TITLES[2]}`), await turns.innerText())
  check('with how it ended', (await row(TITLES[0]).innerText()).includes('Sent to everyone'))
  const wide = await turns.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, buttons: Math.min(...[...el.querySelectorAll('.turn-next button')].map((b) => b.getBoundingClientRect().height)), title: Math.min(...[...el.querySelectorAll('.turn-next-title')].map((s) => s.clientWidth - s.scrollWidth)) }))
  check('it fits the phone, with buttons for a finger and titles in full', wide.over <= 0 && wide.buttons >= 36 && wide.title >= 0, JSON.stringify(wide))
  await shot('mobile-items-next.png')

  await next.nth(1).getByRole('button', { name: 'Later' }).click()
  check('left for later on the phone, it stays planned and is asked about no more', await until(async () => item(3).later === true && item(3).state === 'planned' && (await nextTitles()) === `Next: #2 ${TITLES[1]}`), JSON.stringify(item(3)))

  // Start opens the New session page: nothing starts until it is sent.
  const before = started()
  await phone.getByRole('button', { name: 'New session' }).click()
  await phone.locator('.phone-new-form textarea').fill('Unrelated draft')
  await phone.evaluate(() => (location.hash = 'item=1'))
  check('a note opens Your turn above the draft', await until(() => next.first().isVisible()))
  await next.first().getByRole('button', { name: 'Start now' }).click()
  const form = phone.locator('.phone-new-form')
  const words = await until(async () => (await form.locator('textarea').inputValue()).startsWith(`${TITLES[1]}\n\nWith new pictures`))
  check('Start opens the New session page with what the item is', words && (await form.locator('textarea').inputValue()).includes('oyakata item done 2'), await form.locator('textarea').inputValue().catch(() => 'no page'))
  check('which says it will be linked', (await form.innerText()).includes(`Will be linked to item #2: ${TITLES[1]}`))
  await new Promise((r) => setTimeout(r, 1_500))
  check('nothing has started', started() === before && item(2).links.sessions.length === 0 && item(2).state === 'planned' && !item(2).later)
  await shot('mobile-items-next-start.png')
  await form.locator('select').first().selectOption('claude')
  // As a second phone would that has the same page open: the same start, twice at once.
  const token = await phone.evaluate((key) => localStorage.getItem(key), 'oyakata-phone-token')
  const again = () => fetch(`http://127.0.0.1:${port}/api/new`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ vendor: 'claude', folder: root, prompt: 'Twice', item: 2 }) }).then((r) => r.json())
  await phone.locator('.phone-start').click()
  check('sent, the session has the item', await until(() => item(2).owner.session !== undefined && item(2).links.sessions.length === 1, 40_000), JSON.stringify(item(2)))
  const second = await again()
  check('started again from elsewhere, nothing starts', second.ok === false && /started or left for later meanwhile/.test(second.error), JSON.stringify(second))
  await new Promise((r) => setTimeout(r, 1_000))
  check('one session was started', started() === before + 1 && item(2).links.sessions.length === 1, `${before} → ${started()}`)
  await phone.goBack()
  check('and it is asked about no more, on either', await until(async () => (await row(TITLES[0]).count()) === 0 && (await onComputer()) === (await counted())), `${await counted()} and ${await onComputer()}`)

  // Merged pull requests.
  await row(TITLES[3]).locator('.turn-pick').click()
  const question = row(TITLES[3])
  check('a merged pull request asks whether its item is done, naming it', await until(async () => (await question.locator('.turn-merged').innerText()) === 'Merged: #128 Suggest searches sooner. Is this item done?'), await question.innerText())
  await until(() => question.getByRole('button', { name: 'Mark as done' }).isEnabled())
  await shot('mobile-items-merged.png')
  await question.getByRole('button', { name: 'Mark as done' }).click()
  check('marked done on the phone, it is, and what comes after it is asked about', await until(async () => item(4).state === 'done' && (await nextTitles()).includes(`Next: #5 ${TITLES[4]}`)), JSON.stringify(item(4)))
  check('it is no news to who did it', !item(4).doneUnseen)
  check('the computer asks the same', await until(async () => (await onComputer()) === (await counted())), `${await counted()} and ${await onComputer()}`)

  // The computer's page opened again has read no pull request yet: the phone goes on asking meanwhile.
  await phone.evaluate((title) => {
    const list = document.querySelector('.phone-turns')
    const look = () => { if (!document.querySelector('.phone-turns')?.textContent.includes(title)) window.leftPhone = true }
    new MutationObserver(look).observe(list.parentElement, { childList: true, subtree: true, characterData: true })
    look()
  }, TITLES[5])
  await page.reload()
  await page.waitForSelector('.pane .xterm')
  const asksAgain = await until(async () => (await onComputer()) === (await counted()), 40_000)
  check('the computer’s page opened again, the phone asks all along', asksAgain && !(await phone.evaluate(() => window.leftPhone)), `${await counted()} and ${await onComputer()}`)

  // Answered on the computer, it leaves the phone; answered again from a page that still has it, nothing changes.
  await page.locator('.sidebar .side-turn').click()
  const box = page.getByRole('dialog', { name: 'Your turn' })
  const there = box.locator('.turn-list > li', { has: page.locator('.turn-row', { hasText: TITLES[5] }) })
  await there.locator('.turn-pick').click()
  await there.getByRole('button', { name: 'Not yet' }).click()
  check('said not yet on the computer, the phone asks no more', await until(async () => item(6).notDoneBy?.[0] === url(129) && (await row(TITLES[5]).count()) === 0), JSON.stringify(item(6)))
  const late = await fetch(`http://127.0.0.1:${port}/api/item-act`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ n: 6, act: 'done', urls: [url(129)] }) }).then((r) => r.json())
  check('and an answer that comes late changes nothing', late.ok === false && item(6).state === 'active', JSON.stringify(late))
  check('nothing went wrong on the page', errors.length === 0, errors.join(' | '))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)

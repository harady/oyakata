// End-to-end check of what comes after an item that ended: Your turn asks about the next ones, each
// started by the person or left for later, and nothing starts by itself; an agent whose reply merely
// ended moves nothing; and a merged pull request asks whether its item is done.
//
//   pnpm build && node e2e/item-next.e2e.mjs
//
// gh is stood in for by files; the agents are a stand-in that only draws a prompt.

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
const file = (name, value) => {
  const path = join(data, name)
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}
const saved = (name) => JSON.parse(readFileSync(join(data, name), 'utf8'))

// A repository with a worktree on a branch whose pull request was merged.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })
const root = join(data, 'web')
mkdirSync(root)
git(root, 'init', '-q', '-b', 'main')
git(root, 'remote', 'add', 'origin', 'https://github.com/example/web.git')
git(root, 'commit', '-q', '--allow-empty', '-m', 'first')
const search = { root, path: join(data, 'web-search'), branch: 'search' }
git(root, 'worktree', 'add', '-q', '-b', 'search', search.path)
const url = 'https://github.com/example/web/pull/128'
const pulls = file('pulls.json', { web: [{ headRefName: 'search', number: 128, state: 'MERGED', isDraft: false, url, updatedAt: '2026-11-30T00:00:00Z', title: 'Suggest searches sooner' }] })

const fake = file('fake-agent.mjs', "process.stdout.write('stand-in ready\\r\\n> ')\nsetInterval(() => {}, 1000)\n")
const TITLES = ['Release 1.2', 'Update the guide', 'New pictures', 'Better search', 'Tell people']
file('state.json', {
  version: 2,
  sessions: [
    { id: 's_lead', vendor: 'claude', cwd: root, title: 'Release lead', createdAt: 1, view: 'terminal' },
    { id: 's_search', vendor: 'claude', cwd: search.path, title: 'Search work', createdAt: 2, view: 'terminal', existingWorktree: search },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead', tabs: ['s_lead', 's_search'] } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node "${fake}"` } },
})
const kept = (n, state, more = {}) => ({ n, title: TITLES[n - 1], state, owner: 'person', links: { sessions: [], urls: [] }, log: [], createdAt: n, updatedAt: n, fromPerson: true, ...more })
file('items.json', { lastN: 5, items: [
  kept(1, 'active', { owner: { session: 's_lead' }, links: { sessions: ['s_lead'], urls: [] } }),
  kept(2, 'planned', { after: 1, goal: 'With new pictures' }),
  kept(3, 'planned', { after: 1 }),
  kept(4, 'active', { links: { sessions: ['s_search'], urls: [] } }),
  kept(5, 'planned', { after: 4 }),
] })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(data, 'claude-home'), OYAKATA_E2E_PULL_REQUESTS: pulls, OYAKATA_E2E_PULL_REQUEST_CHECKS: file('checks.json', {}) },
})
const shot = async (name) => writeFileSync(join(shotsDir, name), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => {
  const wc = BrowserWindow.getAllWindows()[0].webContents
  wc.invalidate()
  await new Promise((r) => setTimeout(r, 400))
  return (await wc.capturePage()).toPNG().toString('base64')
}), 'base64'))
const item = (n) => saved('items.json').items.find((i) => i.n === n)
const sessions = () => saved('state.json').sessions

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const turn = page.locator('.sidebar .side-turn')
  const box = page.getByRole('dialog', { name: 'Your turn' })
  const row = (text) => box.locator('.turn-list > li', { has: page.locator('.turn-row', { hasText: text }) })
  const next = box.locator('.turn-next li')
  const openTurn = async () => {
    if ((await box.count()) === 0) await turn.click()
    await box.waitFor()
  }

  // The pull request was merged: asked about, and only that; the items after open ones wait on.
  check('a merged pull request asks for the person', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1'), 40_000), await turn.innerText().catch(() => 'none'))
  await openTurn()
  check('about its item, naming it', await until(async () => (await box.locator('.turn-merged').innerText().catch(() => '')).includes('#128 Suggest searches sooner')), await box.innerText())
  check('nothing after an open item is asked about', (await next.count()) === 0)
  await shot('item-merged.png')
  // A session starts work just as it is marked done (the first answer to that is stood in for): said no
  // to, nothing is kept, and it is still asked about.
  await app.evaluate(({ ipcMain }) => {
    const own = ipcMain._invokeHandlers.get('items:done')
    ipcMain.removeHandler('items:done')
    ipcMain.handle('items:done', () => {
      ipcMain.removeHandler('items:done')
      ipcMain.handle('items:done', own)
      return { ok: false, error: 'at work', busy: true }
    })
  })
  await page.evaluate(() => {
    const own = window.confirm
    window.confirm = (message) => {
      window.confirm = own
      window.doneAsked = message
      return false
    }
  })
  await box.getByRole('button', { name: 'Mark as done' }).click()
  const asked = () => page.evaluate(() => window.doneAsked ?? '')
  check('marked done as a session starts work, the person is asked first', await until(async () => /is at work now/.test(await asked())), await asked())
  await new Promise((r) => setTimeout(r, 1_000))
  check('said no to, it is not kept as “Not yet”, and is still asked about', !item(4).notDoneBy && item(4).state === 'active' && (await box.locator('.turn-merged').first().isVisible()), JSON.stringify(item(4)))
  await box.getByRole('button', { name: 'Not yet' }).click()
  check('“Not yet” keeps the item under way, and is not asked again', await until(async () => item(4).notDoneBy?.[0] === url && item(4).state === 'active' && (await turn.count()) === 0), JSON.stringify(item(4)))
  await page.keyboard.press('Escape')

  // The person marks the first one done: both that come after it are asked about, together.
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const listed = (n) => page.locator(`#item-${n}`)
  await page.locator('.items-page').getByRole('radio', { name: /^Items/ }).click()
  check('before, they say what they come after', (await listed(2).locator('.items-said').innerText()) === 'After #1' && (await listed(2).locator('.items-ready').count()) === 0)
  await listed(1).locator('.items-pick').click()
  await listed(1).getByRole('button', { name: 'Mark as done' }).click()
  check('done, they are marked ready', await until(async () => (await listed(2).locator('.items-ready').count()) === 1 && (await listed(3).locator('.items-ready').count()) === 1))
  check('and one row asks about both', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')))
  await openTurn()
  check('each with its own buttons', await until(async () => (await next.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join('|') === `Next: #2 ${TITLES[1]} Later Start now|Next: #3 ${TITLES[2]} Later Start now`), (await next.allInnerTexts()).join('|'))
  check('it is no news to who did it: nothing to mark as read', (await row(TITLES[0]).getByRole('button', { name: 'Mark as read' }).count()) === 0)
  await shot('item-next.png')
  await next.nth(1).getByRole('button', { name: 'Later' }).click()
  check('left for later, one stays planned and is not asked about again', await until(async () => item(3).later === true && item(3).state === 'planned' && (await next.count()) === 1), JSON.stringify(item(3)))

  const count = sessions().length
  await next.getByRole('button', { name: 'Start now' }).click()
  const message = page.locator('.new-page .composer-box textarea')
  check('Start opens the New session page for it', await until(async () => (await message.inputValue().catch(() => '')).startsWith(`${TITLES[1]}\n\nWith new pictures`)), await message.inputValue().catch(() => 'no page'))
  check('and Your turn is closed', (await box.count()) === 0)
  await new Promise((r) => setTimeout(r, 1000))
  check('nothing starts until it is sent', sessions().filter((s) => !s.draft).length === count && item(2).links.sessions.length === 0 && item(2).state === 'planned')
  await page.locator('.new-page').getByRole('button', { name: /Start in the terminal/ }).click()
  check('sent, the session has it', await until(() => item(2).owner.session !== undefined && item(2).links.sessions.length === 1), JSON.stringify(item(2)))

  check('and it is not asked about any more', await until(async () => (await turn.count()) === 0))

  // Another item ends: its own next one is asked about.
  const finished = await page.evaluate(() => window.oyakata.finishItem(4))
  check('the other item is done', finished.ok, finished.error)
  await openTurn()
  check('what comes after it is asked about', await until(async () => (await next.allInnerTexts()).join('|').includes(`Next: #5 ${TITLES[4]}`)), await box.innerText())
  await next.getByRole('button', { name: 'Later' }).click()
  await page.keyboard.press('Escape')

  // One added by mistake is canceled: what came after it takes its place, and nothing is asked.
  await page.evaluate(() => window.oyakata.addItem('By mistake', '', 5))
  await page.evaluate(() => window.oyakata.addItem('Last one', '', 6))
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  await listed(6).locator('.items-pick').click()
  await listed(6).getByRole('button', { name: 'Cancel item' }).focus()
  await page.keyboard.press('Enter')
  check('one canceled leaves the line, and the one after it takes its place', await until(async () => item(6).state === 'canceled' && item(7).after === 5 && (await listed(7).locator('.items-said').innerText()) === 'After #5'), JSON.stringify(item(7)))
  check('nothing is asked about it', (await turn.count()) === 0)
  const keysAt = () => page.evaluate(() => `${document.activeElement.tagName} ${document.activeElement.innerText.replace(/\s+/g, ' ')}`)
  check('the keyboard is on the group it went to, folded', await until(async () => /^SUMMARY Closed items/.test(await keysAt()), 5_000), await keysAt())
  await page.locator('.items-group', { hasText: 'Closed items' }).locator('summary').click()
  check('it says so', (await listed(6).locator('.items-said').innerText()) === 'Canceled')
  if ((await listed(6).locator('.items-pick').getAttribute('aria-expanded')) !== 'true') await listed(6).locator('.items-pick').click()
  await listed(6).getByRole('button', { name: 'Open again' }).focus()
  await page.keyboard.press('Enter')
  check('opened again, it is planned as before', await until(() => item(6).state === 'planned' && item(6).after === 5), JSON.stringify(item(6)))
  check('and the keyboard is on its row', await until(async () => /^BUTTON #6 By mistake/.test(await keysAt()), 5_000), await keysAt())
  // In a pane as narrow as three beside each other make it, nothing of the page is past its edges.
  await page.locator('.items-page').evaluate((e) => { e.style.maxWidth = '230px' })
  const outside = () => page.locator('.items-page').evaluate((page) => {
    const edge = page.getBoundingClientRect()
    return [...page.querySelectorAll('.items-head button, .items-actions button')].filter((e) => {
      const at = e.getBoundingClientRect()
      return at.width && (at.left < edge.left || at.right > edge.right || at.height > 40)
    }).map((e) => e.innerText)
  })
  check('in a narrow pane its buttons are whole', (await outside()).length === 0 && (await listed(6).getByRole('button', { name: 'Cancel item' }).isVisible()), JSON.stringify(await outside()))
  await page.locator('.items-page').evaluate((e) => { e.style.maxWidth = '' })
  // With the mouse, in a page longer than its pane: the row goes to its group, and the page stays where it was.
  await page.locator('.items-page').evaluate((e) => { e.style.flex = 'none'; e.style.height = '160px' })
  const cancel = listed(6).getByRole('button', { name: 'Cancel item' })
  await cancel.scrollIntoViewIfNeeded()
  const scrolled = () => page.locator('.items-page').evaluate((e) => Math.round(e.scrollTop))
  const before = await scrolled()
  const at = await cancel.boundingBox()
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await until(() => item(6).state === 'canceled')
  await until(async () => (await listed(6).locator('.items-said').innerText()) === 'Canceled')
  await new Promise((r) => setTimeout(r, 500))
  check('canceled with the mouse, the page stays where it was', (await scrolled()) === before && /^BODY/.test(await keysAt()), `${before} -> ${await scrolled()}, ${(await keysAt()).slice(0, 40)}`)
  await page.evaluate(() => window.oyakata.reopenItem(6))
  await until(() => item(6).state === 'planned')
  await page.locator('.items-page').evaluate((e) => { e.style.flex = ''; e.style.height = '' })
  // One done by mistake.
  await listed(1).locator('.items-pick').click()
  await listed(1).getByRole('button', { name: 'Open again' }).click()
  check('one a session was on is in progress again, and what came after it waits', await until(async () => item(1).state === 'active' && (await listed(3).locator('.items-said').innerText()) === 'After #1'), JSON.stringify(item(1)))
  await shot('item-reopened.png')
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

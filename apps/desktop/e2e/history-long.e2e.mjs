// End-to-end check of the History tab with thousands of past conversations: all of them listed in a
// moment, and every row there for the keyboard, a screen reader, the menu, the search and the place the
// list was scrolled to. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e history-long
//
// Runs hidden like layout.e2e.mjs. The conversations are made up, in a test folder.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const COUNT = 3_000
/** Loose, for a slow computer: it takes two or three seconds. That no file is read twice is counted in historyListReads.test.ts. */
const LIMIT_MS = 12_000
const OLDEST = 'the lighthouse keeper counted ships'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder('history-long-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
mkdirSync(shotsDir, { recursive: true })

const work = join(userData, 'product')
const claudeHome = join(userData, 'claude-home')
const project = join(claudeHome, 'projects', 'product')
mkdirSync(work)
mkdirSync(project, { recursive: true })
const now = Date.now()
for (let i = 0; i < COUNT; i++) {
  const id = `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`
  const at = new Date(now - (i + 1) * 600_000)
  const said = (type, content) => JSON.stringify({ type, uuid: `${type}${i}`, sessionId: id, cwd: work, timestamp: at.toISOString(), message: { role: type, content } })
  const file = join(project, `${id}.jsonl`)
  writeFileSync(file, [said('user', `Review change ${i}`), said('assistant', [{ type: 'text', text: i === COUNT - 1 ? OLDEST : 'Finished.' }])].join('\n') + '\n')
  utimesSync(file, at, at)
}
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_1', vendor: 'shell', cwd: work, title: 'Terminal', createdAt: now }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_1' } }],
  activeWorkbenchId: 'wb_main',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'agy-home') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.side-toggle').click()
  await page.locator('.right-side').getByRole('tab', { name: 'History' }).click()
  // The page counts and presses by itself from here: finding a control by its name goes through every row.
  const count = () => page.evaluate(() => document.querySelectorAll('.right-side .history-row').length)
  check('the first page of a long history is listed', await until(page, async () => (await count()) > 0) && (await count()) < 100, `${await count()} rows`)

  // A search looks in all of them, though only the first page is listed; so does Jump to a session.
  const first = await count()
  const search = page.locator('.right-side .history-search')
  const only = (text) => page.evaluate((text) => {
    const rows = [...document.querySelectorAll('.right-side .history-row')]
    return rows.length === 1 && rows[0].textContent.includes(text)
  }, text)
  await search.fill(`Review change ${COUNT - 1}`)
  check('a search finds the oldest by its title, with no Show more pressed', await until(page, () => only(`Review change ${COUNT - 1}`), 30_000), `${await count()} rows`)
  await search.fill(OLDEST)
  check('and by the words said in it', await until(page, () => only(OLDEST), 30_000), `${await count()} rows`)
  // One that finds them all lists a batch of them, and more when asked.
  await search.fill('Review change')
  const batch = await until(page, async () => (await count()) > first) ? await count() : 0
  await page.waitForTimeout(1500)
  check('a search that finds thousands lists some of them', batch > 0 && (await count()) === 250, `${await count()} rows`)
  await page.evaluate(() => document.querySelector('.right-side .history-more')?.click())
  check('and more with Show more', await until(page, async () => (await count()) === 500), `${await count()} rows`)
  await search.fill('')
  check('without the search the list is as short as before', await until(page, async () => (await count()) === first), `${await count()} rows`)
  await page.keyboard.press(command('Control+Shift+J'))
  await page.locator('.jump-palette input').fill(`Review change ${COUNT - 1}`)
  check('Jump to a session finds the oldest too', await until(page, () => page.evaluate((title) =>
    [...document.querySelectorAll('.jump-palette [role=option]')].some((o) => o.querySelector('.palette-title')?.textContent === title), `Review change ${COUNT - 1}`), 30_000))
  await page.keyboard.press('Escape')

  const place = await page.evaluate(async () => {
    const side = document.querySelector('.right-side')
    const count = () => side.querySelectorAll('.history-row').length
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const from = performance.now()
    let moved = 0
    for (let more; (more = side.querySelector('.history-more')) && performance.now() - from < 60_000; ) {
      const before = count()
      // The row in view as Show more is pressed stays where it is.
      more.scrollIntoView({ block: 'end' })
      await frame()
      const row = [...side.querySelectorAll('.history-row')].at(-1)
      const top = row.getBoundingClientRect().top
      more.click()
      while (count() <= before && side.querySelector('.history-more') && performance.now() - from < 60_000) await frame()
      await frame()
      moved = Math.max(moved, Math.abs(row.getBoundingClientRect().top - top))
    }
    return { ms: Math.round(performance.now() - from), moved, rows: count() }
  })
  check(`Show more lists all ${COUNT} in time`, place.rows === COUNT && place.ms < LIMIT_MS, `${place.rows} rows, ${place.ms} ms`)
  check('the rows in view stay in place as more are listed', place.moved <= 2, `${place.moved} px`)

  // To the oldest, as a scrollbar dragged to its end goes, and on by the keyboard.
  await page.evaluate(() => [...document.querySelectorAll('.right-side .history-row')].at(-1).scrollIntoView({ block: 'end' }))
  await page.waitForTimeout(300)
  const lastRow = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.right-side .history-row')].at(-1)
    const at = row.getBoundingClientRect()
    return { title: row.querySelector('.history-title').textContent, height: Math.round(at.height), inView: at.top >= 0 && at.bottom <= innerHeight + 1, hit: !!document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)?.closest('.history-row') }
  })
  check('scrolled to the end, the oldest is in view', lastRow.title === `Review change ${COUNT - 1}` && lastRow.inView && lastRow.hit && lastRow.height > 20, JSON.stringify(lastRow))
  const focused = () => page.evaluate(() => document.activeElement?.querySelector('.history-title')?.textContent ?? '')
  await page.evaluate(() => [...document.querySelectorAll('.right-side .history-head')].at(-1).focus())
  await page.keyboard.press('Shift+Tab')
  check('Shift+Tab goes to the row above', (await focused()) === `Review change ${COUNT - 2}`, await focused())
  // Up past what was in view: each row takes the keyboard in turn, none passed over.
  for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+Tab')
  check('and on through the rows that were out of view', (await focused()) === `Review change ${COUNT - 42}`, await focused())
  check('the row with the keyboard is in view', await page.evaluate(() => {
    const at = document.activeElement.getBoundingClientRect()
    return at.top >= 0 && at.bottom <= innerHeight
  }))
  await page.keyboard.press('Shift+F10')
  const menu = page.getByRole('menu', { name: 'Conversation actions' })
  check('its menu opens by the keyboard', await until(page, () => menu.isVisible()))
  await page.keyboard.press('Escape')
  check('and gives the keyboard back to the row', !(await menu.isVisible()) && (await focused()) === `Review change ${COUNT - 42}`, await focused())
  await page.keyboard.press('Enter')
  check('Enter opens the details of that row alone', await until(page, () => page.evaluate((title) => {
    const open = [...document.querySelectorAll('.right-side .history-row.open')]
    return open.length === 1 && open[0].querySelector('.history-title').textContent === title && !!open[0].querySelector('.history-details')
  }, `Review change ${COUNT - 42}`)))
  await page.keyboard.press('Enter')
  check('and closes them again', await until(page, () => page.evaluate(() => !document.querySelector('.right-side .history-row.open'))))

  const tree = await (async () => {
    const cdp = await page.context().newCDPSession(page)
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.filter((n) => n.role?.value === 'button' && /Review change \d+/.test(n.name?.value ?? '')).length
  })()
  check('a screen reader is told of every row', tree === COUNT, `${tree} rows`)

  await page.locator('.right-side .history-search').fill(OLDEST)
  check('the search finds words said in the oldest', await until(page, () => page.evaluate((words) => {
    const rows = [...document.querySelectorAll('.right-side .history-row')]
    return rows.length === 1 && rows[0].querySelector('.history-snippet')?.textContent.includes(words)
  }, OLDEST), 30_000))
  await page.locator('.right-side .history-search').fill('')
  check('without the search all of them are back', await until(page, async () => (await count()) === COUNT))

  const picture = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, 'history-long.png'), Buffer.from(picture, 'base64'))
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

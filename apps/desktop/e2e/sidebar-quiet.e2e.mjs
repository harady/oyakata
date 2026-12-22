// End-to-end check of a project's "Show more": sessions quiet for a week are kept behind it, pinned
// and unread ones are not, and a session can be put there and brought back by hand.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. Every session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const DAY = 24 * 3600_000
const now = Date.now()
const shell = (id, title, extra = {}) => ({ id, vendor: 'shell', cwd: repo, title, createdAt: now - 20 * DAY, ...extra })
const quiet = Array.from({ length: 12 }, (_, i) => shell(`s_old${i}`, `Old ${String(i).padStart(2, '0')}`, { lastActiveAt: now - 8 * DAY - i * 60_000 }))
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      shell('s_shown', 'Shown', { lastActiveAt: now - 60_000 }),
      shell('s_fresh', 'Fresh', { lastActiveAt: now - 6 * DAY }),
      shell('s_unused', 'Unused'),
      shell('s_pinned', 'Pinned', { lastActiveAt: now - 9 * DAY, pinned: true }),
      shell('s_unread', 'Unread', { lastActiveAt: now - 9 * DAY, unread: true }),
      ...quiet,
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shown' } }],
    activeWorkbenchId: 'wb_main',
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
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
const section = page.locator('section.side-section[aria-label="Sessions"]')
const titles = async () => (await section.locator('section.project .s-title').allInnerTexts()).join(',')
const row = (title) => section.locator('button.session', { has: page.getByText(title, { exact: true }) })
const button = (name) => section.getByRole('button', { name, exact: true })
const until = async (matches) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    if (await Promise.resolve(matches()).catch(() => false)) return true
    await page.waitForTimeout(100)
  }
  return false
}
const savedSession = (id) => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === id)
const inList = ['Fresh', 'Pinned', 'Shown', 'Unread', 'Unused']
const listedNow = async () => (await titles()).split(',').sort().join(',')

try {
  await page.waitForSelector('.pane .xterm-rows')
  check('sessions quiet for a week are behind "Show more"; pinned, unread, recent and unused ones are not',
    await until(async () => (await listedNow()) === inList.join(',')), await listedNow())
  check('the button says how many', (await button('Show more (12)').count()) === 1)
  await shot('sidebar-quiet-1-closed.png')

  await button('Show more (12)').click()
  check('the button stays where the keyboard was', await until(async () => (await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'))) === 'true'))
  check('opened, it lists ten of them after the others', await until(async () => (await section.locator('.s-title').count()) === inList.length + 10), await titles())
  check('and offers the rest', (await button('Show 2 more').count()) === 1)
  // The buttons sit together under the sessions they show: "Show less" is not a row between two groups of sessions.
  const footer = section.locator('li.more-sessions')
  check('one row holds both buttons, after every session', (await footer.count()) === 1 && (await footer.locator('button').count()) === 2 && (await footer.evaluate((li) => li.nextElementSibling === null)))
  check('and no button comes between the sessions', (await section.locator('li:has(button.session) + li.more-sessions').count()) === 1 && (await section.locator('li.more-sessions + li').count()) === 0)
  check('Show less is the last button, with an arrow', (await footer.locator('button').last().textContent()) === 'Show less' && (await footer.locator('button svg').count()) === 2)
  await shot('sidebar-quiet-2-open.png')
  await button('Show 2 more').click()
  check('then all of them', await until(async () => (await section.locator('.s-title').count()) === inList.length + 12 && (await button('Show 2 more').count()) === 0))
  check('with nothing left to show, the keyboard moves to Show less', await until(async () => (await page.evaluate(() => document.activeElement?.textContent)) === 'Show less'))

  await page.reload()
  await page.waitForSelector('.pane .xterm-rows')
  check('it is still open after the window loads again', await until(async () => (await button('Show less').count()) === 1))
  await button('Show less').click()
  check('closing it hides them again', await until(async () => (await listedNow()) === inList.join(',')), await listedNow())

  await row('Fresh').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Session', exact: true })
  await menu.getByRole('menuitemradio', { name: 'Move to “Show more”' }).click()
  check('a session put there by hand leaves the list at once', await until(async () => (await row('Fresh').count()) === 0 && (await button('Show more (13)').count()) === 1), await titles())
  check('and that is saved', await until(() => typeof savedSession('s_fresh').foldedAt === 'number'))

  await button('Show more (13)').click()
  await row('Fresh').click({ button: 'right' })
  await menu.getByRole('menuitemradio', { name: 'Return to the list' }).click()
  await button('Show less').click()
  check('and can be brought back', await until(async () => (await listedNow()) === inList.join(',') && savedSession('s_fresh').foldedAt === undefined), await listedNow())

  await row('Pinned').click({ button: 'right' })
  await menu.waitFor()
  check('a pinned session is not offered to be put there', (await menu.getByRole('menuitemradio', { name: 'Move to “Show more”' }).count()) === 0)
  await page.keyboard.press('Escape')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

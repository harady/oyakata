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
      // Put away until a time that came while the app was closed.
      shell('s_due', 'Due', { lastActiveAt: now - 3 * DAY, snooze: { at: now - 2 * DAY, until: now - DAY } }),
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
const inList = ['Due', 'Fresh', 'Pinned', 'Shown', 'Unread', 'Unused']
const listedNow = async () => (await titles()).split(',').sort().join(',')

try {
  await page.waitForSelector('.pane .xterm-rows')
  check('sessions quiet for a week are behind "Show more"; pinned, unread, recent and unused ones are not',
    await until(async () => (await listedNow()) === inList.join(',')), await listedNow())
  check('one whose time came while the app was closed is back in the list, unread', await until(() => savedSession('s_due').unread === true && savedSession('s_due').snooze === undefined), JSON.stringify(savedSession('s_due')))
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
  const submenu = page.getByRole('menu', { name: 'Move to “Show more”' })
  const toShowMore = async () => {
    await menu.getByRole('menuitem', { name: 'Move to “Show more”' }).click()
    await submenu.waitFor()
  }
  await toShowMore()
  await shot('sidebar-quiet-3-menu.png')
  await submenu.getByRole('menuitemradio', { name: 'Until something happens' }).click()
  check('a session put there by hand leaves the list at once', await until(async () => (await row('Fresh').count()) === 0 && (await button('Show more (13)').count()) === 1), await titles())
  check('and that is saved', await until(() => typeof savedSession('s_fresh').foldedAt === 'number'))

  await button('Show more (13)').click()
  await row('Fresh').click({ button: 'right' })
  await menu.getByRole('menuitemradio', { name: 'Return to the list' }).click()
  await button('Show less').click()
  check('and can be brought back', await until(async () => (await listedNow()) === inList.join(',') && savedSession('s_fresh').foldedAt === undefined), await listedNow())

  // Until a time of the user's own.
  await row('Fresh').click({ button: 'right' })
  await toShowMore()
  await submenu.getByRole('menuitemradio', { name: 'Until a date and time…' }).click()
  const dialog = page.locator('dialog.snooze-dialog')
  const field = dialog.locator('input[type="datetime-local"]')
  await field.fill('2000-01-01T09:00')
  check('a time gone by cannot be picked', await dialog.getByRole('button', { name: 'Move to “Show more”' }).isDisabled())
  const year = new Date().getFullYear() + 1
  await field.fill(`${year}-03-02T09:00`)
  await shot('sidebar-quiet-4-time.png')
  await dialog.getByRole('button', { name: 'Move to “Show more”' }).click()
  const until2 = new Date(year, 2, 2, 9, 0).getTime()
  check('it is behind "Show more" until then', await until(async () => (await row('Fresh').count()) === 0 && savedSession('s_fresh').snooze?.until === until2 && savedSession('s_fresh').foldedAt === undefined), JSON.stringify(savedSession('s_fresh')))
  await button('Show more (13)').click()
  const hover = await row('Fresh').getAttribute('title')
  check('its hover says when it returns', /Returns to the list .*9:00/.test(hover), hover)
  await shot('sidebar-quiet-5-behind.png')
  await row('Fresh').click({ button: 'right' })
  await menu.getByRole('menuitemradio', { name: 'Return to the list' }).click()
  await button('Show less').click()
  check('and the list takes it back before then', await until(async () => (await listedNow()) === inList.join(',') && savedSession('s_fresh').snooze === undefined), await listedNow())

  await row('Pinned').click({ button: 'right' })
  await menu.waitFor()
  check('a pinned session is not offered to be put there', (await menu.getByRole('menuitem', { name: 'Move to “Show more”' }).count()) === 0)
  await page.keyboard.press('Escape')
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

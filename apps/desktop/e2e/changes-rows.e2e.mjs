// End-to-end check of the rows and diffs of the Changes list: a closed row is one line with its
// buttons over its end, reached by the pointer, by Tab, by opening the row and on a touch screen;
// a long diff has the height of the panel.
//
//   pnpm build && pnpm e2e changes-rows
//
// Runs hidden like layout.e2e.mjs, on a repository of its own.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })

const repo = join(userData, 'app')
const LONG = 'settings-page-with-a-very-long-name.js'
mkdirSync(join(repo, 'src'), { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
const body = (n) => Array.from({ length: n }, (_, i) => `const value${i} = ${i}`)
const write = (name, lines) => writeFileSync(join(repo, 'src', name), lines.join('\n') + '\n')
git('init', '-q', '-b', 'work')
for (const name of ['cart.js', 'form.js', 'menu.js', LONG]) write(name, body(20))
write('report.js', body(1500))
git('add', '.')
git('commit', '-q', '-m', 'first')
for (const name of ['cart.js', 'form.js', 'menu.js', LONG]) write(name, body(20).map((l, i) => (i === 5 ? l + ' // edited' : l)))
write('report.js', body(1500).map((l, i) => (i % 100 === 50 ? l + ' // edited' : l)))

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: 1, lastActiveAt: Date.now() - 3_600_000 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home') },
})
const page = await app.firstWindow()
const side = page.locator('.right-side')
const row = (name) => side.locator('.changes-file', { hasText: name })
// The side panel alone: the terminal beside it shows a path of the computer.
const shot = async (name) => {
  const box = await side.boundingBox()
  const b64 = await app.evaluate(async ({ BrowserWindow }, rect) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage(rect)).toPNG().toString('base64')
  }, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** The height of a row, whether its buttons show, and the gap between them and the ends of the row's ground. */
const seen = (name) => row(name).first().locator('.changes-file-heading').evaluate((heading) => {
  const actions = heading.querySelector('.changes-file-actions')
  const button = actions.querySelector('button')
  const style = getComputedStyle(actions)
  const at = heading.getBoundingClientRect()
  return {
    height: Math.round(at.height),
    shows: style.display === 'contents' || style.opacity === '1',
    ground: getComputedStyle(heading).backgroundColor,
    gap: style.display === 'contents' ? 0 : Math.round(at.right - actions.getBoundingClientRect().right),
    button: !!button,
  }
})
const away = () => page.mouse.move(5, 5)
const staged = () => git('diff', '--cached', '--name-only')
const until = async (fn) => {
  for (const end = Date.now() + 15_000; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

try {
  await page.locator('.side-toggle').click({ timeout: 30_000 })
  await side.getByRole('tab', { name: 'Changes' }).click()
  await row('report.js').waitFor()
  await away()

  const idle = await seen('cart.js')
  check('a closed row is one line, its buttons out of sight', idle.height < 30 && !idle.shows, JSON.stringify(idle))
  await shot('changes-rows.png')

  await row('cart.js').locator('.changes-file-row').hover({ position: { x: 40, y: 8 } })
  // Where a press on the row lands by default: its middle, not under a button.
  const middle = await row('cart.js').locator('.changes-file-heading').evaluate((heading) => {
    const at = heading.querySelector('.changes-file-row').getBoundingClientRect()
    return {
      free: !!document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)?.closest('.changes-file-row'),
      middle: Math.round(at.x + at.width / 2),
      buttons: Math.round(heading.querySelector('.changes-file-actions').getBoundingClientRect().x),
    }
  })
  check('the middle of the row is still the row', middle.free, JSON.stringify(middle))
  const over = await seen('cart.js')
  check('pointed at, its buttons show on the ground of the row, to its end', over.shows && over.height === idle.height && over.gap === 0 && over.ground !== idle.ground, JSON.stringify(over))
  await shot('changes-rows-hover.png')
  await row('cart.js').getByRole('button', { name: 'Stage src/cart.js', exact: true }).click()
  check('and are pressed there', await until(() => staged() === 'src/cart.js'), staged())

  await row(LONG).locator('.changes-file-row').hover({ position: { x: 40, y: 8 } })
  const long40 = await row(LONG).locator('.changes-file-heading').evaluate((heading) => {
    const name = heading.querySelector('.changes-name')
    return {
      name: Math.round(name.getBoundingClientRect().right),
      buttons: Math.round(heading.querySelector('.changes-file-actions').getBoundingClientRect().left),
      shortened: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis',
      height: Math.round(heading.getBoundingClientRect().height),
    }
  })
  check('a long name is shortened before the buttons, not under them', long40.name <= long40.buttons && long40.shortened && long40.height === idle.height, JSON.stringify(long40))
  await shot('changes-rows-long-name.png')

  await away()
  await row('form.js').locator('.changes-file-row').focus()
  await page.keyboard.press('Tab')
  const keyed = await seen('form.js')
  const on = await page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  check('Tab from the row reaches a button that shows', on === 'Stage src/form.js' && keyed.shows, `${on} ${JSON.stringify(keyed)}`)
  await shot('changes-rows-keyboard.png')
  await page.keyboard.press('Enter')
  check('and Enter presses it', await until(() => staged().includes('src/form.js')), staged())

  await row('menu.js').locator('.changes-file-row').click()
  await row('menu.js').locator('.diff').waitFor()
  await page.evaluate(() => document.activeElement.blur())
  await away()
  const open = await seen('menu.js')
  check('an open row shows its buttons without the pointer', open.shows, JSON.stringify(open))
  const short = await row('menu.js').locator('.diff').evaluate((d) => ({ shown: d.clientHeight, all: d.scrollHeight }))
  check('a short diff is as tall as its lines', short.shown === short.all, JSON.stringify(short))

  await row('report.js').locator('.changes-file-row').click()
  await row('report.js').locator('.diff').waitFor()
  await row('report.js').evaluate((e) => e.scrollIntoView({ block: 'start' }))
  const long = await row('report.js').locator('.diff').evaluate((d) => {
    const panel = d.closest('.changes-view')
    return { diff: d.clientHeight, panel: panel.clientHeight, below: Math.round(d.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom) }
  })
  check('a long diff has the height of the panel, and ends within it', long.diff > long.panel - 140 && long.below <= 0, JSON.stringify(long))
  await shot('changes-rows-long-diff.png')

  // Stepping back from nowhere goes to the last change, at the foot of a box that may reach below the panel.
  await row('report.js').evaluate((e) => { const v = e.closest('.changes-view'); v.scrollTop -= 400 })
  await row('report.js').getByRole('button', { name: 'Previous change' }).evaluate((b) => b.click())
  const stepped = await row('report.js').locator('.diff').evaluate((d) => {
    const line = [...d.querySelectorAll('.diff-line.add')].at(-1).getBoundingClientRect()
    const panel = d.closest('.changes-view').getBoundingClientRect()
    return { line: Math.round(line.bottom), panel: Math.round(panel.bottom) }
  })
  check('a change stepped to is in sight in the panel', stepped.line <= stepped.panel, JSON.stringify(stepped))
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const nothingToPoint = await page.evaluate(() => matchMedia('(hover: none)').matches)
  await row('report.js').locator('.changes-file-row').click()
  await page.evaluate(() => document.activeElement.blur())
  await away()
  const touch = await seen('report.js')
  check('on a screen with nothing to point with, a closed row shows its buttons', nothingToPoint && touch.shows, `${nothingToPoint} ${JSON.stringify(touch)}`)
} catch (e) {
  check('the check ran to its end', false, e.message)
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)

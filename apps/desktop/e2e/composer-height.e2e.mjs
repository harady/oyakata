// How tall the message box grows with a long message: to half its pane's height, and no less than
// 200px in a short pane; once the message is gone it is one line again. On a chat and on the New
// session page, in one pane and in four.
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code command is a small stand-in.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(fake, `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  }
})
`)
const pane = (id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id })
const split = (id, direction, children) => ({ kind: 'split', id, direction, sizes: [50, 50], children })
const sessions = ['s_one', 's_a', 's_b', 's_c', 's_d'].map((id) => ({ id, vendor: 'claude', cwd: userData, title: id, createdAt: 1, view: 'chat', chatOnly: true }))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions,
  workbenches: [
    { id: 'wb_one', name: 'One', layout: pane('s_one') },
    { id: 'wb_four', name: 'Four', layout: split('x', 'row', [split('l', 'column', [pane('s_a'), pane('s_b')]), split('r', 'column', [pane('s_c'), pane('s_d')])]) },
  ],
  activeWorkbenchId: 'wb_one',
  settings: { commands: { claude: `node "${fake}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const long = Array.from({ length: 120 }, (_, i) => `Line ${i + 1} of a long request`).join('\n')

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1' },
})
try {
  const page = await app.firstWindow()
  const boxes = page.locator('.pane .composer-box textarea:visible')
  await boxes.first().waitFor()
  // A hidden window sets its own size again when it is first shown.
  await page.waitForTimeout(1500)
  const measure = (box) =>
    box.evaluate((el) => {
      const pane = el.closest('.pane').getBoundingClientRect()
      const r = el.getBoundingClientRect()
      const below = el.closest('.pane').querySelector('.composer-box').getBoundingClientRect()
      return { box: Math.round(r.height), pane: Math.round(pane.height), inside: r.top >= pane.top && below.bottom <= pane.bottom, scrolls: el.scrollHeight > el.clientHeight }
    })
  const grows = async (what, box) => {
    // A workbench is drawn a little smaller as it comes in: measured once it is in place.
    await box.evaluate((el) => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.target?.contains(el)).map((a) => a.finished)))
    const empty = (await measure(box)).box
    await box.fill('One line')
    check(`${what}: a short message leaves it as it was`, (await measure(box)).box === empty)
    await box.fill(long)
    const m = await measure(box)
    const most = Math.max(200, m.pane / 2)
    check(`${what}: a long message grows it to half the pane, or 200px`, Math.abs(m.box - most) <= 2 && m.scrolls, JSON.stringify(m))
    check(`${what}: and it stays inside the pane`, m.inside, JSON.stringify(m))
    return empty
  }
  const one = boxes.first()
  const empty = await grows('one pane', one)
  check('one pane: that is more than it used to be', (await measure(one)).box > 250)
  await captureWindow(app, join(shotsDir, 'composer-height-one.png'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 520))
  await page.waitForFunction(() => innerHeight < 560)
  // It is measured again once the page has seen its new size.
  let small
  const follows = () => Math.abs(small.box - Math.max(200, small.pane / 2)) <= 2 && small.inside
  for (const end = Date.now() + 5000; small = await measure(one), !follows() && Date.now() < end; ) await page.waitForTimeout(50)
  check('in a smaller window it follows', follows(), JSON.stringify(small))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 900))
  await page.waitForFunction(() => innerHeight > 560) // as tall as the screen lets it be
  await one.press('Enter')
  await page.waitForFunction(() => document.querySelector('.pane .composer-box textarea').value === '')
  check('once sent it is one line again', (await measure(one)).box === empty)

  // A menu opened from the pane still opens where its button is.
  const chip = page.locator('.pane .permission-chip:visible').first()
  await chip.click()
  const menu = page.locator('.options-menu:visible').first()
  await menu.waitFor()
  const [at, from] = [await menu.boundingBox(), await chip.boundingBox()]
  check('a menu of the pane opens above its button', at.y + at.height <= from.y + 2 && at.x < from.x + from.width && at.x + at.width > from.x, JSON.stringify({ at, from }))
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const first = page.locator('.new-page .composer-box textarea')
  await first.waitFor()
  await grows('the New session page', first)
  await captureWindow(app, join(shotsDir, 'composer-height-new.png'))

  await page.locator('.sidebar').getByText('Four', { exact: true }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.pane').length >= 4 && [...document.querySelectorAll('.pane .chat')].filter((c) => c.offsetParent).length === 4)
  await grows('one of four panes', page.locator('.chat[data-session-id="s_b"] .composer-box textarea'))
  await captureWindow(app, join(shotsDir, 'composer-height-four.png'))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

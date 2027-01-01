// End-to-end check that windows left alone send each other nothing: with three panes whose shares do not
// add up to exactly 1 (three of four split to the right, the last closed), a second and a third window open,
// and after a change made in one and seen in the others.
//
//   pnpm build && node e2e/windows-come-to-rest.e2e.mjs
//
// Runs hidden like layout.e2e.mjs: every window stays off screen and never takes the focus.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder('windows-come-to-rest-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
const shell = join(userData, 'stand-in-shell.mjs')
writeFileSync(shell, "process.stdout.write('ready\\r\\n')\nprocess.stdin.resume()\n")

const pane = (title) => ({ kind: 'pane', id: `p_${title}`, sessionId: `s_${title}` })
const titles = ['Ann', 'Ben', 'Cid', 'Dan', 'Eve', 'Fay']
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: titles.map((title, i) => ({ id: `s_${title}`, vendor: 'shell', cwd: work, title, createdAt: i + 1 })),
  workbenches: [
    { id: 'wb_four', name: 'Four', layout: { kind: 'split', id: 'n_four', direction: 'row', sizes: [0.5, 0.125, 0.125, 0.25], children: ['Ann', 'Ben', 'Cid', 'Dan'].map(pane) } },
    { id: 'wb_second', name: 'Second', layout: pane('Eve') },
    { id: 'wb_third', name: 'Third', layout: pane('Fay') },
  ],
  activeWorkbenchId: 'wb_four',
  settings: { shell: `"${process.execPath}" "${shell}"` },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await pause(100)) if (await fn().catch(() => false)) return true
  return false
}
const app = await electron.launch({
  executablePath: electronPath, args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
/** How many changes the windows have sent, and when the last one came. */
const sent = () => app.evaluate(() => ({ ...globalThis.changesSent, now: Date.now() }))
/**
 * Waits until no window has sent a change for two seconds from now on, then counts for three more. One or
 * two may still come late (a window tells once which pane is in use); windows that go on send about fifty.
 */
const atRest = async () => {
  const { n: before, now: start } = await sent()
  const quiet = await until(async () => { const s = await sent(); return s.now - Math.max(s.at, start) > 2000 }, 20_000)
  const { n } = await sent()
  await pause(3000)
  const { n: later, last } = await sent()
  return { ok: quiet && later - n <= 2, said: `${quiet ? `${later - n} in the 3 s after it` : `${n - before} in 20 s`}, the last one ${last}` }
}
const tabsIn = (page) => page.locator('.pane .tab .tab-title').allInnerTexts()
const errors = []
const open = async (id) => {
  const shown = app.waitForEvent('window')
  await page.evaluate((id) => window.oyakata.openWindow(id), id)
  const next = await shown
  next.on('pageerror', (e) => errors.push(e.message))
  await next.waitForSelector('.pane .tab', { timeout: 40_000 })
  return next
}
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.pane .tab', { timeout: 40_000 })
  await app.evaluate(({ ipcMain }) => {
    globalThis.changesSent = { n: 0, at: Date.now() }
    ipcMain.prependListener('state:patch', (_event, _n, patch) => { globalThis.changesSent = { n: globalThis.changesSent.n + 1, at: Date.now(), last: JSON.stringify(patch).slice(0, 300) } })
  })
  await page.getByRole('button', { name: 'Close tab Dan', exact: true }).click()
  await until(async () => (await tabsIn(page)).join() === 'Ann,Ben,Cid')
  check('a pane closed is told once', (await until(async () => (await sent()).n > 0)) && (await atRest()).ok)

  const second = await open('wb_second')
  let rest = await atRest()
  check('a second window opened, the two come to rest', rest.ok, rest.said)
  await open('wb_third')
  rest = await atRest()
  check('a third window opened, the three come to rest', rest.ok, rest.said)

  // A change made in one window is in the others, and then it is quiet again.
  const was = (await sent()).n
  await page.locator('.sidebar .session', { hasText: 'Dan' }).first().click()
  check('a session opened in one window is there', await until(async () => (await tabsIn(page)).includes('Dan')))
  await until(async () => (await sent()).n > was)
  rest = await atRest()
  check('after it, the three come to rest', rest.ok, rest.said)
  check('and it is still there', (await tabsIn(page)).includes('Dan'), (await tabsIn(page)).join())
  await second.locator('.workbench-list .workbench', { hasText: 'Second' }).first().waitFor()
  check('nothing on the pages failed', errors.length === 0, errors.join(' / '))
} finally {
  check('the app closes at the end', await closeApp(app, 'windows come to rest end'))
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

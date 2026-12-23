// End-to-end check of a state a newer version saved (a version number this one does not know), as
// someone who goes back to an earlier version finds it: the app starts, says so under the top bar,
// and leaves the file as it is. What it keeps for the sessions in it (what their terminals
// printed, the hashes of their `oyakata` tokens) is not taken for left over and removed. A second
// start with a state this version reads, where that session is gone, shows that the same clean-up
// does remove them, so the first part is not passing because nothing was looked at. Drives a build
// of the app with Playwright.
//
//   pnpm build && pnpm e2e newer-state
//
// Runs hidden like layout.e2e.mjs. No session is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const now = Date.now()

const stateFile = join(userData, 'state.json')
const historyFile = join(userData, 'terminal-history', 's_newer.json')
const tokensFile = join(userData, 'cli-tokens', 's_newer')
const folder = join(userData, 'work')
mkdirSync(folder)
mkdirSync(dirname(historyFile))
mkdirSync(dirname(tokensFile))
writeFileSync(historyFile, JSON.stringify({ text: 'printed before', savedAt: now }))
writeFileSync(tokensFile, JSON.stringify(['a-hash']))
const newer = JSON.stringify({
  version: 3,
  sessions: [{ id: 's_newer', vendor: 'shell', cwd: folder, title: 'Newer', createdAt: now }],
  workbenches: [{ id: 'wb_a', name: 'A', layout: { kind: 'pane', id: 'p_1', sessionId: 's_newer' } }],
  activeWorkbenchId: 'wb_a',
  settings: {},
})
writeFileSync(stateFile, newer)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
  })

let app = await launch()
try {
  const page = await app.firstWindow()
  const bar = page.locator('.saved-files-bar', { hasText: 'was saved by a newer version of Oyakata' })
  check('the app starts and says the state was saved by a newer version', await bar.waitFor({ timeout: 30_000 }).then(() => true, () => false))
  check('the bar names the file', (await bar.innerText().catch(() => '')).includes('state.json'))
  // The clean-ups run at the start, as the session host is found, and with each save of the
  // terminals' output: give them their time.
  await page.waitForTimeout(8_000)
} finally {
  await closeApp(app, 'newer state')
}
check('the state is left as it was', readFileSync(stateFile, 'utf8') === newer, readFileSync(stateFile, 'utf8').slice(0, 120))
check('its copy before it is not written either', !existsSync(`${stateFile}.bak`))
check('what a session of it printed is kept', existsSync(historyFile))
check('the hashes of its tokens are kept', existsSync(tokensFile))

// The control: with a state this version reads, where that session is gone, both are removed.
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  sessions: [{ id: 's_other', vendor: 'shell', cwd: folder, title: 'Other', createdAt: now }],
  workbenches: [{ id: 'wb_a', name: 'A', layout: { kind: 'pane', id: 'p_1', sessionId: 's_other' } }],
  activeWorkbenchId: 'wb_a',
  settings: {},
}))
app = await launch()
try {
  const page = await app.firstWindow()
  await page.locator('.sidebar .session', { hasText: 'Other' }).waitFor({ timeout: 30_000 }).catch(() => {})
  check('the files of a gone session are removed with a state this version reads', await until(() => !existsSync(tokensFile), 30_000), 'token hashes')
} finally {
  await closeApp(app, 'readable state')
}
check('and what it printed goes with it, by the time the app has quit', !existsSync(historyFile))

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

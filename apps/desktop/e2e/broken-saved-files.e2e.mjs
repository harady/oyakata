// End-to-end check that the files the app keeps survive being cut off: the settings and session
// list, the scheduled tasks, the paired phones and the window places are each put in a data
// folder as a crash or a full disk leaves them (cut off, empty, not JSON), and the app is started
// on it. It has to open, work with default values, and keep what was there (put aside as the
// file's name with `.unreadable` added) instead of writing over it. Drives a build of the app
// with Playwright.
//
//   pnpm build && node e2e/broken-saved-files.e2e.mjs
//
// Runs hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const root = tempFolder()
const data = join(root, 'data')
mkdirSync(data)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

// What each file held when the app went down.
const broken = {
  'state.json': '{"sessions":[{"id":"a","title":"kept"',
  'scheduled-tasks.json': '',
  'mobile-devices.json': 'not json at all',
  'window.json': '{"windows":[{"x":10,',
}
for (const [name, text] of Object.entries(broken)) writeFileSync(join(data, name), text)
// The scheduled tasks have a copy saved before them, which is to be used.
writeFileSync(join(data, 'scheduled-tasks.json.bak'), '{"tasks":[]}')

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  const shown = await page.waitForSelector('.sidebar', { timeout: 30000 }).then(() => true, () => false)
  check('the app opens on a data folder whose saved files are cut off', shown)
  const lines = await page.locator('.saved-files-bar span').allInnerTexts()
  check('a line says which file has no earlier copy', lines.some((l) => l.includes('state.json') && l.includes('no earlier copy')), lines.join(' | '))
  check('a line says which file was taken from its copy', lines.some((l) => l.includes('scheduled-tasks.json') && l.includes('copy saved just before')), lines.join(' | '))
  // A full disk is told by the main process (here without filling one): one line, gone with room.
  const tell = (full) => app.evaluate(({ BrowserWindow }, full) => BrowserWindow.getAllWindows()[0].webContents.send('disk:full', full), full)
  const fullLine = page.locator('.saved-files-bar span', { hasText: 'The disk is full' })
  await tell(true)
  check('a full disk is said', await fullLine.waitFor({ timeout: 10000 }).then(() => true, () => false))
  await tell(false)
  check('and no longer once there is room', await fullLine.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false))
  // Make the app write its state again, as it does after any change.
  await page.evaluate(() => window.oyakata.listScheduledTasks?.()).catch(() => {})
  await page.waitForTimeout(500)
} finally {
  // Quitting writes what is left of the state (the file put aside must stay as it was).
  await app.close().catch(() => {})
}

for (const [name, text] of Object.entries(broken)) {
  const kept = join(data, `${name}.unreadable`)
  // The window places are written at the quit; the others only if the app had something to say.
  check(`${name}: what was there is kept`, existsSync(kept) && readFileSync(kept, 'utf8') === text)
  if (existsSync(join(data, name))) {
    let whole = true
    try {
      JSON.parse(readFileSync(join(data, name), 'utf8'))
    } catch {
      whole = false
    }
    check(`${name}: a file written after is whole`, whole)
  }
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

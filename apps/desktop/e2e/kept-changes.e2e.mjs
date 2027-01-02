// End-to-end check that coming back to the Changes list shows it as it was: the files at once, the
// open diff and how far down it had been read; that nothing is staged from the old list before Git
// has been read again; and that what changed meanwhile then shows.
//
//   pnpm build && node e2e/kept-changes.e2e.mjs
//
// Runs hidden like the other checks, with a plain shell as the session.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const repo = join(userData, 'app')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, windowsHide: true })
const names = Array.from({ length: 80 }, (_, i) => `f${String(i).padStart(3, '0')}.txt`)
for (const name of names) writeFileSync(join(repo, name), 'one\n')
git('init', '-q', '-b', 'main')
git('add', '.')
git('commit', '-q', '-m', 'first')
for (const name of names) writeFileSync(join(repo, name), 'one\ntwo\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'First', createdAt: Date.now() - 3_600_000 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').first().click({ position: { x: 60, y: 120 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = (name) => page.getByRole('tab', { name, exact: true }).click()
  await side('Changes')
  const body = page.locator('.right-side-body')
  const rows = body.locator('.changes-file')
  await rows.nth(79).waitFor()
  const until = async (read, ok) => {
    let got
    for (let i = 0; i < 100; i++) {
      got = await read()
      if (ok(got)) break
      await page.waitForTimeout(100)
    }
    return got
  }
  const list = body.locator('.changes-view')
  const top = () => list.evaluate((el) => el.scrollTop)

  // A diff is opened, and the list read further down.
  await rows.filter({ hasText: 'f002.txt' }).locator('.changes-name').click()
  await body.locator('.diff').first().waitFor()
  await list.evaluate((el) => { el.scrollTop = 900 })
  await page.waitForTimeout(500)
  const was = await top()
  check('the list scrolls', was > 500, `${was}`)

  await side('Files')
  await body.locator('.file-row').first().waitFor()
  // Each state the "Stage all" button is drawn in, from the moment the list is asked for again.
  await page.evaluate(() => {
    const seen = (window.stageAll = [])
    const look = () => {
      const button = [...document.querySelectorAll('.right-side-body button')].find((b) => b.textContent === 'Stage all')
      if (button && seen[seen.length - 1] !== button.disabled) seen.push(button.disabled)
    }
    new MutationObserver(look).observe(document.querySelector('.right-side-body'), { subtree: true, childList: true, attributes: true })
  })
  const began = Date.now()
  await side('Changes')
  await rows.nth(79).waitFor()
  console.log(`SEEN ms until the list is back: ${Date.now() - began}`)
  const states = await until(() => page.evaluate(() => window.stageAll), (got) => got.at(-1) === false)
  check('nothing is staged from the old list until Git is read again', states[0] === true && states.at(-1) === false, JSON.stringify(states))
  const diffs = rows.filter({ hasText: 'f002.txt' }).locator('.diff')
  const open = await until(() => diffs.count(), (count) => count === 1)
  check('the open diff is open again', open === 1, `${open}`)
  // The place holds once the diff above it is read too.
  await page.waitForTimeout(500)
  const now = await top()
  check('the list is where it was being read', Math.abs(now - was) < 2, `${was} then ${now}`)

  // A file changed back while the list was out of sight is gone from it once read again.
  await side('Files')
  writeFileSync(join(repo, 'f000.txt'), 'one\n')
  await side('Changes')
  const left = await until(() => rows.count(), (count) => count === 79)
  check('what changed meanwhile shows', left === 79, `${left}`)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

// End-to-end check of opening a file from its diff in the Changes tab: the editor shows the change
// being read, not the top of the file.
//
//   pnpm build && pnpm e2e

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const data = tempFolder('changes-open-line-')
const repo = join(data, 'project')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
const lines = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`)
const file = join(repo, 'long.txt')
writeFileSync(file, lines.join('\n') + '\n')
git('add', '.')
git('commit', '-q', '-m', 'first')
// Changed at 50, 60, …, 250; line 280 taken out.
const now = lines.map((l, i) => ((i + 1) % 10 === 0 && i >= 49 && i < 250 ? `${l} changed` : l))
now.splice(279, 1)
writeFileSync(file, now.join('\n') + '\n')
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, activeWorkbenchId: 'wb',
  sessions: [{ id: 's', vendor: 'shell', cwd: repo, title: 'Project', createdAt: 1, lastActiveAt: Date.now() }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` (${detail})`}`)
}
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  /** The text of the line the editor's cursor is on, once it is `want` or `ms` have passed. */
  const cursorOn = async (want, ms = 10_000) => {
    let found = null
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) {
      found = await page.evaluate(() => {
        const editor = document.querySelector('.pane .file-editor .monaco-editor')
        const caret = editor?.querySelector('.cursors-layer .cursor')?.getBoundingClientRect()
        const box = editor?.getBoundingClientRect()
        if (!caret || caret.top < box.top || caret.bottom > box.bottom) return null
        const line = [...editor.querySelectorAll('.view-line')].find((row) => Math.abs(row.getBoundingClientRect().top - caret.top) <= 2)
        return line ? line.textContent.replace(/\u00a0/g, ' ') : null
      })
      if (found === want) break
    }
    return found
  }
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+Shift+D'))
  const row = page.locator('.right-side .changes-file', { hasText: 'long.txt' })
  await row.locator('.changes-file-row').click()
  const diff = row.locator('.diff')
  await diff.getByText('line 50 changed').waitFor()
  const open = row.getByRole('button', { name: 'Open file' })
  await open.click()
  let on = await cursorOn('line 50 changed')
  check('a diff not scrolled opens the file on its first change', on === 'line 50 changed', on)

  await diff.evaluate((el) => {
    const line = [...el.children].find((c) => c.classList.contains('add') && c.textContent.includes('line 170 changed'))
    el.scrollTop = line.offsetTop - 6
  })
  await open.click()
  on = await cursorOn('line 170 changed')
  check('scrolled on, it opens on the first change in sight, also in a file already open', on === 'line 170 changed', on)
  await captureWindow(app, join(shots, 'changes-open-line.png'))

  await row.getByRole('button', { name: 'Previous change' }).click()
  await open.click()
  on = await cursorOn('line 281')
  check('a change stepped to is the one opened; for a line taken out, the line that is there now', on === 'line 281', on)
} finally {
  await closeApp(app)
}
if (failed) process.exitCode = 1

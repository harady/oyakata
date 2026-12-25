// End-to-end check of a text diff shown with its lines before and after side by side,
// driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e diff-side-by-side
//
// Runs hidden like layout.e2e.mjs. A repository with changes not committed, seen in the Changes panel:
// the toggle shows once the diff is wide enough, and notes, hunks, unchanged lines and stepping
// through the changes work as they do in one column.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(appDir, '../..')
const shotsDir = join(root, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// side.txt: line 3 replaced, line 5 replaced by two lines, and line 50 replaced, far below the others.
// words.ts: words changed within its lines, and one line replaced by another altogether.
// big.txt: all of its 150 lines replaced, for how long the diff takes to draw.
const repo = join(userData, 'app')
mkdirSync(repo, { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
const sideLines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
const bigLines = Array.from({ length: 150 }, (_, i) => `before ${i + 1}`)
writeFileSync(join(repo, 'side.txt'), sideLines.join('\n') + '\n')
writeFileSync(join(repo, 'big.txt'), bigLines.join('\n') + '\n')
const wordLines = ['const limit = 20 // seconds to wait', 'export const total = sum(prices)', 'import { join } from "node:path"']
writeFileSync(join(repo, 'words.ts'), wordLines.join('\n') + '\n')
git('add', 'side.txt', 'words.ts', 'big.txt')
git('commit', '-q', '-m', 'first')
writeFileSync(join(repo, 'words.ts'), ['const limit = 30 // seconds to wait', 'export const total = round(sum(prices))', 'for (const x of all) go(x)'].join('\n') + '\n')
const changed = [...sideLines]
changed[2] = 'changed 3'
changed.splice(4, 1, 'changed 5a', 'changed 5b')
changed[50] = 'changed 50'
writeFileSync(join(repo, 'side.txt'), changed.join('\n') + '\n')
writeFileSync(join(repo, 'big.txt'), bigLines.map((_, i) => `after ${i + 1}`).join('\n') + '\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell · app', createdAt: 0, lastActiveAt: RECENT }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_shell' } }],
    activeWorkbenchId: 'wb_main',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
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
const setSize = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h])

try {
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'Changes' }).click()
  const row = side.locator('.changes-file', { hasText: 'side.txt' })
  await row.waitFor({ timeout: 15000 })
  await row.locator('.changes-file-row').click()
  const diff = row.locator('pre.diff')
  await diff.waitFor({ timeout: 10000 })
  const toggle = row.getByRole('button', { name: 'Before and after side by side' })

  // At the panel's first width the diff is too narrow for two columns, and offers none.
  check('a narrow diff stays in one column and offers no side by side', (await toggle.count()) === 0 && !(await diff.getAttribute('class')).includes('side-by-side'))

  // Widened, it offers them.
  await setSize(2400, 1000)
  await until(page, () => page.evaluate(() => innerWidth > 1500))
  const edge = await page.locator('.right-side-resizer').boundingBox()
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(10, edge.y + edge.height / 2, { steps: 8 })
  await page.mouse.up()
  check('a diff 600 pixels wide or more offers its lines side by side', await until(page, async () => (await toggle.count()) === 1), String(await diff.evaluate((p) => p.parentElement.clientWidth)))
  check('not turned on by itself', (await toggle.getAttribute('aria-pressed')) === 'false')
  const unifiedNotes = await row.getByRole('button', { name: /^Add a note on line / }).count()
  await toggle.click()
  check('turned on, the lines show side by side', await until(page, async () => (await diff.getAttribute('class')).includes('side-by-side') && (await diff.locator('.diff-pair').count()) > 0))
  check('and the choice is kept with the other diff choices', await page.evaluate(() => JSON.parse(localStorage.getItem('oyakata.diffView') ?? '{}').split === true))

  // The line removed on the left, the one put in its place on the right, on one row.
  const pair = diff.locator('.diff-pair', { hasText: 'changed 3' })
  check('a replaced line has its old text on the left and the new one on the right',
    (await pair.locator('.diff-line').nth(0).innerText()).includes('line 3') && (await pair.locator('.diff-line.del').count()) === 1 &&
    (await pair.locator('.diff-line').nth(1).innerText()).includes('changed 3') && (await pair.locator('.diff-line.add').count()) === 1)
  const extra = diff.locator('.diff-pair', { hasText: 'changed 5b' })
  check('an added line with nothing removed beside it leaves the left empty', (await extra.locator('.diff-line.none').count()) === 1 && (await extra.locator('.diff-line.add').count()) === 1)
  // The row of line 4: each side a kept line ending in that text.
  const keptRow = (text) => diff.evaluate((p, text) => [...p.querySelectorAll('.diff-pair')].some((row) => {
    const cells = [...row.querySelectorAll(':scope > .diff-line')]
    return cells.length === 2 && cells.every((c) => c.classList.contains('ctx') && c.textContent.trimEnd().endsWith(text))
  }), text)
  check('a kept line shows on both sides', await keptRow('line 4'))

  // Notes: each line of the file as changed takes one, once, from the right.
  check('the same lines take a note as in one column, each once', (await row.getByRole('button', { name: /^Add a note on line / }).count()) === unifiedNotes, `${unifiedNotes}`)
  check('and none from the left side', (await diff.locator('.diff-pair > .diff-line:first-child .diff-note-add').count()) === 0)
  await pair.hover()
  await row.getByRole('button', { name: 'Add a note on line 3' }).click()
  const box = row.getByRole('textbox', { name: 'Note' })
  await box.fill('Say why this changed')
  await box.press(command('Control+Enter'))
  check('a note written shows under its row, across both sides', await until(page, async () =>
    (await pair.locator('.diff-pair-notes .diff-note-body').innerText().catch(() => '')) === 'Say why this changed'))
  const noteWidth = await pair.evaluate((p) => [p.querySelector('.diff-pair-notes').getBoundingClientRect().width, p.getBoundingClientRect().width])
  check('the note takes the row’s whole width', noteWidth[0] > noteWidth[1] * 0.9, JSON.stringify(noteWidth))
  await shot('diff-side-by-side-1-notes.png')

  // What is being written stays when the lines change layout, both ways: a new note, and a note being edited.
  const box1 = row.getByRole('textbox', { name: 'Note' })
  await diff.locator('.diff-pair').first().hover()
  await row.getByRole('button', { name: 'Add a note on line 1' }).click()
  await box1.fill('Half written')
  await toggle.click()
  check('a note being written stays as the lines go to one column', await until(page, async () =>
    !(await diff.getAttribute('class')).includes('side-by-side') && (await box1.inputValue().catch(() => '')) === 'Half written'))
  await toggle.click()
  check('and as they go back side by side', await until(page, async () =>
    (await diff.getAttribute('class')).includes('side-by-side') && (await box1.inputValue().catch(() => '')) === 'Half written'))
  await box1.press('Escape')
  check('Esc then leaves it unwritten', await until(page, async () => (await box1.count()) === 0))
  await pair.locator('.diff-pair-notes').getByRole('button', { name: 'Edit' }).click()
  await box1.fill('Say why this changed, and how')
  await toggle.click()
  check('a note being edited stays open with its new text in one column', await until(page, async () =>
    !(await diff.getAttribute('class')).includes('side-by-side') && (await box1.inputValue().catch(() => '')) === 'Say why this changed, and how'))
  await toggle.click()
  check('and side by side again', await until(page, async () =>
    (await diff.getAttribute('class')).includes('side-by-side') && (await box1.inputValue().catch(() => '')) === 'Say why this changed, and how'))
  await box1.press('Escape')
  check('Esc keeps the note as it was', await until(page, async () =>
    (await box1.count()) === 0 && (await pair.locator('.diff-pair-notes .diff-note-body').innerText().catch(() => '')) === 'Say why this changed'))

  // Stepping through the changes.
  await diff.focus()
  await diff.press('F7')
  const at = () => row.locator('.diff-count').innerText()
  check('F7 steps to the first change, marked on its row', await until(page, async () => (await at()) === '1 of 3' &&
    (await diff.locator('.diff-pair.current').first().innerText()).includes('changed 3')))
  await diff.press('F7')
  await diff.press('F7')
  check('and on to the last, far below', await until(page, async () => (await at()) === '3 of 3' &&
    (await diff.locator('.diff-pair.current').innerText()).includes('changed 50')))
  check('the row stepped to is scrolled into the diff', await diff.evaluate((p) => {
    const r = p.querySelector('.diff-pair.current').getBoundingClientRect()
    const box = p.getBoundingClientRect()
    return r.bottom > box.top && r.top < box.bottom
  }))

  // Unchanged lines between two parts of the change.
  const reveal = row.getByRole('button', { name: /^Show unchanged lines \(\d+ hidden\)$/ }).first()
  await reveal.click()
  check('unchanged lines revealed show on both sides', await until(page, () => keptRow('line 20')))

  // Hunks: staged from the side by side as from one column.
  await side.getByRole('combobox', { name: 'Show uncommitted changes' }).selectOption('unstaged')
  const unstagedRow = side.locator('.changes-file', { hasText: 'side.txt' })
  await unstagedRow.locator('.changes-file-row').click()
  const stage = unstagedRow.getByRole('button', { name: /^Stage hunk from line / })
  await stage.first().waitFor({ timeout: 10000 })
  check('a hunk can be staged side by side, its button once on its row',
    (await unstagedRow.locator('pre.diff.side-by-side').count()) === 1 && (await stage.count()) === 2)
  await stage.first().click()
  check('staging the first hunk leaves the last out of the index', await until(page, async () => {
    const cached = git('diff', '--cached', '--', 'side.txt')
    return cached.includes('+changed 3') && !cached.includes('changed 50')
  }), git('diff', '--cached', '--stat'))
  await side.getByRole('combobox', { name: 'Show uncommitted changes' }).selectOption('all')

  // How long a long change takes to draw, side by side and in one column.
  const big = side.locator('.changes-file', { hasText: 'big.txt' })
  await big.locator('.changes-file-row').click()
  const bigDiff = big.locator('pre.diff')
  await bigDiff.waitFor({ timeout: 10000 })
  const bigToggle = big.getByRole('button', { name: 'Before and after side by side' })
  const time = () => bigToggle.evaluate(async (button) => {
    const start = performance.now()
    button.click()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return performance.now() - start
  })
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const toOne = []
  const toTwo = []
  for (let n = 0; n < 5; n++) {
    toOne.push(await time())
    toTwo.push(await time())
  }
  const lines = await bigDiff.locator('.diff-pair').count()
  console.log(`INFO ${await bigDiff.evaluate((p) => p.querySelectorAll('.diff-line.add, .diff-line.del').length)} changed lines in ${lines} rows; drawn in one column in ${median(toOne).toFixed(0)} ms, side by side in ${median(toTwo).toFixed(0)} ms`)
  check('a long change shows side by side', lines > 0 && (await bigDiff.getAttribute('class')).includes('side-by-side'))
  await big.locator('.changes-file-row').click()
  // The list read again for the scope picked shows the file closed.
  if (!(await diff.count())) await row.locator('.changes-file-row').click()
  await diff.waitFor({ timeout: 10000 })

  // The window made narrow again: the panel narrows with it and the diff goes back to one column.
  await setSize(1100, 900)
  check('a window made narrow puts the diff back in one column, without the toggle', await until(page, async () =>
    (await toggle.count()) === 0 && !(await diff.getAttribute('class')).includes('side-by-side')))
  check('with nothing past the window’s edge', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await setSize(2400, 1000)
  check('made wide again, it is side by side as it was left', await until(page, async () =>
    (await toggle.getAttribute('aria-pressed').catch(() => null)) === 'true' && (await diff.getAttribute('class')).includes('side-by-side')))
  await toggle.click()
  check('turned off, one column again', await until(page, async () => !(await diff.getAttribute('class')).includes('side-by-side') && (await diff.locator('.diff-pair').count()) === 0))
  check('with the note still under its line', (await diff.locator('.diff-line', { hasText: 'changed 3' }).locator('.diff-note-body').innerText()) === 'Say why this changed')

  // The words that changed within a line, told apart from the rest of it.
  const wordsRow = side.locator('.changes-file', { hasText: 'words.ts' })
  await wordsRow.locator('.changes-file-row').click()
  const wordsDiff = wordsRow.locator('pre.diff')
  await wordsDiff.waitFor({ timeout: 10000 })
  const marks = () => wordsDiff.evaluate((p) => [...p.querySelectorAll('.diff-line.add, .diff-line.del')].map((l) => [...l.querySelectorAll('.diff-word')].map((w) => w.textContent)))
  const expected = JSON.stringify([['20'], [], [], ['30'], ['round(', ')'], []])
  check('the words that changed are marked, but none in a line replaced by another', JSON.stringify(await marks()) === expected, JSON.stringify(await marks()))
  check('a mark stands out from its line', await wordsDiff.locator('.diff-word').first().evaluate((w) => getComputedStyle(w).backgroundColor !== getComputedStyle(w.parentElement).backgroundColor))
  check('the text of a changed line is as dark as other text, as in every diff', await wordsDiff.locator('.diff-line.del').first().evaluate((l) => getComputedStyle(l).color === getComputedStyle(l.closest('pre')).color))
  await shot('diff-changed-words.png')
  await wordsRow.getByRole('button', { name: 'Before and after side by side' }).click()
  check('side by side, the same words are', await until(page, async () => (await wordsDiff.getAttribute('class')).includes('side-by-side') && (await wordsDiff.locator('.diff-word').allTextContents()).join('|') === '20|30|round(|)'))
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

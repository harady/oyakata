// End-to-end check of notes on the lines of a folder's changes, sent together to an agent,
// driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e diff-notes
//
// Runs hidden like layout.e2e.mjs. A repository with a change not committed; the agents are a
// stand-in that draws a prompt and writes down what is pasted into it.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { advancePageTime } from './testClock.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(appDir, '../..')
const shotsDir = join(root, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository: src/loader.ts with two added lines, and a longer file with a change in its middle.
const repo = join(userData, 'app')
mkdirSync(join(repo, 'src'), { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'src', 'loader.ts'), 'export function load() {\n  return read()\n}\n')
const longPath = join(repo, 'src', 'long-context.txt')
const longLines = Array.from({ length: 90 }, (_, i) => `Original line ${i + 1}`)
writeFileSync(longPath, longLines.join('\n') + '\n')
git('add', 'src/loader.ts', 'src/long-context.txt')
git('commit', '-q', '-m', 'first')
writeFileSync(join(repo, 'src', 'loader.ts'), 'export function load() {\n  const limit = 10\n  return read()\n}\nlog(limit)\n')
longLines[49] = 'Changed line 50'
writeFileSync(longPath, longLines.join('\n') + '\n')

// The stand-in: draws a prompt, then writes what is pasted into it (paste markers taken off) to a file named after its agent.
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const who = process.argv[2]
const out = join(process.env.OYAKATA_E2E_OUT, who + '.txt')
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n> ')
let buf = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0 && /\\r/.test(buf.slice(end))) {
    appendFileSync(out, buf.slice(0, end).replace('\\x1b[200~', ''))
    buf = ''
    process.stdout.write('\\r\\ngot it\\r\\n> ')
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Fix the loader', createdAt: 2, lastActiveAt: RECENT + 2 },
      { id: 's_codex', vendor: 'codex', cwd: repo, title: 'Second opinion', createdAt: 1, lastActiveAt: RECENT + 1 },
      { id: 's_shell', vendor: 'shell', cwd: repo, title: 'Shell · app', createdAt: 0 },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}' claude`, codex: `node '${fake}' codex` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), CODEX_HOME: join(userData, 'codex-home'), OYAKATA_E2E_OUT: userData },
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

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('claude stand-in ready'), null, { timeout: 30_000 })
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'Changes' }).click()
  const contextRow = side.locator('.changes-file', { hasText: 'long-context.txt' })
  await contextRow.locator('.changes-file-row').click()
  const changedLine = contextRow.locator('.diff-line.add', { hasText: 'Changed line 50' })
  await changedLine.hover()
  await changedLine.getByRole('button', { name: 'Add a note on line 50' }).click()
  const contextDraft = changedLine.getByRole('textbox', { name: 'Note' })
  await contextDraft.fill('Keep this draft when lines above it are revealed')
  await contextDraft.evaluate((input) => { input.dataset.beforeReveal = 'true' })
  await contextRow.getByRole('button', { name: 'Show unchanged lines (46 hidden)' }).click()
  await contextRow.locator('.diff-line.ctx', { hasText: 'Original line 20' }).waitFor()
  check('revealing earlier unchanged lines keeps the same note editor and its draft', await contextDraft.evaluate((input) =>
    input.dataset.beforeReveal === 'true' && input.value === 'Keep this draft when lines above it are revealed'))
  await contextDraft.press('Escape')
  await contextRow.locator('.changes-file-row').click()
  const row = side.locator('.changes-file', { hasText: 'loader.ts' })
  await row.waitFor({ timeout: 15000 })
  await row.locator('.changes-file-row').click()
  const diff = row.locator('pre.diff')
  await diff.waitFor({ timeout: 10000 })

  // A note on a line: its + in the margin, written in place, kept with Ctrl+Enter.
  const add = (n) => diff.getByRole('button', { name: `Add a note on line ${n}` })
  check('each line of the file as changed takes a note; a removed one does not', (await add(2).count()) === 1 && (await add(5).count()) === 1 && (await diff.locator('.diff-line.del .diff-note-add').count()) === 0)
  await diff.locator('.diff-line', { hasText: 'const limit = 10' }).hover()
  await add(2).click()
  const box = row.getByRole('textbox', { name: 'Note' })
  await box.fill('Use a named constant')
  await box.evaluate((input) => { input.dataset.beforeRefresh = 'true' })
  writeFileSync(join(repo, 'unrelated.txt'), 'Another file changed\n')
  const refreshed = await until(page, async () => {
    // Simulate returning to the window without moving the real focus. A look is made at most every 5 s and
    // one still under way is followed by another, so each try ages the last look: a slow machine is given
    // as many looks as the time allows, not one every 5 s.
    await advancePageTime(page, 5_500)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    return side.getByText('unrelated.txt', { exact: true }).isVisible()
  }, 30_000)
  check('the changes list picks up the unrelated file', refreshed)
  const editorAfterRefresh = await box.evaluate((input) => ({
    same: input.dataset.beforeRefresh === 'true',
    focused: document.activeElement === input,
    text: input.value,
  }))
  check('refreshing the changes list keeps the unsaved note and its focus',
    editorAfterRefresh.same && editorAfterRefresh.focused && editorAfterRefresh.text === 'Use a named constant', JSON.stringify(editorAfterRefresh))
  // The window let go (folded to its icon, or made anew) as the person types: words are written once typing
  // rests, which is held back here, and a page let go is told of nothing. It is asked what it keeps first.
  const keptNote = () => page.evaluate(() => localStorage.getItem('oyakata.noteDrafts') ?? '')
  await page.evaluate(() => {
    const later = globalThis.testLater = window.setTimeout
    window.setTimeout = (run, ms, ...rest) => (ms === 300 ? 0 : later(run, ms, ...rest))
  })
  await box.fill('Use a named constant, please')
  const typedOnly = !(await keptNote()).includes(', please')
  await app.evaluate(({ BrowserWindow, ipcMain }) => new Promise((done) => {
    ipcMain.once('app:folded', done)
    BrowserWindow.getAllWindows()[0].webContents.send('app:fold')
  }).then(() => {}))
  check('a note half typed is written before the page is let go', typedOnly && (await keptNote()).includes(', please'), await keptNote())
  await page.evaluate(() => { window.setTimeout = globalThis.testLater })
  await box.fill('Use a named constant')
  await box.press(command('Control+Enter'))
  check('the note shows under its line', await until(page, async () => (await diff.locator('.diff-line', { hasText: 'const limit = 10' }).locator('.diff-note-body').innerText().catch(() => '')) === 'Use a named constant'))
  // Esc leaves a note unwritten, and reaches nothing else.
  await add(5).click()
  await box.fill('never kept')
  await box.press('Escape')
  check('Esc leaves a note unwritten', (await row.getByRole('textbox', { name: 'Note' }).count()) === 0 && (await row.locator('.diff-note-body').count()) === 1)
  // Ctrl+Shift+A with the diff in focus: a box on the first change, left again with Esc.
  await diff.focus()
  await diff.press(command('Control+Shift+A'))
  check('Ctrl+Shift+A opens a note on the first change', await until(page, async () => (await row.getByRole('textbox', { name: 'Note' }).count()) === 1))
  await row.getByRole('textbox', { name: 'Note' }).press('Escape')
  check('and Esc leaves it', (await row.getByRole('textbox', { name: 'Note' }).count()) === 0)
  await add(5).click()
  await row.getByRole('textbox', { name: 'Note' }).fill('Say "done"\nthen stop')
  await row.getByRole('button', { name: 'Add note' }).click()
  const bar = side.locator('.notes-bar')
  check('the bar above the changes counts the notes to send', await until(page, async () => (await bar.locator('.notes-count').innerText()) === '2 notes to send'))
  check('the keys go back to the + of the line the note was added on', await until(page, () => add(5).evaluate((button) => button === document.activeElement)))
  check('the file’s row says it has notes', (await row.locator('.changes-tag.notes').innerText()) === '2 notes')
  // Two agents work here: Ctrl+Enter on the changes picks none for the person (the menu asks).
  await diff.focus()
  await diff.press(command('Control+Enter'))
  await new Promise((r) => setTimeout(r, 700))
  check('Ctrl+Enter sends nothing while more than one agent works in the folder', (await bar.locator('.notes-count').innerText()) === '2 notes to send')
  // Edited: what it says changes.
  const first = diff.locator('.diff-line', { hasText: 'const limit = 10' }).locator('.diff-note')
  await first.getByRole('button', { name: 'Edit' }).click()
  await row.getByRole('textbox', { name: 'Note' }).fill('Use a named constant for the limit')
  await row.getByRole('button', { name: 'Save' }).click()
  check('a note can be edited', await until(page, async () => (await first.locator('.diff-note-body').innerText().catch(() => '')) === 'Use a named constant for the limit'))
  const notes = () => saved().diffNotes ?? []
  check('the notes are kept with the app’s state, by file and line', await until(page, async () => notes().length === 2 && notes().every((n) => n.file === 'src/loader.ts') && notes().map((n) => n.line).sort().join(',') === '2,5'), JSON.stringify(notes()))
  await shot('diff-notes-1-written.png')

  // Sent together, to a session working in the folder.
  await bar.getByRole('button', { name: 'Send notes' }).click()
  const menu = page.getByRole('menu', { name: 'Send notes to' })
  const targets = (await menu.locator('.menu-item .mi-label').allInnerTexts()).map((s) => s.trim())
  check('the menu lists the agents working in the folder, the one shown first, no plain shell', targets.slice(0, 2).join(',') === 'Fix the loader,Second opinion' && !targets.includes('Shell · app'), targets.join(','))
  await shot('diff-notes-2-menu.png')
  await menu.locator('.menu-item', { hasText: 'Second opinion' }).click()
  const out = join(userData, 'codex.txt')
  check('they go as one message to the session picked (taken up first, not shown)', await until(page, async () => existsSync(out), 30000))
  const got = existsSync(out) ? readFileSync(out, 'utf8').replace(/\r/g, '\n') : ''
  const want = 'File: src/loader.ts\nLine: 2\nUser comment: "Use a named constant for the limit"\n\nFile: src/loader.ts\nLine: 5\nUser comment: "Say \\"done\\"\\nthen stop"'
  check('each with its file and line, its quotes and line breaks escaped', got === want, JSON.stringify(got))
  check('the bar says where they went', await until(page, async () => (await bar.locator('.notes-count').innerText()) === 'Sent to Second opinion'))
  check('and the keys stay on its button', await bar.getByRole('button', { name: 'Send again' }).evaluate((button) => button === document.activeElement))
  check('and the notes are marked sent', await until(page, async () => notes().every((n) => typeof n.sentAt === 'number')) && (await row.locator('.diff-note.sent').count()) === 2)
  check('then the bar says all are sent', await until(page, async () => (await bar.locator('.notes-count').innerText()) === 'All notes sent', 8000))
  // Copied: the same message.
  await bar.getByRole('button', { name: 'Send again' }).click()
  await menu.locator('.menu-item', { hasText: 'Copy notes' }).click()
  // Copying in a test run stays inside the app (the computer's clipboard is never touched).
  const copied = await app.evaluate(() => globalThis.oyakataTestClipboard ?? '')
  check('Copy notes copies that message', copied === want, JSON.stringify(copied))
  // Sent again, to the session shown (running already): at once.
  await bar.getByRole('button', { name: 'Send again' }).click()
  await menu.locator('.menu-item', { hasText: 'Fix the loader' }).click()
  const toClaude = join(userData, 'claude.txt')
  check('sent again, to the agent shown, which takes it at once', await until(page, async () => existsSync(toClaude) && readFileSync(toClaude, 'utf8').replace(/\r/g, '\n') === want, 15000))

  // Kept when the page is loaded again (as when a window let go of comes back), one left unfinished too.
  await diff.locator('.diff-line', { hasText: 'const limit = 10' }).hover()
  await add(2).click()
  await row.getByRole('textbox', { name: 'Note' }).fill('Not finished yet')
  await page.reload()
  await page.waitForSelector('.right-side')
  const again = page.locator('.right-side .changes-file', { hasText: 'loader.ts' })
  await again.waitFor({ timeout: 15000 })
  await again.locator('.changes-file-row').click()
  check('the notes are there again after the page is loaded again', await until(page, async () => (await again.locator('.diff-note:not(.editing)').count()) === 2))
  const unfinished = again.getByRole('textbox', { name: 'Note' })
  check('so is the one left unfinished, under its line', await until(page, async () => (await unfinished.inputValue()) === 'Not finished yet') && (await again.locator('.diff-line', { hasText: 'const limit = 10' }).getByRole('textbox', { name: 'Note' }).count()) === 1)
  check('which does not take the keyboard', !(await unfinished.evaluate((el) => el === document.activeElement)))
  await unfinished.press('Escape')

  // Taken away, all of them.
  await page.locator('.notes-bar').getByRole('button', { name: 'Send again' }).click()
  await page.getByRole('menu', { name: 'Send notes to' }).locator('.menu-item', { hasText: 'Delete all notes' }).click()
  check('Delete all notes takes them away', await until(page, async () => !saved().diffNotes && (await page.locator('.notes-bar').count()) === 0))
} finally {
  await app.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

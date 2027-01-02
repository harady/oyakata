// End-to-end check of the Changes tab left open while the files change: it follows what is written,
// staged and committed outside the app without the window or an agent doing anything, and what the
// person reads, looks for or writes there stays where it is.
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
const data = tempFolder('changes-follow-')
const repo = join(data, 'project')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
git('init', '-q', '-b', 'main')
/** 200 lines, those of `changed` said anew, with `first` put at the top. */
const long = (changed, ...first) => [...first, ...Array.from({ length: 200 }, (_, i) => `line ${i}${changed.includes(i) ? ' changed' : ''}`)].join('\n') + '\n'
const all = Array.from({ length: 60 }, (_, i) => i + 40)
const put = (name, text) => writeFileSync(join(repo, name), text)
put('a-short.txt', 'one\ntwo\n')
put('b-long.txt', long([]))
put('c-other.txt', 'other\n')
git('add', '.')
git('commit', '-q', '-m', 'first')
put('a-short.txt', 'one\ntwo, changed\n')
put('b-long.txt', long(all))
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
  const until = async (fn, timeout = 20_000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if (await fn()) return true
    return false
  }
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane-head').click({ position: { x: 5, y: 5 } })
  // The shell has no branch chip of its own. Fail just the Changes panel's first branch read.
  await app.evaluate(({ ipcMain }) => {
    const read = ipcMain._invokeHandlers.get('folder:head')
    ipcMain._invokeHandlers.set('folder:head', () => {
      ipcMain._invokeHandlers.set('folder:head', read)
      globalThis.missedHead = true
      return null
    })
  })
  await page.keyboard.press(command('Control+Shift+D'))
  const side = page.locator('.right-side')
  const row = (name) => side.locator('.changes-file', { hasText: name })
  const names = async () => (await side.locator('.changes-name').allTextContents()).join(',')
  await row('a-short.txt').waitFor()
  check('the list starts with the two files changed', await names() === 'a-short.txt,b-long.txt', await names())

  if (await row('a-short.txt').locator('.changes-file-row').getAttribute('aria-expanded') !== 'true') await row('a-short.txt').locator('.changes-file-row').click()
  const short = row('a-short.txt').locator('.diff')
  await short.getByText('two, changed').waitFor()
  put('a-short.txt', 'one\ntwo, changed again\n')
  check('a diff left open follows the file, its counts the same', await until(async () => (await short.textContent()).includes('two, changed again')))
  check('the branch read failed once', await app.evaluate(() => globalThis.missedHead === true))
  const branch = side.locator('.changes-branch-name', { hasText: 'main' })
  const recovered = await until(() => branch.isVisible(), 5000)
  check('the branch switch returns after reading the changes again without refocusing', recovered)
  if (recovered) {
    await branch.click()
    const menu = page.getByRole('menu', { name: 'Switch branch' })
    check('the recovered button offers the current branch', await until(async () => (await menu.getByRole('menuitemradio', { name: 'main' }).count()) > 0))
    await page.keyboard.press('Escape')
  }
  // Read many times over, as when hunks are staged one after another: the next change is not held up for it.
  await page.evaluate(async () => {
    for (let i = 0; i < 60; i++) {
      window.dispatchEvent(new Event('focus'))
      await new Promise((r) => setTimeout(r, 100))
    }
  })
  put('new.txt', 'new\n')
  check('a new file is listed', await until(async () => await names() === 'a-short.txt,b-long.txt,new.txt'), await names())

  // The person reads in the middle of a long diff.
  await row('b-long.txt').locator('.changes-file-row').click()
  const diff = row('b-long.txt').locator('.diff')
  await diff.getByText('line 40 changed').waitFor()
  await diff.evaluate((el) => { el.dataset.kept = 'yes' })
  const target = diff.locator('.diff-line.add', { hasText: 'line 70 changed' })
  await diff.evaluate((el) => {
    const line = [...el.children].find((c) => c.classList.contains('add') && c.textContent.includes('line 70 changed'))
    el.scrollTop = line.offsetTop - 40
  })
  const topOf = async () => Math.round((await target.boundingBox()).y)
  await page.waitForTimeout(300)
  const before = await topOf()
  put('b-long.txt', long(all, 'at the very top', 'and one more'))
  check('lines added above come into it', await until(async () => (await diff.textContent()).includes('at the very top')))
  check('and the line being read stays where it is', Math.abs(await topOf() - before) <= 1, `${before} → ${await topOf()}`)
  // The panel scrolled too, the file above out of sight (a long diff below leaves room for that).
  put('c-other.txt', long(all))
  await row('c-other.txt').locator('.changes-file-row').click()
  await row('c-other.txt').getByText('line 40 changed').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 600))
  await until(async () => await page.evaluate(() => innerHeight) < 620)
  const panel = side.locator('.changes-view')
  await row('b-long.txt').evaluate((el) => { el.closest('.changes-view').scrollTop += el.getBoundingClientRect().top - el.closest('.changes-view').getBoundingClientRect().top })
  await page.waitForTimeout(300)
  const lower = await topOf()
  check('the file above is scrolled out of sight', await row('a-short.txt').evaluate((el) => el.getBoundingClientRect().bottom <= el.closest('.changes-view').getBoundingClientRect().top + 1))
  put('a-short.txt', Array.from({ length: 9 }, (_, i) => `word ${i}`).join('\n') + '\n')
  check('a file above it grows', await until(async () => (await short.textContent()).includes('word 8')))
  await page.waitForTimeout(200)
  check('and it stays there still, in the same diff', Math.abs(await topOf() - lower) <= 1 && await diff.getAttribute('data-kept') === 'yes',
    `${lower} → ${await topOf()}, the panel at ${await panel.evaluate((el) => el.scrollTop)}`)

  // A match found, then left for another line: the files changing do not bring it back.
  await diff.click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(command('Control+f'))
  const find = side.getByRole('search')
  await find.getByRole('textbox').fill('line 95 changed')
  await diff.locator('mark').waitFor()
  await diff.evaluate((el) => { el.scrollTop = 0 })
  put('b-long.txt', long(all, 'another top'))
  await until(async () => (await diff.textContent()).includes('another top'))
  check('a match found stays marked, and is not scrolled back to', await diff.locator('mark').count() === 1 && await diff.evaluate((el) => el.scrollTop) === 0,
    `${await find.locator('.ts-count').textContent()}, ${await diff.evaluate((el) => el.scrollTop)}`)
  await find.getByRole('button', { name: 'Close' }).click()

  // A note being written keeps its line and its words; the diff is read again once it is done.
  const line = diff.locator('.diff-line.add', { hasText: 'line 41 changed' })
  await line.hover()
  await line.getByRole('button').click()
  const note = diff.getByRole('textbox', { name: 'Note' })
  await note.fill('Why this one?')
  put('b-long.txt', long(all, 'yet another top'))
  put('new.txt', 'new\nand newer\n')
  check('the list goes on while a note is written', await until(async () => (await row('new.txt').locator('.changes-nums').textContent()).includes('+2')))
  await page.waitForTimeout(1500)
  check('the note stays under its line, with the keyboard in it', await note.inputValue() === 'Why this one?' && await note.evaluate((el) => el === document.activeElement) &&
    await line.locator('xpath=following-sibling::*[1]').locator('textarea').count() + await line.locator('textarea').count() > 0)
  await captureWindow(app, join(shots, 'changes-follow.png'))
  await page.keyboard.press('Escape')
  check('and the diff follows once it is closed', await until(async () => (await diff.textContent()).includes('yet another top')))

  // Out of sight nothing is read; back in sight, what changed is.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
  })
  put('while-away.txt', 'away\n')
  await page.waitForTimeout(4000)
  check('out of sight, the files are not looked at', !(await names()).includes('while-away.txt'))
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  check('back in sight, they are', await until(async () => (await names()).includes('while-away.txt')))

  // While the panel is read again and again, a hunk can be pressed at any moment.
  if (await row('a-short.txt').locator('.changes-file-row').getAttribute('aria-expanded') !== 'true') await row('a-short.txt').locator('.changes-file-row').click()
  const stage = row('a-short.txt').getByRole('button', { name: 'Stage hunk from line 1' })
  await stage.waitFor()
  await until(() => stage.isEnabled())
  await stage.evaluate((button) => {
    const seen = globalThis.heldUp = { disabled: 0, gone: 0 }
    const look = () => { if (!button.isConnected) seen.gone++; else if (button.disabled) seen.disabled++ }
    globalThis.heldUpWatch = new MutationObserver(look)
    globalThis.heldUpWatch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] })
  })
  for (const n of [1, 2, 3]) {
    put('busy.txt', 'line\n'.repeat(n))
    await until(async () => await row('busy.txt').count() > 0 && (await row('busy.txt').locator('.changes-nums').textContent()).includes('+' + n))
  }
  const heldUp = await page.evaluate(() => { globalThis.heldUpWatch.disconnect(); return globalThis.heldUp })
  check('the button of a hunk stays, and stays enabled, as the panel is read again', heldUp.disabled === 0 && heldUp.gone === 0, JSON.stringify(heldUp))
  await stage.dblclick()
  check('pressed twice in a row, the hunk is staged and nothing is said', await until(() => git('diff', '--cached', '--name-only').trim() === 'a-short.txt') &&
    await until(async () => await side.getByRole('region', { name: 'Unstaged changes', exact: true }).locator('.changes-file', { hasText: 'a-short.txt' }).count() === 0) &&
    // The two lists are read on their own, and either may come first.
    await until(async () => await side.getByRole('region', { name: 'Staged changes', exact: true }).locator('.changes-file', { hasText: 'a-short.txt' }).count() === 1) && await side.locator('[role="alert"]').count() === 0)

  git('add', '.')
  git('commit', '-q', '-m', 'second')
  check('a commit made in a terminal empties the list', await until(async () => !(await names()).includes('b-long.txt')), await names())

  // A commit can come while the whole list is read: such a read is marked, and read once more at once.
  await page.waitForTimeout(2000)
  await app.evaluate(({ ipcMain }) => {
    const read = ipcMain._invokeHandlers.get('changes:list')
    globalThis.wholeReads = 0
    ipcMain._invokeHandlers.set('changes:list', async (e, folder, scope, ...rest) => {
      const answer = await read(e, folder, scope, ...rest)
      if (scope !== 'all') return answer
      globalThis.wholeReads++
      return { ...answer, moved: true }
    })
  })
  put('c-other.txt', 'other, changed\n')
  await row('c-other.txt').waitFor()
  await page.waitForTimeout(4000)
  const wholeReads = await app.evaluate(() => globalThis.wholeReads)
  check('a list marked as moved under its read is read once more, and only once', wholeReads === 2, wholeReads)
} finally {
  await closeApp(app)
}
if (failed) process.exitCode = 1

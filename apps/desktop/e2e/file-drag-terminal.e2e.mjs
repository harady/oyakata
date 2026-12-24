// End-to-end check that a file dragged from the file tree onto a terminal writes its path there
// (in quotes when it has spaces), without pressing Enter, and that the drag is handed to the system as the
// file itself, for other programs. A test run hands over nothing: what would be is kept in the app.
//
//   pnpm build && node e2e/file-drag-terminal.e2e.mjs
//
// Runs hidden like the other checks. The session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
writeFileSync(join(work, 'plainfile.txt'), 'x\n')
writeFileSync(join(work, 'spaced name.txt'), 'x\n')
writeFileSync(join(work, 'budget$month.txt'), 'x\n')
writeFileSync(join(work, 'handed over.txt'), 'x\n')
mkdirSync(join(work, 'folder'))
writeFileSync(join(userData, 'outside.txt'), 'x\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(150)) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '250' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  // The screen's text without its breaks and spaces: a long path wraps over several lines.
  const compact = (text) => text.replace(/\s+/g, '')
  // The rows are drawn and the shell is ready for input before the first drag.
  await side.locator('.file-row[data-path="budget$month.txt"]').waitFor()
  const screen = async () => compact(await page.locator('.pane .xterm-rows').innerText())
  await until(page, async () => (await screen()).endsWith(compact(`${work}>`)), 30_000)
  await page.waitForTimeout(1500)

  // A drag is made from the page: the row's own dragstart fills the data, the pane takes the drop.
  const drag = (name) =>
    page.evaluate((fileName) => {
      const row = document.querySelector(`.right-side .file-row[data-path="${fileName}"]`)
      const body = document.querySelector('.pane .pane-body')
      const data = new DataTransfer()
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
      body.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }))
      body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    }, name)

  await drag('plainfile.txt')
  check('a file dropped on the terminal has its path written in', await until(page, async () => (await screen()).includes(compact(join(work, 'plainfile.txt')))), (await screen()).slice(-200))
  await drag('spaced name.txt')
  check('a path with a space is in single quotes', await until(page, async () => (await screen()).includes(compact(`'${join(work, 'spaced name.txt')}'`))))
  await drag('budget$month.txt')
  check('a name with a dollar sign is in single quotes, so no shell makes a variable of it', await until(page, async () => (await screen()).includes(compact(`'${join(work, 'budget$month.txt')}'`))))

  const handedOver = () => app.evaluate(() => globalThis.oyakataTestDraggedOut ?? [])
  const dragged = ['plainfile.txt', 'spaced name.txt', 'budget$month.txt'].map((name) => join(work, name))
  check('each file dragged is handed to the system, for other programs', await until(page, async () => JSON.stringify(await handedOver()) === JSON.stringify(dragged)), JSON.stringify(await handedOver()))

  // From then on the page is told of a file, as of one from the file manager.
  const asFile = (name, steps) =>
    page.evaluate(([fileName, todo]) => {
      const at = (selector) => document.querySelector(selector)
      const send = (target, kind, more) => {
        const data = new DataTransfer()
        if (kind !== 'dragstart') data.items.add(new File(['x'], fileName))
        return target.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data, ...more }))
      }
      return todo.map(([kind, selector]) => send(at(selector), kind, kind === 'dragleave' ? { relatedTarget: null } : {}))
    }, [name, steps])
  const listRow = (name) => `.right-side .file-row[data-path="${name}"]`
  await asFile('handed over.txt', [['dragstart', listRow('handed over.txt')], ['dragover', '.pane .xterm-screen'], ['drop', '.pane .xterm-screen']])
  const typed = compact(`'${join(work, 'handed over.txt')}'`)
  check('its path is written once, quoted as before', await until(page, async () => (await screen()).split(typed).length === 2), (await screen()).slice(-200))
  await page.waitForTimeout(700)
  check('and not once more a moment later', (await screen()).split('handedover.txt').length === 2)
  const marked = () => page.locator('.right-side .drop-into').count()
  const [, taken] = await asFile('plainfile.txt', [['dragstart', listRow('plainfile.txt')], ['dragover', listRow('folder')]])
  await page.waitForTimeout(300)
  check('the list does not take its own file: nothing would be copied into it', taken === true && (await marked()) === 0)
  await asFile('plainfile.txt', [['dragleave', listRow('folder')], ['dragover', listRow('folder')]])
  check('a file that comes from outside the window is taken', await until(page, async () => (await marked()) === 1))

  const before = (await handedOver()).length
  const [onItsOwn] = await asFile('folder', [['dragstart', listRow('folder')]])
  await page.evaluate((path) => window.oyakata.dragFileOut(path), join(userData, 'outside.txt'))
  await page.waitForTimeout(700)
  check('a folder is dragged as before, and no file outside the session’s folder is handed over', onItsOwn === true && (await handedOver()).length === before, JSON.stringify(await handedOver()))
  check('nothing was run: the line is still being typed', !(await screen()).includes('is not recognized') && !(await screen()).includes('command not found'))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

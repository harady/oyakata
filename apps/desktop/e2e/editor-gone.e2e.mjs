// End-to-end check of a file removed from disk while it is open in the editor: the edits stay,
// nothing writes it back by itself, and asking to save writes it anew where it was.
//
//   pnpm build && node e2e/editor-gone.e2e.mjs
//
// Runs hidden like the other checks, with a shell.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const gone = join(work, 'gone.txt')
writeFileSync(gone, 'soon gone\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn().catch(() => false)) return true
    await page.waitForTimeout(150)
  }
  return false
}
const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  await side.locator('.file-row[data-path="gone.txt"]').dblclick()
  const lines = page.locator('.pane .file-editor .view-lines')
  await until(page, async () => (await lines.innerText()).includes('soon gone'))
  const bar = page.locator('.pane .file-editor-bar')

  rmSync(gone)
  await page.waitForTimeout(1_500)
  await lines.click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('typed after it went')
  await page.keyboard.press(command('Control+S'))
  check('the editor says the file was deleted, and keeps the edits', await until(page, async () => (await bar.innerText()).includes('This file was deleted on disk. Your edits are kept here.')) &&
    (await lines.innerText()).replace(/\u00a0/g, ' ').includes('typed after it went'), await bar.innerText().catch(() => ''))
  await page.waitForTimeout(3_000)
  check('nothing writes it back by itself, Ctrl+S included', !existsSync(gone))
  check('there is no going back to a file that is not there', (await bar.getByRole('button', { name: 'Discard changes' }).count()) === 0)
  await captureWindow(app, join(shotsDir, 'editor-gone.png'))
  // Each save takes a while, and Save it again is pressed twice.
  await app.evaluate(({ ipcMain }) => {
    const real = ipcMain._invokeHandlers.get('files:write')
    ipcMain.removeHandler('files:write')
    ipcMain.handle('files:write', async (...args) => {
      await new Promise((r) => setTimeout(r, 1_000))
      return real(...args)
    })
  })
  const again = bar.getByRole('button', { name: 'Save it again', exact: true })
  await again.click()
  await page.waitForTimeout(200)
  await again.click()
  check('Save it again writes it anew where it was, with the edits', await until(page, async () => existsSync(gone) && readFileSync(gone, 'utf8') === 'soon gone\ntyped after it went'), existsSync(gone) ? JSON.stringify(readFileSync(gone, 'utf8')) : 'not there')
  check('and the bar goes', await until(page, async () => (await bar.count()) === 0))
  await lines.click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' more')
  check('it is saved by itself again from then on', await until(page, async () => readFileSync(gone, 'utf8').includes('typed after it went more'), 6000), JSON.stringify(readFileSync(gone, 'utf8')))

  // Gone, then written again by someone else before the press: theirs is never written over.
  rmSync(gone)
  await page.waitForTimeout(1_500)
  await lines.click()
  await page.keyboard.type(' mine')
  await until(page, async () => (await bar.innerText()).includes('This file was deleted on disk.'))
  writeFileSync(gone, 'theirs\n')
  const anew = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'mine\n', null, false, true), gone)
  check('a save written anew finds a file there again: a change on disk, not written over', 'error' in anew && anew.error === 'changed' && readFileSync(gone, 'utf8') === 'theirs\n', JSON.stringify(anew))
  check('the editor then asks, with the edits kept and the file as they wrote it', await until(page, async () => (await bar.innerText()).includes('This file was changed on disk.'), 8000) &&
    (await lines.innerText()).replace(/\u00a0/g, ' ').includes('mine') && readFileSync(gone, 'utf8') === 'theirs\n', await bar.innerText().catch(() => ''))
  // With Auto save off: pressed twice while slow, then typed before the first is written: what was
  // pressed is saved, what was typed after stays unsaved.
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  await bar.getByRole('button', { name: 'Use the file on disk' }).click()
  await until(page, async () => (await bar.count()) === 0)
  rmSync(gone)
  await page.waitForTimeout(1_500)
  await lines.click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' pressed')
  await page.keyboard.press(command('Control+S'))
  await until(page, async () => (await bar.innerText()).includes('This file was deleted on disk.'))
  await again.click()
  await page.waitForTimeout(200)
  await again.click()
  await lines.click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' typed after both')
  await page.waitForTimeout(3_500)
  check('with Auto save off, what was pressed is saved, and nothing typed after it', existsSync(gone) && readFileSync(gone, 'utf8') === 'theirs\n pressed', existsSync(gone) ? JSON.stringify(readFileSync(gone, 'utf8')) : 'not there')
  check('what was typed after stays, unsaved', (await lines.innerText()).replace(/\u00a0/g, ' ').includes('pressed typed after both') && (await bar.innerText()).includes('Unsaved changes'), await bar.innerText().catch(() => ''))
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  // A save asked to write over, of a file not there, does not write it back either.
  rmSync(gone)
  const over = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'mine\n', null, false), gone)
  check('only a save asked to write anew writes a gone file back', 'error' in over && over.error === 'missing' && !existsSync(gone), JSON.stringify(over))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

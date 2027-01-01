// End-to-end check of a CSV file with line breaks of more than one kind, as spreadsheets write it
// (CRLF between rows, LF within a cell): a cell changed in the table preview changes that cell
// alone, also after undo, after the source was typed in and undone, and after an outside change.
//
//   pnpm build && node e2e/table-line-breaks.e2e.mjs
//
// Runs hidden like the other checks. The session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const file = join(work, 'mixed.csv')
const original = '\ufeffname,comment\r\nA,"first\nsecond"\r\nB,end\r\n'
writeFileSync(file, original)
const open = join(work, 'open.csv')
writeFileSync(open, 'name,comment\r\nA,"first\nsecond"\r\nB,end')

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

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
  const table = page.locator('.document-table')
  const cellAt = (r, c) => table.locator('tbody tr').nth(r).locator('td').nth(c)
  const preview = () => page.getByRole('button', { name: 'Preview', exact: true }).click()
  const source = async () => {
    await page.getByRole('button', { name: 'Show source', exact: true }).click()
    await page.locator('.pane .file-editor .view-lines').click()
  }
  const change = async (r, c, value) => {
    await cellAt(r, c).dblclick()
    await table.locator('textarea').fill(value)
    await table.locator('textarea').press('Enter')
  }
  const saved = async (name, text, path = file) => {
    const ok = await until(page, async () => readFileSync(path, 'utf8') === text)
    check(name, ok, ok ? '' : JSON.stringify(readFileSync(path, 'utf8')))
  }

  await row('mixed.csv').dblclick()
  await table.waitFor()
  await change(1, 1, 'edited')
  const edited = original.replace('B,end', 'B,edited')
  await saved('a changed cell leaves the line break in another cell as it was', edited)

  await source()
  await page.keyboard.press(command('Control+Z'))
  await saved('undone, the file is as it was', original)
  await page.keyboard.press(command('Control+Shift+Z'))
  await saved('done again, it is the changed one again', edited)

  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('x')
  await saved('typing in the source saves one kind of line break, as before', '\ufeffname,comment\r\nA,"first\r\nsecond"\r\nB,edited\r\nx')
  await page.keyboard.press(command('Control+Z'))
  await saved('the typing undone, the line breaks are back', edited)

  await preview()
  await change(0, 1, 'one\ntwo')
  await saved('new lines in a changed cell are of the kind it had', edited.replace('first\nsecond', 'one\ntwo'))

  const outside = 'name,comment\r\nC,"up\ndown"\r\nD,old\r\n'
  writeFileSync(file, outside)
  await until(page, async () => (await cellAt(1, 1).textContent()) === 'old', 15000)
  await change(1, 1, 'new')
  await saved('after an outside change, its line breaks are kept too', outside.replace('D,old', 'D,new'))

  await page.getByRole('button', { name: 'Settings' }).first().click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: 'General', exact: true }).click()
  await settings.getByRole('checkbox', { name: 'Insert final newline on save' }).check()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await row('open.csv').dblclick()
  await table.waitFor()
  await change(1, 1, 'edited')
  await saved('the final newline added on save leaves them as they were', 'name,comment\r\nA,"first\nsecond"\r\nB,edited\r\n', open)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

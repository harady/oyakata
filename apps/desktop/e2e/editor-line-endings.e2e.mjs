// End-to-end check of the line endings of a file in the editor: shown as the file has them (LF or
// CRLF), kept when the file is saved, and switched by one press.
//
//   pnpm build && node e2e/editor-line-endings.e2e.mjs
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
const windows = join(work, 'windows.txt')
const unix = join(work, 'unix.txt')
writeFileSync(windows, 'one\r\ntwo\r\n')
writeFileSync(unix, 'one\ntwo\n')
const json = join(work, 'data.json')
const script = join(work, 'code.ts')
writeFileSync(json, '{"a":1,"b":[2]}\n')
writeFileSync(script, 'const a={b:1}\n')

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
  const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
  const ending = (name) => page.getByRole('button', { name: new RegExp(`^Line endings: press to switch to ${name}$`) })

  await row('unix.txt').click()
  check('a file with LF shows LF', await until(page, async () => (await ending('CRLF').count()) === 1 && (await ending('CRLF').innerText()) === 'LF'))

  await row('windows.txt').dblclick()
  check('a file with CRLF shows CRLF', await until(page, async () => (await ending('LF').count()) === 1 && (await ending('LF').innerText()) === 'CRLF'))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('three')
  await page.keyboard.press(command('Control+S'))
  check('saved after an edit, it keeps CRLF', await until(page, async () => readFileSync(windows, 'utf8') === 'one\r\ntwo\r\nthree'), JSON.stringify(readFileSync(windows, 'utf8')))

  await ending('LF').click()
  await page.keyboard.press(command('Control+S'))
  check('pressed, it switches, and the file is saved with LF', await until(page, async () => readFileSync(windows, 'utf8') === 'one\ntwo\nthree' && (await ending('CRLF').innerText()) === 'LF'), JSON.stringify(readFileSync(windows, 'utf8')))

  // The file is changed from outside to CRLF while it is open: the button follows, and a save keeps it.
  await row('unix.txt').click()
  check('unix.txt shows LF again', await until(page, async () => (await ending('CRLF').count()) === 1))
  writeFileSync(unix, 'one\r\ntwo\r\nthree\r\n')
  check('after an outside change to CRLF, the button follows', await until(page, async () => (await ending('LF').count()) === 1 && (await ending('LF').innerText()) === 'CRLF'), 15000)
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('four')
  await page.keyboard.press(command('Control+S'))
  check('and a save keeps CRLF', await until(page, async () => readFileSync(unix, 'utf8') === 'one\r\ntwo\r\nthree\r\nfour'), JSON.stringify(readFileSync(unix, 'utf8')))
  const minimapEnabled = () => page.evaluate(() => (document.querySelector('.file-editor .minimap')?.clientWidth ?? 0) > 0)
  check('the editor minimap starts off', !await minimapEnabled())
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const minimap = settings.getByRole('checkbox', { name: 'Editor minimap' })
  const newline = settings.getByRole('checkbox', { name: 'Insert final newline on save' })
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await minimap.check()
  await settings.getByRole('button', { name: 'General', exact: true }).click()
  await newline.check()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  check('the minimap setting changes the open editor', await until(page, minimapEnabled))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' more')
  await page.keyboard.press(command('Control+S'))
  check('saving adds a final newline in the file’s current line ending', await until(page, async () =>
    readFileSync(unix, 'utf8') === 'one\r\ntwo\r\nthree\r\nfour more\r\n'), JSON.stringify(readFileSync(unix, 'utf8')))
  check('the open buffer has the same final newline as disk', await until(page, async () =>
    await page.locator('.pane .file-editor .view-lines .view-line').count() === 5))

  // Format on save: a save asked for formats the file, auto save leaves the text as typed.
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await settings.getByRole('checkbox', { name: 'Format on save' }).check()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await row('data.json').dblclick()
  await page.locator('.pane .file-editor .view-lines').filter({ hasText: '"a"' }).click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' ')
  // The final newline setting, on since above, is added by every save.
  check('auto save leaves the text as it is', await until(page, async () => readFileSync(json, 'utf8') === '{"a":1,"b":[2]}\n \n'), JSON.stringify(readFileSync(json, 'utf8')))
  await page.keyboard.press(command('Control+S'))
  check('saved by hand, JSON is formatted, even after auto save', await until(page, async () => /^\{\n +"a": 1,\n +"b": \[/.test(readFileSync(json, 'utf8'))), JSON.stringify(readFileSync(json, 'utf8')))
  await row('code.ts').dblclick()
  await page.locator('.pane .file-editor .view-lines').filter({ hasText: 'const' }).click()
  await page.keyboard.press(command('Control+S'))
  check('and TypeScript', await until(page, async () => readFileSync(script, 'utf8') === 'const a = { b: 1 }\n'), JSON.stringify(readFileSync(script, 'utf8')))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

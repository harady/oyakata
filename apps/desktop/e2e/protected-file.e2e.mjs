// End-to-end check that a file which changes how an agent runs (`.mcp.json`) opens in the editor
// to be read, not changed, with a line saying why; and that another file still can be edited.
//
//   pnpm build && node e2e/protected-file.e2e.mjs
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
const guarded = join(work, '.mcp.json')
writeFileSync(guarded, '{"mcpServers":{}}\n')
writeFileSync(join(work, 'other.json'), '{"a":1}\n')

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
  const note = page.locator('.pane .file-editor-bar', { hasText: 'to read only' })

  await row('.mcp.json').click()
  check('a settings file opens, with the line that says it is to read', await until(page, async () => (await note.count()) === 1 && (await page.locator('.pane .file-editor .view-lines').innerText()).includes('mcpServers')))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.type('x')
  await page.keyboard.press(command('Control+S'))
  await page.waitForTimeout(600)
  check('typing in it changes nothing', !(await page.locator('.pane .file-editor .view-lines').innerText()).includes('x{') && readFileSync(guarded, 'utf8') === '{"mcpServers":{}}\n')

  await row('other.json').click()
  check('another file has no such line', await until(page, async () => (await note.count()) === 0 && (await page.locator('.pane .file-editor .view-lines').innerText()).includes('"a"')))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+Home'))
  await page.keyboard.type('x')
  check('and can be typed in', await until(page, async () => (await page.locator('.pane .file-editor .view-lines').innerText()).includes('x{')))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

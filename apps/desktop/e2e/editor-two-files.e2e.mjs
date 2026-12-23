// End-to-end check of saving by hand with two files open side by side: Ctrl+S (Cmd+S on a Mac) saves
// the file being edited, not the one opened last, and still does once the other is closed.
//
//   pnpm build && node e2e/editor-two-files.e2e.mjs
//
// Runs hidden like the other checks, with two shells and two files.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
const one = join(work, 'one.txt')
const two = join(work, 'two.txt')
writeFileSync(one, 'one')
writeFileSync(two, 'two')
const pane = (id, session) => ({ kind: 'pane', id, sessionId: session })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_left', vendor: 'shell', cwd: work, title: 'Left', createdAt: 1 }, { id: 's_right', vendor: 'shell', cwd: work, title: 'Right', createdAt: 2 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [pane('p_left', 's_left'), pane('p_right', 's_right')] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const disk = () => `${readFileSync(one, 'utf8')} | ${readFileSync(two, 'utf8')}`
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const panes = page.locator('.pane')
  await panes.first().click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  await page.getByRole('tab', { name: 'Files', exact: true }).click()
  const openIn = async (n, file) => {
    await panes.nth(n).click({ position: { x: 40, y: 80 } })
    await page.locator(`.right-side .file-row[data-path="${file}"]`).dblclick()
    await panes.nth(n).locator('.file-editor .view-lines').waitFor()
  }
  await openIn(0, 'one.txt')
  await openIn(1, 'two.txt')
  await page.getByRole('button', { name: 'File editor options' }).first().click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  await page.keyboard.press('Escape')

  const type = async (n, text) => {
    await panes.nth(n).locator('.file-editor .view-lines').click()
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(text)
  }
  /** What the two files hold once a save has come to the disk, or after two seconds. */
  const saved = async (expected) => {
    await page.keyboard.press(command('Control+S'))
    for (let i = 0; i < 20 && disk() !== expected; i++) await page.waitForTimeout(100)
    await page.waitForTimeout(300)
    return disk()
  }
  await type(1, ' b')
  await type(0, ' a')
  check('(with Auto save off, typing saves nothing)', disk() === 'one | two', disk())
  let got = await saved('one a | two')
  check('the file being edited is saved, not the one opened last', got === 'one a | two', got)
  await panes.nth(1).locator('.file-editor .view-lines').click()
  got = await saved('one a | two b')
  check('and the other, once it is the one being edited', got === 'one a | two b', got)

  const tab = panes.nth(1).locator('.tab.file-tab', { hasText: 'two.txt' })
  await tab.click({ button: 'middle' })
  await tab.waitFor({ state: 'detached' })
  await type(0, ' c')
  got = await saved('one a c | two b')
  check('and still, once the other is closed', got === 'one a c | two b', got)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

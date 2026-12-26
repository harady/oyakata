// End-to-end check of the editor's keys with two files open side by side: Ctrl+S (Cmd+S on a Mac) saves
// the file being edited and no other, whichever was opened last, also once a tab was moved, put in
// another order or closed. Undo, Go to line and closing a tab are for that file too.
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
const files = ['one.txt', 'two.txt', 'three.txt']
for (const file of files) writeFileSync(join(work, file), file)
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
const disk = () => files.map((file) => readFileSync(join(work, file), 'utf8'))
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
    // A file goes to the pane that already holds files: the person moves it to the other one.
    const tab = page.locator('.pane .tab.file-tab', { hasText: file })
    await tab.waitFor()
    if (!(await panes.nth(n).locator('.tab.file-tab', { hasText: file }).count())) {
      await tab.dragTo(panes.nth(n).locator('.tab').first())
      await panes.nth(n).locator('.tab.file-tab', { hasText: file }).click()
    }
    await panes.nth(n).locator('.file-editor .view-lines').waitFor()
  }
  await openIn(0, 'one.txt')
  await openIn(1, 'two.txt')
  await page.getByRole('button', { name: 'File editor options' }).first().click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  await page.keyboard.press('Escape')

  const lines = (n) => panes.nth(n).locator('.file-editor .view-lines')
  const shown = async (n) => (await lines(n).innerText()).replace(/\u00a0/g, ' ').trimEnd()
  const tab = (n, name) => panes.nth(n).locator('.tab', { hasText: name })
  const type = async (n, text) => {
    await lines(n).click()
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(text)
  }
  let typed = 0
  /** Types in the editor of pane `n`, which has `file`, and saves: that file has what its editor shows, the others what they had. */
  const savesOnly = async (name, n, file) => {
    const before = disk()
    await type(n, ` ${++typed}`)
    // What was typed is drawn a moment after the keys.
    for (let i = 0; i < 50 && !(await shown(n)).endsWith(` ${typed}`); i++) await page.waitForTimeout(100)
    await page.keyboard.press(command('Control+S'))
    const expected = before.map((text, i) => (files[i] === file ? null : text))
    expected[files.indexOf(file)] = await shown(n)
    const same = () => JSON.stringify(disk()) === JSON.stringify(expected)
    for (let i = 0; i < 20 && !same(); i++) await page.waitForTimeout(100)
    await page.waitForTimeout(300)
    check(name, same() && expected[files.indexOf(file)].endsWith(` ${typed}`), `${JSON.stringify(disk())}, not ${JSON.stringify(expected)}`)
  }

  await type(1, ' draft')
  await savesOnly('the file opened first is saved, not the one opened last', 0, 'one.txt')
  await savesOnly('and the one opened last, when it is the one being edited', 1, 'two.txt')

  await type(1, ' right')
  await type(0, ' left')
  await page.keyboard.press(command('Control+Z'))
  await page.waitForTimeout(300)
  check('undo is for the file being edited', !(await shown(0)).includes('left') && (await shown(1)).endsWith(' right'), `${await shown(0)} | ${await shown(1)}`)
  await page.keyboard.press(command('Control+KeyL'))
  const lineInput = (n) => panes.nth(n).locator('.quick-input-widget input')
  await page.locator('.quick-input-widget input:visible').waitFor({ timeout: 5000 }).catch(() => {})
  check('Go to line opens in the file being edited', (await lineInput(0).isVisible()) && !(await lineInput(1).isVisible()))
  await page.keyboard.press('Escape')

  await tab(1, 'two.txt').dragTo(tab(0, 'one.txt'))
  await tab(0, 'two.txt').waitFor()
  await tab(0, 'one.txt').click()
  await savesOnly('with the other moved into the same pane, the file being edited is saved', 0, 'one.txt')
  await tab(0, 'two.txt').click()
  await savesOnly('and so is the one that was moved', 0, 'two.txt')

  const order = async () => (await panes.nth(0).locator('.tab').allInnerTexts()).map((text) => text.trim()).join(', ')
  const before = await order()
  await tab(0, 'two.txt').dragTo(panes.nth(0).locator('.tab').first(), { targetPosition: { x: 4, y: 8 } })
  await page.waitForTimeout(500)
  check('(the tabs are in another order)', (await order()) !== before, `${before} → ${await order()}`)
  await tab(0, 'one.txt').click()
  await savesOnly('in another order, the file being edited is saved', 0, 'one.txt')

  await openIn(1, 'three.txt')
  await savesOnly('a third file, opened last, is saved when it is edited', 1, 'three.txt')
  await page.keyboard.press(command('Control+W'))
  await tab(1, 'three.txt').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  check('closing a tab with the key closes the one being edited', (await tab(1, 'three.txt').count()) === 0 && (await tab(0, 'one.txt').count()) === 1)
  await savesOnly('with the file opened last closed, the one being edited is saved', 0, 'one.txt')
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

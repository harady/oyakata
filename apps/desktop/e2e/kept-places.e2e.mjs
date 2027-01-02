// End-to-end check that going away and coming back keeps the place: the list of files in the right
// sidebar, and a file's tab (the lines in view, and whether a Markdown file is shown as a document).
//
//   pnpm build && node e2e/kept-places.e2e.mjs
//
// Runs hidden like the other checks, with plain shells as the sessions.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const long = Array.from({ length: 600 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const document = Array.from({ length: 120 }, (_, i) => `## Part ${i + 1}\n\nSome words.\n`).join('\n')
const folder = (name) => {
  const dir = join(userData, name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'a.txt'), long)
  writeFileSync(join(dir, 'b.txt'), long)
  writeFileSync(join(dir, 'doc.md'), document)
  for (let i = 0; i < 120; i++) writeFileSync(join(dir, `f${String(i).padStart(3, '0')}.txt`), 'one\n')
  return dir
}
const one = folder('one')
const two = folder('two')
const RECENT = Date.now() - 3_600_000
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's', vendor: 'shell', cwd: one, title: 'First', createdAt: RECENT },
    { id: 't', vendor: 'shell', cwd: two, title: 'Second', createdAt: RECENT },
  ],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's', tabs: ['s', 't'] } }],
  activeWorkbenchId: 'wb',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const pane = page.locator('.pane').first()
  await pane.click({ position: { x: 60, y: 120 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = (name) => page.getByRole('tab', { name, exact: true }).click()
  await side('Files')
  const row = (path) => page.locator(`.right-side .file-row[data-path="${path}"]`)
  await row('a.txt').waitFor()

  /** Waits for `read` to give what `ok` takes; answers what it gave last. */
  const until = async (read, ok) => {
    let got
    for (let i = 0; i < 60; i++) {
      got = await read()
      if (ok(got)) break
      await page.waitForTimeout(100)
    }
    return got
  }
  const listTop = () => page.locator('.right-side-body').evaluate((el) => el.scrollTop)
  const wheelOver = async (selector, dy) => {
    const box = await page.locator(selector).first().boundingBox()
    await page.mouse.move(box.x + Math.min(box.width / 2, 100), box.y + Math.min(box.height / 2, 100))
    await page.mouse.wheel(0, dy)
    await page.waitForTimeout(500)
  }

  await wheelOver('.right-side-body', 1500)
  const listWas = await listTop()
  check('the list of files scrolls', listWas > 500, `${listWas}`)
  await side('Changes')
  await page.waitForTimeout(300)
  await side('Files')
  let now = await until(listTop, (top) => Math.abs(top - listWas) < 2)
  check('the list of files is where it was after looking at the changes', Math.abs(now - listWas) < 2, `${listWas} then ${now}`)
  await pane.locator('.tab', { hasText: 'Second' }).click()
  now = await until(listTop, (top) => top === 0)
  check('another folder is listed from its top', now === 0, `${now}`)
  await pane.locator('.tab', { hasText: 'First' }).click()
  now = await until(listTop, (top) => Math.abs(top - listWas) < 2)
  check('and where it was again on coming back to the first', Math.abs(now - listWas) < 2, `${listWas} then ${now}`)
  await wheelOver('.right-side-body', -9999)

  // Two long files side by side in tabs.
  const open = async (name) => {
    await row(name).dblclick()
    await pane.locator('.tab.file-tab', { hasText: name }).waitFor()
    await pane.locator('.file-editor .view-lines').waitFor()
  }
  const fileTab = (name) => pane.locator('.tab.file-tab', { hasText: name })
  const firstLine = () => pane.locator('.file-editor').evaluate((root) => {
    const box = root.querySelector('.monaco-editor')?.getBoundingClientRect()
    if (!box) return null
    const numbers = [...root.querySelectorAll('.margin-view-overlays .line-numbers')]
      .map((el) => ({ n: Number(el.textContent), y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y)
    return numbers.find((el) => el.y >= box.top - 1)?.n ?? null
  })
  await open('a.txt')
  await pane.locator('.tab', { hasText: 'First' }).click()
  await open('b.txt')
  await fileTab('a.txt').click()
  await pane.locator('.file-editor .view-lines').waitFor()
  await page.waitForTimeout(600)
  await pane.locator('.file-editor .view-lines').click({ position: { x: 100, y: 30 } })
  for (let i = 0; i < 8; i++) await page.keyboard.press('PageDown')
  await page.waitForTimeout(500)
  const lineWas = await firstLine()
  check('a long file scrolls', lineWas > 100, `${lineWas}`)
  await fileTab('b.txt').click()
  await until(firstLine, (line) => line === 1)
  await fileTab('a.txt').click()
  let line = await until(firstLine, (line) => line === lineWas)
  check('a file is where it was being read after another file’s tab', line === lineWas, `${lineWas} then ${line}`)
  await pane.locator('.tab', { hasText: 'First' }).click()
  await pane.locator('.xterm').first().waitFor()
  await fileTab('a.txt').click()
  line = await until(firstLine, (line) => line === lineWas)
  check('and after a terminal’s tab', line === lineWas, `${lineWas} then ${line}`)

  // A Markdown file read as a document stays one, where it was.
  await open('doc.md')
  await page.keyboard.press(command('Control+Shift+M'))
  const preview = pane.locator('.file-editor .file-preview')
  if (!(await preview.count())) await pane.getByRole('button', { name: 'Preview', exact: true }).click()
  await preview.locator('h2').first().waitFor()
  await wheelOver('.file-editor .file-preview', 1500)
  const docWas = await preview.evaluate((el) => el.scrollTop)
  check('a document scrolls', docWas > 500, `${docWas}`)
  await fileTab('b.txt').click()
  await pane.locator('.file-editor .view-lines').waitFor()
  await fileTab('doc.md').click()
  const docNow = await until(() => preview.count().then((n) => (n ? preview.evaluate((el) => el.scrollTop) : null)), (top) => top !== null && Math.abs(top - docWas) < 2)
  check('a document is still shown as one, where it was', docNow !== null && Math.abs(docNow - docWas) < 2, `${docWas} then ${docNow}`)

  // Moved from outside the document just after coming back (a match found in it, say): that is where it is now.
  // As a match found does. Its notice is sent here and now, so that it is ahead of the next look at
  // the place being held, whichever comes first on this computer.
  const foundAt = await preview.evaluate((el) => {
    el.scrollTop += 700
    el.dispatchEvent(new Event('scroll'))
    return el.scrollTop
  })
  await page.waitForTimeout(300)
  await fileTab('b.txt').click()
  await pane.locator('.file-editor .view-lines').waitFor()
  await fileTab('doc.md').click()
  const backAt = await until(() => preview.count().then((n) => (n ? preview.evaluate((el) => el.scrollTop) : null)), (top) => top !== null && Math.abs(top - foundAt) < 2)
  check('a place the document was moved to just after coming back is the one kept', foundAt > docWas + 500 && backAt !== null && Math.abs(backAt - foundAt) < 2, `${docWas}, found ${foundAt}, then ${backAt}`)

  // Read on in the source after that, then through the document and another tab: the later place is the one kept.
  const showSource = () => pane.getByRole('button', { name: 'Show source', exact: true }).click()
  const showPreview = () => pane.getByRole('button', { name: 'Preview', exact: true }).click()
  const selected = () => pane.locator('.file-editor .selected-text').count()
  const away = async () => {
    await fileTab('b.txt').click()
    await pane.locator('.file-editor .view-lines').waitFor()
    await fileTab('doc.md').click()
  }
  await showSource()
  await pane.locator('.file-editor .view-lines').click({ position: { x: 100, y: 30 } })
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.waitForTimeout(500)
  const early = await firstLine()
  await away()
  await until(firstLine, (at) => at === early)
  check('a selection is there again on coming back', await selected() > 0)
  // The text itself is taller than the editor and moved up by now: the editor is what is on the screen.
  await pane.locator('.file-editor .monaco-editor').first().click({ position: { x: 160, y: 30 } })
  for (let i = 0; i < 4; i++) await page.keyboard.press('PageDown')
  await page.waitForTimeout(500)
  const later = await firstLine()
  check('the source scrolls on', early > 10 && later > early + 10, `${early} then ${later}`)
  await showPreview()
  await preview.locator('h2').first().waitFor()
  await away()
  await preview.locator('h2').first().waitFor()
  await showSource()
  const after = await until(firstLine, (at) => at === later)
  check('after the document and another tab, the source is where it was last read', after === later, `${later} then ${after}`)
  check('and an earlier selection does not come back', await selected() === 0, `${await selected()}`)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

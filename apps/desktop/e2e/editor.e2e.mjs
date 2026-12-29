// End-to-end check of a file opened in a pane's tab from the right sidebar: read, edited and
// saved by itself, a file only looked at giving its place to the next, and a file changed on disk
// while it is open: taken when nothing was typed, asked about when something was.
//
//   pnpm build && node e2e/editor.e2e.mjs
//
// Runs hidden like the other checks, with a shell and a stand-in for the reference checks.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { advanceMainTime } from './testClock.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoDir = resolve(appDir, '../..')
const shotsDir = join(repoDir, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const work = join(userData, 'work')
mkdirSync(join(work, 'src'), { recursive: true })
const main = join(work, 'src', 'main.ts')
const notes = join(work, 'notes.md')
const other = join(work, 'other.txt')
const standIn = join(userData, 'waiting-agent.mjs')
writeFileSync(standIn, "process.stdout.write('stand-in agent ready\\r\\n'); process.stdin.resume()\n")
writeFileSync(main, 'export const a = 1\n')
writeFileSync(notes, '# Notes\n\nFirst line.\n')
writeFileSync(other, 'other\n')
const unicodeFile = 'cafe\u0301.txt'
writeFileSync(join(work, unicodeFile), 'Original path.\n')
writeFileSync(join(work, 'Dockerfile.dev'), 'FROM scratch\nRUN echo hello\n')
writeFileSync(join(work, 'Dockerfile.dev.dockerignore'), 'node_modules\n')
writeFileSync(join(work, 'Dockerfile.md'), '# Deployment\n')
writeFileSync(join(work, 'Dockerfile.txt'), 'Deployment notes\n')
const deltas = 'Run,Delta\nA,1.9\nB,1.12\nC,-12\nD,-3\nE,0\nF,2.1\n'
writeFileSync(join(work, 'deltas.csv'), deltas)
writeFileSync(join(work, 'prices.csv'), 'Name;Price\r\n"Tea; green";1,5\r\nMilk;2,5\r\n')
writeFileSync(join(work, 'table.csv'), 'Name,Value\r\n"two, parts","one\nline"\r\n' + Array.from({ length: 100 }, (_, i) => 'row,' + i).join('\r\n'))
writeFileSync(join(work, 'table.tsv'), 'Name\tValue\nexample\t"say ""yes"""\n')
writeFileSync(join(work, 'report.ipynb'), JSON.stringify({ nbformat: 4, cells: [
  { cell_type: 'markdown', source: ['# Results'] },
  { cell_type: 'code', source: 'print(42)', outputs: [{ output_type: 'stream', text: ['42', '\n'] }] },
  ...Array.from({ length: 19 }, () => ({ cell_type: 'raw', source: 'Saved note' })),
] }))
writeFileSync(join(work, 'broken.ipynb'), '{')
writeFileSync(join(work, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 5]))
writeFileSync(join(work, 'sjis.txt'), Buffer.from([0x82, 0xa0, 0x82, 0xa2, 0x0a]))

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 },
      { id: 's_first', vendor: 'claude', view: 'chat', cwd: work, title: 'First chat', createdAt: 2 },
      { id: 's_recent', vendor: 'claude', view: 'chat', cwd: work, title: 'Recent chat', createdAt: 3 },
    ],
    workbenches: [
      { id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } },
      { id: 'wb_ref', name: 'Reference', layout: { kind: 'pane', id: 'p_ref', sessionId: 's_first', tabs: ['s_first', 's_recent'] } },
    ],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${standIn}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn().catch(() => false)) return true
    await page.waitForTimeout(Math.min(150, 20 + (Date.now() - start)))
  }
  return false
}
const disk = (path) => readFileSync(path, 'utf8')

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude'), OYAKATA_FOLD_AFTER_MS: '250' } })
const page = await app.firstWindow()
const consoleLines = []
page.on('console', (m) => consoleLines.push(m.text()))
page.on('pageerror', (e) => console.log('pageerror', e.message, (e.stack ?? '').split('\n').slice(0, 6).join(' | ')))
const shot = (name) => captureWindow(app, join(shotsDir, name))

try {
  await page.waitForSelector('.pane .xterm')
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
  const systemText = () => page.evaluate(() => {
    const rows = document.querySelector('.pane .xterm .xterm-rows')
    if (!rows) return false
    const sample = document.createElement('span')
    sample.style.cssText = 'position:fixed;visibility:hidden;forced-color-adjust:none;color:CanvasText'
    document.body.appendChild(sample)
    const foreground = getComputedStyle(sample).color
    sample.remove()
    return [...document.querySelectorAll('.pane .xterm style')].some((style) =>
      [...(style.sheet?.cssRules ?? [])].some((rule) => rule.selectorText?.endsWith('.xterm-rows') && rule.style.color === foreground))
  })
  check('the existing terminal uses the system text color in forced colors', await until(page, systemText))
  await page.waitForFunction(() => !!document.querySelector('.pane .xterm .xterm-rows')?.textContent.trim())
  await page.locator('.pane .xterm').click({ button: 'right', position: { x: 40, y: 16 } })
  await page.locator('.quick-commands-menu').getByRole('button', { name: 'Select all', exact: true }).click()
  // Where the system highlight is see-through (as on Linux), the drawn selection is it laid over
  // the terminal's background.
  const selectionColors = () => page.evaluate(() => {
    const terminal = document.querySelector('.pane .xterm')
    const selection = terminal?.querySelector('.xterm-selection > div')
    const sample = document.createElement('span')
    sample.style.cssText = 'position:fixed;visibility:hidden;forced-color-adjust:none;background:Highlight;color:HighlightText;border-color:Canvas'
    document.body.appendChild(sample)
    const expected = getComputedStyle(sample)
    const rgba = (c) => (c.match(/[\d.]+/g) ?? []).map(Number)
    const [r, g, b, a = 1] = rgba(expected.backgroundColor)
    const [br, bg, bb] = rgba(expected.borderTopColor)
    const laid = (x, under) => Math.round(x * a + under * (1 - a))
    const highlight = a === 1 ? expected.backgroundColor : `rgb(${laid(r, br)}, ${laid(g, bg)}, ${laid(b, bb)})`
    const seen = {
      highlight, text: expected.color,
      selection: selection ? getComputedStyle(selection).backgroundColor : null,
      cells: [...new Set([...(terminal?.querySelectorAll('.xterm-rows span') ?? [])].filter((c) => c.textContent.trim()).map((c) => getComputedStyle(c).color))],
    }
    sample.remove()
    return { ok: seen.selection === seen.highlight && seen.cells.includes(seen.text), seen }
  })
  check('the drawn terminal selection uses the system highlight background and text',
    await until(page, async () => (await selectionColors()).ok), JSON.stringify((await selectionColors()).seen))
  await shot('editor-terminal-forced-selection.png')
  await page.emulateMedia({ forcedColors: 'none', colorScheme: 'no-preference' })
  await page.locator('.pane').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  const row = (path) => side.locator(`.file-row[data-path="${path}"]`)
  await row('notes.md').waitFor()

  const fileTabs = page.locator('.pane .tab.file-tab')
  // The editor draws spaces as no-break spaces.
  const editorText = async () => (await page.locator('.pane .file-editor .view-lines').innerText()).replace(/ /g, ' ')
  // Opened by one press: a tab, in the editor, only looked at.
  await row('notes.md').click()
  check('a file pressed in the list opens as a tab of the pane in use', await until(page, async () => (await fileTabs.count()) === 1 && (await fileTabs.first().locator('.tab-title').textContent()) === 'notes.md'))
  check('in the editor, with its text', await until(page, async () => (await editorText()).includes('First line.')), await editorText().catch(() => ''))
  check('only looked at: its name slanted', (await fileTabs.first().getAttribute('class')).includes('preview'))
  check('the sidebar stays on the session’s folder', (await side.locator('.right-side-folder').textContent()) === 'work')
  check('the session’s tab stays beside it', (await page.locator('.pane .tab', { hasText: 'Work' }).count()) === 1)
  await page.emulateMedia({ forcedColors: 'active' })
  const editorElement = page.locator('.pane .file-editor .monaco-editor')
  check('an open editor follows system forced colors', await until(page, async () => /hc-(black|light)/.test(await editorElement.getAttribute('class') ?? '')))
  await shot('editor-forced-colors.png')
  await page.emulateMedia({ forcedColors: 'none' })
  check('leaving system forced colors restores the editor theme', await until(page, async () => !/hc-(black|light)/.test(await editorElement.getAttribute('class') ?? '')))
  await shot('editor-1-open.png')
  await page.locator('.pane .file-editor .view-line').first().click()
  const goToLine = command('Control+KeyL')
  await page.keyboard.press(goToLine)
  const lineInput = page.locator('.quick-input-widget input')
  await lineInput.waitFor({ timeout: 5000 })
  await lineInput.fill(':3')
  await lineInput.press('Enter')
  await lineInput.waitFor({ state: 'hidden', timeout: 5000 })
  const caretOnThirdLine = () => page.evaluate(() => {
    const editor = document.querySelector('.pane .file-editor .monaco-editor')
    const line = editor?.querySelectorAll('.view-line')[2]
    const caret = editor?.querySelector('.cursors-layer .cursor')
    return !!line && !!caret && Math.abs(line.getBoundingClientRect().top - caret.getBoundingClientRect().top) <= 2
  })
  check('the editor shortcut goes to the requested line', await until(page, caretOnThirdLine))
  check('going to a line leaves the file unchanged', disk(notes) === '# Notes\n\nFirst line.\n')

  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.locator('.modal.settings')
  const changeFont = async (name, font) => {
    const input = settings.getByRole('textbox', { name, exact: true })
    await input.fill(font)
    await input.press('Enter')
  }
  const drawing = page.locator('.pane .file-editor .view-lines')
  const editorUses = (font) => until(page, () => drawing.evaluate((el, expected) => getComputedStyle(el).fontFamily.includes(expected), font))
  await settings.getByRole('button', { name: 'Terminal', exact: true }).click()
  await changeFont('Terminal font', 'Consolas')
  check('an unset editor font follows the terminal font', await editorUses('Consolas'))
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await changeFont('Editor font', 'Courier New')
  check('an open editor applies its own font immediately', await editorUses('Courier New'))
  await settings.locator('[data-setting="editor-font"]').getByRole('button', { name: 'Reset' }).click()
  check('reset makes the open editor follow the terminal font again', await editorUses('Consolas'))
  await page.keyboard.press('Escape')

  // The next one takes its place; a double press keeps one.
  await row('other.txt').click()
  check('the next file pressed takes the place of one only looked at', await until(page, async () => (await fileTabs.count()) === 1 && (await fileTabs.first().locator('.tab-title').textContent()) === 'other.txt'))
  await row('notes.md').dblclick()
  check('a double press keeps it open', await until(page, async () => (await fileTabs.count()) === 1 && !(await fileTabs.first().getAttribute('class')).includes('preview') && (await fileTabs.first().locator('.tab-title').textContent()) === 'notes.md'))
  await row('other.txt').click()
  check('then the next opens beside it', await until(page, async () => (await fileTabs.count()) === 2))

  // Edited: kept open, and saved by itself a moment after typing stops.
  await page.locator('.pane .tab.file-tab', { hasText: 'notes.md' }).click()
  await until(page, async () => (await editorText()).includes('First line.'))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('Typed here.')
  check('saved by itself a moment after typing stops', await until(page, async () => disk(notes).includes('Typed here.'), 5000), JSON.stringify(disk(notes)))
  check('the rest of the file is as it was', disk(notes).startsWith('# Notes\n\nFirst line.\n'))
  // What each save from here on is answered: a file is on disk a moment before its save is over.
  await app.evaluate(({ ipcMain }) => {
    globalThis.oyakataTestSaves = []
    const write = ipcMain._invokeHandlers.get('files:write')
    ipcMain._invokeHandlers.set('files:write', async (...args) => {
      const answer = await write(...args)
      globalThis.oyakataTestSaves.push({ text: args[2], said: answer.error ?? 'written' })
      return answer
    })
  })
  const saveOf = (text) => app.evaluate((_electron, text) => globalThis.oyakataTestSaves.find((save) => save.text.includes(text))?.said, text)
  // Ctrl+S saves at once.
  await page.keyboard.type(' More.')
  await page.keyboard.press(command('Control+S'))
  check('Ctrl+S saves at once', await until(page, async () => disk(notes).includes('Typed here. More.'), 800))

  // Changed on disk with nothing typed since, the save over: taken.
  await until(page, async () => (await saveOf('Typed here. More.')) === 'written')
  writeFileSync(notes, '# Notes\n\nWritten by the agent.\n')
  check('a file changed on disk, with nothing typed, is read again', await until(page, async () => (await editorText()).includes('Written by the agent.'), 8000), await editorText().catch(() => ''))

  // An image dropped or pasted into a Markdown file is put beside it and linked from there.
  const send = (type) => page.evaluate((type) => {
    const box = document.querySelector('.pane .file-editor-box')
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'shot one.png', { type: 'image/png' }))
    const area = box.querySelector('.view-lines').getBoundingClientRect()
    const target = type === 'paste' ? document.activeElement : box.querySelector('.view-lines')
    target.dispatchEvent(type === 'paste' ? new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true })
      : new DragEvent(type, { dataTransfer: data, clientX: area.left + 5, clientY: area.top + 5, bubbles: true, cancelable: true }))
  }, type)
  await page.locator('.pane .file-editor .view-line').first().click()
  await send('paste')
  const pasted = () => /!\[\]\((pasted-[\d-]+\.png)\)/.exec(disk(notes))?.[1]
  check('a pasted image is saved beside the file and linked', await until(page, async () => !!pasted() && readFileSync(join(work, pasted())).length === 4), JSON.stringify(disk(notes)))
  await send('drop')
  check('a dropped image is linked where it was dropped', await until(page, async () => disk(notes).split('![](pasted-').length === 3 && disk(notes).startsWith('#![](pasted-')), JSON.stringify(disk(notes)))
  const picture = join(userData, 'a (1).png')
  writeFileSync(picture, 'one')
  const add = (document, path) => page.evaluate(([document, path]) => window.oyakata.addDocumentImage(document, { path }), [document, path])
  check('a file from elsewhere keeps its name, escaped for Markdown', await add(notes, picture) === 'a%20%281%29.png')
  writeFileSync(picture, 'two')
  check('a name already taken is not written over', await add(notes, picture) === 'a%20%281%29%20copy.png' &&
    disk(join(work, 'a (1).png')) === 'one' && disk(join(work, 'a (1) copy.png')) === 'two')
  check('an image already beside the file is linked where it is', await add(notes, join(work, 'a (1).png')) === 'a%20%281%29.png')
  check('nothing is added beside a file that is not Markdown', await add(other, picture) === null)
  writeFileSync(notes, '# Notes\n\nWritten by the agent.\n')
  await until(page, async () => (await editorText()).includes('Written by the agent.') && !(await editorText()).includes('pasted-'), 8000)

  // An agent writing the file the moment the editor has saved it: its text is not taken for the
  // editor's own, nor written over by the next save. Written so soon that the save, looking at the
  // file once more, finds it there, the save says so and a bar asks which to keep.
  // Age the previous notification past GAP_MS in files.ts between edits. The watcher
  // still has to notice each write, and nothing comes between a save and its rival.
  const nextEdit = () => advanceMainTime(app, 2_000)
  let raced = 0
  const missed = []
  const bar = page.locator('.pane .file-editor-bar')
  for (let round = 1; round <= 3; round++) {
    await nextEdit()
    await page.locator('.pane .file-editor .view-lines').click()
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(` Mine ${round}.`)
    await page.keyboard.press(command('Control+S'))
    // Written by the agent as soon as the save is on disk, with no wait in between.
    for (const end = Date.now() + 3000; Date.now() < end; ) if (disk(notes).includes(`Mine ${round}.`)) break
    writeFileSync(notes, `# Notes\n\nThe agent, round ${round}.\n`)
    const shown = async () => (await editorText()).includes(`The agent, round ${round}.`)
    await until(page, async () => (await shown()) || (await bar.count()) === 1, 8000)
    if ((await saveOf(`Mine ${round}.`)) === 'changed' && (await bar.count()) === 1 && (await editorText()).includes(`Mine ${round}.`)) await bar.getByRole('button', { name: 'Use the file on disk' }).click()
    if (await until(page, async () => (await shown()) && (await bar.count()) === 0)) raced++
    else missed.push(`round ${round}: editor ${JSON.stringify(await editorText().catch(() => '?'))}, bar ${await bar.count()}, save ${await saveOf(`Mine ${round}.`)}, disk ${JSON.stringify(disk(notes))}`)
  }
  check('an agent writing just as the editor saved: its text shows, or is asked about, every time', raced === 3, `${raced} of 3${missed.length ? `; ${missed.join('; ')}` : ''}`)
  check('and stays on disk', disk(notes) === '# Notes\n\nThe agent, round 3.\n', JSON.stringify(disk(notes)))

  // Changed on disk while something was typed: nothing is overwritten; a bar asks.
  await nextEdit()
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type('Mine.')
  writeFileSync(notes, '# Notes\n\nThe agent again.\n')
  check('changed on disk while typing: a bar asks, and nothing is overwritten', await until(page, async () => (await bar.count()) === 1, 8000) && disk(notes).includes('The agent again.') && !disk(notes).includes('Mine.'))
  check('the edits are still in the editor', (await editorText()).includes('Mine.'))
  await shot('editor-2-changed-on-disk.png')
  await bar.getByRole('button', { name: 'Keep my edits (overwrite)' }).click()
  check('keeping the edits writes them over the file', await until(page, async () => disk(notes).includes('Mine.') && (await bar.count()) === 0, 5000), JSON.stringify(disk(notes)))
  // And taking the disk's: the other way.
  await nextEdit()
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+End'))
  await page.keyboard.type(' Again.')
  writeFileSync(notes, '# Notes\n\nThe agent once more.\n')
  await until(page, async () => (await bar.count()) === 1, 8000)
  await bar.getByRole('button', { name: 'Use the file on disk' }).click()
  check('taking the file on disk shows it, and drops the edits', await until(page, async () => (await editorText()).includes('The agent once more.') && !(await editorText()).includes('Again.') && (await bar.count()) === 0))
  check('and leaves the file as the agent wrote it', disk(notes) === '# Notes\n\nThe agent once more.\n', JSON.stringify(disk(notes)))

  // Manual save holds a draft through typing pauses, blur and switching tabs.
  await page.getByRole('button', { name: 'File editor options' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  const edit = async (text) => {
    await page.locator('.pane .file-editor .view-lines').click()
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(text)
  }
  const before = disk(notes)
  await edit('Manual draft.')
  await page.locator('.pane .tab.file-tab', { hasText: 'other.txt' }).click()
  await page.waitForTimeout(1300)
  check('manual edits are not saved by a pause, blur or tab switch', disk(notes) === before)
  await page.locator('.pane .tab.file-tab', { hasText: 'notes.md' }).click()
  check('the draft is still in the file tab', await until(page, async () => (await editorText()).includes('Manual draft.')))
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('article', { name: 'Preview' })
  await preview.getByRole('heading', { name: 'Notes' }).waitFor()
  check('Markdown preview shows the unsaved buffer and leaves the file alone', (await preview.innerText()).includes('Manual draft.') && disk(notes) === before)
  await shot('editor-markdown-preview.png')
  await page.getByRole('button', { name: 'Show source' }).click()
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+Shift+M'))
  check('Ctrl+Shift+M in a Markdown editor opens its preview', await preview.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+Shift+M'))
  check('the next press returns to the original unsaved buffer', await until(page, async () =>
    !(await preview.count()) && (await editorText()).includes('Manual draft.') && disk(notes) === before))
  await shot('editor-4-manual-save.png')
  if (process.platform === 'win32' || process.platform === 'darwin') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await page.waitForTimeout(3000)
    await app.evaluate(() => globalThis.oyakataTestTray.open())
    check('a window hidden to its icon keeps its manual draft', (await editorText()).includes('Manual draft.') && disk(notes) === before)
  }
  await app.evaluate(({ app }) => {
    globalThis.oyakataTestMainSayNo = true
    app.quit()
  })
  check('cancelling quit preserves the draft before ending the session host', await until(page, () => app.evaluate(() => globalThis.oyakataTestMainQuestions?.includes('Discard unsaved file edits?'))) && (await editorText()).includes('Manual draft.'))
  await app.evaluate(() => { globalThis.oyakataTestMainSayNo = false })
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Discard unsaved changes' })
  await page.locator('.pane .tab.file-tab', { hasText: 'notes.md' }).locator('.tab-x').click({ force: true })
  check('cancelling close keeps the tab and its draft', (await editorText()).includes('Manual draft.') && disk(notes) === before)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await bar.getByRole('button', { name: 'Discard changes' }).click()
  check('discard restores the disk contents without writing', await until(page, async () => !(await editorText()).includes('Manual draft.') && (await bar.count()) === 0) && disk(notes) === before)
  await edit('Manual save.')
  await bar.getByRole('button', { name: 'Save', exact: true }).click()
  check('Save writes the manual edit and clears its indicator', await until(page, async () => disk(notes) === before + 'Manual save.' && (await bar.count()) === 0))
  await edit(' Shortcut.')
  await page.keyboard.press(command('Control+S'))
  check('Ctrl+S also writes in manual mode', await until(page, async () => disk(notes).endsWith(' Shortcut.') && (await bar.count()) === 0))
  await edit('Unpublished.')
  check('the manual draft is visible before leaving its tab', await until(page, async () => (await editorText()).includes('Unpublished.') && (await bar.innerText()).includes('Unsaved changes')))
  await page.locator('.pane .tab.file-tab', { hasText: 'other.txt' }).click()
  await page.locator('.pane .tab.file-tab.on', { hasText: 'other.txt' }).waitFor()
  writeFileSync(notes, 'Edited elsewhere.\n')
  await page.locator('.pane .tab.file-tab', { hasText: 'notes.md' }).click()
  const takeDisk = bar.getByRole('button', { name: 'Use the file on disk' })
  await takeDisk.waitFor()
  // The conflict bar can paint before Monaco lays out the lines of the restored buffer.
  const bothKept = await until(page, async () => (await editorText()).includes('Unpublished.') && disk(notes) === 'Edited elsewhere.\n')
  check('a disk change while the manual draft was hidden keeps both versions', bothKept, JSON.stringify({ editor: await editorText().catch(() => ''), disk: disk(notes) }))
  await takeDisk.click()
  check('taking the disk version shows it and clears the conflict', await until(page, async () => (await editorText()).includes('Edited elsewhere.') && (await bar.count()) === 0))

  // Ctrl+P finds a file by a few letters, from a terminal and from the editor alike.
  const palette = page.locator('.quick-open')
  await page.locator('.pane .tab', { hasText: 'Work' }).click()
  await page.locator('.pane .xterm').click()
  await page.keyboard.press(command('Control+P'))
  check('Ctrl+P in a terminal opens the file palette', await palette.waitFor({ timeout: 3000 }).then(() => true, () => false))
  check('listing the folder’s files', await until(page, async () => (await palette.locator('.palette-title').count()) >= 3))
  await page.keyboard.type('sm')
  check('a few letters in order find the file (s…m: src/main.ts)', await until(page, async () => (await palette.locator('[aria-selected="true"] .palette-title').textContent()) === 'main.ts'), await palette.locator('[aria-selected="true"]').textContent().catch(() => ''))
  check('its folder beside it', (await palette.locator('[aria-selected="true"] .palette-meta').textContent()) === 'src')
  await page.keyboard.press('Enter')
  check('Enter opens it as a tab kept open', await until(page, async () => (await page.locator('.pane .tab.file-tab.on .tab-title').textContent()) === 'main.ts' && !(await page.locator('.pane .tab.file-tab.on').getAttribute('class')).includes('preview')))
  const fileTabBox = await page.locator('.pane .tab.file-tab.on').evaluate((el) => {
    const tab = el.getBoundingClientRect()
    const x = el.querySelector('.tab-x').getBoundingClientRect()
    return { gap: Math.round((tab.right - x.right) * 10) / 10, width: Math.round(tab.width * 10) / 10 }
  })
  check('a short-named file tab puts its close button at the right edge',
    fileTabBox.width >= 88 && fileTabBox.width <= 221 && fileTabBox.gap >= 4 && fileTabBox.gap <= 10,
    JSON.stringify(fileTabBox))
  check('and closes the palette', (await palette.count()) === 0)
  await until(page, async () => (await editorText()).includes('export const a = 1'))
  await page.locator('.pane .file-editor .view-lines').click()
  await page.keyboard.press(command('Control+P'))
  check('Ctrl+P in the editor opens it too', await palette.waitFor({ timeout: 3000 }).then(() => true, () => false))
  check('with the file opened from it lately first', await until(page, async () => (await palette.locator('.palette-title').first().textContent()) === 'main.ts'))
  await page.keyboard.type('no')
  await shot('editor-3-quick-open.png')
  await page.keyboard.press('Escape')
  check('Esc closes it', await palette.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))

  await page.keyboard.press(command('Control+P'))
  await palette.locator('input').fill('café')
  check('Quick Open matches decomposed file names', await until(page, async () => (await palette.locator('[aria-selected="true"] .palette-title').textContent()) === unicodeFile))
  await page.keyboard.press('Enter')
  check('the match opens the original path', await until(page, async () => (await editorText()).includes('Original path.')))

  const contentPath = join(work, 'src', 'content-match.txt')
  const originalContents = 'heading\n  Literal [one]. original record\nlast line\n'
  writeFileSync(contentPath, originalContents)
  const contents = page.getByRole('dialog', { name: 'Find text in project files' })
  if (!await side.isVisible()) await page.keyboard.press(command('Control+Shift+L'))
  await side.getByRole('tab', { name: 'Files' }).click()
  await side.getByRole('button', { name: 'Find text in project files' }).click()
  check('the button beside the folder on the Files tab opens the search',
    await contents.waitFor({ timeout: 3000 }).then(() => true, () => false))
  await shot('editor-search-from-files.png')
  await page.keyboard.press('Escape')
  await page.keyboard.press(command('Control+Shift+F'))
  const contentQuery = contents.getByRole('textbox')
  await contentQuery.fill('literal [one].')
  check('words typed and not yet looked for say that Enter looks for them',
    await contents.getByRole('status').filter({ hasText: 'Press Enter to search' }).waitFor({ timeout: 3000 }).then(() => true, () => false))
  await shot('editor-search-enter-hint.png')
  await contentQuery.press('Enter')
  const hit = contents.getByRole('option', { name: /Literal \[one\]\. original record/ })
  check('project search finds literal text in the selected folder with its line', await hit.waitFor({ timeout: 10000 }).then(() => true, () => false) &&
    (await hit.innerText()).includes('src/content-match.txt:2'))
  const changedContents = originalContents.replace('heading\n', 'heading\n  Literal [one]. inserted record\n')
  writeFileSync(contentPath, changedContents)
  await contentQuery.press('Enter')
  const staleResult = page.getByRole('alert').filter({ hasText: 'The result no longer matches this file. Search again.' })
  check('a duplicate at the old search coordinates displays a prompt to search again',
    await staleResult.waitFor({ timeout: 5000 }).then(() => true, () => false) && disk(contentPath) === changedContents)
  await shot('editor-search-changed-on-disk.png')
  await page.keyboard.press(command('Control+Shift+F'))
  check('opened again, the search has the words and results it was left with', await hit.waitFor({ timeout: 5000 }).then(() => true, () => false) &&
    await contentQuery.inputValue() === 'literal [one].')
  check('and finds the line in the updated file by itself, the same result still chosen',
    await until(page, async () => (await hit.innerText()).includes('src/content-match.txt:3') && await hit.getAttribute('aria-selected') === 'true'),
    await contents.innerText())
  // Upper and lower case, whole words, a regular expression.
  const sign = (name) => contents.getByRole('button', { name, exact: true })
  await sign('Match case').click()
  check('a button looks again at once: with upper and lower case told apart nothing matches',
    await until(page, async () => (await contents.innerText()).includes('No matching lines')) && await sign('Match case').getAttribute('aria-pressed') === 'true')
  await contentQuery.fill('Literal [on')
  await contentQuery.press('Enter')
  check('words written as they are in the file match', await until(page, async () => await contents.getByRole('option').count() === 2), await contents.innerText())
  await sign('Match whole word').click()
  check('but not as a part of a word', await until(page, async () => (await contents.innerText()).includes('No matching lines')))
  await sign('Match whole word').click()
  await sign('Regular expression').click()
  check('a regular expression that cannot be read says so in the list',
    await until(page, async () => (await contents.innerText()).includes('The regular expression is not valid.')))
  await contentQuery.fill('^\\s+Literal .one.\\. (original|inserted)')
  await contentQuery.press('Enter')
  check('a regular expression finds its lines', await until(page, async () => await contents.getByRole('option').count() === 2), await contents.innerText())
  await shot('editor-search-kept.png')
  await sign('Match case').click()
  await sign('Regular expression').click()
  await contentQuery.fill('literal [one].')
  await contentQuery.press('Enter')
  await hit.click()
  check('opening a result takes the caret to the match', await until(page, async () =>
    (await editorText()).includes('Literal [one].') && await page.locator('.file-editor .monaco-editor').evaluate((element) => element.contains(document.activeElement))))
  // Typing at the selected result must insert before its first letter, not at the first line.
  await page.keyboard.type('Found: ')
  check('the result opens at the matching column on the matching line', await until(page, async () =>
    (await editorText()).includes('Found: Literal [one]. original record')))
  await page.keyboard.press(command('Control+Home'))
  await page.keyboard.press('Enter')
  const reopenSavedResult = async () => {
    await page.keyboard.press(command('Control+Shift+F'))
    await hit.waitFor()
    await hit.click()
  }
  await reopenSavedResult()
  await until(page, () => page.locator('.file-editor .monaco-editor').evaluate((element) => element.contains(document.activeElement)))
  await page.keyboard.type('Again ')
  check('a saved match follows an inserted line and column in the unsaved buffer', await until(page, async () =>
    (await editorText()).includes('Found: Again Literal [one]. original record')))
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Backspace')
  await reopenSavedResult()
  check('a removed match leaves the search open and explains why it cannot jump',
    await contents.getByRole('alert').waitFor({ timeout: 3000 }).then(() => true, () => false))
  check('following or losing a match leaves the saved file alone',
    disk(contentPath) === changedContents)
  await shot('editor-stale-search-result.png')
  await page.keyboard.press('Escape')
  await page.locator('.pane .tab.file-tab.on .tab-x').click({ force: true })
  await page.keyboard.press(command('Control+Shift+J'))
  const jump = page.getByRole('dialog', { name: 'Jump to a session' })
  await jump.getByRole('textbox').fill('café')
  const fileTab = jump.getByRole('option', { name: /cafe/ })
  await fileTab.waitFor()
  await fileTab.click()
  check('the jump palette finds and selects an already-open file tab', await until(page, async () => (await editorText()).includes('Original path.')))

  await page.evaluate(() => window.oyakata.setUnread('s_recent', true))
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Agent activity…', exact: true }).click()
  const activity = page.getByRole('dialog', { name: 'Agent activity' })
  await activity.getByRole('option', { name: /Recent chat/ }).waitFor()
  await activity.getByRole('textbox').fill('Recent chat')
  check('agent activity includes unread conversations in another workbench and filters them by name',
    await activity.getByRole('option').count() === 1)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.oyakata.setUnread('s_recent', false))

  await row('Dockerfile.dev').click()
  const editorLanguage = () => page.locator('.file-editor-box').getAttribute('data-mode-id')
  check('a Dockerfile variant uses Dockerfile syntax', await until(page, async () => await editorLanguage() === 'dockerfile'))
  await row('Dockerfile.dev.dockerignore').click()
  check('a Dockerfile ignore list stays plain text', await until(page, async () => await editorLanguage() === 'plaintext'))
  await row('Dockerfile.txt').click()
  check('a registered plain text suffix remains plain text', await until(page, async () =>
    (await editorText()).includes('Deployment notes') && await editorLanguage() === 'plaintext'))
  await row('Dockerfile.md').click()
  check('a recognized suffix keeps its language', await until(page, async () => await editorLanguage() === 'markdown'))

  await row('table.csv').click()
  const table = page.locator('.document-table')
  await table.waitFor()
  const fields = await table.locator('tbody tr').first().locator('td').allTextContents()
  check('quoted commas and newlines stay in their cells', fields[0] === 'two, parts' && /^one\r?\nline$/.test(fields[1]), JSON.stringify(fields))
  await shot('editor-table-preview.png')
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  check('the next page retains the headings and shows the remaining record', await table.locator('th').last().textContent() === 'Value' && await table.locator('td').last().textContent() === '99')
  const unsorted = disk(join(work, 'table.csv'))
  const valueColumn = table.getByRole('button', { name: 'Value', exact: true })
  await valueColumn.click()
  check('a table column sorts the full list and starts again on the first page', (await table.locator('th[aria-sort="ascending"]').count()) === 1 &&
    (await table.locator('tbody tr').nth(2).locator('td').last().textContent()) === '2')
  await valueColumn.click()
  check('the next click reverses the column sort', (await table.locator('th[aria-sort="descending"]').count()) === 1 &&
    (await table.locator('tbody tr').nth(1).locator('td').last().textContent()) === '99')
  await valueColumn.click()
  check('clearing row order brings the original view back and leaves the file untouched',
    (await table.locator('tbody tr').first().locator('td').first().textContent()) === 'two, parts' && disk(join(work, 'table.csv')) === unsorted)
  // A cell is changed in place, and only that cell's text in the file (auto save is off here).
  const cellAt = (r, c) => table.locator('tbody tr').nth(r).locator('td').nth(c)
  const field = table.locator('textarea')
  const lf = (text) => text.replace(/\r\n/g, '\n')
  await cellAt(5, 1).dblclick()
  await field.fill('four, more')
  await field.press('Escape')
  check('Esc drops a change to a cell', await until(page, async () => (await field.count()) === 0 && (await cellAt(5, 1).textContent()) === '4' && (await bar.count()) === 0))
  await cellAt(5, 1).dblclick()
  await field.fill('four, more')
  await shot('editor-table-cell-edit.png')
  await field.press('Enter')
  check('Enter puts the change in the table, unsaved', await until(page, async () => (await cellAt(5, 1).textContent()) === 'four, more' && (await bar.innerText()).includes('Unsaved changes')) && disk(join(work, 'table.csv')) === unsorted)
  await page.keyboard.press(command('Control+S'))
  const changed = lf(unsorted).replace('\nrow,4\n', '\nrow,"four, more"\n')
  check('Ctrl+S saves it, the value quoted and the rest of the file as it was', await until(page, async () => (await bar.count()) === 0 && lf(disk(join(work, 'table.csv'))) === changed), JSON.stringify(disk(join(work, 'table.csv')).slice(0, 80)))
  // Sorted, a change goes to the row it was made in.
  await valueColumn.click()
  await valueColumn.click()
  const last = table.locator('td').filter({ hasText: /^99$/ })
  check('sorted, the last row is near the top', (await table.locator('th[aria-sort="descending"]').count()) === 1 && await last.evaluate((td) => td.parentElement.rowIndex) < 5)
  await last.dblclick()
  await field.fill('ninety-nine')
  await field.press('Enter')
  await page.keyboard.press(command('Control+S'))
  check('a change made while sorted goes to its own row', await until(page, async () => lf(disk(join(work, 'table.csv'))) === changed.replace('\nrow,99', '\nrow,ninety-nine')))
  await valueColumn.click()
  // The file changes while a cell is being changed: a row added just above, with the same value in
  // the same column, takes the place of the row being changed. The change ends unwritten.
  await cellAt(2, 1).dblclick()
  await field.fill('zero')
  const meanwhile = disk(join(work, 'table.csv')).replace('\r\nrow,1\r\n', '\r\nadded,1\r\nrow,1\r\n')
  writeFileSync(join(work, 'table.csv'), meanwhile)
  const afterChange = async () => ({ field: await field.count(), added: await cellAt(2, 0).textContent(), missed: await page.locator('.pane .document-table-missed').count(), bar: await bar.count(), same: disk(join(work, 'table.csv')) === meanwhile, written: await table.locator('td', { hasText: 'zero' }).count() })
  const notWritten = (s) => s.field === 0 && s.added === 'added' && s.missed === 1 && s.bar === 0 && s.same && s.written === 0
  check('the file changing under a cell being changed ends the change unwritten, and the preview says so', await until(page, async () => notWritten(await afterChange())), JSON.stringify(await afterChange()))
  // The keyboard alone: the arrows and Tab move between cells, Enter or F2 changes one, Tab keeps it and moves on.
  const focusName = () => page.evaluate(() => { const el = document.activeElement; return el ? `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}[${(el.textContent ?? '').trim().slice(0, 20)}]${el.closest('.document-table') ? ' in-table' : ''}${el.closest('.file-editor') ? ' in-editor' : ''}` : 'none' })
  // A cell is named by its row in the file and its column.
  const at = () => page.evaluate(() => document.activeElement?.closest('td')?.dataset.at ?? null)
  await cellAt(3, 0).click()
  const moves = []
  for (const key of ['ArrowRight', 'ArrowDown', 'Tab', 'Shift+Tab', 'ArrowLeft', 'ArrowUp']) {
    await page.keyboard.press(key)
    moves.push(`${key}=${await at()}`)
  }
  await shot('editor-table-keyboard.png')
  check('the arrow keys, Tab and Shift+Tab move between cells', moves.join(' ') === 'ArrowRight=4:1 ArrowDown=5:1 Tab=6:0 Shift+Tab=5:1 ArrowLeft=5:0 ArrowUp=4:0', moves.join(' '))
  await page.keyboard.press('Enter')
  check('Enter opens the cell for a change', await until(page, async () => (await field.count()) === 1 && await field.inputValue() === 'row'))
  await page.keyboard.type('s')
  await page.keyboard.press('Tab')
  check('Tab keeps the change and goes on to the next cell', await until(page, async () => (await field.count()) === 0 && (await cellAt(3, 0).textContent()) === 'rows' && await at() === '4:1'))
  await page.keyboard.press('F2')
  const opened = await until(page, async () => (await field.count()) === 1 && await field.inputValue() === '1')
  await page.keyboard.press('Escape')
  check('F2 opens a cell, and Esc closes it on the cell unchanged', opened && await until(page, async () => (await field.count()) === 0 && await at() === '4:1' && (await cellAt(3, 1).textContent()) === '1'))
  await page.keyboard.press(command('Control+S'))
  check('and Ctrl+S saves the change made with the keyboard', await until(page, async () => lf(disk(join(work, 'table.csv'))).includes('\nrows,1\n') && (await bar.count()) === 0))
  await cellAt(99, 1).click()
  await page.keyboard.press('ArrowDown')
  check('ArrowDown past the last row of a page turns to the next', await until(page, async () => await at() === '101:1' && (await page.locator('.pane .document-pages span').innerText()) === 'Page 2 of 2'))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  check('Tab past the last cell leaves the table', await until(page, async () => await at() === null), await focusName())
  // Sorted, a change to the sort key moves its row: Tab goes on to the next cell of that row, where it is now.
  writeFileSync(join(work, 'table.csv'), 'Name,Value\r\na,1\r\nb,2\r\n')
  // Waited for by its cells: the last page of the table before shows two rows as well.
  const anew = async () => (await table.locator('tbody tr').count()) === 2 && (await cellAt(0, 0).textContent()) === 'a' &&
    (await cellAt(1, 0).textContent()) === 'b' && (await page.locator('.pane .document-pages').count()) === 0
  check('the table written anew is shown', await until(page, anew, 20000))
  const nameColumn = table.getByRole('button', { name: 'Name', exact: true })
  await nameColumn.click()
  await cellAt(0, 0).dblclick()
  await field.fill('z')
  await page.keyboard.press('Tab')
  check('after a change that sorts its row elsewhere, Tab goes to the next cell of that row', await until(page, async () =>
    await at() === '1:1' && (await page.evaluate(() => document.activeElement?.textContent)) === '1' && (await cellAt(1, 0).textContent()) === 'z'), String(await at()))
  // While a cell is being changed, one Tab past the last cell, or Shift+Tab before the first, keeps the change and leaves the table.
  await cellAt(1, 1).dblclick()
  await field.fill('one')
  await page.keyboard.press('Tab')
  check('one Tab from the last cell being changed keeps it and leaves the table', await until(page, async () => (await field.count()) === 0 && await at() === null && (await cellAt(1, 1).textContent()) === 'one'), await focusName())
  await cellAt(0, 0).dblclick()
  await field.fill('a')
  await page.keyboard.press('Shift+Tab')
  check('and one Shift+Tab from the first does so backwards', await until(page, async () =>
    (await field.count()) === 0 && await at() === null && (await cellAt(0, 0).textContent()) === 'a' && (await page.evaluate(() => !!document.activeElement?.closest('.document-table thead')))), await focusName())
  await page.keyboard.press(command('Control+S'))
  // Sorting never changes the order of the rows in the file.
  check('and those changes save', await until(page, async () => lf(disk(join(work, 'table.csv'))) === 'Name,Value\nz,one\na,2\n'), JSON.stringify(disk(join(work, 'table.csv'))))
  await row('deltas.csv').click()
  const delta = table.getByRole('button', { name: 'Delta', exact: true })
  const values = () => table.locator('tbody td:last-child').allTextContents()
  await delta.click()
  check('negative and fractional changes sort by value', (await values()).join() === '-12,-3,0,1.12,1.9,2.1', (await values()).join())
  await shot('editor-table-numbers.png')
  await delta.click()
  check('descending reverses the values without writing the file', (await values()).join() === '2.1,1.9,1.12,0,-3,-12' && disk(join(work, 'deltas.csv')) === deltas)
  await row('prices.csv').click()
  check('cells separated by semicolons are shown as a table, a decimal comma within its cell', await until(page, async () => await cellAt(1, 1).textContent() === '2,5' && await table.locator('th').count() === 2))
  await cellAt(0, 1).dblclick()
  await field.fill('1,75')
  await page.keyboard.press(command('Control+S'))
  check('and a change saves with nothing else in the file changed', await until(page, async () => disk(join(work, 'prices.csv')) === 'Name;Price\r\n"Tea; green";1,75\r\nMilk;2,5\r\n'), JSON.stringify(disk(join(work, 'prices.csv'))))
  await row('table.tsv').click()
  check('tab-separated fields preserve escaped quotes', await until(page, async () => await table.locator('td').last().textContent() === 'say "yes"'))
  await page.getByRole('button', { name: 'Show source', exact: true }).click()
  check('table source is still editable', await until(page, async () => (await editorText()).includes('example')))
  await row('report.ipynb').click()
  const cells = page.locator('.notebook-cell')
  check('notebook markdown and saved outputs appear in cell order', await until(page, async () => await cells.count() === 20 && await cells.first().locator('h1').textContent() === 'Results' && (await cells.nth(1).innerText()).includes('42')))
  check('the saved stream is shown separately from the code', (await cells.nth(1).locator('.notebook-output').innerText()).trim() === '42')
  await shot('editor-notebook-preview.png')
  await page.getByRole('button', { name: 'Show more cells' }).click()
  check('additional cells can be read', await cells.count() === 21)
  await row('broken.ipynb').click()
  check('invalid notebooks keep a path to their source', await until(page, async () => (await page.locator('.file-preview').innerText()).includes('could not be read')))
  await page.getByRole('button', { name: 'Show source', exact: true }).click()
  check('the invalid notebook source can be fixed', await until(page, async () => (await editorText()).includes('{')))
  // Not text: said so, not shown.
  await row('blob.bin').click()
  check('a file that is not text says so', await until(page, async () => (await page.locator('.pane .file-editor').textContent()).includes('This file is not text.')))
  // Text in another encoding is not opened (saving it would write replacement characters over it).
  await row('sjis.txt').click()
  check('a file that is not UTF-8 is not opened for editing', await until(page, async () => (await page.locator('.pane .file-editor').textContent()).includes('This file is not UTF-8 text.')))

  // Kept over a restart; closed by its ×.
  await page.reload()
  await page.waitForSelector('.pane')
  check('the files open stay open over a restart', await until(page, async () => (await fileTabs.count()) >= 2))
  const notesTab = page.locator('.pane .tab.file-tab', { hasText: 'notes.md' })
  await notesTab.locator('.tab-x').click({ force: true })
  check('× closes a file’s tab', await until(page, async () => (await notesTab.count()) === 0))
  check('the session’s tab is still there', (await page.locator('.pane .tab', { hasText: 'Work' }).count()) === 1)

  // A relative image that fits the Markdown preview's limit is read and displayed.
  const illustrated = join(work, 'illustrated.md')
  const largeImage = join(work, 'large.png')
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNQSFjwHwAD5AIge4YO3AAAAABJRU5ErkJggg==', 'base64')
  writeFileSync(join(work, 'pixel.png'), pixel)
  writeFileSync(largeImage, pixel)
  truncateSync(largeImage, 4 * 1024 * 1024 + 1)
  writeFileSync(illustrated, '# Illustrated\n\n![A pixel](pixel.png)\n')
  await page.locator('.pane .tab', { hasText: 'Work' }).click()
  await page.locator('.pane .xterm').click()
  await page.keyboard.press(command('Control+P'))
  await palette.waitFor()
  await page.keyboard.type('illustrated')
  await until(page, async () => (await palette.locator('[aria-selected="true"] .palette-title').textContent()) === 'illustrated.md')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  const image = page.getByRole('img', { name: 'A pixel' })
  check('a relative image renders in the Markdown preview', await until(page, () => image.evaluate((img) => img.naturalWidth === 1, undefined, { timeout: 500 })))
  const tooLarge = await page.evaluate((document) => window.oyakata.documentImage(document, 'large.png'), illustrated)
  check('a relative image over the size limit is not sent to the preview', tooLarge === null)

  // Only a session's files are read or written.
  const outside = join(userData, 'outside.txt')
  writeFileSync(outside, 'secret\n')
  const read = await page.evaluate((p) => window.oyakata.readTextFile(p), outside)
  check('a file outside the session’s folders is not read', 'error' in read && read.error === 'outside', JSON.stringify(read))
  const wrote = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'x', null, false), outside)
  check('nor written', 'error' in wrote && disk(outside) === 'secret\n', JSON.stringify(wrote))
  // A save is written only over the text the editor knew; the file checked right before writing.
  writeFileSync(other, 'the agent wrote this\n')
  const stale = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'mine\n', 'other\n', false), other)
  check('a save over a file changed since the editor knew it is refused, the file left as it is', 'error' in stale && stale.error === 'changed' && disk(other) === 'the agent wrote this\n', JSON.stringify(stale))
  const current = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'mine\n', 'the agent wrote this\n', false), other)
  check('and written when the file is as the editor knew it', !('error' in current) && disk(other) === 'mine\n', JSON.stringify(current))
  writeFileSync(other, '\uFEFFmine\n')
  const added = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'next\n', 'mine\n', false), other)
  check('a save notices a byte order mark added outside the editor', added.error === 'changed' && disk(other) === '\uFEFFmine\n')
  writeFileSync(other, '\uFEFFmine\n')
  const marked = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'next\n', 'mine\n', true), other)
  check('a save keeps a known byte order mark', !marked.error && disk(other) === '\uFEFFnext\n')
  writeFileSync(other, 'next\n')
  const removedMark = await page.evaluate((p) => window.oyakata.writeTextFile(p, 'again\n', 'next\n', true), other)
  check('a save notices a byte order mark removed outside the editor', removedMark.error === 'changed' && disk(other) === 'next\n')
  writeFileSync(other, 'mine\n')
  // A saved selection puts a path and line range into the last-used chat's existing draft.
  const reference = join(work, 'src', 'reference.ts')
  writeFileSync(reference, 'const first = 10\nconst second = 20\nconst third = 30\n')
  await page.locator('.workbench', { hasText: 'Reference' }).click()
  const firstBox = page.locator('.chat[data-session-id="s_first"] .composer-box textarea')
  await firstBox.fill('Keep this first draft')
  await page.locator('.pane .tab', { hasText: 'Recent chat' }).click()
  const recentBox = page.locator('.chat[data-session-id="s_recent"] .composer-box textarea')
  await recentBox.fill('Review the output')
  await recentBox.press('Home')
  for (let i = 0; i < 7; i++) await recentBox.press('ArrowRight')
  await page.keyboard.press(command('Control+P'))
  await palette.locator('input').fill('reference.ts')
  await palette.getByRole('option').filter({ hasText: 'reference.ts' }).waitFor({ timeout: 8_000 })
  await palette.locator('input').press('Enter')
  const line = page.locator('.file-editor .view-line').first()
  await line.click()
  const startOfEditor = command('Control+Home')
  await page.keyboard.press(startOfEditor)
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await line.click({ button: 'right', position: { x: 12, y: 8 } })
  const referenceAction = page.getByRole('menuitem', { name: /Reference selection in chat/ })
  await referenceAction.waitFor({ timeout: 5000 })
  // The editor installs the menu's mouse-up handler 100 ms after rendering it.
  // Wait on the same event loop while capturing the menu, which can paint sooner.
  await Promise.all([
    referenceAction.evaluate(() => new Promise((done) => setTimeout(done, 100))),
    shot('editor-reference-menu.png'),
  ])
  await referenceAction.click({ timeout: 5000 })
  const inserted = await until(page, async () => await recentBox.inputValue({ timeout: 500 }) === 'Review @src/reference.ts#L1-2 the output')
  check('the right-click action inserts the saved range at the caret in the most recent chat', inserted,
    await recentBox.inputValue({ timeout: 500 }).catch(() => 'Editor still shown'))
  check('inserting the reference leaves the conversation unsent', (await page.locator('.chat-sent-card').count()) === 0)
  await shot('editor-reference-draft.png')
  const sourceTab = page.locator('.pane .tab.file-tab', { hasText: 'reference.ts' })
  await sourceTab.click()
  await line.click()
  await page.keyboard.press(startOfEditor)
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Alt+KeyK')
  check('Alt+K inserts a single-line reference and keeps the draft', await until(page, async () =>
    (await recentBox.inputValue({ timeout: 500 })).includes('@src/reference.ts#L1 ')))
  // Selected text is offered to the chat as a quote with its place, beside the selection.
  const quoteOffer = page.locator('.file-editor .quote-selection')
  await sourceTab.click()
  await line.click()
  await page.keyboard.press(startOfEditor)
  await page.keyboard.press('Shift+End')
  check('a selection made in the editor offers to add it to the chat', await until(page, async () => (await quoteOffer.count()) === 1))
  await shot('editor-quote-offer.png')
  await quoteOffer.click()
  check('the offer quotes the lines with the file and line, after the draft', await until(page, async () =>
    (await recentBox.inputValue({ timeout: 500 })).endsWith('\n\n> @src/reference.ts#L1\n> const first = 10\n\n')))
  check('quoting hides the offer', await until(page, async () => (await quoteOffer.count()) === 0))
  await sourceTab.click()
  await line.click()
  await page.keyboard.press(startOfEditor)
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await line.click({ button: 'right', position: { x: 12, y: 8 } })
  const quoteAction = page.getByRole('menuitem', { name: /Quote selection in chat/ })
  await quoteAction.waitFor({ timeout: 5000 })
  await Promise.all([quoteAction.evaluate(() => new Promise((done) => setTimeout(done, 100))), shot('editor-quote-menu.png')])
  await quoteAction.click({ timeout: 5000 })
  check('the right-click item quotes the selected lines', await until(page, async () =>
    (await recentBox.inputValue({ timeout: 500 })).endsWith('> @src/reference.ts#L1-2\n> const first = 10\n> const second = 20\n\n')))
  // A rendered document has no lines: the quote names the file only.
  writeFileSync(join(work, 'src', 'quoted.md'), '# Quoted\n\nThe second paragraph says something.\n')
  await page.keyboard.press(command('Control+P'))
  await palette.locator('input').fill('quoted.md')
  await palette.getByRole('option').filter({ hasText: 'quoted.md' }).waitFor({ timeout: 8_000 })
  await palette.locator('input').press('Enter')
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await page.getByRole('article', { name: 'Preview' }).getByText('The second paragraph says something.').click({ clickCount: 3 })
  const previewOffer = page.locator('.quote-selection-placed')
  check('a selection in a rendered document offers to add it to the chat', await until(page, async () => (await previewOffer.count()) === 1))
  // Part of what scrolls, so that it moves with the text in the same frame.
  check('and the offer is part of the document that scrolls', await previewOffer.evaluate((el) => el.parentElement.classList.contains('file-preview') && getComputedStyle(el).position === 'absolute'))
  await previewOffer.click()
  check('the quote from a document names the file', await until(page, async () =>
    (await recentBox.inputValue({ timeout: 500 })).endsWith('> @src/quoted.md\n> The second paragraph says something.\n\n')),
    await recentBox.inputValue({ timeout: 500 }).catch(() => 'Editor still shown'))
  await sourceTab.click()
  await page.locator('.pane .tab', { hasText: 'First chat' }).click()
  check('another chat retains its own draft', (await firstBox.inputValue()) === 'Keep this first draft')
  await sourceTab.click()
  await line.click()
  await page.keyboard.press(startOfEditor)
  await page.keyboard.type('Unsaved ')
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await line.click({ button: 'right', position: { x: 12, y: 8 } })
  check('the context action is hidden for unsaved edits', (await referenceAction.count()) === 0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Alt+KeyK')
  check('the shortcut leaves an unsaved selection in the editor', (await sourceTab.getAttribute('class')).includes('on') &&
    !disk(reference).includes('Unsaved '))
  await page.locator('.file-editor-bar').getByRole('button', { name: 'Discard changes' }).click()
  await until(page, async () => !(await editorText()).includes('Unsaved '))
  await line.click()
  await page.keyboard.press(startOfEditor)
  await page.keyboard.press('Shift+End')
  renameSync(reference, join(work, 'src', 'renamed.ts'))
  check('the old file path is unreadable after an external rename',
    await page.evaluate(async (path) => (await window.oyakata.readTextFile(path)).error === 'unreadable', reference))
  await page.keyboard.press('Alt+KeyK')
  check('a missing file leaves the editor open',
    // The chat is not brought up to take the text (beside the editor, it is in view all along).
    !(await page.waitForFunction(() => document.activeElement?.closest('.composer'), null, { timeout: 400 }).then(() => true, () => false)) &&
    (await sourceTab.getAttribute('class')).includes('on'))
  await page.locator('.pane .tab', { hasText: 'First chat' }).click()
  check('the old file path is not added to the chat draft', (await firstBox.inputValue()) === 'Keep this first draft')
  await page.locator('.workbench', { hasText: 'Main' }).click()

  // Hold one save after it starts, then undo the edit and try to close and quit.
  await row('notes.md').dblclick()
  await page.locator('.pane .file-editor .view-lines').waitFor()
  const saved = disk(notes)
  await app.evaluate(({ ipcMain }, path) => {
    const fs = process.getBuiltinModule('node:fs/promises')
    ipcMain.removeHandler('files:write')
    ipcMain.handle('files:write', async (_event, file, text) => {
      if (file !== path) throw new Error('Unexpected file in the held save')
      await new Promise((finish) => { globalThis.oyakataTestFinishSave = finish })
      await fs.writeFile(file, text, 'utf8')
      return { mtimeMs: (await fs.stat(file)).mtimeMs }
    })
    globalThis.oyakataTestMainQuestions = []
    globalThis.oyakataTestMainSayNo = true
  }, notes)
  await page.evaluate(() => {
    globalThis.oyakataTestDialogs = []
    globalThis.oyakataTestSayNoTo = 'Discard unsaved changes'
  })
  await edit('x')
  await page.keyboard.press(command('Control+S'))
  check('the save is held before writing', await until(page, () => app.evaluate(() => !!globalThis.oyakataTestFinishSave)))
  await page.keyboard.press(command('Control+Z'))
  check('undo restores the old text while the save is held', await until(page, async () => !(await editorText()).includes('x') && disk(notes) === saved))
  await notesTab.locator('.tab-x').click({ force: true })
  await app.evaluate(({ app }) => app.quit())
  await page.waitForTimeout(400)
  const closeAsked = () => page.evaluate(() => globalThis.oyakataTestDialogs?.some((message) => message.includes('Discard unsaved changes')))
  const quitAsked = () => app.evaluate(() => globalThis.oyakataTestMainQuestions?.includes('Discard unsaved file edits?'))
  check('closing and quitting wait for the save without asking yet', (await notesTab.count()) === 1 && !(await closeAsked()) && !(await quitAsked()))
  await app.evaluate(() => { globalThis.oyakataTestFinishSave?.() })
  check('after saving, the undone text is still a draft and closing or quitting asks about it',
    await until(page, async () => (await closeAsked()) && (await quitAsked()) && (await notesTab.count()) === 1 &&
      !(await editorText()).includes('x') && disk(notes) === saved + 'x'))
  const editorsBeforeClosing = await fileTabs.count()
  await page.evaluate(() => { globalThis.oyakataTestDialogs = [] })
  await page.keyboard.press(command('Control+Alt+w'))
  check('closing all editors asks about the draft and keeps all editors when canceled',
    await until(page, async () => (await closeAsked()) && (await fileTabs.count()) === editorsBeforeClosing && editorsBeforeClosing > 1))
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = null })
  await page.keyboard.press(command('Control+Alt+w'))
  check('closing all editors leaves the session tab open',
    await until(page, async () => (await fileTabs.count()) === 0 && (await page.locator('.pane .tab', { hasText: 'Work' }).count()) === 1))
  check('the editor’s helper started as a worker (not on the page)', !consoleLines.some((l) => /Could not create web worker/i.test(l)), consoleLines.filter((l) => /worker/i.test(l)).join(' | '))
} finally {
  await app.evaluate(() => {
    globalThis.oyakataTestMainSayNo = false
    globalThis.oyakataTestFinishSave?.()
  }).catch(() => {})
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

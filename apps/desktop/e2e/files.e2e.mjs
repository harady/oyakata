// End-to-end check of the right sidebar's Files tab: the files of the folder of the pane in use,
// marked as git sees them, a folder read when it is opened, and an agent's edits showing at once.
// Opened from a session, a file goes beside it, into one pane, and the session stays in view.
//
//   pnpm build && node e2e/files.e2e.mjs
//
// Runs hidden like the other checks. The sessions are plain shells, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { questionsOf } from './dialogs.mjs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoDir = resolve(appDir, '../..')
const shotsDir = join(repoDir, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A repository: one file changed, one new, one ignored folder, a folder of its own; and a
// folder outside git for a second session.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
const repo = join(userData, 'app')
mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
writeFileSync(join(repo, 'README.md'), '# app\n')
writeFileSync(join(repo, 'src', 'main.ts'), 'export const a = 1\n')
writeFileSync(join(repo, 'src', 'deep', 'util.ts'), 'export const u = 1\n')
writeFileSync(join(repo, '.gitignore'), 'out/\n')
git(repo, 'init', '-q', '-b', 'main')
git(repo, 'add', '.')
git(repo, 'commit', '-q', '-m', 'first')
writeFileSync(join(repo, 'src', 'main.ts'), 'export const a = 2\n')
writeFileSync(join(repo, 'notes.md'), 'new\n')
mkdirSync(join(repo, 'out'))
writeFileSync(join(repo, 'out', 'built.js'), '1\n')
const plain = join(userData, 'plain')
const target = join(userData, 'linked folder')
mkdirSync(target)
symlinkSync(target, plain, process.platform === 'win32' ? 'junction' : 'dir')
writeFileSync(join(plain, 'todo.txt'), 'x\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_app', vendor: 'shell', cwd: repo, title: 'App', createdAt: 1, lastActiveAt: RECENT + 2 },
      { id: 's_plain', vendor: 'shell', cwd: plain, title: 'Plain', createdAt: 2, lastActiveAt: RECENT + 1 },
    ],
    workbenches: [
      { id: 'wb', name: 'Main', layout: { kind: 'split', id: 'n', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_app', sessionId: 's_app' }, { kind: 'pane', id: 'p_plain', sessionId: 's_plain' }] } },
      // A session beside an empty pane, and a workbench of nothing: the list of a pane with no folder of its own.
      { id: 'wb_mixed', name: 'Mixed', layout: { kind: 'split', id: 'm', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_mixed', sessionId: 's_app' }, { kind: 'pane', id: 'p_blank', sessionId: null }] } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_other', sessionId: null } },
    ],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(150)) if (await fn()) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForSelector('.pane .xterm')
  const side = page.locator('.right-side')
  check('the right sidebar is closed at first: nothing of it shows', (await side.count()) === 0)
  const toggle = page.locator('.topbar .side-toggle')
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
  await toggle.click()
  check('the top bar’s button opens it', await side.waitFor({ timeout: 3000 }).then(() => true, () => false))
  check('on the Files tab, under the folder’s name', (await side.locator('[role="tab"][aria-selected="true"]').textContent()) === 'Files' && (await side.locator('.right-side-folder').textContent()) === 'app')

  const tree = side.locator('.file-tree')
  const names = () => tree.locator('.file-row .file-name').allTextContents()
  const row = (path) => tree.locator(`.file-row[data-path="${path}"]`)
  check('folders first, then files, and not git’s own folder', await until(page, async () => (await names()).join(',') === 'out,src,.gitignore,notes.md,README.md'), (await names()).join(','))
  check('a new file is marked as new', await until(page, async () => (await row('notes.md').getAttribute('class')).includes('mark-untracked') && (await row('notes.md').locator('.file-mark').textContent()) === 'U'))
  check('an ignored folder is dimmed', (await row('out').getAttribute('class')).includes('mark-ignored'))
  check('a folder with a changed file in it says so', (await row('src').getAttribute('class')).includes('mark-modified'))

  await row('src').click()
  check('a folder opens when pressed, read then', await until(page, async () => (await row('src/main.ts').count()) === 1 && (await row('src/deep').count()) === 1))
  check('a changed file in it is marked M', (await row('src/main.ts').locator('.file-mark').textContent()) === 'M')
  check('and it is one level in', (await row('src/main.ts').getAttribute('aria-level')) === '2')

  // An agent's edits show at once: the folder is watched while the list is shown.
  writeFileSync(join(repo, 'src', 'added.ts'), 'export const n = 1\n')
  check('a file made in the folder shows at once', await until(page, async () => (await row('src/added.ts').count()) === 1 && (await row('src/added.ts').getAttribute('class')).includes('mark-untracked')))
  unlinkSync(join(repo, 'notes.md'))
  check('a file taken away goes', await until(page, async () => (await row('notes.md').count()) === 0))
  git(repo, 'add', 'src/added.ts')
  check('git’s own changes show too (staged: added)', await until(page, async () => (await row('src/added.ts').locator('.file-mark').textContent()) === 'A'))
  await shot('files-1-tree.png')

  // The keyboard: down, right into a folder, left back out.
  await row('out').focus()
  await page.keyboard.press('ArrowDown')
  check('↓ moves to the next row', await page.evaluate(() => document.activeElement?.getAttribute('data-path')) === 'src')
  await page.keyboard.press('ArrowLeft')
  check('← closes an open folder', await until(page, async () => (await row('src/main.ts').count()) === 0))
  await page.keyboard.press('ArrowRight')
  check('→ opens it again', await until(page, async () => (await row('src/main.ts').count()) === 1))

  await row('src/main.ts').focus()
  await page.keyboard.press(command('Control+Alt+Shift+KeyC'))
  check('Ctrl+Alt+Shift+C copies the focused file relative to the session folder', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestClipboard)) === join('src', 'main.ts')))
  await row('src/added.ts').focus()
  await page.keyboard.press(command('Control+Alt+Shift+KeyC'))
  check('the shortcut follows the focused row', await until(page, async () => (await app.evaluate(() => globalThis.oyakataTestClipboard)) === join('src', 'added.ts')))

  // Right-click: the menu a file a terminal names has.
  await row('src/main.ts').click({ button: 'right' })
  const menu = page.locator('.link-menu')
  check('right-click gives the file’s menu', await menu.waitFor({ timeout: 3000 }).then(() => true, () => false))
  // The editors found here are asked for when a menu first opens, and come into it a moment later.
  await menu.locator('.menu-item', { hasText: 'Open in VS Code' }).waitFor({ timeout: 4000 }).catch(() => {})
  check('with Open in VS Code, the file manager and Copy path', (await menu.locator('.menu-item').allTextContents()).join('|').includes('Open in VS Code') && (await menu.locator('.menu-item').allTextContents()).join('|').includes('Copy path'))
  await menu.locator('.menu-item', { hasText: 'Copy relative path' }).click()
  check('Copy relative path copies it from the session’s folder', (await app.evaluate(() => globalThis.oyakataTestClipboard)) === join('src', 'main.ts'), await app.evaluate(() => globalThis.oyakataTestClipboard))
  await row('src/main.ts').click({ button: 'right' })
  await menu.waitFor({ timeout: 3000 })
  // Copy: the file itself, to paste in the file manager (a test run leaves the clipboard as it is,
  // the same hidden PowerShell reading the file instead; a window it showed fails the run).
  await menu.locator('.menu-item', { hasText: /^Copy\s*The file itself/ }).click()
  const copiedFile = () => app.evaluate(() => globalThis.oyakataTestClipboardFile ?? '')
  check('Copy puts the file itself on the clipboard', await until(page, async () => (await copiedFile()) === join(repo, 'src', 'main.ts')), await copiedFile())
  // Not a folder: it says so.
  const questions = questionsOf(page)
  await questions.clear()
  await row('src').click({ button: 'right' })
  await menu.locator('.menu-item', { hasText: /^Copy\s*The file itself/ }).click()
  const said = async () => JSON.stringify(await questions.asked())
  check('a folder is not copied, and it says why', await until(page, async () => (await said()).includes('Only a file can be copied')), await said())
  await page.keyboard.press('Escape')

  // The list follows the pane in use.
  await page.locator('.pane').nth(1).click({ position: { x: 40, y: 80 } })
  check('it follows the pane in use: the other folder, outside git', await until(page, async () => (await side.locator('.right-side-folder').textContent()) === 'plain' && (await names()).join(',') === 'todo.txt'), (await names()).join(','))
  check('with no marks outside git', (await tree.locator('.file-mark').count()) === 0)
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
  check('and back, the folders opened before are open again', await until(page, async () => (await side.locator('.right-side-folder').textContent()) === 'app' && (await row('src/main.ts').count()) === 1))

  // A pane with no folder of its own, empty or a browser's, keeps the list of the pane used before; another workbench shows none.
  const folderName = () => side.locator('.right-side-folder').textContent()
  await page.locator('.workbench', { hasText: 'Mixed' }).click()
  await page.locator('.pane[data-pane-id="p_mixed"]').click({ position: { x: 40, y: 80 } })
  await until(page, async () => (await folderName()) === 'app')
  const blank = page.locator('.pane[data-pane-id="p_blank"] .pane-empty')
  await blank.click({ position: { x: 10, y: 10 } })
  check('an empty pane in use keeps the files of the pane used before', await until(page, async () => (await page.locator('.pane[data-pane-id="p_blank"]').getAttribute('class')).includes('focused') && (await folderName()) === 'app' && (await row('src/main.ts').count()) === 1), await folderName())
  await blank.click({ button: 'right', position: { x: 10, y: 10 } })
  const newTab = page.getByRole('menu', { name: 'New tab options' })
  check('right-clicked, an empty pane offers what the plus does', await newTab.getByRole('menuitem', { name: 'New browser tab' }).waitFor({ timeout: 3000 }).then(() => true, () => false))
  await shot('files-empty-pane-menu.png')
  await newTab.getByRole('menuitem', { name: 'New browser tab' }).click()
  await page.locator('.pane[data-pane-id="p_blank"] .web-tab').waitFor()
  check('and a browser opened there keeps them too', await until(page, async () => (await folderName()) === 'app'), await folderName())
  await page.locator('.workbench', { hasText: 'Other' }).click()
  check('another workbench shows no folder from this one', await until(page, async () => (await folderName()) === 'No folder'), await folderName())
  await page.locator('.workbench', { hasText: 'Main' }).click()
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
  await until(page, async () => (await folderName()) === 'app')

  // The Changes tab is the other one.
  await side.getByRole('tab', { name: 'Changes' }).click()
  check('the Changes tab shows the folder’s changes', await until(page, async () => (await side.locator('.changes-name', { hasText: 'main.ts' }).count()) === 1))
  await side.getByRole('tab', { name: 'Files' }).click()

  // Writing on and on (an agent building or testing) is told at most once every 2 seconds.
  await page.evaluate((folder) => {
    window.__told = []
    window.oyakata.onFolderChanged((f) => f === folder && window.__told.push(Date.now()))
  }, repo)
  for (let i = 0; i < 40; i++) {
    writeFileSync(join(repo, 'src', 'busy.log'), `line ${i}\n`)
    await page.waitForTimeout(125)
  }
  await page.waitForTimeout(2500)
  const told = await page.evaluate(() => window.__told)
  const gaps = told.slice(1).map((at, i) => at - told[i])
  // 5 s of writing: told as it goes (not only once it stops), never twice within 2 seconds.
  check('writing on and on is told at most once every 2 seconds', told.length >= 2 && gaps.every((g) => g >= 1950), `${told.length} times, gaps ${gaps.join(',')}ms`)
  check('and the last writing is told too', await until(page, async () => (await row('src/busy.log').count()) === 1))

  writeFileSync(join(repo, 'src', 'report.html'), '<title>Field report</title><link rel="stylesheet" href="report.css"><h1>Results</h1><img src="report.svg"><script>document.title = "Interactive report";</script>')
  writeFileSync(join(repo, 'src', 'report.css'), 'h1 { color: rgb(12, 34, 56) }')
  writeFileSync(join(repo, 'src', 'report.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="9"></svg>')
  await row('src/report.html').click({ button: 'right' })
  await menu.getByText('Open preview to the side', { exact: true }).click()
  const report = page.getByRole('tab', { name: /Preview of report.html/ })
  check('a local report opens in a new pane next to the session', await until(page, async () => await report.count() === 1 && await page.locator('.pane').count() === 3 && await page.locator('.pane').first().locator('.xterm').isVisible()))
  const reportStyle = () => app.evaluate(async ({ webContents }) => {
    const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getTitle() === 'Field report')
    if (!guest) return null
    const debug = guest.debugger
    if (!debug.isAttached()) debug.attach()
    const snapshot = await debug.sendCommand('DOMSnapshot.captureSnapshot', { computedStyles: ['color'] })
    const { layout, nodes } = snapshot.documents[0]
    const heading = layout.nodeIndex.findIndex(index => snapshot.strings[nodes.nodeName[index]] === 'H1')
    const image = layout.nodeIndex.findIndex(index => snapshot.strings[nodes.nodeName[index]] === 'IMG')
    return { color: snapshot.strings[layout.styles[heading]?.[0]], width: layout.bounds[image]?.[2] }
  })
  check('relative CSS and images are rendered from the report folder', await until(page, async () => {
    const style = await reportStyle().catch(() => null)
    return style?.color === 'rgb(12, 34, 56)' && style.width === 13
  }))
  await shot('files-html-preview.png')
  await row('src/report.html').click({ button: 'right' })
  await menu.getByText('Open preview to the side', { exact: true }).click()
  check('opening the same preview again reuses its pane', await page.locator('.pane').count() === 3 && await report.count() === 1)
  const outside = join(userData, 'outside.html')
  writeFileSync(outside, '<title>Outside</title>')
  check('a document outside all session folders is refused', await page.evaluate(p => window.oyakata.openHtmlPreview(p), outside) === null)
  const previewPane = page.locator('.pane', { has: report })
  await previewPane.getByRole('button', { name: 'Open in Oyakata browser', exact: true }).click()
  const browserTab = previewPane.locator('.web-tab.on', { hasText: 'Interactive report' })
  check('the preview hands the local file to the built-in browser in the same pane', await until(page, async () => await browserTab.count() === 1 && await report.count() === 1))
  check('the built-in browser runs page scripts in a sandbox without Node or app APIs', await app.evaluate(async ({ session, webContents }) => {
    const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getTitle() === 'Interactive report')
    if (!guest) return false
    const prefs = guest.getLastWebPreferences()
    return guest.getURL().startsWith('file:') &&
      guest.session === session.fromPartition('persist:oyakata-browser') &&
      guest.session !== session.defaultSession &&
      guest.session !== session.fromPartition('oyakata-html-preview') &&
      prefs.sandbox && prefs.contextIsolation && prefs.nodeIntegration === false && !prefs.preload &&
      await guest.executeJavaScript("typeof require === 'undefined' && typeof process === 'undefined' && typeof window.oyakata === 'undefined'")
  }))
  await browserTab.locator('.tab-x').click()
  await report.locator('.tab-x').click()
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })

  // Only a session's own folders, and nothing out of them.
  const listed = (folder, sub) => page.evaluate(([f, s]) => window.oyakata.folderEntries(f, s), [folder, sub])
  // A session opened through a link must still recognize the paths returned by file operations.
  const linked = await page.evaluate(async (folder) => {
    const created = await window.oyakata.createFolderEntry(folder, '', 'new.txt', false)
    const renamed = await window.oyakata.renameFolderEntry(folder, 'new.txt', 'done.txt')
    const found = await window.oyakata.searchFolderText(folder, '', 'x')
    return { created, renamed, match: found?.matches[0]?.path }
  }, plain)
  check('create, rename and search keep the linked session folder',
    linked.created.path === join(plain, 'new.txt') && linked.renamed.path === join(plain, 'done.txt') &&
    existsSync(join(target, 'done.txt')) && linked.match === join(plain, 'todo.txt'))
  check('the editor can read the search result through the session folder',
    await page.evaluate(async (path) => (await window.oyakata.readTextFile(path))?.text === 'x\n', linked.match))
  check('a path out of the folder is refused', (await listed(repo, '../plain')) === null)
  check('a folder that is no session’s is not read', (await listed(userData, '')) === null)

  // Closed, nothing of it shows, and it is remembered. Ctrl+Shift+L and the menu do it as well.
  await toggle.click()
  check('the button closes it again', await side.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
  await page.locator('.pane').first().click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  check('Ctrl+Shift+L opens it, from a terminal too', await side.waitFor({ timeout: 3000 }).then(() => true, () => false))
  await page.keyboard.press(command('Control+Shift+L'))
  check('and closes it', await side.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
  await page.locator('.app-menu-button').click()
  await page.getByRole('menuitem', { name: 'View' }).click()
  await page.locator('.app-menu-sub').getByRole('menuitem', { name: /Files, changes and history/ }).click()
  check('the menu’s View › Files, changes and history opens it', await side.waitFor({ timeout: 3000 }).then(() => true, () => false))

  const createEntry = async (at, kind, name) => {
    await row(at).click({ button: 'right' })
    await menu.getByText(`New ${kind}…`, { exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `New ${kind}` })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
    await dialog.getByRole('button', { name: 'Create' }).click()
  }
  await createEntry('README.md', 'file', '..notes.txt')
  const topFile = join(repo, '..notes.txt')
  check('a new file whose name starts with two dots opens as a blank editor', await until(page, async () =>
    await row('..notes.txt').isVisible() && await page.locator('.pane .tab.on').filter({ hasText: '..notes.txt' }).count() === 1 &&
    (await page.evaluate((path) => window.oyakata.readTextFile(path), topFile)).text === ''))
  await createEntry('README.md', 'folder', '..research')
  check('a folder whose name starts with two dots appears in the tree', await until(page, () => row('..research').isVisible()))
  await createEntry('..research', 'file', 'results.txt')
  const created = join(repo, '..research', 'results.txt')
  check('a file can be created and opened in that folder', await until(page, async () =>
    await row('..research/results.txt').isVisible() && existsSync(created) && readFileSync(created, 'utf8') === '' &&
    await page.locator('.pane .tab.on').filter({ hasText: 'results.txt' }).count() === 1))
  writeFileSync(created, 'Double-dot folder result\n')
  const foundInDots = await page.evaluate((folder) => window.oyakata.searchFolderText(folder, '..research', 'Double-dot folder result'), repo)
  check('that folder can be searched', foundInDots?.matches.length === 1 && foundInDots.matches[0].path === created && foundInDots.matches[0].line === 1)
  const parentSearch = await page.evaluate((folder) => window.oyakata.searchFolderText(folder, '..', 'Double-dot folder result'), repo)
  check('the parent folder still cannot be listed or searched', await listed(repo, '..') === null && parentSearch === null)
  const refused = await page.evaluate(async ({ folder }) => Promise.all([
    window.oyakata.createFolderEntry(folder, 'src', 'main.ts', false),
    window.oyakata.createFolderEntry(folder, 'src', '../escape.txt', false),
    window.oyakata.createFolderEntry(folder, '.git', 'intruder.txt', false),
  ]), { folder: repo })
  check('creation refuses collisions and paths out of the selected folder or into Git metadata',
    refused.map((v) => v.error).join(',') === 'exists,name,unavailable' && readFileSync(join(repo, 'src', 'main.ts'), 'utf8') === 'export const a = 2\n')

  // Rename and move to the trash, from the right-click menu of an entry.
  writeFileSync(join(repo, 'rename-me.txt'), 'rename me\n')
  writeFileSync(join(repo, 'trash-me.txt'), 'trash me\n')
  await until(page, async () => await row('rename-me.txt').isVisible() && await row('trash-me.txt').isVisible())
  await row('rename-me.txt').click({ button: 'right' })
  await menu.getByText('Rename…', { exact: true }).click()
  const renameDialog = page.getByRole('dialog', { name: 'Rename' })
  const renameBox = renameDialog.getByRole('textbox', { name: 'Name' })
  check('rename opens with the current name', await renameBox.inputValue() === 'rename-me.txt')
  check('the box has focus and the name before its extension is selected', await until(page, async () =>
    JSON.stringify(await renameBox.evaluate((el) => [document.activeElement === el, el.selectionStart, el.selectionEnd])) === '[true,0,9]'))
  await renameBox.click()
  await page.keyboard.press(command('Control+A'))
  await page.keyboard.type('src')
  await renameDialog.getByRole('button', { name: 'Rename', exact: true }).click()
  check('a name that is taken is refused, and nothing is written over', await until(page, async () =>
    await renameDialog.getByText('An entry with this name already exists.').isVisible()) && readFileSync(join(repo, 'rename-me.txt'), 'utf8') === 'rename me\n')
  await renameBox.click()
  await page.keyboard.press(command('Control+A'))
  await page.keyboard.type('renamed.txt')
  await renameDialog.getByRole('button', { name: 'Rename', exact: true }).click()
  check('a renamed file keeps its content under the new name, and the tree shows it', await until(page, async () =>
    await row('renamed.txt').isVisible() && !await row('rename-me.txt').isVisible()) &&
    !existsSync(join(repo, 'rename-me.txt')) && readFileSync(join(repo, 'renamed.txt'), 'utf8') === 'rename me\n')
  const refusedRename = await page.evaluate(async ({ folder }) => Promise.all([
    window.oyakata.renameFolderEntry(folder, 'renamed.txt', '../escape.txt'),
    window.oyakata.renameFolderEntry(folder, 'renamed.txt', '.git'),
    window.oyakata.renameFolderEntry(folder, '../outside.txt', 'x.txt'),
    window.oyakata.renameFolderEntry(folder, '.git/config', 'x'),
    window.oyakata.renameFolderEntry(folder, 'missing.txt', 'x.txt'),
    window.oyakata.trashFolderEntry(folder, '../outside.txt'),
    window.oyakata.trashFolderEntry(folder, '.git'),
    window.oyakata.trashFolderEntry(folder, 'missing.txt'),
  ]), { folder: repo })
  check('rename and trash refuse bad names, paths out of the folder, Git metadata and what is not there',
    refusedRename.slice(0, 5).map((v) => v.error).join(',') === 'name,name,unavailable,unavailable,unavailable' &&
    refusedRename.slice(5).every((v) => v === false) && existsSync(join(repo, '.git')) && existsSync(join(repo, 'renamed.txt')))
  await row('trash-me.txt').click({ button: 'right' })
  await menu.getByText('Move to trash…', { exact: true }).click()
  const trashDialog = page.getByRole('dialog', { name: 'Move to trash' })
  check('the trash asks first, naming the file', await trashDialog.getByText('Move “trash-me.txt” to the trash?').isVisible())
  await trashDialog.getByRole('button', { name: 'Close' }).click()
  check('closing the question leaves the file there', existsSync(join(repo, 'trash-me.txt')) && await row('trash-me.txt').isVisible())
  await row('trash-me.txt').click({ button: 'right' })
  await menu.getByText('Move to trash…', { exact: true }).click()
  // The system's trash is not there on every machine this runs on (a service account has none), so
  // the app's call to it is replaced: first one that fails, then one that moves the file aside.
  const trashed = join(userData, 'fake-trash')
  mkdirSync(trashed, { recursive: true })
  await app.evaluate(({ shell }) => { shell.trashItem = async () => { throw new Error('no trash here') } })
  await trashDialog.getByRole('button', { name: 'Move to trash', exact: true }).click()
  check('a trash that fails says so and leaves the file where it is',
    await trashDialog.getByText('The entry could not be moved to the trash.').waitFor({ timeout: 5000 }).then(() => true, () => false) && existsSync(join(repo, 'trash-me.txt')) && await row('trash-me.txt').isVisible())
  await app.evaluate(async ({ shell }, folder) => {
    const { renameSync } = process.mainModule.require('node:fs')
    const { basename, join } = process.mainModule.require('node:path')
    shell.trashItem = async (path) => { renameSync(path, join(folder, basename(path))) }
  }, trashed)
  await trashDialog.getByRole('button', { name: 'Move to trash', exact: true }).click()
  check('confirmed, the file leaves the folder and the tree', await until(page, async () => !await row('trash-me.txt').isVisible()) && !existsSync(join(repo, 'trash-me.txt')))

  writeFileSync(join(repo, 'src', 'deep', 'util.ts'), 'export const u = 1\nFolder needle [test]\n')
  writeFileSync(join(repo, 'README.md'), '# app\nFolder needle [test]\n')
  await row('src').click({ button: 'right' })
  await menu.getByText('Find in folder…', { exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Find in folder' })
  await search.getByRole('textbox', { name: 'Search text' }).fill('needle [test]')
  await search.getByRole('button', { name: 'Search', exact: true }).click()
  const match = search.getByRole('button', { name: /deep\/util\.ts:2/ })
  await match.waitFor()
  check('a literal content search includes descendants and excludes sibling files', await search.getByRole('listitem').count() === 1)
  await shot('files-folder-search.png')
  await match.click()
  check('opening the result brings the matching line into the editor', await until(page, async () =>
    await page.locator('.pane .tab.on').filter({ hasText: 'util.ts' }).count() === 1 &&
    await page.evaluate(() => {
      const editor = document.querySelector('.file-editor .monaco-editor')
      const line = editor?.querySelectorAll('.view-line')[1]
      const caret = editor?.querySelector('.cursors-layer .cursor')
      return !!line && !!caret && Math.abs(line.getBoundingClientRect().top - caret.getBoundingClientRect().top) <= 2
    })))
  const tools = () => page.getByRole('button', { name: 'File editor options', exact: true })
  await tools().click()
  await page.getByText('Inline Git blame', { exact: true }).click()
  await page.locator('.file-editor .view-line').first().click()
  const blamed = page.locator('.file-editor .editor-blame')
  check('the line the cursor is on says who changed it, when and in which commit',
    await until(page, async () => /Test, .+ • first/.test((await blamed.allTextContents()).join('').replace(/\u00a0/g, ' '))), (await blamed.allTextContents()).join(''))
  await shot('files-blame.png')
  await page.locator('.file-editor .view-line').nth(1).click()
  check('a line not committed yet says nothing', await until(page, async () => await blamed.count() === 0))
  // Enter at the end of a committed line: the new one is nobody's, and the line keeps its author.
  await page.locator('.file-editor .view-line').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  check('a line just written says nothing', await until(page, async () => await blamed.count() === 0))
  await page.keyboard.press('ArrowUp')
  check('and the line above it keeps its author', await until(page, async () => await blamed.count() > 0))
  await page.keyboard.press('Control+z')
  await tools().click()
  await page.getByText('Show changes from HEAD', { exact: true }).click()
  const diff = page.getByRole('region', { name: 'Changes from HEAD' })
  check('the file tab compares the live file to HEAD', await until(page, async () => await diff.locator('.diff-line.add').getByText('Folder needle [test]').count() === 1))
  await shot('files-in-tab-diff.png')
  // A long diff, changed at both ends of the file, fills the pane; its end is never cut off.
  const lines = diff.locator('.diff')
  check('a short diff is as high as its lines', await lines.evaluate((el) => el.scrollHeight <= el.clientHeight && el.clientHeight < 200))
  const many = (from) => Array.from({ length: 100 }, (_, i) => `export const n${from + i} = ${i}\n`).join('')
  writeFileSync(join(repo, 'src', 'deep', 'util.ts'), `${many(0)}export const u = 1\n${many(100)}`)
  await until(page, async () => await lines.getByText('n199 =').count() === 1)
  /** Its height, how far its lower edge is from the pane's, and what of its last line and its tools is in sight at its end. */
  const fills = async () => await lines.evaluate((el) => {
    const pane = el.closest('.file-editor-diff')
    const top = el.scrollTop
    el.scrollTop = el.scrollHeight
    const [box, around, last, tools] = [el, pane, el.lastElementChild, pane.querySelector('.diff-tools')].map((e) => e.getBoundingClientRect())
    el.scrollTop = top
    return { height: Math.round(box.height), left: Math.round(around.bottom - box.bottom), last: last.bottom <= box.bottom && last.bottom <= around.bottom, tools: tools.top >= around.top && tools.height > 10, outer: pane.scrollHeight - pane.clientHeight }
  })
  const whole = (f) => f.left >= 0 && f.left <= 14 && f.last && f.tools && f.outer <= 0
  let filled = await fills()
  check('a long one takes the height of the pane', whole(filled) && filled.height > 400, JSON.stringify(filled))
  await shot('files-in-tab-diff-long.png')
  await diff.getByRole('button', { name: 'Next change' }).click()
  await diff.getByRole('button', { name: 'Next change' }).click()
  check('the arrows go to the next change in it', await until(page, async () => await lines.evaluate((el) => {
    const line = [...el.children].find((c) => c.textContent.includes('n100 =')).getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return line.top >= box.top && line.top < box.top + 40
  })))
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const high = await page.evaluate(() => innerHeight)
  // Offered where the pane is wide enough for it.
  const wholePane = page.locator('.pane').filter({ has: diff })
  await wholePane.getByRole('button', { name: 'Maximize' }).click()
  const beside = diff.getByRole('button', { name: 'Before and after side by side' })
  await beside.click()
  filled = await fills()
  check('before and after side by side, it does too', whole(filled) && filled.height > 400 && await lines.evaluate((el) => el.classList.contains('side-by-side')), JSON.stringify(filled))
  await beside.click()
  await app.evaluate(({ BrowserWindow }, [width]) => BrowserWindow.getAllWindows()[0].setSize(width, 480), size)
  await until(page, async () => await page.evaluate(() => innerHeight) < 500)
  filled = await fills()
  check('and in a low window', whole(filled) && filled.height > 60, JSON.stringify(filled))
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height), size)
  await until(page, async () => await page.evaluate(() => innerHeight) === high)
  await wholePane.getByRole('button', { name: 'Restore' }).click()
  await tools().click()
  await page.getByText('Show changes from HEAD', { exact: true }).click()
  check('returning to the editor keeps the file open', !await diff.isVisible() && await page.locator('.file-editor .view-lines').isVisible())
  await page.reload()
  await page.waitForSelector('.pane .xterm')
  check('open or not is remembered', await side.waitFor({ timeout: 5000 }).then(() => true, () => false))
  // Last: a file of the folder outside git, opened beside its session.
  await page.locator('.pane').filter({ hasText: 'Plain' }).click({ position: { x: 40, y: 80 } })
  await row('todo.txt').click()
  const plainPane = page.locator('.pane', { has: page.locator('.tab', { hasText: 'todo.txt' }) })
  await plainPane.getByRole('button', { name: 'File editor options', exact: true }).click()
  await page.getByText('Show changes from HEAD', { exact: true }).click()
  check('outside git, it says the file cannot be compared', await until(page, async () => await plainPane.getByText('This file cannot be compared with HEAD.').count() === 1))

  // Opened while a session is in use, a file goes beside it. Not into the other pane, whose session it
  // would hide: a pane is split off once, and the next ones go there.
  const panes = page.locator('.pane')
  const tabsIn = (pane) => pane.locator('.tab').allTextContents()
  const layoutNow = () => page.evaluate(() => [...document.querySelectorAll('.pane')].map((p) => [Math.round(p.getBoundingClientRect().width), [...p.querySelectorAll('.tab')].map((t) => t.textContent)]))
  // From the two sessions alone, with none of the files opened above.
  for (let open = page.locator('.pane .tab.file-tab'); await open.count();) await open.first().locator('.tab-x').dispatchEvent('click')
  check('there are the two panes of sessions', await until(page, async () => await panes.count() === 2), JSON.stringify(await layoutNow()))
  // The session of the repository, whose files the side panel lists, and the other.
  const sessionPane = page.locator('.pane', { has: page.locator('.tab', { hasText: 'App' }) })
  const otherPane = page.locator('.pane', { has: page.locator('.tab', { hasText: 'Plain' }) })
  const otherBefore = await tabsIn(otherPane)
  const sizeBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const showSession = () => sessionPane.locator('.xterm').click({ position: { x: 20, y: 20 } })
  // Wide enough to split (with no room, it stays where the session is, as before: see layout.test.ts).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(2000, 900))
  await page.waitForTimeout(500)
  // And the pane of the session made wide enough for two: its divider with the other pane dragged along.
  const divider = await page.locator('.divider').first().boundingBox()
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2)
  await page.mouse.down()
  await page.mouse.move(divider.x + 650, divider.y + divider.height / 2, { steps: 6 })
  await page.mouse.up()
  check('the pane of the session has room for a file beside it', await until(page, async () => (await sessionPane.boundingBox()).width >= 966), JSON.stringify(await layoutNow()))
  // The side panel lists the files of the session in use.
  await showSession()
  await until(page, async () => await row('README.md').count() === 1)
  if (!(await row('src/main.ts').count())) await row('src').click()
  await row('README.md').click()
  const readme = page.locator('.pane .tab', { hasText: 'README.md' })
  check('with room, a file opened from a session goes to a pane split off beside it', await until(page, async () => await panes.count() === 3 && await readme.count() === 1 && await sessionPane.locator('.xterm').isVisible() && !(await sessionPane.locator('.tab', { hasText: 'README.md' }).count())), JSON.stringify(await layoutNow()))
  // Known by its place: the next file takes the place of this one, only looked at.
  const filePane = page.locator(`.pane[data-pane-id="${await page.locator('.pane', { has: page.locator('.tab', { hasText: 'README.md' }) }).getAttribute('data-pane-id')}"]`)
  check('and, opened from the side panel, the file takes the focus to be worked on', (await filePane.getAttribute('class')).includes('focused'))
  await showSession()
  await row('src/main.ts').dblclick()
  check('the next one goes to that pane too: no pane more', await until(page, async () => await panes.count() === 3 && await filePane.locator('.tab', { hasText: 'main.ts' }).count() === 1 && await sessionPane.locator('.xterm').isVisible()), JSON.stringify(await layoutNow()))
  await showSession()
  await row('src/report.html').click({ button: 'right' })
  await menu.getByText('Open preview to the side', { exact: true }).click()
  check('and so does a preview', await until(page, async () => await panes.count() === 3 && await filePane.locator('.tab', { hasText: 'Preview of report.html' }).count() === 1), JSON.stringify(await layoutNow()))
  check('the pane of the other session is left as it was', JSON.stringify(await tabsIn(otherPane)) === JSON.stringify(otherBefore), JSON.stringify(await tabsIn(otherPane)))
  // The person brings the other session into the pane of files and looks at it there: files still go to that pane.
  await page.locator('.pane .tab', { hasText: 'Plain' }).dragTo(filePane.locator('.tab', { hasText: 'main.ts' }))
  await until(page, async () => await panes.count() === 2 && await filePane.locator('.tab', { hasText: 'Plain' }).count() === 1)
  const arranged = await tabsIn(filePane)
  await showSession()
  await row('.gitignore').click()
  check('with a session the person moved there shown, the next file still goes to that pane, and nothing is split again', await until(page, async () => await panes.count() === 2 && await filePane.locator('.tab', { hasText: '.gitignore' }).count() === 1), JSON.stringify(await layoutNow()))
  check('and the tabs the person arranged stay where they put them', JSON.stringify((await tabsIn(filePane)).filter((t) => !t.includes('.gitignore'))) === JSON.stringify(arranged), JSON.stringify([arranged, await tabsIn(filePane)]))
  await shot('files-open-beside.png')
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height), sizeBefore)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

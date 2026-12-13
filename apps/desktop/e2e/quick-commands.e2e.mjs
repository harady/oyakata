// Runs hidden against two project folders and a linked checkout made for this check.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const executablePath = createRequire(join(appDir, 'package.json'))('electron')
const data = tempFolder()
const stateFile = join(data, 'state.json')
const project = join(data, 'project folder')
const tree = join(data, 'linked checkout')
const other = join(data, 'other project')
mkdirSync(project)
mkdirSync(other)
mkdirSync(shots, { recursive: true })
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project, windowsHide: true })
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'initial')
git('worktree', 'add', '-q', '-b', 'feature', tree, 'main')
const marker = (file) => process.platform === 'win32'
  ? `Set-Content -LiteralPath '${file}' -Value (Get-Location).Path`
  : `pwd > '${file}'`
writeFileSync(stateFile, JSON.stringify({
  version: 2,
  chosenPermissions: true,
  settings: { quickCommands: {
    quick_legacy: { folder: project, name: 'Legacy command', command: marker('legacy.txt') },
  } },
  sessions: [
    { id: 's_root', vendor: 'shell', cwd: project, title: 'Project', createdAt: 1 },
    { id: 's_tree', vendor: 'shell', cwd: tree, title: 'Worktree', createdAt: 2, existingWorktree: { root: project, path: tree, branch: 'feature' } },
    { id: 's_other', vendor: 'shell', cwd: other, title: 'Other', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_root', tabs: ['s_root', 's_tree', 's_other'] } }],
  activeWorkbenchId: 'wb_main',
}))
const launch = () => electron.launch({
  executablePath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
const saved = () => Object.values(JSON.parse(readFileSync(stateFile, 'utf8')).settings?.quickCommands ?? {})
const until = async (fn, timeout = 15000) => {
  const end = Date.now() + timeout
  do {
    // A file the shell is still writing is locked on Windows (EBUSY): read it again on the next try.
    if (await Promise.resolve().then(fn).catch(() => false)) return true
    await new Promise((done) => setTimeout(done, 150))
  } while (Date.now() < end)
  return false
}

let app
try {
  app = await launch()
  let page = await app.firstWindow()
  const tab = (name) => page.locator('.pane .tab', { hasText: name })
  const menu = () => page.getByRole('dialog', { name: 'Quick commands' })
  const throughTab = async (name) => {
    await tab(name).click({ button: 'right' })
    await page.locator('.tab-menu').getByRole('menuitem', { name: 'Terminal', exact: true }).hover()
    await page.locator('.tab-menu').getByText('Quick commands…', { exact: true }).click()
    await menu().waitFor()
  }
  const throughTerminal = async () => {
    await page.locator('.pane .xterm-screen:visible').click({ button: 'right', position: { x: 30, y: 120 } })
    await menu().waitFor()
  }
  const capture = async (name, area) => {
    const picture = await app.evaluate(async ({ BrowserWindow }, area) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await new Promise((done) => setTimeout(done, 250))
      return (await wc.capturePage(area)).toPNG().toString('base64')
    }, area)
    writeFileSync(join(shots, name), Buffer.from(picture, 'base64'))
  }

  await throughTab('Other')
  assert.equal(await menu().getByRole('button', { name: 'Run Legacy command' }).count(), 0, 'a command without a scope stays in its original project')
  await page.keyboard.press('Escape')
  await throughTab('Worktree')
  await menu().getByRole('button', { name: 'Run Legacy command' }).click()
  const legacyRun = join(tree, 'legacy.txt')
  assert(await until(() => existsSync(legacyRun) && readFileSync(legacyRun, 'utf8').trim() === tree), 'an existing project command runs from a linked worktree')
  await throughTab('Project')
  await menu().getByRole('button', { name: 'Edit Legacy command' }).click()
  assert.equal(await menu().getByLabel('Command scope').inputValue(), 'project', 'a command without the new setting edits as a project command')
  await menu().getByRole('button', { name: 'Save', exact: true }).click()
  assert(await until(() => saved().length === 1 && saved()[0].folder === project && !('global' in saved()[0])), 'saving keeps the legacy project command in its existing form')
  page.once('dialog', (dialog) => dialog.accept())
  await menu().getByRole('button', { name: 'Delete Legacy command' }).click()
  assert(await until(() => saved().length === 0), 'the old command can also be deleted')
  console.log('PASS a saved project command without the new setting keeps its scope and runs')

  assert.equal(await menu().getByRole('button', { name: 'Select all', exact: true }).count(), 0)
  assert.equal(await menu().getByRole('button', { name: 'Jump to latest' }).count(), 0)
  await menu().getByRole('button', { name: 'Add command…' }).click()
  await menu().getByRole('textbox', { name: 'Name', exact: true }).fill('Record folder')
  await menu().getByRole('textbox', { name: 'Shell command' }).fill(marker('run.txt'))
  await menu().getByRole('button', { name: 'Save', exact: true }).click()
  assert(await until(() => saved().length === 1 && saved()[0].folder === project), 'the setting is saved for the project folder')
  assert(!existsSync(join(project, 'run.txt')), 'saving a command does not execute it')
  await capture('quick-commands.png')

  await page.keyboard.press('Escape')
  await throughTab('Other')
  assert.equal(await menu().getByRole('button', { name: 'Run Record folder' }).count(), 0, 'unrelated projects have their own list')
  await menu().getByRole('button', { name: 'Add command…' }).click()
  await menu().getByRole('textbox', { name: 'Name', exact: true }).fill('Record any folder')
  await menu().getByRole('textbox', { name: 'Shell command' }).fill(marker('global.txt'))
  await menu().getByLabel('Command scope').selectOption('global')
  const previewAddress = 'http://localhost:3210/'
  await menu().getByRole('textbox', { name: 'Local preview address' }).fill(previewAddress)
  await menu().getByRole('button', { name: 'Save', exact: true }).click()
  assert(await until(() => saved().some((c) => c.name === 'Record any folder' && c.global === true &&
    c.folder === undefined && c.previewUrl === previewAddress)), 'the command and its preview address are saved for all projects')
  await menu().getByRole('button', { name: 'Run Record any folder' }).click()
  const globalRun = join(other, 'global.txt')
  assert(await until(() => existsSync(globalRun) && readFileSync(globalRun, 'utf8').trim() === other), 'the global command uses the folder it was run from')
  await throughTab('Worktree')
  assert.equal(await menu().getByRole('button', { name: 'Run Record any folder' }).count(), 1, 'another project has the global command as well')
  await menu().getByRole('button', { name: 'Run Record folder' }).click()
  await tab('Record folder').waitFor()
  assert.equal(await page.locator('.layout-root .pane').count(), 1, 'the command opens a tab in the same pane')
  const run = join(tree, 'run.txt')
  assert(await until(() => existsSync(run) && readFileSync(run, 'utf8').trim() === tree), 'the command runs in the selected worktree')
  assert(!existsSync(join(project, 'run.txt')), 'the same command does not run in the project root')
  console.log('PASS the tab menu runs a saved command in a new terminal in the selected worktree')

  await tab('Project').click()
  await throughTerminal()
  await menu().getByRole('button', { name: 'Edit Record folder' }).click()
  await menu().getByRole('textbox', { name: 'Name', exact: true }).fill('Record from terminal')
  await menu().getByRole('textbox', { name: 'Shell command' }).fill(marker('insert.txt'))
  await menu().getByRole('button', { name: 'Save', exact: true }).click()
  await menu().getByRole('button', { name: 'Insert Record from terminal' }).click()
  await menu().waitFor({ state: 'hidden' })
  const inserted = join(project, 'insert.txt')
  await page.waitForTimeout(700)
  assert(!existsSync(inserted), 'insertion does not press Enter')
  await page.keyboard.press('Enter')
  assert(await until(() => existsSync(inserted) && readFileSync(inserted, 'utf8').trim() === project), 'the inserted command runs in the existing terminal after Enter')
  console.log('PASS the terminal menu edits and inserts a command without submitting it')

  const sample = process.platform === 'win32'
    ? '1..225 | ForEach-Object { "sample line $_" }'
    : 'for i in $(seq 1 225); do echo "sample line $i"; done'
  await page.keyboard.insertText(sample)
  await page.keyboard.press('Enter')
  await page.locator('.pane .xterm-rows:visible').getByText('sample line 225', { exact: true }).waitFor()
  await throughTerminal()
  await menu().getByRole('button', { name: 'Copy recent output' }).click()
  const readClipboard = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  assert(await until(async () => (await readClipboard())?.includes('sample line 225')), 'the latest output was copied')
  const copied = await readClipboard()
  assert(!copied.split('\n').includes('sample line 1'), 'the oldest lines were left out')
  assert(copied.length <= 16_000, 'the output fits the clipboard limit for this action')
  console.log('PASS the terminal menu copies a bounded amount of the terminal’s recent output')

  await throughTerminal()
  const { x, y, width, height } = await menu().boundingBox()
  await capture('terminal-output-actions.png', { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) })
  await menu().getByRole('button', { name: 'Select all', exact: true }).click()
  const selection = await page.locator('.pane .xterm:visible').evaluate((terminal) => {
    const clipboardData = new DataTransfer()
    terminal.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
    return clipboardData.getData('text/plain').split(/\r?\n/)
  })
  assert(selection.includes('sample line 1') && selection.includes('sample line 225'), 'selection includes retained lines outside the viewport')
  assert(await page.locator('.pane .xterm-helper-textarea:visible').evaluate((input) => document.activeElement === input))

  await page.keyboard.press('Shift+PageUp')
  const latestLine = page.locator('.pane .xterm-rows:visible').getByText('sample line 225', { exact: true })
  await latestLine.waitFor({ state: 'hidden' })
  await throughTerminal()
  await menu().getByRole('button', { name: 'Jump to latest' }).click()
  await latestLine.waitFor()
  assert(await page.locator('.pane .xterm-helper-textarea:visible').evaluate((input) => document.activeElement === input))
  console.log('PASS the terminal menu selects retained output and scrolls back to the latest line')

  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await throughTab('Project')
  await menu().getByRole('button', { name: 'Run Record from terminal' }).waitFor()
  page.once('dialog', (dialog) => dialog.accept())
  await menu().getByRole('button', { name: 'Delete Record from terminal' }).click()
  assert(await until(() => saved().length === 1 && saved()[0].global === true), 'only the project command was deleted')
  assert.equal(await menu().getByRole('button', { name: 'Run Record from terminal' }).count(), 0)
  await menu().getByRole('button', { name: 'Edit Record any folder' }).click()
  assert.equal(await menu().getByLabel('Command scope').inputValue(), 'global', 'the saved scope is restored when editing')
  assert.equal(await menu().getByRole('textbox', { name: 'Local preview address' }).inputValue(), previewAddress, 'the saved preview address is restored when editing')
  console.log('PASS the edited command survives an app restart and can be deleted')
} finally {
  await app?.close().catch(() => {})
}

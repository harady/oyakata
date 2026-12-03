// Opens the configured shell beside an inactive session even while a file is in view.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const repo = join(userData, 'repo')
const checkout = join(userData, 'checkout')
const folder = join(checkout, 'packages', 'frontend')
const shell = join(userData, 'shell.mjs')
const agent = join(userData, 'agent.mjs')
const file = join(repo, 'notes.txt')
const fileTab = `file:${file}`
const shotsDir = resolve(appDir, '../../.scratch/e2e')
const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true })
mkdirSync(repo)
git('init', '-q', '-b', 'main')
git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Initial version')
git('worktree', 'add', '-q', '-b', 'topic', checkout)
mkdirSync(folder, { recursive: true })
writeFileSync(file, 'A file in a different folder.\n')
writeFileSync(shell, `
import { writeFileSync } from 'node:fs'
writeFileSync('shell-probe.json', JSON.stringify(process.argv.slice(2)))
process.stdout.write('Configured shell ready\\r\\n')
process.stdin.resume()
`)
writeFileSync(agent, 'process.stdin.resume()\n')
const worktree = { root: repo, path: checkout, branch: 'topic' }
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 'agent', vendor: 'claude', cwd: folder, title: 'Worktree session', worktree, createdAt: 1 },
    { id: 'active', vendor: 'shell', cwd: repo, title: 'Active session', createdAt: 2 },
    { id: 'other', vendor: 'shell', cwd: repo, title: 'Other pane', createdAt: 3 },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: {
    kind: 'split', id: 'layout', direction: 'row', sizes: [0.5, 0.5],
    children: [
      { kind: 'pane', id: 'left', sessionId: fileTab, tabs: ['agent', 'active', fileTab] },
      { kind: 'pane', id: 'right', sessionId: 'other' },
    ],
  } }],
  activeWorkbenchId: 'wb_main',
  settings: { shell: `"${process.execPath}" "${shell}" "configured shell argument"`, commands: { claude: `node '${agent}'` } },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  const source = page.locator('.tab').filter({ hasText: 'Worktree session' })
  const pane = page.locator('.pane').filter({ has: source })
  assert.equal(await source.getAttribute('aria-selected'), 'false')
  assert.equal(await pane.locator('.tab[aria-selected="true"] .tab-title').textContent(), 'notes.txt')
  await source.click({ button: 'right' })
  const open = page.getByRole('menuitemradio', { name: 'Open terminal here', exact: true })
  await open.waitFor()
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 400))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  mkdirSync(shotsDir, { recursive: true })
  writeFileSync(join(shotsDir, 'open-shell-tab.png'), Buffer.from(png, 'base64'))
  await open.click()
  await pane.locator('.tab[aria-selected="true"][data-vendor="shell"]').filter({ hasText: 'Shell · frontend' }).waitFor()
  assert.deepEqual(await pane.locator('.tab-title').allTextContents(), ['Worktree session', 'Shell · frontend', 'Active session', 'notes.txt'])
  assert.equal(await page.locator('.pane').count(), 2)

  const probe = join(folder, 'shell-probe.json')
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  const session = () => saved().sessions.find((s) => s.title === 'Shell · frontend')
  for (const end = Date.now() + 15_000; (!existsSync(probe) || !session()) && Date.now() < end;) await delay(150)
  assert.ok(existsSync(probe), (await pane.locator('.xterm-rows').allTextContents()).join('\n'))
  assert.deepEqual(JSON.parse(readFileSync(probe, 'utf8')), ['configured shell argument'])
  assert.equal(session().vendor, 'shell')
  assert.equal(session().cwd, folder)
  assert.deepEqual(session().worktree, worktree)
  console.log('PASS Open terminal here uses the configured shell in the inactive tab’s actual worktree folder, beside that tab')

  // Give the split panes room to show their folders and branch labels at any screen size.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.5))
  const clipboard = () => app.evaluate(() => globalThis.oyakataTestClipboard)
  const copied = async (expected) => {
    for (const end = Date.now() + 5000; Date.now() < end;) {
      if (await clipboard() === expected) return
      await delay(50)
    }
    assert.equal(await clipboard(), expected)
  }
  git('-C', checkout, 'switch', '-q', '-c', 'current-topic')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const currentBranch = pane.getByRole('button', { name: 'Copy branch name: current-topic', exact: true })
  await currentBranch.click()
  await copied('current-topic')
  git('-C', checkout, 'switch', '-q', '-c', 'while-focused')
  await currentBranch.click()
  await copied('while-focused')
  await pane.getByRole('button', { name: 'Copy branch name: while-focused', exact: true }).waitFor()

  await pane.getByRole('tab', { name: 'Active session' }).click()
  const mainBranch = pane.getByRole('button', { name: 'Copy branch name: main', exact: true })
  await mainBranch.click()
  await copied('main')
  await app.evaluate(() => { globalThis.oyakataTestClipboard = 'unchanged' })
  git('switch', '-q', '--detach')
  await mainBranch.click()
  await pane.locator('.p-branch.detached').waitFor()
  assert.equal(await clipboard(), 'unchanged')
  assert.equal(await pane.getByRole('button', { name: /^Copy branch name:/ }).count(), 0)
  console.log('PASS The pane header reads the current branch at click time, including after a switch without refocusing, and keeps the clipboard on a detached HEAD')

  const previousShell = session()
  await pane.getByRole('tab', { name: 'Shell · frontend' }).click()
  await page.keyboard.press('Control+t')
  await pane.locator('.tab[aria-selected="true"][data-vendor="shell"]').filter({ hasText: 'Shell · frontend' }).waitFor()
  const addedShell = () => saved().sessions.find((s) => s.title === previousShell.title && s.id !== previousShell.id)
  for (const end = Date.now() + 5000; !addedShell() && Date.now() < end;) await delay(50)
  assert.equal(addedShell()?.cwd, folder)
  assert.deepEqual(addedShell()?.worktree, worktree)
  assert.deepEqual(await pane.locator('.tab-title').allTextContents(), ['Worktree session', 'Shell · frontend', 'Shell · frontend', 'Active session', 'notes.txt'])
  assert.equal(await page.locator('.pane').count(), 2)
  console.log('PASS Ctrl+T opens a terminal tab in the current worktree and pane')

  if (process.platform === 'win32') {
    const plus = pane.getByRole('button', { name: 'New session in this pane', exact: true })
    await plus.press('ArrowDown')
    const options = page.getByRole('menu', { name: 'New tab options' })
    await options.getByRole('menuitem', { name: 'Open terminal with…' }).press('Enter')
    const presets = page.getByRole('menu', { name: 'Open terminal with…' })
    await presets.getByRole('menuitem', { name: 'Windows PowerShell' }).waitFor()
    const presetsImage = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.invalidate()
      await new Promise((resolve) => setTimeout(resolve, 400))
      return (await contents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, 'open-shell-with-preset.png'), Buffer.from(presetsImage, 'base64'))
    await presets.getByRole('menuitem', { name: 'Command Prompt' }).press('Enter')
    const prompt = pane.getByRole('tab', { name: 'Command Prompt', exact: true })
    await prompt.waitFor()
    assert.equal(await prompt.getAttribute('aria-selected'), 'true')
    await pane.locator('.xterm-rows').getByText(/Microsoft Windows/).waitFor()
    const chosen = () => saved().sessions.find((item) => item.title === 'Command Prompt')
    for (const end = Date.now() + 5000; !chosen() && Date.now() < end;) await delay(50)
    assert.equal(chosen()?.windowsShell, 'cmd')
    assert.equal(chosen()?.cwd, folder)
    assert.deepEqual(chosen()?.worktree, worktree)
    assert.equal(saved().settings.shell, `"${process.execPath}" "${shell}" "configured shell argument"`)
    await prompt.getByRole('button', { name: 'Close tab Command Prompt' }).click()
    console.log('PASS A shell chosen from the pane plus opens in the same worktree without changing the configured shell')
  }

  for (const [direction, axis] of [['right', 'x'], ['down', 'y']]) {
    const ids = new Set(saved().sessions.map((s) => s.id))
    await pane.getByRole('tab', { name: 'Shell · frontend' }).last().click({ button: 'right' })
    await page.getByRole('menuitemradio', { name: 'Split terminal ' + direction, exact: true }).click()
    const target = page.locator('.pane.focused')
    await target.getByRole('tab', { name: 'Shell · frontend' }).waitFor()
    const placed = await target.boundingBox()
    const origin = await pane.boundingBox()
    assert.ok(placed && origin && placed[axis] > origin[axis])
    const split = () => saved().sessions.find((s) => !ids.has(s.id))
    for (const end = Date.now() + 5000; !split() && Date.now() < end;) await delay(50)
    assert.equal(split()?.cwd, folder)
    assert.deepEqual(split()?.worktree, worktree)
  }
  assert.equal(await page.locator('.pane').count(), 4)
  assert.equal(await pane.getByRole('tab', { name: 'Shell · frontend' }).count(), 2)
  console.log('PASS Split terminal opens a separate configured shell right or down in the selected worktree')
} finally {
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}

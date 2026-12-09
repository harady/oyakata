// The visited conversations of a window, including visits across workbenches.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const standIn = join(userData, 'waiting-agent.mjs')
writeFileSync(standIn, "process.stdout.write('stand-in agent ready\\r\\n'); process.stdin.resume()\n")
const session = (id, title) => ({ id, title, vendor: 'claude', view: 'terminal', cwd: userData, createdAt: 1 })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [session('s_alpha', 'Conversation alpha'), session('s_beta', 'Conversation beta'), session('s_docs', 'Conversation docs'), { ...session('s_chat', 'Conversation chat'), view: 'chat' }],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_alpha', tabs: ['s_alpha', 's_beta'] } },
    { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_docs', sessionId: 's_docs' } },
    { id: 'wb_split', name: 'Split desk', layout: {
      kind: 'split', id: 'split_desk', direction: 'row', sizes: [0.5, 0.5],
      children: [
        { kind: 'pane', id: 'p_alpha', sessionId: 's_alpha' },
        { kind: 'pane', id: 'p_beta', sessionId: 's_beta', tabs: ['s_beta', 's_docs'] },
      ],
    } },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${standIn}'` } },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_FOLD_AFTER_MS: '250', CLAUDE_CONFIG_DIR: join(userData, 'claude') },
})

try {
  let page = await app.firstWindow()
  const selected = (name) => page.locator('.pane .tab.on', { hasText: `Conversation ${name}` })
  const expectTab = (name) => selected(name).waitFor({ timeout: 5_000 })
  const mouse = async (direction) => {
    if (process.platform === 'darwin') {
      await page.locator('.pane').dispatchEvent('auxclick', { button: direction === 'backward' ? 3 : 4 })
    } else {
      await app.evaluate(({ BrowserWindow }, cmd) => {
        BrowserWindow.getAllWindows()[0].emit('app-command', { preventDefault() {} }, `browser-${cmd}`)
      }, direction)
    }
  }
  // The first page takes longer to come up than the steps after it, on a busy computer.
  await selected('alpha').waitFor({ timeout: 30_000 })
  await page.locator('.pane .tab', { hasText: 'Conversation beta' }).click()
  await expectTab('beta')
  await page.keyboard.press(command('Control+J'))
  const jump = page.locator('.jump-palette input')
  await jump.fill('Conversation docs')
  await jump.press('Enter')
  await expectTab('docs')

  const terminal = page.locator('.pane .xterm:visible')
  await terminal.click()
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.xterm')))
  await page.keyboard.press('Control+BracketLeft')
  assert.equal(await selected('docs').count(), 1, 'Ctrl+[ stays in the terminal')
  await mouse('backward')
  await expectTab('beta')
  await terminal.click()
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.xterm')))
  await page.keyboard.press('Control+BracketRight')
  assert.equal(await selected('beta').count(), 1, 'Ctrl+] stays in the terminal')
  await selected('beta').focus()
  await page.keyboard.press(command('Control+BracketRight'))
  await expectTab('docs')

  await selected('docs').focus()
  await page.keyboard.press(command('Control+BracketLeft'))
  await expectTab('beta')
  await selected('beta').focus()
  await page.keyboard.press(command('Control+BracketLeft'))
  await expectTab('alpha')
  const betaTab = page.locator('.pane .tab', { hasText: 'Conversation beta' })
  await betaTab.click({ button: 'middle', timeout: 5_000 })
  await mouse('forward')
  await expectTab('docs')
  await mouse('backward')
  await expectTab('alpha')
  assert.equal(await betaTab.count(), 0, 'closed tabs are skipped')
  console.log('PASS keys and mouse visit conversations across workbenches, preserve terminal control input, and skip closed tabs')

  if (process.platform === 'win32' || process.platform === 'darwin') {
    const foldAndReopen = async () => {
      const folded = page.waitForEvent('close', { timeout: 15_000 })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await folded
      const reopened = app.waitForEvent('window', { timeout: 15_000 })
      await app.evaluate(() => globalThis.oyakataTestTray.open())
      page = await reopened
    }

    await foldAndReopen()
    await expectTab('alpha')
    await selected('alpha').focus()
    await page.keyboard.press(command('Control+BracketRight'))
    await expectTab('docs')
    console.log('PASS the same window can still go forward after folding to the tray')

    await page.locator('.workbench', { has: page.getByText('Split desk', { exact: true }) }).click()
    const splitTab = (name) => page.locator('.pane').nth(1).locator('.tab', { hasText: `Conversation ${name}` })
    await splitTab('beta').click()
    await splitTab('docs').click()
    // The click gives the keyboard to the tab's terminal once it is drawn, which can come after the
    // tab is focused below and would take Ctrl+[ into the terminal.
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('.xterm')))
    await splitTab('docs').focus()
    await page.keyboard.press(command('Control+BracketLeft'))
    await expectTab('beta')
    await expectTab('alpha')
    await foldAndReopen()
    await expectTab('beta')
    await splitTab('beta').focus()
    await page.keyboard.press(command('Control+BracketRight'))
    await expectTab('docs')
    await expectTab('alpha')
    console.log('PASS folding from the second pane preserves its forward history and both panes')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.press(command('Control+J'))
  const latestJump = page.locator('.jump-palette input')
  await latestJump.fill('Conversation chat')
  await page.getByRole('option', { name: /Conversation chat/ }).click()
  await expectTab('chat')
  const arrival = page.locator('.pane-arrival')
  await arrival.waitFor({ timeout: 5_000 })
  assert.match(await arrival.evaluate((ring) => ring.closest('.pane').querySelector('.tab.on').textContent), /Conversation chat/)
  assert.equal(await arrival.evaluate((ring) => getComputedStyle(ring).animationName), 'none')
  assert.equal(await page.locator('.pane-arrival').count(), 1)
  const snapshots = resolve(appDir, '../../.scratch/e2e')
  mkdirSync(snapshots, { recursive: true })
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(snapshots, 'navigation-arrival.png'), Buffer.from(png, 'base64'))
  await arrival.waitFor({ state: 'detached', timeout: 5000 })
  console.log('PASS a palette jump marks only its chat pane briefly, with no animation under reduced motion')
} finally {
  await app.close()
}

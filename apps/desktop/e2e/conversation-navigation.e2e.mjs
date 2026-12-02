// The visited conversations of a window, including visits across workbenches.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const standIn = join(userData, 'waiting-agent.mjs')
writeFileSync(standIn, "process.stdout.write('stand-in agent ready\\r\\n'); process.stdin.resume()\n")
const session = (id, title) => ({ id, title, vendor: 'claude', view: 'terminal', cwd: userData, createdAt: 1 })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [session('s_alpha', 'Conversation alpha'), session('s_beta', 'Conversation beta'), session('s_docs', 'Conversation docs')],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_alpha', tabs: ['s_alpha', 's_beta'] } },
    { id: 'wb_docs', name: 'Docs', layout: { kind: 'pane', id: 'p_docs', sessionId: 's_docs' } },
  ],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${standIn}'` } },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude') },
})

try {
  const page = await app.firstWindow()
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
  await expectTab('alpha')
  await page.locator('.pane .tab', { hasText: 'Conversation beta' }).click()
  await expectTab('beta')
  await page.keyboard.press('Control+J')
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
  await page.keyboard.press('Control+BracketRight')
  await expectTab('docs')

  await selected('docs').focus()
  await page.keyboard.press('Control+BracketLeft')
  await expectTab('beta')
  await selected('beta').focus()
  await page.keyboard.press('Control+BracketLeft')
  await expectTab('alpha')
  const betaTab = page.locator('.pane .tab', { hasText: 'Conversation beta' })
  await betaTab.click({ button: 'middle', timeout: 5_000 })
  await mouse('forward')
  await expectTab('docs')
  await mouse('backward')
  await expectTab('alpha')
  assert.equal(await betaTab.count(), 0, 'closed tabs are skipped')
  console.log('PASS keys and mouse visit conversations across workbenches, preserve terminal control input, and skip closed tabs')
} finally {
  await app.close()
}

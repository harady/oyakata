// Start with a draft and view preference saved by a file page, then open the built app twice.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executablePath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work)
const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') }
const draft = 'Unfinished task 🍏\n"second line"'

// A different file in the same profile, as it would be after updating an installation.
const earlier = join(userData, 'earlier.cjs')
writeFileSync(join(userData, 'index.html'), '<!doctype html><title>Earlier page</title>')
writeFileSync(earlier, `
  const { app, BrowserWindow } = require('electron')
  app.setPath('userData', process.env.OYAKATA_USER_DATA)
  app.whenReady().then(() => {
    const win = new BrowserWindow({ show: false })
    win.loadFile(require('node:path').join(__dirname, 'index.html'))
  })
`)
const previous = await electron.launch({ executablePath, args: [earlier], env })
try {
  const page = await previous.firstWindow()
  await page.waitForURL('file:**/index.html')
  await page.evaluate((text) => {
    localStorage.setItem('oyakata.chatDrafts', JSON.stringify({ 's-chat': text }))
    localStorage.setItem('oyakata.sidebarWidth', '316')
    localStorage.setItem('oyakata:started-shell:s-shell', 'bash.exe')
    localStorage.setItem('unrelated', 'leave here')
  }, draft)
} finally {
  await closeApp(previous)
}

const script = join(userData, 'stand-in.mjs')
writeFileSync(script, 'process.stdin.resume()')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-chat' } }],
  sessions: [{ id: 's-chat', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, chosenPermission: 'default' }],
  settings: { commands: { claude: `node "${script}"` } },
}))

for (const first of [true, false]) {
  const app = await electron.launch({ executablePath, args: [appDir], env })
  try {
    const page = await app.firstWindow()
    const box = page.locator('.chat[data-session-id="s-chat"] .composer textarea')
    await box.waitFor({ timeout: 30_000 })
    assert.equal(await page.evaluate(() => location.origin), 'oyakata-app://desktop')
    assert.equal(await page.evaluate(() => localStorage.getItem('unrelated')), null)
    assert.equal(await box.inputValue(), first ? draft : '')
    assert.equal(await page.evaluate(() => localStorage.getItem('oyakata.sidebarWidth')), first ? '316' : '280')
    assert.equal(await page.evaluate(() => localStorage.getItem('oyakata:started-shell:s-shell')), 'bash.exe')
    if (first) {
      const printed = await app.evaluate(async ({ BrowserWindow }) => {
        const pdf = await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})
        return pdf.subarray(0, 5).toString()
      })
      assert.equal(printed, '%PDF-')
      console.log('PASS the first window has the previous draft and preference and can print to PDF')
      await box.fill('')
      await page.evaluate(() => {
        localStorage.removeItem('oyakata.chatDrafts')
        localStorage.setItem('oyakata.sidebarWidth', '280')
      })
    } else {
      console.log('PASS the draft stays deleted and the new preference survives a restart')
    }
  } finally {
    await closeApp(app)
  }
}

// A new installation has nothing to bring across: no hidden page is opened to look for it.
const fresh = await electron.launch({ executablePath, args: [appDir], env: { ...env, OYAKATA_USER_DATA: tempFolder() } })
try {
  const page = await fresh.firstWindow()
  await page.locator('.sidebar').waitFor({ timeout: 30_000 })
  await fresh.evaluate(({ app }) => {
    globalThis.pagesMade = 0
    app.on('web-contents-created', () => { globalThis.pagesMade++ })
  })
  assert.deepEqual(await page.evaluate(() => window.oyakata.previousPageStorage()), [])
  assert.equal(await fresh.evaluate(() => globalThis.pagesMade), 0)
  console.log('PASS a new installation opens no page to look for earlier storage')
} finally {
  await closeApp(fresh)
}

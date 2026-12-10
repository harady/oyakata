// Five tabs in a split pane, including short names and names with the same prefix.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(desktop, '../../.scratch/e2e')
const data = tempFolder('pane-tab-overflow-')
const sessions = ['API', 'Client · Accessibility', 'Client · Translations', 'UI', 'Client · Notifications'].map((title, i) => ({
  id: `s_${i}`, title, vendor: 'shell', cwd: data, createdAt: i,
}))
const tabs = sessions.map(s => s.id)
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, sessions, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Workspace', layout: { kind: 'split', id: 'split', direction: 'row', sizes: [1, 1], children: [
    { kind: 'pane', id: 'left', sessionId: tabs[0], tabs },
    { kind: 'pane', id: 'right', sessionId: null },
  ] } }],
}))
const app = await electron.launch({
  executablePath: createRequire(join(desktop, 'package.json'))('electron'), args: [desktop],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const page = await app.firstWindow()
  const header = page.locator('.pane-head.tabbed')
  const last = header.getByRole('tab').last()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1150, 700))
  await last.click()
  await page.waitForFunction(() => document.querySelector('.tab.on .tab-title')?.textContent === 'Client · Notifications')
  assert.equal(await header.getByRole('tab').count(), 5)
  const rect = await header.boundingBox()
  const image = await app.evaluate(async ({ BrowserWindow }, rect) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise(resolve => setTimeout(resolve, 400))
    return (await wc.capturePage(rect)).toPNG().toString('base64')
  }, { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.floor(rect.width), height: Math.ceil(rect.height) })
  mkdirSync(shots, { recursive: true })
  writeFileSync(join(shots, 'pane-tab-overflow.png'), Buffer.from(image, 'base64'))
} finally {
  await app.close()
}

// A document that needs another app says so. The same folder is used in both languages.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { common } from '../src/renderer/src/ja/common.ts'
import { changes } from '../src/renderer/src/ja/changes.ts'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executablePath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })

for (const language of ['en', 'ja']) {
  const ja = language === 'ja'
  const data = tempFolder()
  const work = join(data, 'Documents')
  mkdirSync(work)
  // Only the distinction between binary and text matters to this message.
  for (const name of ['Plan.docx', 'Orders.XLSX', 'Sample.bin']) writeFileSync(join(work, name), Buffer.from([0x50, 0x4b, 3, 4, 0]))
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 2,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Documents', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_work' } }],
    activeWorkbenchId: 'wb',
  }))

  const app = await electron.launch({ executablePath, args: [appDir, ...rootArgs], env: {
    ...process.env, OYAKATA_HIDDEN: '1', OYAKATA_USER_DATA: data, OYAKATA_LANGUAGE: language,
  } })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    await page.locator('.pane .xterm').first().waitFor()
    await page.locator('.topbar .side-toggle').click()
    const row = name => page.locator(`.file-tree .file-row[data-path="${name}"]`)
    const panel = page.locator('.file-not-shown:visible')
    for (const name of ['Plan.docx', 'Orders.XLSX', 'Sample.bin']) {
      await row(name).click()
      await page.locator('.file-tab.on', { hasText: name }).waitFor()
      const expected = name.endsWith('.bin')
        ? (ja ? 'このファイルは文字のファイルではありません。' : 'This file is not text.')
        : (ja ? 'この形式のファイルはここではプレビューできません。' : 'This file format cannot be previewed here.')
      await panel.getByText(expected, { exact: true }).waitFor()
      if (name.endsWith('.bin')) continue
      await captureWindow(app, join(shots, 'document-' + name + '-' + language + '.png'))
      await panel.getByRole('button', { name: ja ? 'ほかのアプリで開く' : 'Open in another app' }).click()
      for (const end = Date.now() + 5000; Date.now() < end; await page.waitForTimeout(50)) {
        if (await app.evaluate(() => globalThis.oyakataTestOpened?.path) === join(work, name)) break
      }
      assert.deepEqual(await app.evaluate(() => globalThis.oyakataTestOpened), { path: join(work, name), how: 'opened' })
    }
    console.log('PASS', language, 'document previews explain when to open another app')
    const side = page.locator('.right-side')
    await side.getByRole('tab', { name: ja ? common.Changes : 'Changes', exact: true }).click()
    const outside = 'This folder is not in a Git repository, so it has no changes to show.'
    await side.getByText(ja ? changes[outside] : outside, { exact: true }).waitFor()
    const scope = 'Show uncommitted changes'
    assert.equal(await side.locator('label.changes-review').filter({ hasText: ja ? changes[scope] : scope }).count(), 0)
    assert.equal(await side.locator('select option[value="unstaged"]').count(), 0)
    await captureWindow(app, join(shots, 'document-changes-' + language + '.png'))
    console.log('PASS', language, 'a folder outside Git has no staging filter')
  } finally {
    await closeApp(app)
  }
}

// The terminal's HTML link can open the static preview and hand off to the browser.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shownKeys } from './commandKey.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const project = join(userData, 'project')
mkdirSync(project)
writeFileSync(join(project, 'report.html'), '<title>Project report</title><h1>Results</h1><script>document.title = "Interactive report"</script>')
const standIn = join(userData, 'shell.mjs')
writeFileSync(standIn, "process.stdout.write('./report.html\\r\\n')\nprocess.stdin.resume()\n")
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: project, title: 'Project terminal', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_shell' } }],
  activeWorkbenchId: 'wb_main',
  settings: { shell: '"' + process.execPath + '" "' + standIn + '"' },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})

try {
  const page = await app.firstWindow()
  const line = page.locator('.pane .xterm-rows > div', { hasText: './report.html' })
  await line.waitFor()
  const at = await line.evaluate((el) => {
    const cursor = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = cursor.nextNode(); node; node = cursor.nextNode()) {
      if (!node.length) continue
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(node, 1)
      const box = range.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    return null
  })
  assert.ok(at)
  await page.mouse.move(at.x, at.y)
  await page.locator(`.pane .term-host[title="${shownKeys('Ctrl+click to open')}"]`).waitFor()
  await page.mouse.click(at.x, at.y, { button: 'right' })
  const link = page.getByRole('menu', { name: 'Link' })
  await link.getByText('Open in Oyakata', { exact: true }).waitFor()
  await link.getByText('Open preview to the side', { exact: true }).click()

  const preview = page.getByRole('tab', { name: /Preview of report.html/ })
  const previewPane = page.locator('.pane', { has: preview })
  await preview.waitFor()
  const terminalPane = page.locator('.pane', { has: page.getByRole('tab', { name: /Project terminal/ }) })
  assert.ok(await terminalPane.locator('.xterm').isVisible())
  assert.equal(await page.locator('.pane').count(), 2)

  const previewTitle = () => app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().find((w) => w.getURL().startsWith('oyakata-preview:'))?.getTitle())
  for (const end = Date.now() + 15_000; Date.now() < end && await previewTitle() !== 'Project report';) await page.waitForTimeout(150)
  assert.equal(await previewTitle(), 'Project report')
  console.log('PASS The HTML link opens a static preview beside the terminal without running its script')
  writeFileSync(join(project, 'report.html'), '<title>Rewritten report</title><h1>Results</h1>')
  for (const end = Date.now() + 15_000; Date.now() < end && await previewTitle() !== 'Rewritten report';) await page.waitForTimeout(150)
  assert.equal(await previewTitle(), 'Rewritten report')
  console.log('PASS The preview reloads when its file is rewritten')
  writeFileSync(join(project, 'report.html'), '<title>Project report</title><h1>Results</h1><script>document.title = "Interactive report"</script>')
  for (const end = Date.now() + 15_000; Date.now() < end && await previewTitle() !== 'Project report';) await page.waitForTimeout(150)
  assert.equal(await previewTitle(), 'Project report')
  const thumbnail = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((done) => setTimeout(done, 400))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  const shots = join(appDir, '../..', '.scratch', 'e2e')
  mkdirSync(shots, { recursive: true })
  writeFileSync(join(shots, 'terminal-html-preview.png'), Buffer.from(thumbnail, 'base64'))

  await previewPane.getByRole('button', { name: 'Open in Oyakata browser', exact: true }).click()
  await previewPane.getByRole('tab', { name: /Interactive report/ }).waitFor()
  console.log('PASS The same document runs its script when opened in the browser')
} finally {
  await app.close().catch(() => {})
}
// The Files tree and a chat link share a local PDF tab without losing the reading position.
import assert from 'node:assert/strict'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

// As the page's address has it: the Mac's temporary folder is reached through a link.
const userData = realpathSync(tempFolder())
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const folder = join(userData, 'working files')
const doc = join(folder, 'report.pdf')
const url = pathToFileURL(doc).href
const outside = join(userData, 'outside.pdf')
const standIn = join(userData, 'agent.mjs')
const config = join(userData, 'claude-home')
const transcript = join(config, 'projects', 'sample')
const conversation = '3b0abe8c-06b3-42f7-b94a-a3ae2aac5417'
mkdirSync(folder)
mkdirSync(transcript, { recursive: true })
writeFileSync(standIn, 'process.stdin.resume()\n')
writeFileSync(join(folder, 'text.pdf'), 'Plain text')
writeFileSync(join(transcript, conversation + '.jsonl'), JSON.stringify({
  type: 'assistant',
  uuid: 'reply',
  message: { role: 'assistant', content: [{ type: 'text', text: 'Read [the report](./report.pdf).' }] },
}) + '\n')

// Two tall pages, with a different line at the top of each.
const pageObject = (streamId) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 1400] /Resources << /Font << /F1 5 0 R >> >> /Contents ${streamId} 0 R >>`
const pageText = (line) => {
  const stream = `BT /F1 20 Tf 40 1340 Td (${line}) Tj ET`
  return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
}
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  pageObject(6),
  pageObject(7),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  pageText('Release report'),
  pageText('Verification notes'),
]
let pdf = '%PDF-1.4\n'
const offsets = objects.map((object, i) => {
  const at = pdf.length
  pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
  return at
})
const xref = pdf.length
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(doc, pdf)
writeFileSync(outside, pdf)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_proof', vendor: 'claude', cwd: folder, title: 'Prepare report', view: 'chat', vendorSessionId: conversation, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_proof' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${standIn}'` } },
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: config, CODEX_HOME: join(userData, 'codex-home') },
})
try {
  const page = await app.firstWindow()
  const session = page.locator('.pane .tab').filter({ hasText: 'Prepare report' })
  const pdfTab = page.locator('.pane .web-tab').filter({ hasText: 'report.pdf' })
  const viewer = (second = false) => app.evaluate(async ({ webContents }, { url, second }) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    const frame = guest?.mainFrame.framesInSubtree.find((f) => /^chrome-extension:\/\/[^/]+\/index\.html/.test(f.url))
    if (!frame) return null
    const position = await frame.executeJavaScript(`(() => {
      const viewer = document.querySelector('pdf-viewer')
      if (viewer?.loadProgress_ !== 100) return null
      const viewport = viewer.viewport
      if (${second}) viewport.goToPage(1)
      const index = viewport.getMostVisiblePage()
      return { index, top: viewport.getPageScreenRect(index).y }
    })()`)
    return position === null ? null : { id: guest.id, ...position }
  }, { url, second })
  await session.waitFor()
  assert.equal(await page.evaluate((path) => window.oyakata.sessionPdfUrl(path), outside), null)
  assert.equal(await page.evaluate((cwd) => window.oyakata.sessionPdfUrl('text.pdf', cwd), folder), null)
  await page.locator('.topbar .side-toggle').click()
  await page.locator('.file-tree .file-row[data-path="report.pdf"]').click()
  await pdfTab.waitFor()
  let position
  for (const end = Date.now() + 15_000; Date.now() < end;) {
    position = await viewer(true)
    if (position?.index === 1) break
    await delay(150)
  }
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 400))
    return (await contents.capturePage()).toPNG().toString('base64')
  })
  const shotsDir = resolve(appDir, '../../.scratch/e2e')
  mkdirSync(shotsDir, { recursive: true })
  writeFileSync(join(shotsDir, 'pdf-preview.png'), Buffer.from(png, 'base64'))
  assert.equal(position?.index, 1, 'The native PDF viewer should show the second page')
  await session.click()
  // With room, the PDF went beside the chat and stays in view; in the same pane, the chat hides it.
  await page.waitForFunction(() => document.querySelector('.web-frame.hidden') || document.querySelectorAll('.pane').length > 1)
  await page.locator('.chat .file-link').filter({ hasText: 'the report' }).click()
  await page.locator('.pane .web-tab[aria-selected="true"]').waitFor()
  await page.locator('.web-frame:not(.hidden)').waitFor({ state: 'attached' })
  assert.equal(await pdfTab.count(), 1)
  const resumed = await viewer()
  assert.equal(resumed?.id, position.id)
  assert.equal(resumed?.index, position.index)
  assert.ok(Math.abs(resumed.top - position.top) <= 2, 'The second page should keep its position in the pane')
  console.log('PASS Files and chat open one sandboxed PDF tab and preserve its reading position')
} finally {
  await app.close().catch(() => {})
}

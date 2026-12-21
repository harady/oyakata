// A local PDF opens again where it was read: its page, its zoom and how far down the page it was.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'

const userData = tempFolder()
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const folder = join(userData, 'working files')
const doc = join(folder, 'report.pdf')
const url = pathToFileURL(doc).href
mkdirSync(folder)

// Three tall pages, with a different line at the top of each.
const pageObject = (streamId) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 1400] /Resources << /Font << /F1 6 0 R >> >> /Contents ${streamId} 0 R >>`
const pageText = (line) => {
  const stream = `BT /F1 20 Tf 40 1340 Td (${line}) Tj ET`
  return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
}
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
  pageObject(7),
  pageObject(8),
  pageObject(9),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  pageText('Release report'),
  pageText('Verification notes'),
  pageText('Appendix'),
]
let pdf = '%PDF-1.4\n'
const offsets = []
objects.forEach((object, i) => {
  offsets.push(pdf.length)
  pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
})
const xref = pdf.length
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(doc, pdf)

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  activeWorkbenchId: 'wb_main',
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:pdf', tabs: ['web:pdf'] } }],
  browserPages: [{ id: 'pdf', url }],
}))

const launch = () => electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})

// What the reader shows now, asked of its own frame. `change` runs first, to move it.
const viewer = (app, change = '') => app.evaluate(async ({ webContents }, { url, change }) => {
  const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().split('#', 1)[0] === url)
  const frame = guest?.mainFrame.framesInSubtree.find((f) => /^chrome-extension:\/\/[^/]+\/index\.html/.test(f.url))
  if (!frame) return null
  return frame.executeJavaScript(`(async () => {
    const viewer = document.querySelector('pdf-viewer')
    if (viewer?.loadProgress_ !== 100) return null
    const viewport = viewer.viewport
    ${change}
    const index = viewport.getMostVisiblePage()
    return { page: index + 1, zoom: Math.round(viewport.getZoom() * 100), top: viewport.getPageScreenRect(index).y / viewport.getZoom() }
  })()`)
}, { url, change })

const waitFor = async (what, read, ok) => {
  let seen = null
  for (const end = Date.now() + 25_000; Date.now() < end;) {
    seen = await read()
    if (seen && ok(seen)) return seen
    await delay(200)
  }
  assert.fail(`${what}: ${JSON.stringify(seen)}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).browserPages?.[0]?.pdfView ?? null

let before
let app = await launch()
try {
  await (await app.firstWindow()).locator('.web-frame:not(.hidden)').waitFor({ state: 'attached' })
  // Zoom in and read the second page, a little way down.
  await waitFor('the reader loaded', () => viewer(app, `
    viewport.setZoom(1.5)
    viewport.goToPage(1)
    await new Promise((resolve) => setTimeout(resolve, 300))
  `), (v) => v.page === 2 && v.zoom === 150)
  await viewer(app, `
    viewport.setPosition({ x: viewport.position.x, y: viewport.position.y + 150 })
    await new Promise((resolve) => setTimeout(resolve, 500))
  `)
  before = await waitFor('the reader moved', () => viewer(app), (v) => v.page === 2 && v.zoom === 150 && v.top < -50)
  // It is kept with the page, in the saved state.
  const kept = await waitFor('the place was kept', async () => saved(), (v) => v.page === 2 && v.zoom === 150 && v.y > 50)
  assert.ok(Math.abs(kept.y + before.top) <= 3, `kept ${JSON.stringify(kept)} against ${JSON.stringify(before)}`)
} finally {
  await app.close().catch(() => {})
}

app = await launch()
try {
  await (await app.firstWindow()).locator('.web-frame:not(.hidden)').waitFor({ state: 'attached' })
  const after = await waitFor('the reader came back', () => viewer(app), (v) => v.page === before.page && v.zoom === before.zoom)
  assert.ok(Math.abs(after.top - before.top) <= 3, `the place on the page: ${after.top} against ${before.top}`)
  console.log('PASS A local PDF opens again at its page, zoom and place after a restart')
} finally {
  await app.close().catch(() => {})
}

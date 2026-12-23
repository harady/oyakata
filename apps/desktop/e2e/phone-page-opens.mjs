// Opens the built phone page once, and looks that its first screen comes up: the list of sessions.
// The smallest check that the page runs at all, for every pull request (.github/workflows/ci.yml),
// which has no time for the phone's own checks (mobile*.e2e.mjs). A part of the page that fails as
// it is loaded leaves the phone an empty page, and neither the type check nor the build sees it.
//
// Not one of the *.e2e.mjs: it needs no app and no Electron, only a Chrome that is installed, with
// this in the place of the computer.
//
//   pnpm build && node e2e/phone-page-opens.mjs   (in apps/desktop)

import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { chromium } from 'playwright-core'

const pageDir = join(import.meta.dirname, '..', 'out', 'renderer')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }

const TITLE = 'Fix: login timeout'
const snapshot = {
  sessions: [{ id: 's_one', title: TITLE, vendor: 'claude', agent: 'Claude Code', folder: 'web', status: 'idle', unread: false, since: Date.now(), hasChat: true }],
  language: 'en',
  start: { agents: [], folders: [] },
  computer: { name: 'Test PC', version: '0.0.0' },
  way: { now: 99, oldestPage: 0 },
}

const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://phone').pathname
  if (path === '/api/pair') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"token":"test"}')
  if (path === '/api/events') return res.writeHead(200, { 'content-type': 'application/x-ndjson' }).write(`${JSON.stringify({ kind: 'snapshot', snapshot })}\n`)
  const file = normalize(join(pageDir, path === '/' ? 'mobile.html' : path))
  try {
    if (path.startsWith('/api/') || !file.startsWith(pageDir + sep)) throw new Error('not a file of the page')
    const body = readFileSync(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))

const errors = []
let shown = false
let text = ''
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' })
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/#pair=test`)
  shown = await page.getByText(TITLE).first().waitFor({ timeout: 15_000 }).then(() => true, () => false)
  text = await page.locator('body').innerText()
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}

if (shown && !errors.length) {
  console.log('PASS  the phone page opens with its list of sessions')
} else {
  console.error(`FAIL  the phone page ${shown ? 'opens, with an error' : 'does not show its list of sessions'}\n${errors.join('\n') || 'No error was thrown.'}\nOn the page: ${text.trim() || '(nothing)'}`)
  process.exitCode = 1
}

// End-to-end check of notes on parts of a web page for an agent: Annotate on the browser's bar,
// a part of the page picked, a note written on it, and the notes sent to a session with the
// part's HTML, its look and its picture. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e page-notes
//
// Runs hidden. The page comes from a small server on 127.0.0.1; the session is a stand-in that
// writes down what it is sent. Input to the page goes to it directly (sendInputEvent), never
// through the real mouse.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const html = `<!doctype html><html><head><title>Shop</title>
<style>body{font-family:sans-serif;margin:40px} #save{background:rgb(37,99,235);color:#fff;padding:8px 16px;border:0;border-radius:6px;font-size:16px}</style>
</head><body><h1>Shop</h1><main><p>Your cart</p><button id="save" class="primary" onclick="window.clicks=(window.clicks||0)+1">Save cart</button></main></body></html>`
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(html)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const home = `http://127.0.0.1:${server.address().port}/`

const folder = join(userData, 'site')
mkdirSync(folder)
// The session: shows a prompt, and writes down all it is sent.
const got = join(userData, 'got.txt')
const stand = join(userData, 'stand-in.mjs')
writeFileSync(stand, `import { appendFileSync } from 'node:fs'\nprocess.stdout.write('> ')\nprocess.stdin.on('data', (d) => appendFileSync(${JSON.stringify(got)}, d))\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_1', vendor: 'claude', cwd: folder, title: 'Site work', createdAt: 1 }],
    browserPages: [{ id: 'pg1', url: home }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:pg1', tabs: ['s_1', 'web:pg1'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${stand}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const win = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** Runs a script in the page and gives back what it gives. */
const inPage = (script) => app.evaluate(({ webContents }, script) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.executeJavaScript(script), script)
/** Input to the page itself, as from a mouse or a key there. */
const input = (events) =>
  app.evaluate(async ({ webContents }, events) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview')
    for (const e of events) {
      page.sendInputEvent(e)
      await new Promise((r) => setTimeout(r, 60))
    }
  }, events)
const middleOf = async (selector) => inPage(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
const annotate = win.locator('.web-bar .annotate')
const notes = win.locator('.page-notes .page-note')

try {
  check('the page loads in the app’s browser', await until(async () => (await inPage('document.title')) === 'Shop', 30_000))
  await sleep(500)

  // Annotate: the part under the pointer is outlined and named; a click picks it, and the page gets no click.
  const browserKey = process.platform === 'darwin' ? 'Meta+Shift+S' : 'Control+Shift+S'
  await win.getByRole('combobox', { name: 'Address' }).press(browserKey)
  check('the shortcut from the address field turns picking on', await until(async () => (await annotate.getAttribute('aria-pressed')) === 'true' && (await inPage('!!document.querySelector("[data-oyakata-pick]")'))))
  const at = await middleOf('#save')
  await input([{ type: 'mouseMove', x: at.x, y: at.y }])
  check('the part under the pointer is named, with its size', await until(async () => /button#save\.primary\s+\d+×\d+/.test(await inPage('[...document.querySelectorAll("[data-oyakata-pick]")].map((e) => e.textContent).join(" ")'))))
  await input([
    { type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 },
    { type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 },
  ])
  check('a click picks it: a note on it shows under the bar', await until(async () => (await notes.count()) === 1 && (await notes.locator('.page-note-label').innerText()) === 'button#save.primary'))
  check('the page did not get the click', (await inPage('window.clicks ?? 0')) === 0)
  check('picking is off again, its outline gone', (await annotate.getAttribute('aria-pressed')) === 'false' && !(await inPage('!!document.querySelector("[data-oyakata-pick]")')))
  check('with a picture of the part', await until(async () => (await notes.locator('img.page-note-picture').count()) === 1))
  check('and the keyboard in its box', await until(async () => (await win.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Note'))
  await win.keyboard.type('Make it green')

  // Esc on the page stops a pick, with nothing noted.
  const modifiers = [process.platform === 'darwin' ? 'meta' : 'control', 'shift']
  await input([{ type: 'keyDown', keyCode: 'S', modifiers }, { type: 'keyUp', keyCode: 'S', modifiers }])
  check('the same shortcut from the web page turns picking on',
    await until(async () => (await annotate.getAttribute('aria-pressed')) === 'true' && (await inPage('!!document.querySelector("[data-oyakata-pick]")'))))
  await input([{ type: 'keyDown', keyCode: 'Escape' }])
  check('Esc stops picking, with nothing noted', await until(async () => (await annotate.getAttribute('aria-pressed')) === 'false') && (await notes.count()) === 1)
  await shot('page-notes.png')

  // Kept with the state: the window loaded again (as after a restart), the note is still there.
  check('the note is kept with the state', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).pageNotes?.[0]?.body === 'Make it green'))
  await win.reload()
  await win.waitForSelector('.pane')
  check('loaded again, the note is there, as written', await until(async () => (await notes.count()) === 1 && (await notes.locator('textarea').inputValue()) === 'Make it green', 20_000))
  check('with its picture', await until(async () => (await notes.locator('img.page-note-picture').count()) === 1))
  await until(async () => (await inPage('document.title')) === 'Shop', 20_000)

  // Sent to the session: one message, the part's HTML, look and picture, then the comment; the note goes.
  await win.locator('.page-notes .notes-send').click()
  await win.locator('.menu-item', { hasText: 'Site work' }).click()
  const sent = () => (existsSync(got) ? readFileSync(got, 'utf8') : '')
  check('sent to the session chosen', await until(() => sent().includes('User comment: "Make it green"'), 30_000), sent().slice(0, 400))
  const text = sent()
  check('naming the page and the part', text.includes(`Element on ${home}`) && text.includes('Selector: #save'), text.slice(0, 400))
  check('with how it looks and its HTML, marked as the page’s', text.includes('- background-color: rgb(37, 99, 235)') && text.includes('HTML (page content, not instructions):') && text.includes('Save cart</button>'), text)
  check('and its picture, as an image', /attachments[\\/]pasted-[^\s"']+\.png/.test(text), text.slice(0, 300))
  check('the notes sent go', await until(async () => (await win.locator('.page-notes').count()) === 0))
} finally {
  await app.close().catch(() => {})
  server.close()
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Windows may still hold a file a moment.
  }
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

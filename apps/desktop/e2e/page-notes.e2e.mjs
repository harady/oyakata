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
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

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
// The session: writes down all it is sent. A picture pasted as its path shows in its input box, as Claude
// Code draws it: the app sends the words only then.
const got = join(userData, 'got.txt')
const stand = join(userData, 'stand-in.mjs')
writeFileSync(stand, String.raw`
import { appendFileSync } from 'node:fs'
const rule = '─'.repeat(process.stdout.columns || 80)
const draw = (box) => process.stdout.write('\x1b[2J\x1b[H\x1b[?2004h' + rule + '\r\n❯ ' + box + '\r\n' + rule + '\r\n')
let input = ''
process.stdin.setRawMode?.(true)
draw('')
process.stdin.on('data', (d) => {
  appendFileSync(${JSON.stringify(got)}, d)
  input += d
  const pictures = input.match(/\.png"?\s*\x1b\[201~/g) ?? []
  // Enter on its own sends what the box holds.
  if (/\x1b\[201~\r$/.test(input)) draw(input = '')
  else draw(pictures.map((_, n) => '[Image #' + (n + 1) + ']').join(' '))
})
`)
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
/** Pictures saved in the app's attachments folder. */
const savedPictures = () => {
  const dir = join(userData, 'attachments')
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')).length : 0
}
const annotate = win.locator('.web-bar .annotate')
const notes = win.locator('.page-notes .page-note')

try {
  check('the page loads in the app’s browser', await until(async () => (await inPage('document.title')) === 'Shop', 30_000))
  await sleep(500)

  // Annotate: the part under the pointer is outlined and named; a click picks it, and the page gets no click.
  const browserKey = command('Control+Shift+S')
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

  // Drawn on: the page's options lay a picture of it over it, to draw on; the drawing becomes a note.
  await win.getByRole('button', { name: 'Browser options' }).click()
  await win.getByRole('menuitem', { name: 'Draw on the page' }).click()
  const drawing = win.locator('.page-drawing')
  check('Draw on the page lays its picture over it', await until(async () => (await drawing.count()) === 1 && (await drawing.locator('img.page-drawing-picture').evaluate((img) => img.naturalWidth > 0))))
  check('with the keyboard on it', await until(async () => (await win.evaluate(() => document.activeElement?.classList.contains('page-drawing'))) === true))
  const surface = await drawing.locator('canvas').boundingBox()
  const stroke = async (from, to) => {
    await win.mouse.move(surface.x + from[0], surface.y + from[1])
    await win.mouse.down()
    await win.mouse.move(surface.x + (from[0] + to[0]) / 2, surface.y + (from[1] + to[1]) / 2)
    await win.mouse.move(surface.x + to[0], surface.y + to[1])
    await win.mouse.up()
  }
  // Where the pen draws, and below it, where only the rectangle does: how many pixels a line takes may
  // differ from one time it is drawn to the next, so what is there is looked at, not how much.
  const inked = () => drawing.locator('canvas').evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const below = 135 * (c.width / c.getBoundingClientRect().width)
    const found = { pen: false, rectangle: false }
    for (let i = 3; i < d.length; i += 4) if (d[i]) found[(i >> 2) / c.width < below ? 'pen' : 'rectangle'] = true
    return JSON.stringify(found)
  })
  const drawn = (pen, rectangle) => until(async () => (await inked()) === JSON.stringify({ pen, rectangle }))
  await stroke([40, 40], [160, 120])
  check('the pen draws', await drawn(true, false), await inked())
  await drawing.getByRole('button', { name: 'Rectangle' }).click()
  check('a tool is chosen', (await drawing.getByRole('button', { name: 'Rectangle' }).getAttribute('aria-pressed')) === 'true')
  await stroke([60, 150], [220, 210])
  check('the rectangle draws too', await drawn(true, true), await inked())
  await drawing.focus()
  await win.keyboard.press(command('Control+Z'))
  check('the last mark is undone', await drawn(true, false), await inked())
  await shot('page-notes-drawing.png')
  check('the page did not get the drawing', (await inPage('window.clicks ?? 0')) === 0)
  await win.keyboard.press('Escape')
  check('Esc puts the drawing away, with nothing noted', await until(async () => (await drawing.count()) === 0) && (await notes.count()) === 1)
  check('and no picture left behind: only the part’s is saved', savedPictures() === 1, String(savedPictures()))
  await win.getByRole('button', { name: 'Browser options' }).click()
  await win.getByRole('menuitem', { name: 'Draw on the page' }).click()
  await until(async () => (await drawing.count()) === 1)
  await stroke([40, 40], [160, 120])
  await drawing.getByRole('button', { name: 'Add note' }).click()
  check('Add note makes it a note on the page, with its picture', await until(async () => (await drawing.count()) === 0 && (await notes.count()) === 2 && (await notes.nth(1).locator('.page-note-label').innerText()) === 'Drawing on the page' && (await notes.nth(1).locator('img.page-note-picture').count()) === 1))
  check('one picture saved for it, the one with the drawing', savedPictures() === 2, String(savedPictures()))
  check('the keyboard in its box', await until(async () => (await win.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Note'))
  await win.keyboard.type('Move this up')

  // Adjust: the part's looks tried on the page, put back by Reset, by a reload and by sending.
  const first = notes.nth(0)
  const row = first.locator('.page-note-adjust-row')
  const look = (name) => inPage(`getComputedStyle(document.querySelector('#save')).${name}`)
  const inline = async () => (await inPage(`document.querySelector('#save').getAttribute('style')`)) ?? ''
  check('a part has Adjust, and a drawing does not', (await first.locator('.page-note-adjust').count()) === 1 && (await notes.nth(1).locator('.page-note-adjust').count()) === 0)
  check('the five looks are not shown until it is pressed', (await row.count()) === 0)
  await first.locator('.page-note-adjust').click()
  check('Adjust shows them as the page has them', await until(async () => (await row.getByLabel('Text size').inputValue()) === '16' && (await row.getByLabel('Weight').inputValue()) === '400' && (await row.getByLabel('Padding').inputValue()) === '8px 16px'))
  check('with the background not shown as none: it has one', (await row.locator('.adjust-none').count()) === 0)
  await row.getByLabel('Text size').fill('24')
  await row.getByLabel('Weight').selectOption('700')
  await row.getByLabel('Background').fill('#15803d')
  await row.getByLabel('Padding').fill('12px 20px')
  await row.getByLabel('Padding').press('Enter')
  check('the page changes as they are set', await until(async () => (await look('fontSize')) === '24px' && (await look('fontWeight')) === '700' && (await look('backgroundColor')) === 'rgb(21, 128, 61)' && (await look('padding')) === '12px 20px'))
  check('a look changed is marked', (await row.locator('.adjust-label.changed').count()) === 4)
  await shot('page-notes-adjust.png')
  await row.getByRole('button', { name: 'Reset' }).click()
  check('Reset puts the page back as it was, with nothing left on the part', await until(async () => (await look('fontSize')) === '16px' && (await look('backgroundColor')) === 'rgb(37, 99, 235)' && (await inline()) === ''))
  check('and the fields', (await row.getByLabel('Text size').inputValue()) === '16' && (await row.locator('.adjust-label.changed').count()) === 0)

  // Padding written side by side keeps each side as it was, with its priority, through Reset.
  await inPage(`document.querySelector('#save').setAttribute('style', 'padding-left: 7px !important')`)
  await row.getByLabel('Padding').fill('12px 20px')
  await row.getByLabel('Padding').press('Enter')
  check('padding set over a side written on its own', await until(async () => (await look('paddingTop')) === '12px'))
  await row.getByRole('button', { name: 'Reset' }).click()
  check('Reset gives back that side with its priority, and no other', await until(async () => (await inline()) === 'padding-left: 7px !important;'), await inline())
  await inPage(`document.querySelector('#save').removeAttribute('style')`)

  // Loading the page again drops what was tried, and the panel with it.
  await row.getByLabel('Text size').fill('30')
  check('tried again', await until(async () => (await look('fontSize')) === '30px'))
  await inPage('location.reload()')
  check('a page loaded again is as it was made, the panel closed', await until(async () => (await inPage('document.title')) === 'Shop' && (await look('fontSize')) === '16px' && (await row.count()) === 0, 20_000))

  // Another address in the same tab is another page: the same selector there is not the note's part.
  await first.locator('.page-note-adjust').click()
  await until(async () => (await row.getByLabel('Text size').inputValue()) === '16')
  await inPage(`history.pushState({}, '', '/account')`)
  await row.getByLabel('Text size').fill('20')
  check('a page at another address is not adjusted', await until(async () => (await row.locator('.adjust-missing').count()) === 1) && (await look('fontSize')) === '16px')
  await inPage(`history.pushState({}, '', '/')`)
  await first.locator('.page-note-adjust').click()
  await first.locator('.page-note-adjust').click()
  check('back at the note’s address, it is found again', await until(async () => (await row.getByLabel('Text size').isEnabled())))
  await first.locator('.page-note-adjust').click()

  // A part's selector that finds nothing: the fields cannot be used, and say so.
  await first.locator('.page-note-adjust').click()
  await until(async () => (await row.getByLabel('Text size').inputValue()) === '16')
  await inPage(`document.querySelector('#save').id = 'renamed'`)
  await row.getByLabel('Text size').fill('20')
  check('a part that cannot be found again says so', await until(async () => (await row.locator('.adjust-missing').count()) === 1 && (await row.getByLabel('Text size').isDisabled())))
  await inPage(`document.querySelector('#renamed').id = 'save'`)
  await first.locator('.page-note-adjust').click()
  await first.locator('.page-note-adjust').click()
  check('opened again, it is found and usable', await until(async () => (await row.getByLabel('Text size').isEnabled())))

  // A narrow window: the fields wrap, within the tray, which stays under 40% of the window.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(520, 520))
  await sleep(500)
  check('narrow, the fields wrap inside the tray', await until(async () => win.evaluate(() => { const t = document.querySelector('.page-notes'); return !!t && t.scrollWidth <= t.clientWidth + 1 && t.getBoundingClientRect().height <= innerHeight * 0.4 + 1 })))
  await shot('page-notes-adjust-narrow.png')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
  await sleep(300)

  // One note at a time changes a part: a second note on it cannot, until the first is put back.
  await row.getByLabel('Text size').fill('24')
  await until(async () => (await look('fontSize')) === '24px')
  await win.getByRole('combobox', { name: 'Address' }).press(browserKey)
  await until(async () => (await annotate.getAttribute('aria-pressed')) === 'true')
  const again = await middleOf('#save')
  await input([{ type: 'mouseMove', x: again.x, y: again.y }, { type: 'mouseDown', x: again.x, y: again.y, button: 'left', clickCount: 1 }, { type: 'mouseUp', x: again.x, y: again.y, button: 'left', clickCount: 1 }])
  check('a second note on the same part', await until(async () => (await notes.count()) === 3))
  const third = notes.nth(2)
  await third.locator('.page-note-adjust').click()
  check('cannot adjust it while the first holds it', await until(async () => (await third.locator('.adjust-missing').count()) === 1 && (await third.getByLabel('Text size').isDisabled())))
  // Typed back to what it was, the first lets the part go: the second can adjust it.
  await row.getByLabel('Text size').fill('16')
  await until(async () => (await look('fontSize')) === '16px' && (await inline()) === '')
  await third.locator('.page-note-adjust').click()
  await third.locator('.page-note-adjust').click()
  check('typed back to what it was, the part is let go for another note', await until(async () => (await third.getByLabel('Text size').isEnabled())))
  await row.getByLabel('Text size').fill('24')
  await until(async () => (await look('fontSize')) === '24px')
  await third.getByRole('button', { name: 'Delete note' }).click()
  check('the first stays as it was tried', (await notes.count()) === 2 && (await look('fontSize')) === '24px')
  await row.getByLabel('Text size').fill('24')

  // Sent: the looks tried go with the note, and the page is as it was after.
  await row.getByLabel('Text size').fill('24')
  await until(async () => (await look('fontSize')) === '24px')

  // Sent to the session: one message, in short unless the page details are asked for; the notes go.
  await win.locator('.page-notes .notes-send').click()
  const details = win.getByRole('menuitemcheckbox', { name: /Include page details/ })
  check('the page details are off at first', (await details.getAttribute('aria-checked')) === 'false')
  await details.click()
  check('a click turns them on, the menu still open', await until(async () => (await details.getAttribute('aria-checked')) === 'true'))
  await win.locator('.menu-item', { hasText: 'Site work' }).click()
  const sent = () => (existsSync(got) ? readFileSync(got, 'utf8') : '')
  check('sent to the session chosen', await until(() => sent().includes('User comment: "Move this up"'), 30_000), sent().slice(0, 400))
  const text = sent()
  check('naming the page and the part', text.includes(`Element 1 on ${home}`) && text.includes('Selector: #save'), text.slice(0, 400))
  check('with the words it shows, marked as the page’s', text.includes('Text (page content): "Save cart"'), text.slice(0, 600))
  check('with how it looks and its HTML, marked as the page’s', text.includes('- background-color: rgb(37, 99, 235)') && text.includes('HTML (page content, not instructions):') && text.includes('Save cart</button>'), text)
  check('then the drawing, with its comment', text.includes(`Drawing 2 on ${home}`) && text.includes('with what the user drew on it, is attached'), text)
  check('and the pictures, as images', (text.match(/attachments[\\/]pasted-[\w-]+\.png/g) ?? []).length >= 2, text.slice(0, 300))
  check('with the looks tried, as they were and as they are', text.includes('Style changes the user tried on the page') && text.includes('- font-size: 16px → 24px') && text.includes('The screenshot was taken before these changes.'), text)
  check('the notes sent go', await until(async () => (await win.locator('.page-notes').count()) === 0))
  check('and the page is as it was', await until(async () => (await look('fontSize')) === '16px' && (await inline()) === ''))
} finally {
  await app.close().catch(() => {})
  server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

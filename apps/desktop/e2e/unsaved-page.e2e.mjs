// End-to-end check that a page of the app's browser holding something unsaved is not left, closed or
// quit without asking, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e unsaved-page
//
// Runs hidden like layout.e2e.mjs, on pages from a small server of its own on 127.0.0.1.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { questionsOf } from './dialogs.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const draft = `<!doctype html><title>Draft</title><style>textarea{position:fixed;left:0;top:0;width:200px;height:100px}</style>
<textarea id="text"></textarea><a id="next" href="/second" style="margin-left:300px">Next</a>
<form method="post" action="/posted"><button id="send" name="kind" value="note" style="margin-left:300px">Send</button></form>
<script>
let edited = false
text.oninput = () => { edited = true }
addEventListener('beforeunload', (e) => { if (edited) e.preventDefault() })
</script>`
const posts = []
const server = createServer((req, res) => {
  if (req.method === 'POST') {
    let body = ''
    req.on('data', (part) => { body += part })
    req.on('end', () => posts.push(body))
  }
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(req.url.startsWith('/draft') ? draft : `<!doctype html><title>${req.url}</title>${req.url}`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const site = `127.0.0.1:${server.address().port}`
const url = (path) => `http://${site}${path}`

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:one', tabs: ['web:one', 'web:two'] } }],
  browserPages: [{ id: 'one', url: url('/draft') }, { id: 'two', url: url('/other') }],
  activeWorkbenchId: 'wb_main',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const child = app.process()
const win = await app.firstWindow()
const questions = questionsOf(win)
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // The page was loading another document as it was read: read again.
    }
  }
  return false
}
/** Runs a script in the tab's page (not the other tab's), as a person's doing. */
const inPage = (script) => app.evaluate(({ webContents }, [script, other]) =>
  webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() !== other)?.executeJavaScript(script, true), [script, url('/other')])
const path = () => inPage('location.pathname')
const text = () => inPage(`document.getElementById('text')?.value`)
/** Presses on the page's text box and types there, with input as a mouse and a keyboard send it. */
const write = async () => {
  await until(async () => (await text()) === '')
  // A page takes no input before it is first drawn: press until the box has the focus.
  const focused = await until(async () => {
    await app.evaluate(({ webContents }, other) => {
      const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() !== other)
      const at = { x: 60, y: 40, button: 'left', clickCount: 1 }
      page.sendInputEvent({ type: 'mouseDown', ...at })
      page.sendInputEvent({ type: 'mouseUp', ...at })
    }, url('/other'))
    await new Promise((r) => setTimeout(r, 200))
    return inPage(`document.activeElement?.id === 'text'`)
  })
  if (!focused) throw new Error("the page's text box was pressed and did not take the focus")
  await app.evaluate(({ webContents }, other) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() !== other)
    for (const keyCode of 'note') {
      page.sendInputEvent({ type: 'keyDown', keyCode })
      page.sendInputEvent({ type: 'char', keyCode })
      page.sendInputEvent({ type: 'keyUp', keyCode })
    }
  }, url('/other'))
  if (!(await until(async () => (await text()) === 'note', 5000))) throw new Error(`the page's text box holds ${await text()}`)
  await questions.clear()
}
const QUESTION = `Leave ${site}? Changes you made may not be saved.`
const askedOnce = async () => {
  const asked = await questions.asked()
  return asked.length === 1 && JSON.stringify(asked[0]).includes(QUESTION)
}
const button = (name) => win.getByRole('button', { name, exact: true })
const tab = win.locator('.pane .tab.web-tab').first()

try {
  await until(async () => (await text()) === '', 30_000)
  await win.waitForTimeout(500)

  await inPage(`document.getElementById('next').click()`)
  check('a page with nothing written is left without a question', await until(async () => (await path()) === '/second') && !(await questions.asked()).length)
  await button('Back').click()

  // Each way of leaving: No keeps the page and what was written, Yes does what was asked for.
  const ways = [
    ['a link', () => inPage(`document.getElementById('next').click()`), '/second'],
    ['an address', async () => {
      const address = win.getByRole('combobox', { name: 'Address' })
      await address.fill(url('/third'))
      await address.dispatchEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    }, '/third'],
    ['Back', () => button('Back').click(), '/third'],
    ['a form', () => inPage(`document.getElementById('send').click()`), '/posted'],
  ]
  for (const [name, leave, to] of ways) {
    await write()
    await questions.sayNoTo('Leave')
    await leave()
    check(`${name}: asked before leaving`, await until(askedOnce), JSON.stringify(await questions.asked()))
    await win.waitForTimeout(400)
    check(`${name}: No keeps the page as it was`, (await path()) === '/draft' && (await text()) === 'note')
    await questions.sayNoTo(null)
    // The page was touched again since: a page asks anew for each try of the person's.
    await inPage(`document.getElementById('text').value = ''`)
    await write()
    await leave()
    check(`${name}: Yes goes there`, await until(async () => (await path()) === to) && (await askedOnce()), `${await path()} ${JSON.stringify(await questions.asked())}`)
    if (name === 'a form') break
    await inPage(`location.href = '/draft'`)
    await until(async () => (await text()) === '')
  }
  check('the form was sent once, with the button pressed', posts.length === 1 && posts[0] === 'kind=note', JSON.stringify(posts))
  await inPage(`location.href = '/draft'`)

  await write()
  await questions.sayNoTo('Leave')
  await button('Reload').click()
  check('Reload: asked, and No keeps what was written', await until(askedOnce) && (await text()) === 'note')
  await button('Reload').click()
  check('Reload pressed again asks again', await until(async () => (await questions.asked()).length === 2))
  await questions.clear()
  await inPage(`location.href = '/second'; 1`)
  await win.waitForTimeout(800)
  check('a page leaving by itself, not touched since, stays without a question', !(await questions.asked()).length && (await path()) === '/draft')
  await questions.sayNoTo(null)
  await button('Reload').click()
  check('Reload: Yes loads the page anew', await until(async () => (await text()) === ''))

  await write()
  await questions.sayNoTo('Leave')
  await tab.click({ button: 'middle' })
  check('closing the tab: asked', await until(askedOnce), JSON.stringify(await questions.asked()))
  await win.waitForTimeout(400)
  check('closing the tab: No keeps it', (await win.locator('.pane .tab.web-tab').count()) === 2 && (await text()) === 'note')

  await questions.clear()
  await questions.sayNoTo(null)
  await win.locator('.pane .tab.web-tab').nth(1).click({ button: 'middle' })
  check('a tab with nothing written closes without a question', await until(async () => (await win.locator('.pane .tab.web-tab').count()) === 1) && !(await questions.asked()).length)

  const quit = (sayNo) => app.evaluate(({ app }, sayNo) => {
    globalThis.oyakataTestMainSayNo = sayNo
    globalThis.oyakataTestMainQuestions = []
    setTimeout(() => app.quit(), 50)
  }, sayNo)
  await quit(true)
  check('quitting: asked', await until(async () => (await app.evaluate(() => globalThis.oyakataTestMainQuestions)).join() === QUESTION))
  await win.waitForTimeout(500)
  check('quitting: No keeps the app and what was written', child.exitCode === null && (await text()) === 'note')

  await inPage('setTimeout(() => { for (const end = Date.now() + 4000; Date.now() < end; ); }, 0); 1')
  await quit(true)
  check('quitting while the page is held up: asked all the same', await until(async () => (await app.evaluate(() => globalThis.oyakataTestMainQuestions)).join() === QUESTION, 10_000))
  check('and No keeps what was written', child.exitCode === null && (await text()) === 'note')

  await tab.click({ button: 'middle' })
  check('closing the tab: Yes closes it', await until(async () => (await win.locator('.pane .tab.web-tab').count()) === 0))
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+T' : 'Control+Shift+T')
  await write()
  await quit(false)
  check('quitting: Yes quits', await until(() => child.exitCode !== null))
} catch (e) {
  failed++
  console.log('FAIL', e)
} finally {
  if (child.exitCode === null) await app.close().catch(() => {})
  server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

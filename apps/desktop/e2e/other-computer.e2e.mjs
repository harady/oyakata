// End-to-end check of another computer opened in a tab, with two copies of the app: "home" serves the
// page it serves a phone, and "notebook" opens it from a pairing link. Its sessions are read,
// written to and answered there; the tab stays at that computer's address, has no bridge to the
// app and is out of reach of the notebook's own agents; removed at home, it is cut off at once.
// Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/other-computer.e2e.mjs
//
// Runs hidden like layout.e2e.mjs, and serves on this computer only.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}

// ---- Home -------------------------------------------------------------------------------

const homeData = tempFolder()
const homeWork = join(homeData, 'web')
mkdirSync(homeWork)
const claudeHome = join(homeData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const port = 20000 + Math.floor(Math.random() * 20000)
const origin = `http://127.0.0.1:${port}`

// A stand-in for Claude Code: it writes its record of the conversation as Claude Code does, says
// each message back, and asks for permission (with the app's hook) when told to write a file.
const agent = join(homeData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = arg('--resume') ?? arg('--session-id') ?? 'none'
const hooks = arg('--settings') ? JSON.parse(readFileSync(arg('--settings'), 'utf8')).hooks ?? {} : {}
const post = (name, body = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...body }) }) : Promise.resolve(null)
}
const file = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project', id + '.jsonl')
let n = Date.now()
const line = (o) => appendFileSync(file, JSON.stringify({ uuid: 'x' + ++n, timestamp: new Date().toISOString(), ...o }) + '\\n')
const say = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
if (!existsSync(file)) {
  writeFileSync(file, '')
  say('Hello from the agent')
}
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
void post('SessionStart')
process.stdin.setRawMode?.(true)
let buf = ''
process.stdin.on('data', (d) => {
  buf += d.toString()
  let at
  while ((at = buf.search(/\\r/)) >= 0) {
    const text = buf.slice(0, at).replace(/\\x1b\\[20[01]~/g, '').trim()
    buf = buf.slice(at + 1)
    if (!text) continue
    if (text === 'quit') process.exit(0)
    void (async () => {
      await post('UserPromptSubmit', { prompt: text })
      line({ type: 'user', message: { role: 'user', content: text } })
      const write = /^write (\\S+)$/.exec(text)
      if (write) {
        const child = { agent_id: 'notes-helper', agent_type: 'Notes helper' }
        const res = await post('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: write[1], content: 'hello' }, ...child })
        const reply = res ? await res.text() : ''
        const d = reply ? JSON.parse(reply).hookSpecificOutput?.decision : undefined
        say('Decision for ' + write[1] + ': ' + (d ? d.behavior : 'none') + (d?.message ? ' — ' + d.message : ''))
      } else {
        // A real agent answers after the person's line, not in the same instant.
        await new Promise((done) => setTimeout(done, 300))
        say('Echo: ' + text)
      }
      await post('Stop')
    })()
  }
})
`,
)
const now = Date.now() - 60_000
writeFileSync(join(homeData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_build', vendor: 'claude', cwd: homeWork, title: 'Build', createdAt: 1, lastActiveAt: now + 2, vendorSessionId: 'b1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9' },
    { id: 's_docs', vendor: 'shell', cwd: homeWork, title: 'Docs', createdAt: 2, lastActiveAt: now },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: 'oyakata-test-missing-codex', claude: `node '${agent}'` } },
}))

// ---- Notebook, with an agent of its own that may use the browser ------------------------

const bookData = tempFolder()
const bookWork = join(bookData, 'work')
mkdirSync(bookWork)
const bookLog = join(bookData, 'started.json')
const bookClaude = join(bookData, 'claude-config')
const own = '33333333-4444-4555-8666-777777777777'
mkdirSync(join(bookClaude, 'projects', 'work'), { recursive: true })
writeFileSync(join(bookClaude, 'projects', 'work', `${own}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier question' } }) + '\n')
writeFileSync(join(bookData, 'fake-claude.mjs'), `import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
writeFileSync(${JSON.stringify(bookLog)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdin.resume()
`)
writeFileSync(
  join(bookData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${join(bookData, 'fake-claude.mjs')}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(join(bookData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_own', vendor: 'claude', cwd: bookWork, title: 'Own', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: own }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_own' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: 'claude' } },
}))
const bookState = () => JSON.parse(readFileSync(join(bookData, 'state.json'), 'utf8'))

// Somewhere else, which nothing in the tab may reach.
const reached = []
const elsewhere = createServer((req, res) => {
  reached.push(req.url)
  res.setHeader('content-type', 'text/html')
  res.end('<title>Elsewhere</title>')
}).listen(0, '127.0.0.1')
await new Promise((r) => elsewhere.once('listening', r))
const away = `http://127.0.0.1:${elsewhere.address().port}`

const start = (userData, env) => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', ...env },
})
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const startBook = () => start(bookData, { CLAUDE_CONFIG_DIR: bookClaude, [pathKey]: bookData + delimiter + (process.env[pathKey] ?? '') })

const home = await start(homeData, {
  OYAKATA_MOBILE_PORT: String(port),
  CLAUDE_CONFIG_DIR: claudeHome,
  OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
})
let book
try {
  const homePage = await home.firstWindow()
  await homePage.waitForSelector('.sidebar')
  await homePage.getByRole('button', { name: 'Settings' }).click()
  const settings = homePage.locator('.modal.settings')
  await settings.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  await settings.getByRole('checkbox', { name: 'Open Oyakata on the phone' }).check()
  check('home serves its page', await until(async () => (await fetch(origin)).status === 200))
  const newLink = async () => `${origin}/#pair=${(await homePage.evaluate(() => window.oyakata.mobilePair())).code}`
  await homePage.keyboard.press('Escape')
  await homePage.locator('.sidebar .session', { hasText: 'Build' }).click()

  book = await startBook()
  let page = await book.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40_000 })
  page.setDefaultTimeout(10_000)

  /** The other computer's page, told by where it is and by not being one of the browser's. */
  const inTab = (js) => book.evaluate(({ webContents, session }, js) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser'))
    if (!guest) throw new Error('no page of another computer')
    // A page still loading answers only once it has: said, rather than waited for without end.
    let late
    return Promise.race([guest.executeJavaScript(js, true), new Promise((_, no) => { late = setTimeout(() => no(new Error(guest.isDestroyed() ? 'the page is gone' : `no answer from ${guest.getURL()} (loading: ${guest.isLoading()})`)), 5_000) })])
      .finally(() => clearTimeout(late))
  }, js)
  const text = () => inTab('document.body.innerText').catch((e) => `no text: ${e.message}`)
  const picture = async (name) => writeFileSync(join(shotsDir, name), Buffer.from(await book.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 500))
    return (await wc.capturePage()).toPNG().toString('base64')
  }), 'base64'))

  // ---- Opening ----
  const dialog = page.locator('dialog.other-computer')
  const openDialog = async () => {
    await page.locator('.pane .tab-new').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
    await dialog.waitFor()
  }
  await openDialog()
  const field = dialog.getByLabel('Link from the other computer')
  const connect = dialog.getByRole('button', { name: 'Connect' })
  for (const wrong of [away, 'http://desk.example.com/#pair=abc', `${origin}/`, 'https://desk.example.ts.net@elsewhere.example/#pair=abc']) {
    await field.fill(wrong)
    check(`refused: ${wrong.replace(/:\d+/, '')}`, (await connect.isDisabled()) && (await dialog.getByRole('alert').isVisible()))
  }
  const link = await newLink()
  const code = link.split('=')[1]
  await field.fill(link)
  check('the address is shown before anything opens', (await dialog.getByRole('status').innerText()).includes(origin) && !(await dialog.getByRole('status').innerText()).includes(code) && (await page.locator('webview').count()) === 0)
  await picture('other-computer-1-dialog.png')
  await connect.click()
  check('it pairs, and lists the sessions there', await until(async () => (await inTab("document.querySelectorAll('.phone-session').length")) === 2, 30_000), (await text()).slice(0, 300))
  const name = await inTab('document.title')
  check("the tab has that computer's name", name !== 'Oyakata' && await until(async () => (await page.locator('.web-tab .tab-title').innerText()) === name), name)
  check('with none of the browser\'s tools', (await page.locator('.web-bar').count()) === 0)
  check('neither notes nor installing is offered there', (await inTab("document.querySelectorAll('.phone-offer').length")) === 0)
  check('the code is kept nowhere', await until(() => bookState().settings.otherComputers?.[0]?.name === name) && !readFileSync(join(bookData, 'state.json'), 'utf8').includes(code), JSON.stringify(bookState().settings.otherComputers))

  // ---- Working there ----
  await inTab("[...document.querySelectorAll('.phone-session')].find((e) => e.innerText.includes('Build')).click()")
  check('a session opens as its chat', await until(async () => (await text()).includes('Hello from the agent'), 30_000), (await text()).slice(-300))
  const say = async (words) => {
    await inTab("document.querySelector('.phone-chat textarea').focus()")
    await book.evaluate(async ({ webContents, session }, words) => {
      const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser'))
      await guest.insertText(words)
      for (const type of ['rawKeyDown', 'char', 'keyUp']) guest.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Return' })
    }, words)
  }
  await say('hello from the notebook')
  check('a message is sent and answered', await until(async () => (await text()).includes('Echo: hello from the notebook'), 30_000), (await text()).slice(-300))
  // A link in it opens in the usual browser when it is clicked, and once.
  const outside = () => book.evaluate(() => globalThis.oyakataTestOpened ?? null)
  await new Promise((r) => setTimeout(r, 5_500))
  await inTab("void window.open('https://example.com/by-itself')")
  await new Promise((r) => setTimeout(r, 500))
  check('nothing opens in the usual browser with no click', (await outside()) === null, JSON.stringify(await outside()))
  // A click of the person's on a link to `to` in the tab, which then asks for `second` too.
  const clickOut = async (to, second) => {
    await inTab(`{ const a = Object.assign(document.createElement('a'), { id: 'way-out', href: '${to}', target: '_blank', textContent: 'out' }); a.style.cssText = 'position:fixed;top:0;left:0;width:90px;height:40px;z-index:99999'; ${second ? `a.addEventListener('click', () => setTimeout(() => window.open('${second}'), 50));` : ''} document.body.append(a) }`)
    await book.evaluate(({ webContents, session }) => {
      const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser'))
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) guest.sendInputEvent({ type, x: 30, y: 20, button: 'left', clickCount: 1 })
    })
  }
  await clickOut('https://example.com/clicked', 'https://example.com/second')
  check('a link clicked does', await until(async () => (await outside()) === 'https://example.com/clicked', 10_000), JSON.stringify(await outside()))
  await new Promise((r) => setTimeout(r, 500))
  check('and only that one', (await outside()) === 'https://example.com/clicked', JSON.stringify(await outside()))
  await inTab("document.getElementById('way-out').remove()")
  // At home nobody looks at that session: what is done there is news.
  await homePage.getByRole('button', { name: 'New workbench' }).click()
  await say('write notes.txt')
  check('a permission is asked for', await until(async () => (await inTab("document.querySelectorAll('.phone-chat .approval button').length")) > 0, 30_000))
  await picture('other-computer-2-approval.png')

  // ---- What the page tells this app of its sessions, to list them here ----
  let told = null
  check('the page tells its sessions, with only what a row shows', await until(async () => (told = JSON.parse(await inTab('window.oyakataList("")') || 'null'))?.sessions?.some((x) => x.id === 's_build' && x.title === 'Build' && x.status === 'needs-approval'), 20_000)
    && told.live === true && told.sessions.length === 2 && told.sessions.every((x) => Object.keys(x).every((k) => ['id', 'title', 'projectName', 'vendor', 'status', 'unread', 'forAgent', 'since'].includes(k))), JSON.stringify(told))
  await inTab(`void (window.nextList = window.oyakataList(${JSON.stringify(told.rev)}).then((l) => JSON.parse(l).rev))`)
  check('asked with what it told, it waits for a change', (await inTab('Promise.race([window.nextList, new Promise((r) => setTimeout(() => r("waiting"), 1000))])')) === 'waiting')
  // Listed here under its name: what waits for the person first.
  const rows = page.locator('.computer-sessions .session')
  const sidebarText = () => page.locator('.sidebar').innerText().catch((e) => e.message)
  check('the sidebar lists them under its name, what waits first', await until(async () => (await page.locator('.computer-sessions .section-name').textContent().catch(() => '')) === name && (await rows.count()) === 2 && (await rows.first().innerText()).includes('Build'), 20_000), await sidebarText())
  check('with its state, and how many wait there beside its name', (await rows.first().locator('.status').innerText()).includes('Needs you') && (await page.locator('.computer-sessions .wb-badge').innerText()) === '! 1', await sidebarText())
  check('its names are written nowhere here', !readFileSync(join(bookData, 'state.json'), 'utf8').includes('s_build'))
  await picture('other-computer-7-sidebar.png')
  const past = await page.locator('.computer-sessions').evaluate((section) => {
    const body = section.closest('.app').querySelector('.body')
    const was = body.style.gridTemplateColumns
    body.style.gridTemplateColumns = '180px 1fr'
    const names = [...section.querySelectorAll('.s-project')].map((e) => [e, e.textContent])
    for (const [e] of names) e.textContent = 'a-project-with-a-long-name'
    return new Promise((done) => setTimeout(() => {
      const more = [...section.querySelectorAll('.s-line')].map((e) => e.scrollWidth - e.clientWidth)
      for (const [e, name] of names) e.textContent = name
      body.style.gridTemplateColumns = was
      done(more)
    }, 300))
  })
  check('its rows stay inside the narrowest sidebar', past.length === 2 && past.every((n) => n <= 0), JSON.stringify(past))
  // A row clicked opens that chat in the tab, as it is, even one that waits in "Your turn".
  await inTab('history.back()')
  check('back at the list', await until(async () => (await inTab("document.querySelectorAll('.phone-session').length")) === 2))
  // The tab goes on counting as its page moves: each step of its history has a title of its own.
  const counted = () => page.locator('.web-tab .wb-badge').allInnerTexts().then((all) => all.join())
  const staysCounted = async () => {
    await new Promise((r) => setTimeout(r, 1_500))
    return (await until(async () => (await counted()) === '! 1', 3_000)) && (await counted()) === '! 1'
  }
  check('back at the list, the tab still counts what waits there', await staysCounted(), await counted())
  await inTab("[...document.querySelectorAll('.phone-session')].find((e) => e.innerText.includes('Docs')).click()")
  check('a session opened from the list', await until(() => inTab("document.querySelector('.phone-chat-title')?.innerText === 'Docs'")))
  check('with it open, the tab still counts what waits in the other', await staysCounted(), await counted())
  await inTab('history.back()')
  await until(async () => (await inTab("document.querySelectorAll('.phone-session').length")) === 2)
  check('and back from it too', await staysCounted(), await counted())
  await inTab("document.querySelector('.phone-new').click()")
  await until(() => inTab("!!document.querySelector('#phone-first-message')"))
  await inTab(`{
    const field = document.querySelector('#phone-first-message')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Draft from the notebook')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }`)
  await rows.first().click()
  check('a sidebar session opens over New session', await until(() => inTab("!!document.querySelector('.phone-chat .approval')")))
  await inTab('history.back()')
  check('back from the sidebar session restores the draft', await until(() => inTab("!document.querySelector('.phone-chat') && document.querySelector('#phone-first-message')?.value === 'Draft from the notebook'")))
  await inTab("document.querySelector('.phone-back').click()")
  await until(() => inTab("!!document.querySelector('.phone-sessions')"))
  await rows.first().click()
  check('a row clicked opens its chat', await until(async () => (await inTab("document.querySelectorAll('.phone-chat .approval button').length")) > 0, 10_000), (await text()).slice(0, 300))

  // Moving to another session in the sidebar leaves both kinds of unfinished text on this page.
  {
    const switchTo = async (name) => {
      await rows.filter({ hasText: name }).click()
      if (!await until(() => inTab(`document.querySelector('.phone-chat-title')?.innerText === '${name}'`))) throw new Error('Chat did not open: ' + name)
    }
    const line = '.phone-terminal textarea'
    const commit = '.phone-commit textarea'
    const write = (selector, value) => inTab(`{
      const field = document.querySelector('${selector}')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '${value}')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }`)
    const read = (selector) => inTab(`document.querySelector('${selector}')?.value`)
    const openChanges = async () => {
      await until(() => inTab("!!document.querySelector('.phone-changes')"))
      await inTab("document.querySelector('.phone-changes').click()")
      await until(() => inTab("!!document.querySelector('.phone-commit')"))
    }
    const openCommit = async () => {
      await openChanges()
      await inTab("document.querySelector('.phone-commit > button')?.click()")
      await until(() => inTab("!!document.querySelector('.phone-commit textarea')"))
    }
    // Supply output and a changed file without running a shell or changing the home folder.
    await inTab(`{
      window.originalFetch = window.fetch
      window.fetch = async (path, init) => {
        if (String(path).startsWith('/api/terminal?')) return Response.json({ text: 'Ready' })
        if (String(path).startsWith('/api/changes?')) return Response.json({ changes: {
          total: { files: 1, added: 1, removed: 0 }, stamp: 'one',
          uncommitted: [{ path: 'notes.txt', added: 1, removed: 0 }], committed: [],
          unlisted: { committed: 0, uncommitted: 0 }
        } })
        return window.originalFetch(path, init)
      }
      void 0
    }`)
    await switchTo('Docs')
    await until(() => inTab("document.querySelector('.phone-terminal textarea')?.disabled === false"))
    await write(line, 'Unsent line')
    await openCommit()
    await write(commit, 'Docs draft')
    await switchTo('Build')
    await openCommit()
    check('another session in the same folder has its own commit message', await read(commit) === '')
    await write(commit, 'Build draft')
    await switchTo('Docs')
    check('the sidebar restores the terminal draft', await read(line) === 'Unsent line')
    await openChanges()
    check('opening Changes shows the commit draft without another click', await read(commit) === 'Docs draft')
    await switchTo('Build')
    await switchTo('Docs')
    await openCommit()
    check('the commit draft survives another switch after just viewing Changes', await read(commit) === 'Docs draft')
    await inTab("document.querySelector('.phone-over .phone-back').click()")
    await until(() => inTab("!document.querySelector('.phone-over')"))
    await openCommit()
    check('closing Changes still discards the message', await read(commit) === '')
    await switchTo('Build')
    await openCommit()
    check('the other commit draft stays separate', await read(commit) === 'Build draft')
    await inTab("document.querySelector('.phone-over .phone-back').click()")
    await until(() => inTab("!document.querySelector('.phone-over')"))
    await switchTo('Docs')
    await write(line, 'A second line')
    await switchTo('Build')
    await switchTo('Docs')
    check('a terminal draft also survives switching directly from the chat', await read(line) === 'A second line')
    await inTab("document.querySelector('.phone-chat .phone-back').click()")
    await until(() => inTab("!!document.querySelector('.phone-sessions')"))
    await switchTo('Docs')
    check('closing a terminal still discards its draft', await read(line) === '')
    await switchTo('Build')
    await inTab("window.fetch = window.originalFetch; delete window.originalFetch")
  }

  // ---- What waits there is told here ----
  const tabCount = () => page.locator('.web-tab .wb-badge').allInnerTexts().then((all) => all.join())
  const benchCount = () => page.locator('.workbench').first().locator('.wb-badge').allInnerTexts().then((all) => all.join())
  await page.getByRole('tab', { name: /Own/ }).click()
  check('its tab says that a permission waits there', await until(async () => (await tabCount()) === '! 1' && (await benchCount()) === '! 1'), `${await tabCount()} ${await benchCount()} | ${await inTab('JSON.stringify([document.title, location.href, history.length, document.querySelectorAll(".phone-chat .approval button").length])').catch((e) => String(e))}`)
  check('its name is kept without the count', bookState().settings.otherComputers?.[0]?.name === name && bookState().browserPages?.find((p) => p.computer)?.title === name)
  await inTab('void (window.stillThere = true)')
  await page.getByRole('button', { name: 'New workbench' }).click()
  await until(async () => (await page.locator('.web-tab').count()) === 0)
  await new Promise((r) => setTimeout(r, 1000))
  check('so does its workbench while another is shown', (await benchCount()) === '! 1', await benchCount())
  await picture('other-computer-5-waiting.png')
  await inTab("[...document.querySelectorAll('.phone-chat .approval button')].find((b) => /^(Allow|Yes)/.test(b.innerText.trim())).click()")
  check('answered, the permission is no longer counted', await until(async () => !(await benchCount()).includes('!')), await benchCount())
  check('and the page told the app it changed', typeof (await inTab('window.nextList')) === 'string' && (await inTab('window.nextList')) !== told.rev)
  check('what is done there is counted as waiting', await until(async () => (await benchCount()) === '✓ 1', 20_000), await benchCount())
  await homePage.getByRole('button', { name: 'Settings' }).click()
  await settings.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  const onPhone = settings.getByRole('checkbox', { name: 'Open Oyakata on the phone' })
  await onPhone.uncheck()
  check('cut off, nothing old is counted', await until(async () => (await benchCount()) === '', 20_000), await benchCount())
  check('and its rows stay, grey and with no state, while it is reached again', await until(async () => (await page.locator('.computer-sessions .sessions.unreached .session').count()) === 2 && (await page.locator('.computer-sessions .status, .computer-sessions .wb-badge').count()) === 0 && (await page.locator('.computer-sessions .section-current').textContent()) === 'Reconnecting…', 20_000), await sidebarText())
  await picture('other-computer-8-sidebar-away.png')
  await onPhone.check()
  check('and it is counted again once it is back', await until(async () => (await benchCount()) === '✓ 1', 40_000), await benchCount())
  check('its rows are not grey once it is back', await until(async () => (await page.locator('.computer-sessions .sessions.unreached').count()) === 0 && (await rows.count()) === 2), await sidebarText())
  await homePage.keyboard.press('Escape')
  await page.locator('.workbench').first().click()
  await page.locator('.web-tab', { hasText: name }).click()
  check('its page was not loaded again', (await inTab('window.stillThere')) === true)
  check('answered in the tab, the agent goes on', await until(async () => (await text()).includes('Decision for notes.txt: allow'), 30_000), (await text()).slice(-300))
  check('its text can be copied', (await inTab("navigator.clipboard.writeText('copied').then(() => 'yes', (e) => e.message)")) === 'yes')

  // ---- Loaded while that computer cannot be reached ----
  const notice = page.locator('.web-failed')
  const phoneOpen = async (on) => {
    await homePage.getByRole('button', { name: 'Settings' }).click()
    await settings.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
    if (on) await onPhone.check()
    else await onPhone.uncheck()
    await homePage.keyboard.press('Escape')
    return until(async () => (await fetch(origin).then((r) => r.status === 200, () => false)) === on)
  }
  const reload = () => page.evaluate(() => document.querySelector('webview').reload())
  const isBack = () => inTab("document.querySelectorAll('.phone-session, .phone-chat').length").then((n) => n > 0, () => false)
  await phoneOpen(false)
  await reload()
  check('loaded while that computer is away, the tab says so by its name', await until(async () => (await notice.innerText()).includes(`${name} cannot be reached`)), await page.locator('.web-layer').innerText())
  await new Promise((r) => setTimeout(r, 5_000))
  check('it goes on saying so while it tries', (await notice.count()) === 1 && (await notice.getByRole('button', { name: 'Try again' }).isVisible()))
  check('its name stays', (await page.locator('.web-tab .tab-title').innerText()) === name && bookState().settings.otherComputers?.[0]?.name === name, await page.locator('.web-tab .tab-title').innerText())
  await picture('other-computer-6-away.png')
  // What stands before a computer whose app is closed answers in its place.
  let answered = 0
  const before = createServer((_req, res) => { answered++; res.writeHead(502, { 'content-type': 'text/html' }).end('<title>Bad gateway</title>') }).listen(port, '127.0.0.1')
  await new Promise((r) => before.once('listening', r))
  check('so it does when only what stands before it answers', await until(async () => answered > 1 && (await notice.innerText()).includes('502'), 60_000), `${answered} ${await notice.innerText().catch(() => 'nothing')}`)
  check('and its name stays then too', (await page.locator('.web-tab .tab-title').innerText()) === name)
  before.closeAllConnections()
  await new Promise((r) => before.close(r))
  await phoneOpen(true)
  check('once it is there again, the tab loads by itself', await until(async () => (await notice.count()) === 0 && (await isBack()), 45_000), await page.locator('.web-layer').innerText())
  await inTab('void (window.stillThere = true)')
  await new Promise((r) => setTimeout(r, 4_000))
  check('and is not loaded again after that', (await inTab('window.stillThere')) === true)
  await phoneOpen(false)
  await reload()
  await notice.waitFor()
  await page.getByRole('button', { name: 'New workbench' }).click()
  await phoneOpen(true)
  check('out of sight it comes back too', await until(isBack, 45_000))
  await page.locator('.workbench').first().click()
  await page.locator('.web-tab', { hasText: name }).click()
  check('with nothing left over it', await until(async () => (await notice.count()) === 0))

  check('it leaves no worker of its page behind', (await inTab('navigator.serviceWorker.getRegistrations().then((r) => r.length)')) === 0)

  // Loaded again, the page shows its list.
  await until(async () => (await inTab("document.querySelectorAll('.phone-gear').length")) === 1)
  await inTab("document.querySelector('.phone-gear').click()")
  check('its settings speak of a device, not a phone', await until(async () => (await text()).includes('Unpair this device')) && !/phone|home screen/i.test(await text()), (await text()).slice(0, 400))
  await picture('other-computer-4-settings.png')
  await inTab("document.querySelector('.phone-back').click()")

  // ---- What it may not do ----
  check('it has no bridge to this app, and no Node', (await inTab("(async () => [await window.oyakata.loadState(), typeof require, typeof process].join())()")) === ',undefined,undefined')
  for (const permission of ['camera', 'microphone', 'geolocation', 'notifications']) check(`${permission} is refused`, (await inTab(`navigator.permissions.query({ name: '${permission}' }).then((p) => p.state)`)) === 'denied')
  await inTab(`location.href = '${away}/moved'`).catch(() => {})
  await inTab(`(() => { const a = document.createElement('a'); a.href = '${away}/linked'; document.body.append(a); a.click(); a.remove() })()`).catch(() => {})
  await new Promise((r) => setTimeout(r, 1000))
  check('it does not go to another address', (await inTab('location.origin')) === origin && reached.length === 0, `${await inTab('location.href')} ${reached}`)
  // The session's own rule, without the page's content policy or the navigation events: a load the app itself is made to ask for.
  await page.evaluate((to) => document.querySelector('webview').loadURL(to).catch(() => {}), `${away}/loaded`)
  check('not even when the app loads one in it', reached.length === 0, String(reached))
  await page.evaluate((to) => document.querySelector('webview').loadURL(to).catch(() => {}), `${origin}/`)
  check('loaded again, it is still paired', await until(async () => (await inTab("document.querySelectorAll('.phone-session, .phone-chat').length")) > 0, 20_000), (await text()).slice(0, 300))
  await clickOut(`${away}/outside`)
  check('a link out opens in the usual browser', await until(async () => String(await book.evaluate(() => globalThis.oyakataTestOpened)).includes('/outside')) && (await page.locator('webview').count()) === 1)
  const partition = await page.evaluate(() => document.querySelector('webview').getAttribute('partition'))
  const attachWith = (src) => page.evaluate(async ({ partition, src }) => {
    const view = document.createElement('webview')
    view.setAttribute('partition', partition)
    let made = false
    view.addEventListener('did-attach', () => { made = true })
    view.src = src
    document.body.append(view)
    await new Promise((r) => setTimeout(r, 1500))
    view.remove()
    return made
  }, { partition, src })
  check("its storage is given to no other address", (await attachWith(`${away}/attached`)) === false && reached.length === 0, String(reached))

  // ---- The agents here ----
  const guest = await page.evaluate(() => document.querySelector('webview').getWebContentsId())
  check('no picture of it is given', (await page.evaluate((id) => window.oyakata.picturePagePart(id, { x: 0, y: 0, width: 50, height: 50 }), guest)) === null)
  check('nor is it one of the browser\'s pages', (await page.evaluate(([id, at]) => window.oyakata.clearBrowserSiteData(id, at, true), [guest, origin])) === 'site-changed')
  check("this computer's agent is started", await until(() => existsSync(bookLog), 30_000))
  const started = JSON.parse(readFileSync(bookLog, 'utf8'))
  const browser = (...args) => fetch(started.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: started.session, args: ['browser', ...args], cwd: bookWork }) }).then((r) => r.json())
  await page.getByRole('tab', { name: /Own/ }).click()
  const asked = browser('open', `${origin}/`)
  await page.locator('.secret-card').getByRole('button', { name: 'Allow in this chat' }).click({ timeout: 20_000 })
  const opened = await asked
  check('an agent opening the same address gets a page of its own', opened.ok === true, JSON.stringify(opened))
  let seen = ''
  check('which is not paired, and shows no session', await until(async () => /not paired|ペアリングされていません/.test(seen = (await browser('snapshot')).message), 20_000) && !seen.includes('Build') && !seen.includes('hello from the notebook'), seen.slice(0, 400))
  await page.locator('.web-tab', { hasText: name }).click()

  // ---- After a restart of the notebook ----
  await until(() => bookState().browserPages?.some((p) => p.computer))
  check('the notebook closes with the tab open', await closeApp(book, 'notebook'))
  book = await startBook()
  page = await book.firstWindow()
  console.log('NOTE restarted')
  await page.waitForSelector('.sidebar')
  page.setDefaultTimeout(10_000)
  await page.locator('.web-tab', { hasText: name }).click()
  check('after a restart it opens again, still paired', await until(async () => (await inTab("document.querySelectorAll('.phone-session, .phone-chat').length")) > 0, 30_000), `${(await text()).slice(0, 300)} ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('webview, .web-tab, .pane')].map((e) => e.outerHTML.slice(0, 250))))} ${JSON.stringify(bookState().browserPages)}`)

  // ---- What it costs this app when the list there changes all the time ----
  // Said, not checked: 20 seconds as it is, then 20 with the page loaded again telling 200 sessions
  // anew each time it is asked, as often as the app asks (a second after each answer).
  const cpuOver = async (ms) => {
    await book.evaluate(({ app }) => void app.getAppMetrics())
    await new Promise((r) => setTimeout(r, ms))
    return book.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, cpu: m.cpu.percentCPUUsage })))
  }
  const cpuSaid = (all) => `${all.reduce((n, m) => n + m.cpu, 0).toFixed(1)}% in all (${all.filter((m) => m.cpu >= 0.1).map((m) => `${m.type} ${m.cpu.toFixed(1)}%`).join(', ') || 'each under 0.1%'})`
  const loadTabWith = (code) => book.evaluate(({ webContents, session }, code) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser'))
    // Before the app asks it anything: the app asks once the page is ready, and has asked where it comes from.
    if (code) guest.once('dom-ready', () => void guest.executeJavaScript(code))
    guest.reload()
  }, code)
  const still = await cpuOver(20_000)
  await loadTabWith(`(() => {
    window.timesAsked = 0
    const rows = Array.from({ length: 200 }, (_, n) => ({ id: 's' + n, title: 'Session ' + n, projectName: 'frontend', vendor: 'claude', status: n % 7 ? 'waiting' : 'needs-approval', unread: n % 3 === 0, since: 1000 + n }))
    window.oyakataList = () => JSON.stringify({ rev: 'busy:' + ++window.timesAsked, live: true, sessions: rows.map((r) => ({ ...r, since: r.since + window.timesAsked })) })
  })()`)
  await until(async () => (await page.locator('.computer-sessions .session').count()) > 2, 20_000)
  const busy = await cpuOver(20_000)
  console.log(`  CPU of the app over 20 s: ${cpuSaid(still)} as it is; ${cpuSaid(busy)} with 200 sessions told anew ${await inTab('window.timesAsked').catch(() => '?')} times (window hidden: ${await page.evaluate(() => document.hidden)})`)
  await loadTabWith(null)
  await until(async () => (await inTab("document.querySelectorAll('.phone-session, .phone-chat').length")) > 0, 30_000)
  check('loaded again, its own list is shown again', await until(async () => (await page.locator('.computer-sessions .session').count()) === 2, 20_000), await sidebarText())

  // ---- The workbench that holds its tab made again, put away and brought back ----
  const bench = (list, called) => page.locator(`${list} .workbench`, { has: page.locator('.wb-name', { hasText: called }) })
  // The app was started again since `rows` was made: these are of the page there is now.
  const listedNow = page.locator('.computer-sessions .session')
  const inUse = '.workbench-list:not(.archived-workbenches)'
  const fromMenu = async (row, item) => {
    await row.click({ button: 'right' })
    await page.locator('.menu-item, [role="menuitem"]').filter({ hasText: item }).first().click()
  }
  const yes = (d) => void d.accept()
  page.on('dialog', yes)
  await fromMenu(bench(inUse, 'Main'), /^New one in the same shape/)
  check('one in the same shape has no tab of it, and its sessions stay listed once', await until(async () => (await page.locator('.pane .new-page').count()) === 1 && (await page.locator('.web-tab').count()) === 0)
    && bookState().browserPages?.filter((p) => p.computer).length === 1 && (await page.locator('.computer-sessions').count()) === 1 && (await listedNow.count()) === 2, await sidebarText())
  await fromMenu(bench(inUse, 'Main'), /^Archive workbench/)
  check('its workbench put away, its sessions leave the sidebar', await until(async () => (await bench(inUse, 'Main').count()) === 0 && (await page.locator('.computer-sessions').count()) === 0), await sidebarText())
  check('and its page is loaded no more', await until(() => book.evaluate(({ webContents, session }, partition) => !webContents.getAllWebContents().some((w) => w.session === session.fromPartition(partition)), partition)))
  check('its tab is kept with the workbench', await until(() => bookState().archivedWorkbenches?.[0]?.pages?.some((p) => p.computer)), JSON.stringify(bookState().archivedWorkbenches))
  const shelf = page.getByRole('region', { name: 'Archived' }).locator('.project-toggle')
  if ((await shelf.getAttribute('aria-expanded')) !== 'true') await shelf.click()
  await fromMenu(bench('.archived-workbenches', 'Main'), 'Restore workbench')
  check('restored, its tab is back and still paired', await until(async () => (await page.locator('.web-tab', { hasText: name }).count()) === 1 && (await inTab("document.querySelectorAll('.phone-session').length")) === 2, 30_000), await text())
  check('and its sessions are listed again', await until(async () => (await listedNow.count()) === 2 && (await page.locator('.computer-sessions .sessions.unreached').count()) === 0, 20_000), await sidebarText())
  await listedNow.first().click()
  check('a row clicked opens its chat there', await until(async () => (await inTab("document.querySelectorAll('.phone-chat').length")) > 0, 10_000), await text())
  page.off('dialog', yes)

  // ---- Removed at home ----
  await homePage.getByRole('button', { name: 'Settings' }).click()
  await settings.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
  const from = Date.now()
  await settings.locator('.mobile-devices li').getByRole('button', { name: 'Remove' }).click()
  const cut = await until(async () => (await text()).includes('not paired'), 5_000)
  check('removed at home, it is cut off at once', cut, `${Date.now() - from} ms; ${(await text()).slice(0, 200)}`)
  check('and its sessions leave the sidebar, not left grey', await until(async () => (await page.locator('.computer-sessions .session').count()) === 0, 10_000), await sidebarText())
  await homePage.keyboard.press('Escape')

  // ---- Paired again in the same tab, then forgotten here ----
  const again = page.locator('dialog.other-computer')
  await page.locator('.pane .tab-new').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
  check('it is in the list by its name', (await again.locator('.other-computer-open').innerText()).includes(name))
  await picture('other-computer-3-list.png')
  await again.getByLabel('Link from the other computer').fill(await newLink())
  await again.getByRole('button', { name: 'Connect' }).click()
  check('a new link pairs again in the tab that is open', await until(async () => (await inTab("document.querySelectorAll('.phone-session').length")) === 2, 30_000) && (await page.locator('.web-tab', { hasText: name }).count()) === 1, (await text()).slice(0, 300))
  await page.locator('.pane .tab-new').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
  // Its key could not be removed: said, and it stays in the list to try again.
  page.on('dialog', (d) => void d.accept())
  await book.evaluate(({ ipcMain }) => {
    const all = ipcMain._invokeHandlers
    globalThis.realForget = all.get('browser:forget-computer')
    all.set('browser:forget-computer', async () => false)
  })
  await again.getByRole('button', { name: `Forget ${name}` }).click()
  check('a key that could not be removed is said, and the computer stays in the list', await until(async () => (await again.getByRole('alert').innerText()).includes('could not be removed')) && (await again.locator('.other-computer-open').count()) === 1)
  await book.evaluate(({ ipcMain }) => void ipcMain._invokeHandlers.set('browser:forget-computer', globalThis.realForget))
  await again.getByRole('button', { name: `Forget ${name}` }).click()
  check('forgotten, its tab closes and it leaves the list', await until(async () => (await page.locator('.web-tab', { hasText: name }).count()) === 0 && (await again.locator('.other-computer-open').count()) === 0))
  check('and its sessions leave the sidebar', await until(async () => (await page.locator('.computer-sessions').count()) === 0))
  // Looked at from a file, not the page: outside its tab the page keeps a service worker, and the
  // next to open the address may wait for that without end.
  const kept = await page.evaluate(async ({ partition, src }) => {
    const view = document.createElement('webview')
    view.setAttribute('partition', partition)
    view.src = src
    document.querySelector('dialog.other-computer').append(view)
    await new Promise((r) => view.addEventListener('dom-ready', r, { once: true }))
    return view.executeJavaScript("localStorage.getItem('oyakata-phone-token')")
  }, { partition, src: `${origin}/mobile.webmanifest` })
  check('and its key is gone from this computer', kept === null, String(kept))
  await page.keyboard.press('Escape')
  await page.locator('dialog.other-computer').waitFor({ state: 'detached' })
  await page.keyboard.press('Control+Shift+T')
  await new Promise((r) => setTimeout(r, 1000))
  check('opening the last closed tab does not bring it back', (await page.locator('.web-tab', { hasText: name }).count()) === 0 && !bookState().settings.otherComputers)
  // ---- More computers than are kept ----
  await page.locator('.pane .tab-new').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
  await again.getByLabel('Link from the other computer').fill(await newLink())
  await again.getByRole('button', { name: 'Connect' }).click()
  await until(async () => (await inTab("document.querySelectorAll('.phone-session').length")) === 2, 30_000)
  await page.locator('.web-tab', { hasText: name }).getByRole('button', { name: /^Close tab/ }).click()
  await until(() => !bookState().browserPages?.some((p) => p.computer))
  check('its tab closed, no page of it is left', await until(() => book.evaluate(({ webContents, session }, partition) => !webContents.getAllWebContents().some((w) => w.session === session.fromPartition(partition)), partition)))
  await closeApp(book, 'notebook')
  // As after 19 others were opened since.
  const full = bookState()
  const others = Array.from({ length: 19 }, (_, i) => ({ id: `https_desk${i}.example_443`, name: `Desk ${i}` }))
  full.settings.otherComputers = [...others, ...full.settings.otherComputers]
  writeFileSync(join(bookData, 'state.json'), JSON.stringify(full))
  book = await startBook()
  page = await book.firstWindow()
  await page.waitForSelector('.sidebar')
  page.setDefaultTimeout(10_000)
  const keyKept = () => book.evaluate(async ({ BrowserWindow, session }, { partition, src }) => {
    const win = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition(partition) } })
    await win.loadURL(src)
    const key = await win.webContents.executeJavaScript("localStorage.getItem('oyakata-phone-token')")
    win.destroy()
    return key !== null
  }, { partition, src: `${origin}/mobile.webmanifest` })
  check('its key is here while it is the last in a full list', await keyKept())
  await page.locator('.pane .tab-new').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
  const last = page.locator('dialog.other-computer')
  await last.getByLabel('Link from the other computer').fill(`http://localhost:${port}/#pair=another`)
  await last.getByRole('button', { name: 'Connect' }).click()
  const listed = () => bookState().settings.otherComputers
  check('one more is opened, and the one opened longest ago leaves the list', await until(() => listed().length === 20 && listed()[0].id.includes('localhost') && !listed().some((c) => c.id.includes('127.0.0.1'))), JSON.stringify(listed().map((c) => c.id)))
  check('with its key', !(await keyKept()))

  check('nothing in it ever reached another address', reached.length === 0, String(reached))
} finally {
  if (book) await closeApp(book, 'notebook')
  await closeApp(home, 'home')
  elsewhere.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

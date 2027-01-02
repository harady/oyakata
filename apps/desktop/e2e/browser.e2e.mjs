// End-to-end check of the app's own browser: web pages as tabs of panes, driving a build of the
// app with Playwright.
//
//   pnpm build && pnpm e2e browser
//
// Runs hidden like layout.e2e.mjs. The pages come from a small server this check runs on
// 127.0.0.1, and an HTML file in a test folder; the session is a stand-in that prints where they are.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { COMMAND, command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(appDir, '../..')
const shotsDir = join(root, '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// The pages.
const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`
let stylesheetColor = 'red'
const stylesheetRequests = []
const pendingDownloads = new Map()
const downloadPayload = Buffer.alloc(999_990, 97)
const downloadFirstChunk = 999_950
let recentPageRequests = 0
const server = createServer((req, res) => {
  if (req.url === '/cache.css') {
    stylesheetRequests.push(req.headers['cache-control'])
    res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'public, max-age=3600, immutable' })
    res.end(`h1 { color: ${stylesheetColor}; }`)
    return
  }
  const name = { '/save-report': 'report.txt', '/cancel-report': 'cancel.txt', '/save-runnable': 'sample.cmd' }[req.url]
  if (name) {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${name}"`,
      'content-length': downloadPayload.length,
    })
    res.write(downloadPayload.subarray(0, downloadFirstChunk))
    pendingDownloads.set(name, () => res.end(downloadPayload.subarray(downloadFirstChunk)))
    res.once('close', () => pendingDownloads.delete(name))
    return
  }
  const pages = {
    '/': page('Home page', '<a id="next" href="/second">Second</a> <a id="away" href="/opened" target="_blank">Opened</a> <a id="save-report" href="/save-report" download>Save report</a> <a id="cancel-report" href="/cancel-report" download>Cancel report</a> <a id="save-runnable" href="/save-runnable" download>Save sample</a><p>Page-search needle one</p><p>Page-search needle two</p>'),
    '/second': page('Second page', ''),
    '/opened': page('Opened page', ''),
    '/cached': '<!doctype html><title>Cached page</title><link rel="stylesheet" href="/cache.css"><h1>Cached page</h1>',
    '/recent-test': page('Recent page', ''),
    '/search-fixture': page('Search results', ''),
  }
  const path = (req.url ?? '/').split('?', 1)[0]
  if (path === '/recent-test') recentPageRequests++
  const html = pages[path]
  res.writeHead(html ? 200 : 404, { 'content-type': 'text/html' })
  res.end(html ?? 'not found')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const home = `http://127.0.0.1:${port}/`

const folder = join(userData, 'site')
mkdirSync(folder)
writeFileSync(join(folder, 'report.html'), page('Report', '<p>made by the agent</p>'))
// The session: prints where the pages are, then waits.
const stand = join(userData, 'stand-in.mjs')
writeFileSync(stand, `process.stdout.write('Docs at ${home} and ./report.html\\r\\n> ')\nprocess.stdin.resume()\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_1', vendor: 'claude', cwd: folder, title: 'Site work', createdAt: 1 }],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_1' } },
      { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_2', sessionId: 'web:other_page' },
        recentLocalPages: [home + 'undated'] },
    ],
    browserPages: [{ id: 'other_page', url: '' }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${stand}'` }, browserProfiles: [{ id: 'extra', name: 'Example' }] },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

// Chromium can leave native input pending when the handler transfers focus to a webview.
// Send Enter to the address field so the check can wait for the navigation itself.
const submitAddress = (field) => field.dispatchEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })

const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
let app = await launch()
const win = await app.firstWindow()
const shot = async (name, bounds) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }, bounds) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage(bounds)).toPNG().toString('base64')
  }, bounds)
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** The app's browser pages: their addresses, and whether they are kept apart from the app. */
const guests = () =>
  app.evaluate(({ webContents, session }) =>
    webContents
      .getAllWebContents()
      .filter((w) => w.getType() === 'webview' && !w.isDestroyed())
      .map((w) => ({ url: w.getURL(), apart: w.session.storagePath !== null && w.session.storagePath === session.fromPartition('persist:oyakata-browser').storagePath })),
  )
/** Runs a script in the page at an address (its first), as a person's doing (a click counts), and gives back what it gives. */
const inPage = (url, script) =>
  app.evaluate(({ webContents }, [url, script]) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.executeJavaScript(script, true), [url, script])
// Where a piece of the session's first line is drawn.
const pointAt = (needle, window = win) =>
  window.evaluate((needle) => {
    const row = [...document.querySelectorAll('.pane .xterm-rows > div')].find((d) => d.textContent.includes('Docs at'))
    if (!row) return null
    let offset = row.textContent.indexOf(needle) + 2
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (offset < n.textContent.length) {
        const range = document.createRange()
        range.setStart(n, offset)
        range.setEnd(n, offset + 1)
        const b = range.getBoundingClientRect()
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      }
      offset -= n.textContent.length
    }
    return null
  }, needle)
const linkMenu = win.locator('.link-menu')
const openFromTerminal = async (needle) => {
  await win.locator('.pane .tab', { hasText: 'Site work' }).click()
  await until(win, async () => (await pointAt(needle)) !== null)
  const at = await pointAt(needle)
  await win.mouse.move(at.x, at.y)
  await win.waitForTimeout(500)
  await win.mouse.click(at.x, at.y, { button: 'right' })
  await linkMenu.waitFor({ timeout: 5000 })
  return linkMenu
}

try {
  await win.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('Docs at'), null, { timeout: 30_000 })
  // Wide enough that a page opened beside the session, and split again below, still has the room the
  // checks of its width and zoom measure.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(2600, 1000))

  // A web address in the output: its menu opens it in the app too.
  const menu = await openFromTerminal('127.0.0.1')
  const items = await menu.locator('.mi-label').allInnerTexts()
  check('a web address’s menu offers to open it in the app, beside the browser', items.join(',') === 'Open link,Open in Oyakata,Copy link,Quick commands…', items.join(','))
  await menu.locator('.menu-item', { hasText: 'Open in Oyakata' }).click()
  const webTab = win.locator('.pane .tab.web-tab')
  check('it opens as a tab beside the session, named by the page', await until(win, async () => (await webTab.count()) === 1 && (await webTab.innerText()).includes('Home page')), await webTab.allInnerTexts().then((t) => t.join('|')))
  const address = win.getByRole('combobox', { name: 'Address' })
  check('its bar shows where it is', (await address.inputValue()) === home, await address.inputValue())
  check('the page is kept apart from the app: its own session, no Node', (await guests()).every((g) => g.apart) && (await inPage(home, 'typeof require')) === 'undefined')
  await inPage(home, 'globalThis.keptWhenReopened = 1')
  await win.locator('.pane .tab', { hasText: 'Site work' }).click()
  // With room, the page went beside the session and stays in view; in the same pane, the session hides it.
  await until(win, async () => (await win.locator('.pane').count()) > 1 || !(await address.isVisible()))
  await win.evaluate((url) => window.dispatchEvent(new CustomEvent('oyakata:open-in-browser', { detail: url })), home)
  check('opening the same link selects the existing browser tab without reloading', await until(win, async () =>
    await address.isVisible() && (await webTab.count()) === 1 && (await inPage(home, 'globalThis.keptWhenReopened')) === 1,
  ))
  await shot('browser-1-page.png')

  // The mouse's back and forward buttons over the page are the page's own.
  const mouseButton = async (direction) => {
    if (process.platform === 'darwin') await win.locator('.web-bar').first().dispatchEvent('auxclick', { button: direction === 'backward' ? 3 : 4, clientX: middle.x, clientY: middle.y })
    // The window is out of sight, so the system's pointer is said to be over the page.
    else await app.evaluate(({ BrowserWindow, screen }, { cmd, point }) => {
      const window = BrowserWindow.getAllWindows()[0]
      const content = window.getContentBounds()
      const zoom = window.webContents.getZoomFactor()
      const real = screen.getCursorScreenPoint
      screen.getCursorScreenPoint = () => ({ x: content.x + point.x * zoom, y: content.y + point.y * zoom })
      window.emit('app-command', { preventDefault() {} }, cmd)
      screen.getCursorScreenPoint = real
    }, { cmd: `browser-${direction}`, point: middle })
  }
  const at = async (url) => until(win, async () => (await address.inputValue()) === url)
  await inPage(home, 'document.querySelector("#next").click()')
  check('the page goes on to the second', await at(`${home}second`), await address.inputValue())
  // On macOS a button pressed over the page itself is the page's alone: the bar's is checked there.
  const over = process.platform === 'darwin' ? win.locator('.web-bar').first() : win.locator('.web-frame:not(.hidden)')
  const box = await over.boundingBox()
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await mouseButton('backward')
  check('the mouse’s back button over the page goes back in the page', await at(home), await address.inputValue())
  await mouseButton('forward')
  check('and forward goes forward', await at(`${home}second`), await address.inputValue())
  await mouseButton('backward')
  await at(home)
  await mouseButton('backward')
  await win.waitForTimeout(500)
  check('with nowhere to go back to, nothing moves', (await address.isVisible()) && (await address.inputValue()) === home, await address.inputValue())
  await inPage(home, 'globalThis.keptWhenReopened = 1')

  await win.getByRole('button', { name: 'Browser options' }).click()
  await win.getByRole('menuitem', { name: 'Find in page' }).click()
  const search = win.getByRole('textbox', { name: 'Find in page' })
  const count = win.locator('.web-find .ts-count')
  await search.fill('Page-search needle')
  check('find counts both matches in the current browser page', await until(win, async () => (await count.textContent()) === '1 / 2'))
  await search.press('Enter')
  check('Enter advances to the next match', await until(win, async () => (await count.textContent()) === '2 / 2'))
  await win.getByRole('button', { name: 'Previous match' }).click()
  check('Previous match goes back to the first hit', await until(win, async () => (await count.textContent()) === '1 / 2'))
  await shot('browser-find.png')
  await search.fill('no matching text')
  check('find reports no matches and disables stepping', await until(win, async () => (await count.textContent()) === 'No results') &&
    await win.getByRole('button', { name: 'Next match' }).isDisabled())
  await search.dispatchEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  check('Escape closes find', await until(win, async () => (await search.count()) === 0))
  await app.evaluate(({ webContents }, [url, modifier]) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    page?.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: [modifier] })
    page?.sendInputEvent({ type: 'keyUp', keyCode: 'F', modifiers: [modifier] })
  }, [home, process.platform === 'darwin' ? 'meta' : 'control'])
  check('the find shortcut reaches the app from the browser page', await until(win, async () => (await search.count()) === 1))
  await search.fill('Page-search needle')
  check('the search has matches before a same-document navigation', await until(win, async () => (await count.textContent()) === '1 / 2'))
  await inPage(home, "history.replaceState(null, '', '#section')")
  check('a fragment change keeps the search open', await until(win, async () => (await address.inputValue()) === home + '#section') &&
    (await count.textContent()) === '1 / 2')
  await inPage(home + '#section', "history.replaceState(null, '', '/client-route'); document.querySelectorAll('p').forEach((node) => node.remove())")
  check('a client-side route closes the search and discards its count', await until(win, async () =>
    (await address.inputValue()) === home + 'client-route' && (await search.count()) === 0))
  await inPage(home + 'client-route', "history.replaceState(null, '', '/')")
  await win.getByRole('button', { name: 'Browser options' }).click()
  await win.getByRole('menuitem', { name: 'Find in page' }).click()
  await search.waitFor()

  await app.evaluate(({ webContents }, [url, modifier]) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    page?.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: [modifier] })
    page?.sendInputEvent({ type: 'keyUp', keyCode: 'L', modifiers: [modifier] })
  }, [home, process.platform === 'darwin' ? 'meta' : 'control'])
  check('the web page address shortcut focuses and selects its address', await until(win, () => address.evaluate((field) =>
    document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length),
  ))
  await address.blur()

  // Going somewhere, and back.
  await inPage(home, `document.getElementById('next').click()`)
  check('a link followed: the tab and the bar follow', await until(win, async () => (await webTab.innerText()).includes('Second page') && (await address.inputValue()) === `${home}second`))
  check('navigation closes the old page search', await until(win, async () => (await search.count()) === 0))
  const copyFromPage = (url, shift) => app.evaluate(({ webContents }, { url, shift }) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    const mac = process.platform === 'darwin'
    let taken = false
    guest?.emit('before-input-event', { preventDefault: () => { taken = true } }, {
      type: 'keyDown', key: 'C', code: 'KeyC', control: !mac, meta: mac, shift, alt: false,
    })
    return { taken, copied: globalThis.oyakataTestClipboard }
  }, { url, shift })
  const canCopyUrl = await copyFromPage(`${home}second`, true)
  check('the browser keyboard shortcut copies the current URL after navigation',
    canCopyUrl.taken && canCopyUrl.copied === `${home}second`, JSON.stringify(canCopyUrl))
  check('the browser leaves the standard copy key for page text', !(await copyFromPage(`${home}second`, false)).taken)
  await win.getByRole('button', { name: 'Back' }).click()
  check('Back goes back', await until(win, async () => (await webTab.innerText()).includes('Home page')))
  // A page opening a window opens a tab instead.
  await inPage(home, `document.getElementById('away').click()`)
  check('a page opening a window opens a tab of the browser', await until(win, async () => (await win.locator('.pane .tab.web-tab', { hasText: 'Opened page' }).count()) === 1))
  // A closed page tab comes back with Ctrl+Shift+T, also when the key is pressed inside a page.
  const openedTab = win.locator('.pane .tab.web-tab', { hasText: 'Opened page' })
  await openedTab.first().click({ button: 'middle' })
  check('a page tab closes', await until(win, async () => (await openedTab.count()) === 0))
  const reopenFromPage = () => app.evaluate(({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    const mac = process.platform === 'darwin'
    let taken = false
    guest?.emit('before-input-event', { preventDefault: () => { taken = true } }, {
      type: 'keyDown', key: 'T', code: 'KeyT', control: !mac, meta: mac, shift: true, alt: false,
    })
    return taken
  }, home)
  check('Ctrl+Shift+T pressed inside a page is taken by the app', await reopenFromPage())
  check('and the closed page tab is open again', await until(win, async () => (await openedTab.count()) === 1))
  await openedTab.first().click({ button: 'middle' })
  await until(win, async () => (await openedTab.count()) === 0)
  // A shortcut moved to other keys answers to them inside a page, and no longer to its first keys.
  const pressInPage = (key, code, modifiers) => app.evaluate(({ webContents }, [url, key, code, modifiers]) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    let taken = false
    guest?.emit('before-input-event', { preventDefault: () => { taken = true } }, {
      type: 'keyDown', key, code, control: modifiers.includes('control'), meta: modifiers.includes('meta'), shift: modifiers.includes('shift'), alt: modifiers.includes('alt'),
    })
    return taken
  }, [home, key, code, modifiers])
  const mainKey = process.platform === 'darwin' ? 'meta' : 'control'
  await win.evaluate(() => window.oyakata.setBrowserShortcutKeys({ reopenClosedPage: 'Ctrl+Alt+K' }))
  check('the moved keys are taken inside a page', await until(win, () => pressInPage('k', 'KeyK', [mainKey, 'alt'])))
  check('and the closed page tab is open again with them', await until(win, async () => (await openedTab.count()) === 1))
  check('the first keys are left to the page', !(await pressInPage('T', 'KeyT', [mainKey, 'shift'])))
  await win.evaluate(() => window.oyakata.setBrowserShortcutKeys(undefined))
  await openedTab.first().click({ button: 'middle' })
  await until(win, async () => (await openedTab.count()) === 0)
  await webTab.click()
  // Kept as it is: switching tabs and splitting the pane do not load it again.
  await inPage(home, 'window.mark = 42')
  await win.locator('.pane .tab', { hasText: 'Site work' }).click()
  await webTab.click()
  check('switching tabs keeps the page as it was', (await inPage(home, 'window.mark')) === 42)
  await win.locator('.pane').first().getByRole('button', { name: 'Pane options' }).click().catch(() => {})
  await win.getByRole('menuitem', { name: 'Split right' }).click().catch(() => {})
  await win.waitForTimeout(500)
  check('so does splitting the pane', (await inPage(home, 'window.mark')) === 42)
  check('and its address is kept with the state, to open it again', await until(win, async () => (saved().browserPages ?? []).some((p) => p.url === home && p.title === 'Home page')), JSON.stringify(saved().browserPages))

  // A page opening a window opens a tab instead.
  await inPage(home, `document.getElementById('away').click()`)
  check('a page opening a window opens a tab of the browser', await until(win, async () => (await openedTab.count()) === 1))

  // An address typed: a host and port on http; something else is refused.
  await win.locator('.pane .tab.web-tab', { hasText: 'Opened page' }).first().click()
  // The pane split above shows a page too: the bar of the pane showing this one.
  const bar = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Opened page' }) }).getByRole('combobox', { name: 'Address' })
  await bar.fill('javascript:alert(1)')
  await submitAddress(bar)
  check('an address that is no web page is refused', (await bar.getAttribute('aria-invalid')) === 'true')
  await bar.fill(`127.0.0.1:${port}/second`)
  await submitAddress(bar)
  check('a host and port typed opens on http', await until(win, async () => (await guests()).some((g) => g.url === `${home}second`)))

  // Reload only the current tab. A hard reload must request its long-lived asset again.
  const secondPane = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Second page' }) })
  const secondAddress = secondPane.getByRole('combobox', { name: 'Address' })
  await secondAddress.fill(`${home}cached`)
  await submitAddress(secondAddress)
  const cached = `${home}cached`
  const headingColor = () => inPage(cached, 'document.querySelector("h1") && getComputedStyle(document.querySelector("h1")).color')
  const cachedPane = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Cached page' }) })
  const reload = cachedPane.getByRole('button', { name: 'Reload', exact: true })
  const reloadMenu = cachedPane.getByRole('menu', { name: 'Reload' })
  await reload.waitFor()
  check('the cached stylesheet is initially red', await until(win, async () => (await headingColor()) === 'rgb(255, 0, 0)'))
  const initialRequests = stylesheetRequests.length
  await reload.click({ button: 'right' })
  await reloadMenu.getByRole('menuitem', { name: 'Reload ignoring cache' }).waitFor()
  await shot('browser-3-reload.png')
  await win.keyboard.press('Escape')
  check('Escape closes the reload menu and returns focus', !(await reloadMenu.isVisible()) && (await reload.evaluate((el) => el === document.activeElement)))

  const bounds = await reload.boundingBox()
  await win.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await win.mouse.down()
  await reloadMenu.getByRole('menuitem', { name: 'Reload', exact: true }).waitFor()
  await win.mouse.up()
  check('a long press offers both reload actions without reloading', (await reloadMenu.isVisible()) && stylesheetRequests.length === initialRequests)
  stylesheetColor = 'blue'
  await reloadMenu.getByRole('menuitem', { name: 'Reload ignoring cache' }).click()
  check('a hard reload requests the same stylesheet without using the cache', await until(win, async () =>
    stylesheetRequests.length > initialRequests && /\bno-cache\b/.test(stylesheetRequests.at(-1) ?? '') && (await headingColor()) === 'rgb(0, 0, 255)'))
  check('hard reload leaves the other tab as it was', (await inPage(home, 'window.mark')) === 42)
  await inPage(cached, 'window.reloadMark = true')
  await reload.click()
  check('a short click still reloads the page', await until(win, async () => (await inPage(cached, 'typeof window.reloadMark')) === 'undefined'))

  // The actual guest viewport follows its preset. Other tabs keep their own widths.
  const paneWidth = await inPage(cached, 'window.innerWidth')
  const otherWidth = await inPage(home, 'window.innerWidth')
  const widthButton = cachedPane.getByRole('button', { name: 'Browser options', exact: true })
  const widthMenu = cachedPane.getByRole('menu', { name: 'Browser options' })
  await widthButton.click()
  check('the viewport starts at the width of the pane', (await widthMenu.getByRole('menuitemradio', { name: 'Fit to pane' }).getAttribute('aria-checked')) === 'true')
  await widthMenu.getByRole('menuitemradio', { name: /Mobile S/ }).click()
  const resetWidth = cachedPane.getByRole('button', { name: 'Reset page width (320 px)' })
  check('phone width changes window.innerWidth and the CSS breakpoint', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth === 320 && matchMedia("(max-width: 420px)").matches')) === true), String(await inPage(cached, 'window.innerWidth')))
  check('the address field shows its width and the other tab is unaffected', await resetWidth.isVisible() && (await inPage(home, 'window.innerWidth')) === otherWidth)
  await shot('browser-4-width.png')
  await resetWidth.click()
  check('resetting from the address field fits the pane again', await until(win, async () => !await resetWidth.isVisible() && (await inPage(cached, 'window.innerWidth')) === paneWidth))
  await widthButton.click()
  await widthMenu.getByRole('menuitemradio', { name: /Desktop/ }).click()
  check('a preset wider than the pane gets its full width', await until(win, async () => (await inPage(cached, 'window.innerWidth')) === 1920))
  await widthButton.click()
  await widthMenu.getByRole('menuitemradio', { name: 'Fit to pane' }).click()
  check('the menu also restores the original width', await until(win, async () => (await inPage(cached, 'window.innerWidth')) === paneWidth))

  // A page wider than the pane is shrunk to fit when asked, and the site remembers it.
  await inPage(cached, "document.body.appendChild(Object.assign(document.createElement('div'), { id: 'wide-probe', style: 'width:2000px;height:1px' })), true")
  const shrinkItem = () => widthMenu.getByRole('menuitemcheckbox', { name: 'Shrink wide pages to fit' })
  await widthButton.click()
  check('shrinking wide pages starts off', (await shrinkItem().getAttribute('aria-checked')) === 'false')
  await shrinkItem().click()
  check('a wide page is shrunk so that all of it shows in the pane', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth')) >= 1900), String(await inPage(cached, 'window.innerWidth')) + ' ' + await win.evaluate(() => document.querySelector('.web-frame:not(.hidden) webview')?.dataset.shrink))
  const copiedSize = () => app.evaluate(async ({ nativeImage }) => {
    const png = await globalThis.oyakataTestClipboardImage?.getType('image/png')
    return png && nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer())).getSize()
  })
  const copyItem = widthMenu.getByRole('menuitem', { name: 'Copy visible area as image' })
  await widthButton.click()
  check('opening the menu alone leaves the clipboard alone', !(await copiedSize()))
  await copyItem.click()
  check('a shrunk page copies at the displayed width', await until(win, async () => (await copiedSize())?.width === paneWidth))
  // Electron shares a page zoom among the pages of one host, so a same-site tab follows the shrink while it is on.
  await widthButton.click()
  check('the menu shows it on', (await shrinkItem().getAttribute('aria-checked')) === 'true')
  await shrinkItem().click()
  check('turning it off shows the page at its own size again', await until(win, async () => (await inPage(cached, 'window.innerWidth')) === paneWidth))
  check('another tab of the same site is back at its own size too', await until(win, async () => (await inPage(home, 'window.innerWidth')) === otherWidth), String(await inPage(home, 'window.innerWidth')) + ' ' + otherWidth)
  await inPage(cached, "document.getElementById('wide-probe')?.remove(), true")

  // Ctrl with = - 0 zooms the page that has the focus, and only that tab, even beside a tab of the same site.
  const keyInPage = (url, keyCode) => app.evaluate(({ webContents }, [url, keyCode, held]) => {
    const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    page?.sendInputEvent({ type: 'keyDown', keyCode, modifiers: [held] })
    page?.sendInputEvent({ type: 'keyUp', keyCode, modifiers: [held] })
  }, [url, keyCode, mainKey])
  const appRatio = await win.evaluate(() => window.devicePixelRatio)
  const zoomChip = (percent) => cachedPane.getByRole('button', { name: `Reset zoom (${percent}%)` })
  check('a page starts at 100% with no zoom shown', !await zoomChip(110).isVisible() && !await cachedPane.getByRole('button', { name: /^Reset zoom/ }).isVisible())
  await keyInPage(cached, '=')
  check('Ctrl+= makes the page one step bigger and shows the zoom', await until(win, async () =>
    await zoomChip(110).isVisible() && Math.abs((await inPage(cached, 'window.innerWidth')) - paneWidth / 1.1) < 3), String(await inPage(cached, 'window.innerWidth')))
  const homeChip = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Home page' }) }).getByRole('button', { name: 'Reset zoom (110%)' })
  check('the app keeps its zoom, and the same site shown beside it shows the zoom it has', (await win.evaluate(() => window.devicePixelRatio)) === appRatio && await until(win, async () => await homeChip.isVisible() && Math.abs((await inPage(home, 'window.innerWidth')) - otherWidth / 1.1) < 3))
  await inPage(home, 'location.reload(), true')
  check('a same-site page that loads beside a zoomed one keeps both zoom and chip in step', await until(win, async () =>
    await homeChip.isVisible() && await zoomChip(110).isVisible() && Math.abs((await inPage(home, 'window.innerWidth')) - otherWidth / 1.1) < 3 && Math.abs((await inPage(cached, 'window.innerWidth')) - paneWidth / 1.1) < 3))
  await keyInPage(cached, '=')
  check('a second step shows 125%', await until(win, async () => await zoomChip(125).isVisible() && Math.abs((await inPage(cached, 'window.innerWidth')) - paneWidth / 1.25) < 3))
  await keyInPage(cached, '-')
  check('Ctrl+- steps back down', await until(win, async () => await zoomChip(110).isVisible()))
  // The shrink to the pane's width and the page's own zoom work together.
  await inPage(cached, "document.body.appendChild(Object.assign(document.createElement('div'), { id: 'wide-probe', style: 'width:2000px;height:1px' })), true")
  await widthButton.click()
  await shrinkItem().click()
  check('a shrunk wide page is still zoomed by its own step', await until(win, async () => {
    const width = await inPage(cached, 'window.innerWidth')
    return width >= 1700 && width <= 1900
  }), String(await inPage(cached, 'window.innerWidth')))
  // The page of the same site shown beside it has the engine's one zoom too: both at the smaller shrink, not
  // each undoing the other's.
  const zoomFactors = () => app.evaluate(({ webContents }, urls) => urls.map((url) => webContents.getAllWebContents()
    .find((w) => w.getType() === 'webview' && w.getURL() === url)?.getZoomFactor()), [cached, home])
  check('the page of the same site beside it is at the same zoom, the smaller shrink', await until(win, async () => {
    const [a, b] = await zoomFactors()
    return a !== undefined && Math.abs(a - b) < 0.001 && a < 1
  }), JSON.stringify(await zoomFactors()))
  // The page beside it, loaded again, works out its own shrink last (it needs none): the wide page stays shrunk.
  await inPage(home, 'location.reload(), true')
  await until(win, async () => (await inPage(home, 'document.readyState')) === 'complete')
  await win.waitForTimeout(500)
  check('when the page beside it is loaded again, the wide page stays shrunk', await until(win, async () => {
    const width = await inPage(cached, 'window.innerWidth')
    return width >= 1700 && width <= 1900
  }) && (await inPage(cached, 'window.innerWidth')) >= 1700, String(await inPage(cached, 'window.innerWidth')))
  // Gone to a page of no site, the shrunk page holds it down no more: the page beside it is back at its own zoom.
  const cachedAt = await win.locator('.pane').evaluateAll((panes) => panes.findIndex((pane) => pane.querySelector('.tab.web-tab.on')?.textContent.includes('Cached page')))
  const leftPane = win.locator('.pane').nth(cachedAt)
  await inPage(cached, "location.href = 'about:blank', true")
  check('with the shrunk page gone elsewhere, the page beside it is back at its own zoom', await until(win, async () =>
    Math.abs((await inPage(home, 'window.innerWidth')) - otherWidth / 1.1) < 3), String(await inPage(home, 'window.innerWidth')))
  // Back, and wide again (the shrink is asked for again: the site keeps it on), it is shrunk again.
  const leftAddress = leftPane.getByRole('combobox', { name: 'Address' })
  await leftAddress.fill(cached)
  await submitAddress(leftAddress)
  await until(win, async () => (await inPage(cached, 'document.readyState')) === 'complete')
  await inPage(cached, "document.body.appendChild(Object.assign(document.createElement('div'), { id: 'wide-probe', style: 'width:2000px;height:1px' })), true")
  await widthButton.click()
  await shrinkItem().click()
  await widthButton.click()
  await shrinkItem().click()
  check('back, it is shrunk again, at its own step', await until(win, async () => {
    const width = await inPage(cached, 'window.innerWidth')
    return width >= 1700 && width <= 1900
  }), String(await inPage(cached, 'window.innerWidth')))
  // A step in the page beside it (which needs no shrink) zooms both, and the wide page stays shrunk, at the new step.
  await keyInPage(home, '=')
  check('a zoom step in the page beside it leaves the wide page shrunk', await until(win, async () => {
    const width = await inPage(cached, 'window.innerWidth')
    return width >= 1450 && width <= 1750
  }), String(await inPage(cached, 'window.innerWidth')))
  await keyInPage(home, '-')
  await until(win, async () => {
    const width = await inPage(cached, 'window.innerWidth')
    return width >= 1700 && width <= 1900
  })
  await widthButton.click()
  await shrinkItem().click()
  await inPage(cached, "document.getElementById('wide-probe')?.remove(), true")
  check('turning the shrink off keeps the page zoom', await until(win, async () => Math.abs((await inPage(cached, 'window.innerWidth')) - paneWidth / 1.1) < 3))
  check('and the page of the same site beside it keeps its own zoom too', await until(win, async () => Math.abs((await inPage(home, 'window.innerWidth')) - otherWidth / 1.1) < 3), String(await inPage(home, 'window.innerWidth')))
  await zoomChip(110).click()
  check('clicking the zoom in the address field returns to 100% and hides it', await until(win, async () =>
    !await cachedPane.getByRole('button', { name: /^Reset zoom/ }).isVisible() && (await inPage(cached, 'window.innerWidth')) === paneWidth))
  await keyInPage(cached, '=')
  await until(win, async () => await zoomChip(110).isVisible())
  await keyInPage(cached, '0')
  check('Ctrl+0 returns to 100%', await until(win, async () => !await cachedPane.getByRole('button', { name: /^Reset zoom/ }).isVisible() && (await inPage(cached, 'window.innerWidth')) === paneWidth))
  // The default zoom in Settings is where pages start; a page's own zoom still holds over it.
  const chooseDefaultZoom = async (value) => {
    await win.keyboard.press(command('Control+,'))
    const dialog = win.getByRole('dialog', { name: 'Settings', exact: true })
    await dialog.getByRole('searchbox', { name: 'Search settings' }).fill('default zoom')
    await dialog.getByRole('button', { name: /Default zoom.*Browser/ }).click()
    await dialog.getByRole('combobox', { name: 'Default zoom' }).selectOption(value)
    await dialog.getByRole('button', { name: 'Close settings' }).click()
  }
  const noChip = async () => !await cachedPane.getByRole('button', { name: /^Reset zoom/ }).isVisible()
  const atZoom = async (zoom) => Math.abs((await inPage(cached, 'window.innerWidth')) - paneWidth / zoom) < 3
  await chooseDefaultZoom('1.25')
  check('pages take the default zoom, with no zoom shown', await until(win, async () => await atZoom(1.25) && await noChip()), String(await inPage(cached, 'window.innerWidth')))
  await keyInPage(cached, '=')
  check('a step from the default is the page’s own zoom', await until(win, async () => await zoomChip(150).isVisible() && await atZoom(1.5)))
  await keyInPage(cached, '0')
  check('Ctrl+0 returns to the default zoom', await until(win, async () => await atZoom(1.25) && await noChip()))
  await chooseDefaultZoom('1')
  check('back at a 100% default the page is at its own size', await until(win, async () => await atZoom(1) && await noChip()))
  // The engine keeps the zoom by host name, so pages of one host on different ports share it, and the address fields say so.
  const otherServer = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(page('Other port page', '<p>other</p>')) })
  await new Promise((done) => otherServer.listen(0, '127.0.0.1', done))
  const otherPort = otherServer.address().port
  const otherPortUrl = `http://127.0.0.1:${otherPort}/`
  await inPage(home, `location.href = ${JSON.stringify(otherPortUrl)}, true`)
  check('a page of the same host on another port loads beside it', await until(win, async () => (await inPage(otherPortUrl, 'document.title')) === 'Other port page'))
  await keyInPage(cached, '=')
  check('the same host on another port follows the zoom, as the engine shares it', await until(win, async () =>
    await zoomChip(110).isVisible() && await win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Other port page' }) }).getByRole('button', { name: 'Reset zoom (110%)' }).isVisible() && Math.abs((await inPage(otherPortUrl, 'window.innerWidth')) - otherWidth / 1.1) < 3))
  await keyInPage(cached, '0')
  await inPage(otherPortUrl, `location.href = ${JSON.stringify(home)}, true`)
  await until(win, async () => (await inPage(home, 'document.title')) === 'Home page')
  otherServer.close()

  // A custom size changes both live dimensions, without reloading the tab.
  const paneHeight = await inPage(cached, 'window.innerHeight')
  const otherHeight = await inPage(home, 'window.innerHeight')
  const sizeDialog = win.getByRole('dialog', { name: 'Custom page size' })
  const openSizeDialog = async () => {
    await widthButton.click()
    await widthMenu.getByRole('menuitem', { name: 'Custom page size…' }).click()
    await sizeDialog.waitFor()
  }
  const widthField = sizeDialog.getByRole('spinbutton', { name: 'Width (px)' })
  const heightField = sizeDialog.getByRole('spinbutton', { name: 'Height (px)' })
  const applySize = sizeDialog.getByRole('button', { name: 'Apply', exact: true })
  await inPage(cached, 'window.viewportMark = true')
  await openSizeDialog()
  await widthField.fill('360')
  await heightField.fill('0')
  check('an out-of-range size cannot be applied', await applySize.isDisabled())
  await heightField.fill('240')
  await shot('browser-4-custom-size.png')
  await applySize.click()
  const resetSize = cachedPane.getByRole('button', { name: 'Reset page size (360 × 240 px)' })
  check('custom width and height change the viewport and its media queries', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth === 360 && window.innerHeight === 240 && matchMedia("(max-width: 375px) and (max-height: 250px)").matches')) === true))
  check('the custom size is shown for its own tab and does not reload it', await resetSize.isVisible() &&
    (await inPage(cached, 'window.viewportMark')) === true &&
    (await inPage(home, 'window.innerWidth')) === otherWidth && (await inPage(home, 'window.innerHeight')) === otherHeight)
  // The hidden app normally leaves the clipboard alone. Exercise the real write only on a disposable runner.
  const hosted = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
  if (hosted) await app.evaluate(() => { process.env.OYAKATA_E2E_COPY_IMAGE = '1' })
  // The last column of this tall page should be green too, without a scrollbar or the pane behind it.
  await inPage(cached, "document.documentElement.style.cssText = 'background:#008000;min-height:1800px'; true")
  await widthButton.click()
  await copyItem.click()
  check('copying takes the page at its chosen size without the toolbar', await until(win, async () => {
    const size = await copiedSize()
    return size?.width === 360 && size.height === 240 && await cachedPane.getByRole('status').filter({ hasText: 'Copied' }).isVisible()
  }))
  if (hosted) {
    const size = await app.evaluate(async ({ clipboard, nativeImage }) => {
      delete process.env.OYAKATA_E2E_COPY_IMAGE
      const item = (await clipboard.read()).find((entry) => entry.types.includes('image/png'))
      if (!item) return null
      const png = await item.getType('image/png')
      return nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer())).getSize()
    })
    check('the system clipboard returns the copied page at 360 by 240', size?.width === 360 && size.height === 240, JSON.stringify(size))
  }
  check('only the page reaches both edges of the picture', await app.evaluate(async ({ nativeImage }) => {
    const png = await globalThis.oyakataTestClipboardImage.getType('image/png')
    const pixels = nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer())).toBitmap()
    return [0, 359, 360 * 239, 360 * 240 - 1].every((i) => pixels.readUInt32LE(i * 4) === 0xff008000)
  }))
  check('the page has its own scrollbar style again', await inPage(cached, 'getComputedStyle(document.documentElement).scrollbarWidth === "auto"'))
  await inPage(cached, "document.documentElement.style.cssText = ''; true")
  // Make just the next capture fail. A failed copy leaves the previous image intact.
  await app.evaluate(({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
    const capture = guest.capturePage
    guest.capturePage = async () => {
      guest.capturePage = capture
      throw new Error('Capture unavailable')
    }
    globalThis.oyakataTestClipboardImage = undefined
  }, cached)
  await widthButton.click()
  await copyItem.click()
  await cachedPane.getByRole('status').filter({ hasText: 'Could not copy the image.' }).waitFor({ timeout: 8000 })
  check('a failed capture does not write an image or report success', !(await copiedSize()) &&
    !(await cachedPane.getByRole('status').filter({ hasText: 'Copied' }).count()))
  await openSizeDialog()
  check('editing a custom size starts with the applied dimensions', (await widthField.inputValue()) === '360' && (await heightField.inputValue()) === '240')
  await heightField.fill('1200')
  await win.keyboard.press('Escape')
  check('canceling an edit leaves the previous height', await until(win, async () => !(await sizeDialog.isVisible()) &&
    (await inPage(cached, 'window.innerHeight')) === 240))
  await openSizeDialog()
  await widthField.fill('1600')
  await heightField.fill('1200')
  await applySize.click()
  check('a viewport larger than its pane still gets the chosen dimensions', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth === 1600 && window.innerHeight === 1200')) === true))
  await widthButton.click()
  await widthMenu.getByRole('menuitemradio', { name: /Mobile S/ }).click()
  check('a width preset clears the custom height', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth')) === 320 && (await inPage(cached, 'window.innerHeight')) === paneHeight))
  await cachedPane.getByRole('button', { name: 'Reset page width (320 px)' }).click()
  check('fitting to the pane restores both original dimensions', await until(win, async () =>
    (await inPage(cached, 'window.innerWidth')) === paneWidth && (await inPage(cached, 'window.innerHeight')) === paneHeight))

  // Keep native save and file handling inside the test process and its temporary folder.
  const downloads = {
    'report.txt': join(userData, 'downloads', 'report.txt'),
    'cancel.txt': join(userData, 'downloads', 'cancel.txt'),
    'sample.cmd': join(userData, 'downloads', 'sample.cmd'),
  }
  await app.evaluate(({ session, shell }, paths) => {
    session.fromPartition('persist:oyakata-browser').prependListener('will-download', (event, item) => {
      const path = paths[item.getFilename()]
      if (path) item.setSavePath(path)
      else event.preventDefault()
    })
    shell.openPath = () => { throw new Error('A hidden download tried to open a file through the OS') }
    shell.showItemInFolder = () => { throw new Error('A hidden download tried to show a folder through the OS') }
    shell.openExternal = () => { throw new Error('A hidden page tried to open a URL through the OS') }
  }, downloads)
  const homePane = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Home page' }) })
  const shelf = homePane.getByRole('list', { name: 'Downloads' })
  const report = shelf.getByRole('listitem').filter({ hasText: 'report.txt' })
  await inPage(home, 'document.getElementById("save-report").click()')
  const progress = report.getByRole('progressbar')
  await progress.waitFor({ timeout: 10_000 })
  check('a download shows partial progress and its save path under the initiating tab', await until(win, async () =>
    Number(await progress.getAttribute('value')) > 0 && Number(await progress.getAttribute('value')) < downloadPayload.length &&
    await report.getByText(downloads['report.txt'], { exact: true }).isVisible()))
  check('both received and total sizes carry to the next unit', await until(win, async () =>
    Number(await progress.getAttribute('value')) === downloadFirstChunk &&
    await report.getByText('1.0 MB of 1.0 MB', { exact: true }).isVisible()))
  check('the other tab has no download shelf', !(await cachedPane.getByRole('list', { name: 'Downloads' }).isVisible()))
  await shot('browser-6-download.png')
  pendingDownloads.get('report.txt')()
  await report.getByText('Completed', { exact: true }).waitFor()
  check('a completed download reaches the chosen file', readFileSync(downloads['report.txt']).equals(downloadPayload))
  const recordedOpen = () => app.evaluate(() => globalThis.oyakataTestOpened)
  const recordedFile = async (path, how) => {
    const opened = await recordedOpen()
    return opened?.path === path && opened.how === how
  }
  await report.getByRole('button', { name: 'Open', exact: true }).click()
  check('a hidden run records opening the actual downloaded file', await until(win, () => recordedFile(downloads['report.txt'], 'opened')))
  await report.getByRole('button', { name: 'Show in folder' }).click()
  check('a hidden run records showing the actual downloaded file in its folder', await until(win, () => recordedFile(downloads['report.txt'], 'shown in its folder')))
  await homePane.getByRole('button', { name: 'Open in your browser' }).click()
  check('opening the page externally is recorded without launching the browser', await until(win, async () => (await recordedOpen()) === home))
  const imageName = '3'.repeat(64) + '.png'
  mkdirSync(join(userData, 'chat-images'), { recursive: true })
  const imagePath = join(userData, 'chat-images', imageName)
  writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64'))
  const imageOpenError = await win.evaluate((address) => window.oyakata.openChatImage(address), `oyakata-image://chat/${imageName}`)
  check('opening a chat image in another app is recorded without invoking the OS',
    imageOpenError === '' && await recordedFile(imagePath, 'opened'))
  await inPage(home, 'document.getElementById("cancel-report").click()')
  const cancelled = shelf.getByRole('listitem').filter({ hasText: 'cancel.txt' })
  await cancelled.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('Cancel stops the in-progress download', await until(win, async () => await cancelled.getByText('Cancelled', { exact: true }).isVisible() && !pendingDownloads.has('cancel.txt')))
  await cancelled.getByRole('button', { name: 'Dismiss download' }).click()
  check('Dismiss hides the download row', await until(win, async () => (await cancelled.count()) === 0))

  // An inert fixture wearing a runnable suffix can only be shown in its folder.
  await inPage(home, 'document.getElementById("save-runnable").click()')
  const runnable = shelf.getByRole('listitem').filter({ hasText: 'sample.cmd' })
  await runnable.getByRole('progressbar').waitFor()
  pendingDownloads.get('sample.cmd')()
  await runnable.getByText('Completed', { exact: true }).waitFor()
  check('a runnable download has only the folder action', !(await runnable.getByRole('button', { name: 'Open', exact: true }).isVisible()) &&
    await runnable.getByRole('button', { name: 'Show in folder' }).isVisible())
  const homeGuest = await app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.id, home)
  check('the main process also refuses to open a runnable download', await win.evaluate(async (guestId) => {
    const row = (await window.oyakata.browserDownloads(guestId)).find((entry) => entry.name === 'sample.cmd')
    return row && !await window.oyakata.actOnBrowserDownload(guestId, row.id, 'open')
  }, homeGuest))
  await runnable.getByRole('button', { name: 'Show in folder' }).click()
  check('the runnable download is passed only to the folder action', await until(win, () => recordedFile(downloads['sample.cmd'], 'shown in its folder')))

  // An HTML file the agent made: from its link, in the app's browser.
  const fileMenu = await openFromTerminal('report.html')
  await fileMenu.locator('.menu-item', { hasText: 'Open in Oyakata' }).click()
  // By its title, which only the file loaded gives (its address names the file too).
  check('an HTML file the output names opens too, as a file', await until(win, async () => (await win.locator('.pane .tab.web-tab .tab-title').allInnerTexts()).includes('Report') && (await guests()).some((g) => g.url.startsWith('file:') && g.url.endsWith('/report.html'))), JSON.stringify([await guests(), saved().browserPages]))

  // A tab closed lets its page go.
  const before = (await guests()).length
  const reportTab = win.locator('.pane .tab.web-tab', { hasText: 'Report' })
  const reportPane = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'Report' }) })
  await reportPane.getByRole('button', { name: 'Browser options' }).click()
  check('local files offer no site data clearing', (await reportPane.getByRole('menuitem', { name: 'Clear site data…' }).count()) === 0)
  await win.keyboard.press('Escape')
  await reportTab.locator('.tab-x').click()
  check('closing its tab lets the page go', await until(win, async () => (await guests()).length === before - 1 && !(saved().browserPages ?? []).some((p) => p.url.endsWith('/report.html'))))

  // A new tab from the View menu: an address to type.
  await win.locator('.app-menu-button').click()
  await win.getByRole('menuitem', { name: 'View' }).click()
  await win.locator('.app-menu-sub').getByRole('menuitem', { name: /New browser tab/ }).click()
  check('View › New browser tab opens an empty page, its address to type', await until(win, async () => (await win.locator('.pane .tab.web-tab', { hasText: 'New tab' }).count()) === 1 && (await win.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Address'))
  await win.waitForTimeout(1500)
  check('and is still called a new tab once its empty page has loaded', (await win.locator('.pane .tab.web-tab .tab-title').allInnerTexts()).includes('New tab'), (await win.locator('.pane .tab.web-tab .tab-title').allInnerTexts()).join('|'))
  await shot('browser-2-tabs.png')

  // Loaded again (as when a window let go of comes back): the pages are opened again where they were.
  const blankPane = win.locator('.pane', { has: win.locator('.tab.web-tab.on', { hasText: 'New tab' }) })
  const blankPageId = await blankPane.locator('.web-slot').getAttribute('data-page')
  // Reproduce an Enter sent after other tabs load, while the addressed tab still has to attach.
  await win.addInitScript((pageId) => {
    let blankView
    const holdReady = (event) => {
      if (event.target.closest?.('.web-frame')?.dataset.page !== pageId) return
      event.stopImmediatePropagation()
      blankView = event.target
      document.documentElement.dataset.blankGuestReadyHeld = pageId
    }
    window.addEventListener('dom-ready', holdReady, true)
    window.addEventListener('release-blank-guest-ready', () => {
      window.removeEventListener('dom-ready', holdReady, true)
      blankView.dispatchEvent(new Event('dom-ready'))
    }, { once: true })
  }, blankPageId)
  await win.reload()
  await win.waitForSelector('.pane')
  check('after the page is loaded again, the pages are there again, where they were', await until(win, async () => (await guests()).some((g) => g.url === home) && (await win.locator('.pane .tab.web-tab', { hasText: 'Home page' }).count()) === 1, 20000))

  const localPage = `${home}recent-test`
  const newAddress = blankPane.getByRole('combobox', { name: 'Address' })
  const entered = `${localPage}?key=sample#section`
  await win.waitForFunction((id) => document.documentElement.dataset.blankGuestReadyHeld === id, blankPageId)
  await newAddress.fill(entered)
  await submitAddress(newAddress)
  await submitAddress(newAddress)
  check('an address confirmed before its tab is ready stays in the field and has yet to load',
    (await newAddress.inputValue()) === entered && recentPageRequests === 0)
  await win.evaluate(() => window.dispatchEvent(new Event('release-blank-guest-ready')))
  check('only clean local URLs opened through the address field appear in saved history', await until(win, () => {
    const history = saved().workbenches.find((w) => w.id === 'wb_main').recentLocalPages
    return history?.join('\n') === [localPage, cached, `${home}second`].join('\n')
  }))
  check('the address loads once when the tab is ready, with its full URL saved in that tab',
    recentPageRequests === 1 && saved().browserPages.find((p) => p.id === blankPageId)?.url === entered)
  await app.close()
  app = await launch()
  const restored = await app.firstWindow()
  check('download rows last for the running app', !(await restored.getByRole('list', { name: 'Downloads' }).isVisible()))
  const restoredAddress = restored.locator('.pane', { has: restored.locator('.tab.web-tab.on', { hasText: 'Recent page' }) }).getByRole('combobox', { name: 'Address' })
  await restoredAddress.fill('RCNT-TST')
  const list = restored.getByRole('listbox', { name: 'Recent local pages' })
  const option = list.getByRole('option', { name: localPage, exact: true })
  await option.waitFor()
  check('a restart restores a clean, case-insensitive fuzzy match', (await list.getByRole('option').count()) === 1)
  await shot('browser-5-history.png')
  await restored.keyboard.press('ArrowDown')
  check('the address field can highlight a history result from the keyboard', (await option.getAttribute('aria-selected')) === 'true')
  await submitAddress(restoredAddress)
  check('Enter opens the chosen address without its former query or fragment', await until(restored, async () => (await restoredAddress.inputValue()) === localPage))
  await restored.getByRole('button', { name: 'Other', exact: true }).click()
  await restored.getByRole('combobox', { name: 'Address' }).fill('RECENT-TEST')
  check('another workbench sees no history from the first', !(await list.isVisible()))

  // Check clearing against two isolated local sites and a separate browser partition.
  await restored.locator('button.workbench', { hasText: 'Main' }).click()
  // The new tab opened above went to the pane in use, over the cached page: shown again, as the home page.
  await restored.locator('.tab.web-tab', { hasText: 'Cached page' }).click()
  await restored.locator('.tab.web-tab', { hasText: 'Home page' }).click()
  const activeHomePane = restored.locator('.pane', { has: restored.locator('.tab.web-tab.on', { hasText: 'Home page' }) })
  const activeCachedPane = restored.locator('.pane', { has: restored.locator('.tab.web-tab.on', { hasText: 'Cached page' }) })
  const otherAddress = activeCachedPane.getByRole('combobox', { name: 'Address' })
  const otherSite = `http://localhost:${port}/second`
  await otherAddress.fill(otherSite)
  await submitAddress(otherAddress)
  if (!(await until(restored, async () => (await guests()).some((g) => g.url === otherSite)))) {
    throw new Error('Could not load the second local origin for the site data check')
  }
  const homeReady = await inPage(home, `(async () => {
    localStorage.setItem('fixture', 'here')
    document.cookie = 'fixture=here; path=/'
    document.cookie = 'otherPath=here; path=/private'
    await caches.open('fixture')
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('fixture')
      request.onsuccess = () => { request.result.close(); resolve() }
      request.onerror = reject
    })
    return localStorage.getItem('fixture') === 'here' && document.cookie.includes('fixture=here')
  })()`)
  const otherReady = await inPage(otherSite, `(() => {
    localStorage.setItem('fixture', 'there')
    document.cookie = 'fixture=there; path=/'
    return localStorage.getItem('fixture') === 'there' && document.cookie.includes('fixture=there')
  })()`)
  if (!homeReady || !otherReady) throw new Error('Could not prepare site data on both local origins')
  check('both local origins are open with site data', true)
  await app.evaluate(({ session }, url) => session.defaultSession.cookies.set({ url, name: 'fixture', value: 'separate-partition' }), home)
  const siteDialog = restored.getByRole('dialog', { name: 'Clear site data' })
  const openSiteDialog = async () => {
    await activeHomePane.getByRole('button', { name: 'Browser options' }).click()
    await activeHomePane.getByRole('menuitem', { name: 'Clear site data…' }).click()
    await siteDialog.waitFor().catch(async (error) => {
      // Seen once on macOS and not again: say what was on the screen, to tell a lost click from a closed window.
      console.log('The window did not open: ' + await restored.evaluate(() => JSON.stringify({
        dialogs: [...document.querySelectorAll('dialog')].map((d) => ({ name: d.className, open: d.open, shown: d.checkVisibility() })),
        menus: [...document.querySelectorAll('[role=menu]')].map((m) => m.textContent.slice(0, 200)),
        focus: `${document.activeElement?.tagName}.${document.activeElement?.className}`,
        focused: document.hasFocus(),
      })))
      await shot('browser-site-data-did-not-open.png')
      throw error
    })
  }
  const cookies = siteDialog.getByRole('checkbox', { name: 'Also clear cookies' })
  const clear = siteDialog.getByRole('button', { name: 'Clear site data', exact: true })
  await openSiteDialog()
  check('confirmation shows the address origin and starts with cookies unchecked', await siteDialog.getByText(new URL(home).origin, { exact: true }).isVisible() && !(await cookies.isChecked()))
  await siteDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('cancelling preserves site data', (await inPage(home, "localStorage.getItem('fixture')")) === 'here')
  await openSiteDialog()
  await clear.click()
  await siteDialog.getByText('Site data cleared.', { exact: true }).waitFor()
  check('default clearing removes local storage, IndexedDB and Cache Storage', (await inPage(home, `(async () =>
    localStorage.getItem('fixture') === null && !(await caches.keys()).includes('fixture') &&
    !(await indexedDB.databases()).some((db) => db.name === 'fixture'))()`)) === true)
  check('default clearing preserves same-site cookies and the storage of another origin', (await inPage(home, 'document.cookie'))?.includes('fixture=here') &&
    (await inPage(otherSite, "localStorage.getItem('fixture')")) === 'there')
  await siteDialog.getByRole('button', { name: 'Close', exact: true }).click()
  await openSiteDialog()
  await cookies.check()
  check('choosing cookies warns about being signed out', await siteDialog.getByText(/may sign you out/).isVisible())
  await shot('browser-7-site-data.png')
  await clear.click()
  await siteDialog.getByText('Site data cleared.', { exact: true }).waitFor()
  const cookieValues = await app.evaluate(({ session }, url) => Promise.all([
    session.fromPartition('persist:oyakata-browser').cookies.get({ url: url + 'private' }),
    session.defaultSession.cookies.get({ url }),
  ]), home)
  check('optional clearing removes cookies at all paths of that host', !cookieValues[0].some((c) => c.name === 'fixture' || c.name === 'otherPath'))
  check('another site and another partition keep their cookies', (await inPage(otherSite, 'document.cookie'))?.includes('fixture=there') &&
    cookieValues[1].some((c) => c.name === 'fixture' && c.value === 'separate-partition'))
  await siteDialog.getByRole('button', { name: 'Close', exact: true }).click()

  await openSiteDialog()
  await app.evaluate(async ({ webContents }, [from, to]) => {
    await webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === from).loadURL(to)
  }, [home, otherSite])
  await clear.click()
  check('a changed origin requires a new confirmation and is left intact', await until(restored, async () =>
    await siteDialog.getByText(/has moved to a different site/).isVisible() &&
    (await inPage(otherSite, "localStorage.getItem('fixture')")) === 'there'))
  await siteDialog.getByRole('button', { name: 'Close', exact: true }).click()
  // Old settings keep their original browser behavior.
  const settings = restored.getByRole('dialog', { name: 'Settings', exact: true })
  const openBrowserSettings = async () => {
    await restored.keyboard.press(command('Control+,'))
    await settings.getByRole('searchbox', { name: 'Search settings' }).fill('browser user agent')
    await settings.getByRole('button', { name: /Browser user agent.*Browser/ }).click()
  }
  await openBrowserSettings()
  const linkBrowser = settings.getByRole('combobox', { name: 'Open web links in' })
  const userAgent = settings.getByRole('combobox', { name: 'Browser user agent' })
  check('existing preferences keep system links and the native user agent', (await linkBrowser.inputValue()) === 'system' &&
    (await userAgent.inputValue()) === 'native' && /Electron\//.test(await inPage(otherSite, 'navigator.userAgent')))
  await linkBrowser.selectOption('built-in')
  await userAgent.selectOption('chromium')
  const browserSection = settings.getByRole('region', { name: 'Built-in browser', exact: true })
  await browserSection.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  const settingsBounds = await browserSection.boundingBox()
  if (settingsBounds) {
    await shot('browser-settings.png', {
      x: Math.floor(settingsBounds.x), y: Math.floor(settingsBounds.y),
      width: Math.ceil(settingsBounds.width), height: Math.ceil(settingsBounds.height),
    })
  }

  // Only the selected types and dates should be removed, even across browser profiles.
  const openData = settings.getByRole('button', { name: 'Clear browsing data…' })
  const dataDialog = restored.getByRole('dialog', { name: 'Clear browsing data', exact: true })
  const confirmData = dataDialog.getByRole('button', { name: 'Clear browsing data', exact: true })
  const choose = (name) => dataDialog.getByRole('checkbox', { name, exact: true })
  const finishClear = async () => {
    await confirmData.click()
    await dataDialog.getByRole('status').getByText('Browsing data cleared.').waitFor()
    await dataDialog.getByRole('button', { name: 'Close', exact: true }).click()
  }
  await app.evaluate(async ({ session }, url) => {
    for (const partition of ['persist:oyakata-browser', 'persist:oyakata-browser-extra']) {
      await session.fromPartition(partition).cookies.set({ url, name: 'fixture', value: 'here-again' })
    }
  }, home)
  await openData.click()
  check('clearing needs an explicit selection', await confirmData.isDisabled())
  await choose('Cookies').check()
  await shot('browser-clear-data.png')
  await dataDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  check('cancelling the profile confirmation keeps the cookies', (await inPage(otherSite, 'document.cookie'))?.includes('fixture=there'))
  await openData.click()
  await choose('Cookies').check()
  await dataDialog.getByRole('combobox', { name: 'Time range' }).selectOption('hour')
  check('a shorter range drops all-time selections and disables storage types', await confirmData.isDisabled() &&
    !(await choose('Cookies').isChecked()) && await choose('Cookies').isDisabled() &&
    await choose('Cached images and files').isDisabled() && await choose('Site data').isDisabled())
  check('the main process refuses a time-limited cookie request', await restored.evaluate(() =>
    window.oyakata.clearBrowserStorage('hour', ['cookies'])) === 'failed')
  await choose('Browsing history').check()
  await finishClear()
  check('the last hour removes dated suggestions but keeps undated pages and cookies', await until(restored, () => {
    const workbenches = saved().workbenches
    return !workbenches.find((w) => w.id === 'wb_main').recentLocalPages &&
      workbenches.find((w) => w.id === 'wb_other').recentLocalPages?.[0] === home + 'undated'
  }) && (await inPage(otherSite, 'document.cookie'))?.includes('fixture=there'))

  const fetchStyle = () => app.evaluate(async ({ session }, url) =>
    (await session.fromPartition('persist:oyakata-browser-extra').fetch(url)).text(), home + 'cache.css')
  await fetchStyle()
  const beforeClear = stylesheetRequests.length
  await fetchStyle()
  check('the extra profile reuses its cached response', stylesheetRequests.length === beforeClear)
  await openData.click()
  await choose('Cached images and files').check()
  await finishClear()
  await fetchStyle()
  check('clearing the HTTP cache refetches the resource and keeps cookies', stylesheetRequests.length > beforeClear &&
    (await inPage(otherSite, 'document.cookie'))?.includes('fixture=there'))
  await openData.click()
  await choose('Cookies').check()
  await finishClear()
  check('profile-wide clearing removes only the built-in browser cookies', await app.evaluate(async ({ session }, url) =>
    (await session.fromPartition('persist:oyakata-browser').cookies.get({})).length === 0 &&
    (await session.fromPartition('persist:oyakata-browser-extra').cookies.get({})).length === 0 &&
    (await session.defaultSession.cookies.get({ url })).some((cookie) => cookie.value === 'separate-partition'), home) &&
    (await inPage(otherSite, "localStorage.getItem('fixture')")) === 'there')
  await inPage(otherSite, "document.cookie = 'keep=yes; path=/'")
  await openData.click()
  await choose('Site data').check()
  await choose('Browsing history').check()
  await finishClear()
  check('all time clears undated history and selected storage while keeping cookies', await until(restored, async () =>
    saved().workbenches.every((w) => !w.recentLocalPages) &&
    await inPage(otherSite, "localStorage.getItem('fixture') === null && document.cookie.includes('keep=yes')")))
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await restored.locator('.tab', { hasText: 'Site work' }).click()
  await restored.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('Docs at'))
  const point = await pointAt('127.0.0.1', restored)
  if (!point) throw new Error('Could not find the terminal browser link')
  const primary = COMMAND
  const tabsBefore = await restored.locator('.tab.web-tab').count()
  await restored.mouse.move(point.x, point.y)
  await restored.keyboard.down(primary)
  await restored.keyboard.down('Shift')
  await restored.mouse.click(point.x, point.y)
  await restored.keyboard.up('Shift')
  await restored.keyboard.up(primary)
  check('the terminal Shift modifier reverses the built-in browser preference', await until(restored, async () =>
    (await app.evaluate(() => globalThis.oyakataTestOpened)) === home))
  await restored.keyboard.down(primary)
  await restored.mouse.click(point.x, point.y)
  await restored.keyboard.up(primary)
  check('the default opens in a visible browser pane with the cleaned user agent', await until(restored, async () => {
    if (!(await restored.locator('.tab.web-tab.on', { hasText: 'Home page' }).isVisible())) return false
    const ua = await inPage(home, 'navigator.userAgent')
    return /Chrome\//.test(ua) && !/(?:Electron|Oyakata)\//i.test(ua) &&
      (await restored.locator('.tab.web-tab').count()) === tabsBefore + 1
  }))

  const searchResult = home + 'search-fixture'
  await app.evaluate(({ session }, localUrl) => {
    session.fromPartition('persist:oyakata-browser').webRequest.onBeforeRequest(
      { urls: ['https://www.google.com/search*'] },
      ({ url }, reply) => reply({ redirectURL: localUrl + '?' + new URL(url).searchParams.toString() }),
    )
  }, searchResult)
  const searchBox = restored.locator('.pane', { has: restored.locator('.tab.web-tab.on', { hasText: 'Home page' }) }).getByRole('combobox', { name: 'Address' })
  await searchBox.fill('? example.com & example two')
  await submitAddress(searchBox)
  check('the search prefix encodes a query as a search instead of opening its host', await until(restored, async () =>
    (await guests()).some(({ url }) => url.startsWith(searchResult + '?') && new URL(url).searchParams.get('q') === 'example.com & example two')))

  const recentTab = restored.locator('.pane .tab.web-tab', { hasText: 'Recent page' })
  await recentTab.click()
  const countBeforeShortcut = await restored.locator('.pane .tab.web-tab').count()
  const emptyTab = restored.locator('.pane.focused .tab.web-tab.on', { hasText: 'New tab' })
  await restored.locator('.pane.focused').getByRole('combobox', { name: 'Address' }).press(command('Control+t'))
  check('the browser shortcut opens a blank tab from the address field', await until(restored, async () =>
    (await restored.locator('.pane .tab.web-tab').count()) === countBeforeShortcut + 1 && (await emptyTab.count()) === 1))
  await recentTab.click()
  await app.evaluate(({ webContents }, address) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === address)
    const modifier = process.platform === 'darwin' ? 'meta' : 'control'
    guest?.sendInputEvent({ type: 'keyDown', keyCode: 'T', modifiers: [modifier] })
    guest?.sendInputEvent({ type: 'keyUp', keyCode: 'T', modifiers: [modifier] })
  }, localPage)
  check('the browser shortcut opens a blank tab from the page', await until(restored, async () =>
    (await restored.locator('.pane .tab.web-tab').count()) === countBeforeShortcut + 2 &&
    (await emptyTab.count()) === 1 &&
    (await restored.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Address'))
  // Ctrl+W closes a page's tab, from its address field and from the page itself.
  await restored.locator('.pane.focused').getByRole('combobox', { name: 'Address' }).press(command('Control+w'))
  check('Ctrl+W in the address field closes the tab', await until(restored, async () =>
    (await restored.locator('.pane .tab.web-tab').count()) === countBeforeShortcut + 1))
  await recentTab.click()
  await app.evaluate(({ webContents }, address) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === address)
    const modifier = process.platform === 'darwin' ? 'meta' : 'control'
    guest?.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: [modifier] })
    guest?.sendInputEvent({ type: 'keyUp', keyCode: 'W', modifiers: [modifier] })
  }, localPage)
  check('Ctrl+W in the page closes its tab', await until(restored, async () =>
    (await restored.locator('.pane .tab.web-tab').count()) === countBeforeShortcut && (await recentTab.count()) === 0))
  // A server that is not there: a port taken and let go again.
  const late = createServer((req, res) => res.end(page('Late page', '')))
  await new Promise((r) => late.listen(0, '127.0.0.1', r))
  const lateAddress = `http://127.0.0.1:${late.address().port}/`
  await new Promise((r) => late.close(r))
  const field = restored.locator('.pane.focused').getByRole('combobox', { name: 'Address' })
  await field.fill(lateAddress)
  await submitAddress(field)
  const message = restored.locator('.web-frame:not(.hidden) .web-failed')
  check('a page that cannot be loaded says so', await until(restored, async () =>
    (await message.count()) === 1 && (await message.textContent()).includes('ERR_CONNECTION_REFUSED')))
  await new Promise((r) => late.listen(Number(new URL(lateAddress).port), '127.0.0.1', r))
  await message.getByRole('button', { name: 'Try again' }).click()
  check('trying again loads it once it is there', await until(restored, async () =>
    (await message.count()) === 0 && (await inPage(lateAddress, 'document.title')) === 'Late page'))
  // A page whose own process ends (a crash, out of memory) would otherwise stay a blank area.
  await app.evaluate(({ webContents }, address) => {
    webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === address)?.forcefullyCrashRenderer()
  }, lateAddress)
  check('a page whose process ended says so', await until(restored, async () =>
    (await message.count()) === 1 && (await message.textContent()).includes('This page stopped working.')))
  await message.getByRole('button', { name: 'Reload' }).click()
  check('reloading brings the page back', await until(restored, async () =>
    (await message.count()) === 0 && (await inPage(lateAddress, 'document.title')) === 'Late page'))
  late.close()
  late.closeAllConnections()
} finally {
  await app.close().catch(() => {})
  server.close()
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

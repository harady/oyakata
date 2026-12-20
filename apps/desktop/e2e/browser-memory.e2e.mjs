// Drive the renderer clock only. Guest destruction and memory readings come from Electron.
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(fileURLToPath(new URL('../', import.meta.url)))
const userData = tempFolder()
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end(`<!doctype html><title>Page ${req.url.slice(1)}</title><body style="height:5000px">Text</body>`)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/`
const ids = ['one', 'two', 'three', 'current']
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, sessions: [], activeWorkbenchId: 'wb_main',
  workbenches: [{ id: 'wb_main', name: 'Main', layout: {
    kind: 'pane', id: 'p_1', sessionId: 'web:one', tabs: ids.map(id => 'web:' + id),
  } }],
  browserPages: ids.map(id => ({ id, url: base + id })),
}))

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir], timeout: 20000,
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const win = await app.firstWindow({ timeout: 30000 })
  win.setDefaultTimeout(8000)
  win.on('console', message => { if (message.text().startsWith('Advancing timers')) console.log(message.text()) })
  const tab = id => win.locator('.tab.web-tab', { hasText: 'Page ' + id })
  const guests = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
    .filter(w => w.getType() === 'webview').map(w => w.getURL()).sort())
  const memory = () => app.evaluate(({ app }) => Math.round(app.getAppMetrics()
    .reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024))
  const inPage = (id, code) => app.evaluate(({ webContents }, [url, code]) =>
    webContents.getAllWebContents().find(w => w.getURL() === url)?.executeJavaScript(code), [base + id, code])
  const until = async (name, fn) => {
    for (let i = 0; i < 80; i++) {
      if (await fn()) return console.log('PASS ' + name)
      await wait(150)
    }
    const state = await app.evaluate(async ({ webContents }) => Promise.all(webContents.getAllWebContents()
      .filter(w => w.getType() === 'webview').map(async w => ({
        url: w.getURL(), owner: w.hostWebContents?.id, frames: w.mainFrame.frames.length,
        loading: w.isLoading(), sound: w.isCurrentlyAudible(), captured: w.isBeingCaptured(),
        tools: w.isDevToolsOpened(), debug: w.debugger.isAttached(), history: w.navigationHistory.length(),
        document: await w.executeJavaScriptInIsolatedWorld(1001, [{ code: '[window.edited, document.readyState, document.designMode, window.scrollY]' }]),
      }))))
    const positions = await win.evaluate(() => Promise.all([...document.querySelectorAll('.web-frame webview')]
      .map(async view => [view.parentElement.className, view.getURL(), await window.oyakata.idleBrowserPosition(view.getWebContentsId(), view.getURL())])))
    assert.fail(name + ' ' + JSON.stringify({ state, positions }))
  }
  for (const id of ids) await tab(id).waitFor({ timeout: 15000 })
  console.log('PASS all four pages loaded')
  // Advance only long delays in the app, leaving the guest pages and short UI timers alone.
  const hour = 3_600_000
  await win.evaluate(() => {
    const schedule = window.setTimeout
    const cancel = window.clearTimeout
    const timers = new Map()
    let now = 0
    let next = -1
    window.setTimeout = (fn, delay, ...args) => {
      if (!(delay >= 60 * 60_000)) return schedule(fn, delay, ...args)
      const id = next--
      timers.set(id, { at: now + delay, fn: () => fn(...args) })
      return id
    }
    window.clearTimeout = id => { if (!timers.delete(id)) cancel(id) }
    window.advanceIdleTime = elapsed => {
      now += elapsed
      console.log('Advancing timers', now, JSON.stringify([...timers.values()]))
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now && timers.delete(id)) timer.fn()
      }
    }
  })
  const advance = elapsed => win.evaluate(ms => window.advanceIdleTime(ms), elapsed)
  const settings = async value => {
    await win.getByRole('button', { name: 'Settings', exact: true }).click()
    const select = win.locator('#browser-memory')
    if (value === '0') assert.equal(await select.inputValue(), '4')
    await select.selectOption(value)
    await win.getByRole('button', { name: 'Close settings' }).click()
    await win.locator('.modal.settings').waitFor({ state: 'hidden' })
  }
  await settings('0')
  console.log('PASS four hours by default, switched Off')
  await app.evaluate(({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find(w => w.getURL() === url)
    for (const type of ['keyDown', 'keyUp']) guest.sendInputEvent({ type, keyCode: '=', modifiers: ['control'] })
  }, base + 'one')
  const zoom = win.getByRole('button', { name: 'Reset zoom (110%)' })
  await zoom.waitFor()
  await inPage('one', 'window.scrollTo(0, 720)')
  await until('the first tab has scrolled', async () => Math.abs(await inPage('one', 'scrollY') - 720) < 2)
  await tab('current').click()
  await advance(5 * hour)
  await wait(300)
  assert.equal((await guests()).length, 4, 'Off keeps every tab')
  await settings('4')
  console.log('PASS Off kept all three background tabs, switched back to four hours')
  await advance(4 * hour - 60000)
  await wait(500)
  assert.equal((await guests()).length, 4, 'no early release')
  const before = await memory()
  await advance(61000)
  await until('only the visible page is still loaded', async () => {
    const urls = await guests()
    return urls.length === 1 && urls[0] === base + 'current'
  })
  await wait(1000)
  console.log(`Memory Saver: three background pages, app working set ${before} MiB before, ${await memory()} MiB after`)
  for (const id of ids) assert.equal(await tab(id).count(), 1)
  await inPage('current', `document.body.innerHTML = '<textarea></textarea>'
    document.querySelector('textarea').value = 'draft'`)
  await tab('one').click()
  await zoom.waitFor()
  await until('the same address and scroll position return', async () => Math.abs(await inPage('one', 'scrollY') - 720) < 2)
  await advance(5 * hour)
  await wait(500)
  assert.equal(await inPage('current', 'document.querySelector("textarea").value'), 'draft')
  assert.equal((await guests()).length, 2)
  console.log('PASS the visible page and draft stay loaded, other tabs stay asleep')
} finally {
  await closeApp(app)
  server.close()
}

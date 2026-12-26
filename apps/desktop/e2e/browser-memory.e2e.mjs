// Drive the renderer clock only. Guest destruction and memory readings come from Electron.
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { COMMAND } from './commandKey.mjs'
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
  args: [appDir], timeout: 30000,
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' },
})
try {
  const win = await app.firstWindow({ timeout: 30000 })
  win.setDefaultTimeout(8000)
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
    assert.fail(name + ' ' + JSON.stringify(await guests()))
  }
  for (const id of ids) await tab(id).waitFor({ timeout: 30000 })
  await win.clock.install()
  const hour = 3_600_000
  const settings = async value => {
    await win.getByRole('button', { name: 'Settings', exact: true }).click()
    await win.locator('.modal.settings').locator('.settings-nav').getByRole('button', { name: 'Browser', exact: true }).click()
    const select = win.locator('#browser-memory')
    if (value === '0') assert.equal(await select.inputValue(), '4')
    await select.selectOption(value)
    await win.getByRole('button', { name: 'Close settings' }).click()
    await win.locator('.modal.settings').waitFor({ state: 'hidden' })
  }
  await settings('0')
  console.log('PASS four hours by default, switched Off')
  await app.evaluate(({ webContents }, [url, held]) => {
    const guest = webContents.getAllWebContents().find(w => w.getURL() === url)
    for (const type of ['keyDown', 'keyUp']) guest.sendInputEvent({ type, keyCode: '=', modifiers: [held] })
  }, [base + 'one', COMMAND.toLowerCase()])
  const zoom = win.getByRole('button', { name: 'Reset zoom (110%)' })
  await zoom.waitFor()
  await inPage('one', 'window.scrollTo(0, 720)')
  await until('the first tab has scrolled', async () => Math.abs(await inPage('one', 'scrollY') - 720) < 2)
  await tab('current').click()
  await win.clock.fastForward(5 * hour)
  await wait(300)
  assert.equal((await guests()).length, 4, 'Off keeps every tab')
  await settings('4')
  console.log('PASS Off kept all three background tabs, switched back to four hours')
  await win.clock.fastForward(4 * hour - 60000)
  await wait(500)
  assert.equal((await guests()).length, 4, 'no early release')
  const before = await memory()
  await win.clock.fastForward(61000)
  await until('only the visible page is still loaded', async () => {
    const urls = await guests()
    return urls.length === 1 && urls[0] === base + 'current'
  })
  await wait(1000)
  console.log(`Memory Saver: three background pages, app working set ${before} MiB before, ${await memory()} MiB after`)
  for (const id of ids) assert.equal(await tab(id).locator('.file-tab-icon').count(), 1)
  await inPage('current', `document.body.innerHTML = '<textarea></textarea>'
    document.querySelector('textarea').value = 'draft'`)
  await tab('one').click()
  await zoom.waitFor()
  await until('the same address and scroll position return', async () => Math.abs(await inPage('one', 'scrollY') - 720) < 2)
  await win.clock.fastForward(5 * hour)
  await wait(500)
  assert.equal(await inPage('current', 'document.querySelector("textarea").value'), 'draft')
  assert.equal((await guests()).length, 2)
  console.log('PASS the visible page and draft stay loaded, other tabs stay asleep')

  // Each background tab has just one reason to stay. The visible tab still holds the draft.
  await inPage('one', "sessionStorage.setItem('step', 'confirm')")
  const media = [['two', 'audio'], ['three', 'video']]
  for (const [id, tag] of media) {
    await tab(id).click()
    await until('the ' + tag + ' page returns', async () => await inPage(id, 'document.readyState') === 'complete')
    // Set a playback position without starting playback or triggering the playing-media guard.
    await inPage(id, `document.body.appendChild(document.createElement('${tag}')).currentTime = 12`)
  }
  await tab('current').click()
  await win.clock.fastForward(5 * hour)
  await wait(500)
  assert.equal(await inPage('one', "sessionStorage.getItem('step')"), 'confirm')
  for (const [id, tag] of media) {
    assert.deepEqual(await inPage(id, `[document.querySelector('${tag}').paused, document.querySelector('${tag}').currentTime]`), [true, 12])
  }
  console.log('PASS session storage and paused audio and video positions survive the idle interval')

  await inPage('one', "sessionStorage.removeItem('step')")
  for (const [id, tag] of media) await inPage(id, `document.querySelector('${tag}').currentTime = 0`)
  await win.clock.fastForward(6 * 60_000)
  await until('the next check releases all three tabs once their state is cleared', async () => (await guests()).length === 1)
} finally {
  await closeApp(app)
  server.close()
}

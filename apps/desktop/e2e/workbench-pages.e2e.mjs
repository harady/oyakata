// End-to-end check that showing another workbench and coming back keeps a page of the app's browser
// that holds something the person would lose, and lets the others go, driving a build of the app
// with Playwright.
//
//   pnpm build && pnpm e2e workbench-pages
//
// Runs hidden like layout.e2e.mjs, on pages from a small server of its own on 127.0.0.1. Says what
// memory the app uses with each workbench shown.

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const loads = []
const server = createServer((req, res) => {
  const name = req.url.slice(1)
  if (/^\w+$/.test(name)) loads.push(name)
  res.writeHead(200, { 'content-type': 'text/html' })
  // Every page has a field and session data, as most sites do: that alone is no reason to stay.
  const body = name === 'frame' ? '<iframe src="/inner" style="width:300px;height:200px;border:0"></iframe>' : '<textarea style="position:fixed;left:0;top:0;width:300px;height:200px"></textarea>'
  res.end(`<!doctype html><title>Page ${name}</title><body style="margin:0">${body}<script>sessionStorage.setItem('seen', '1')</script>`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/`
const ids = ['plain', 'draft', 'frame', 'video', 'looping']
const pane = (id, tabs) => ({ kind: 'pane', id, sessionId: `web:${tabs[0]}`, tabs: tabs.map((t) => `web:${t}`) })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, sessions: [], activeWorkbenchId: 'wb_one',
  workbenches: [{ id: 'wb_one', name: 'One', layout: pane('p_1', ids) }, { id: 'wb_two', name: 'Two', layout: pane('p_2', ['other']) }],
  browserPages: [...ids, 'other'].map((id) => ({ id, url: base + id })),
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
try {
  const win = await app.firstWindow()
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, timeout = 15_000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await wait(150)) if (await fn()) return true
    return false
  }
  const guests = () => app.evaluate(({ webContents }, base) => webContents.getAllWebContents()
    .filter((w) => w.getType() === 'webview' && !w.isLoading()).map((w) => w.getURL().replace(base, '')).sort().join(), base)
  const memory = () => app.evaluate(({ app }) => Math.round(app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024))
  const inPage = (id, code) => app.evaluate(({ webContents }, [url, code]) =>
    webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.executeJavaScript(code), [base + id, code])
  /** Types in a page as a mouse and a keyboard do. */
  const write = async (id, read) => {
    await win.locator('.tab.web-tab', { hasText: `Page ${id}` }).click()
    await wait(500)
    await app.evaluate(async ({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)
      const at = { x: 60, y: 60, button: 'left', clickCount: 1 }
      page.sendInputEvent({ type: 'mouseDown', ...at })
      page.sendInputEvent({ type: 'mouseUp', ...at })
      await new Promise((r) => setTimeout(r, 200))
      for (const keyCode of 'note') for (const type of ['keyDown', 'char', 'keyUp']) page.sendInputEvent({ type, keyCode })
    }, base + id)
    if (!(await until(async () => (await inPage(id, read)) === 'note', 5000))) throw new Error(`nothing was written in ${id}`)
  }
  const show = (name) => win.locator('.workbench', { hasText: name }).click()
  const all = [...ids].sort().join()
  const TEXT = `document.querySelector('textarea').value`
  const INNER = `document.querySelector('iframe').contentDocument.querySelector('textarea').value`

  check('the pages of the workbench shown are loaded, and no other', await until(async () => (await guests()) === all, 30_000), await guests())
  await wait(1500)
  console.log(`Memory with five pages shown: ${await memory()} MiB`)
  await show('Two')
  check('pages with nothing begun are let go with their workbench', await until(async () => (await guests()) === 'other'), await guests())
  await wait(1500)
  console.log(`Memory in the other workbench, none kept: ${await memory()} MiB`)

  await show('One')
  await until(async () => (await guests()) === all)
  await write('draft', TEXT)
  await write('frame', INNER)
  await inPage('video', `document.body.appendChild(document.createElement('video')).currentTime = 12`)
  await inPage('looping', `Object.assign(document.body.appendChild(document.createElement('video')), { muted: true, loop: true }).currentTime = 12`)
  loads.length = 0
  await show('Two')
  check('those with something written or a video partway stay, the others go', await until(async () => (await guests()) === 'draft,frame,other,video'), await guests())
  await wait(1500)
  check('and they stay', (await guests()) === 'draft,frame,other,video', await guests())
  console.log(`Memory in the other workbench, three kept: ${await memory()} MiB`)

  await show('One')
  check('back in the workbench, all its pages are there', await until(async () => (await guests()) === all), await guests())
  check('what was written is there', (await inPage('draft', TEXT)) === 'note' && (await inPage('frame', INNER)) === 'note')
  check('the video is where it was', (await inPage('video', `document.querySelector('video').currentTime`)) === 12)
  check('only those let go were loaded again', loads.filter((n) => ids.includes(n)).sort().join() === 'looping,plain', loads.join())

  // Nothing is begun in them any more: they go too.
  await inPage('draft', `location.reload()`)
  await inPage('frame', `location.reload()`)
  await inPage('video', `document.querySelector('video').remove()`)
  await wait(1500)
  await show('Two')
  check('a page is let go once nothing is begun in it', await until(async () => (await guests()) === 'other'), await guests())

  // One kept by a workbench out of sight goes when that workbench is removed.
  await show('One')
  await until(async () => (await guests()) === all)
  await write('draft', TEXT)
  await show('Two')
  await until(async () => (await guests()) === 'draft,other')
  await win.locator('[aria-label="Remove workbench One"]').evaluate((b) => b.click())
  check('a page kept goes with its workbench', await until(async () => (await guests()) === 'other'), await guests())
} catch (e) {
  failed++
  console.log('FAIL', e)
} finally {
  await closeApp(app)
  server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

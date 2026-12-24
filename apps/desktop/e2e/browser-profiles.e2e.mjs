// End-to-end check of browser profiles: a page keeps what a site stored in the profile it is in,
// moving the tab to another profile shows a site with nothing stored (and back, what was), and
// without extra profiles the tab's menu offers no profile. Hidden like layout.e2e.mjs; the page
// comes from a small server on 127.0.0.1.
//
//   pnpm build && node e2e/browser-profiles.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const site = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<title>Stored</title><h1>Stored</h1>')
}).listen(0, '127.0.0.1')
await new Promise((r) => site.once('listening', r))
const address = `http://127.0.0.1:${site.address().port}/`

const userData = tempFolder()
const seed = (profiles) => ({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:w1' } }],
  activeWorkbenchId: 'wb_main',
  browserPages: [{ id: 'w1', url: address, title: 'Stored' }],
  settings: profiles ? { browserProfiles: [{ id: 'work1', name: 'Work' }] } : {},
})
writeFileSync(join(userData, 'state.json'), JSON.stringify(seed(false)))

const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' },
  })
const stored = (app, script) =>
  app.evaluate(async ({ webContents }, [origin, source]) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().startsWith(origin))
    return guest ? guest.executeJavaScript(source).catch(() => 'error') : 'no-page'
  }, [address, script])
const optionsMenu = async (page) => {
  await page.getByRole('button', { name: 'Browser options' }).click()
  await page.getByRole('menu', { name: 'Browser options' }).waitFor()
  // The menu lies over the page of a site, which is in a process of its own. A press in the very moment the
  // menu opens can still go to that page; 50 ms later it never did (measured on a Mac).
  await new Promise((r) => setTimeout(r, 150))
}

let app = await launch()
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.web-frame', { timeout: 40000 })
  check('the page loads', await until(async () => (await stored(app, 'document.title')) === 'Stored', 30000))
  await optionsMenu(page)
  check('without extra profiles the menu offers none', (await page.getByRole('menuitemradio', { name: 'Work' }).count()) === 0)
  await page.keyboard.press('Escape')
  await closeApp(app)

  // The same state with one extra profile.
  writeFileSync(join(userData, 'state.json'), JSON.stringify(seed(true)))
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.web-frame', { timeout: 40000 })
  check('the page loads again', await until(async () => (await stored(app, 'document.title')) === 'Stored', 30000))
  await stored(app, "localStorage.setItem('who', 'default')")
  check('the built-in profile keeps what the site stored', (await stored(app, "localStorage.getItem('who')")) === 'default')
  await optionsMenu(page)
  await page.getByRole('menuitemradio', { name: 'Work' }).click()
  check('in another profile the site has nothing stored', await until(async () => (await stored(app, "localStorage.getItem('who')")) === null, 30000))
  await stored(app, "localStorage.setItem('who', 'work')")
  await optionsMenu(page)
  await page.getByRole('menuitemradio', { name: 'Default' }).click()
  check('back in the built-in one, what it kept is there', await until(async () => (await stored(app, "localStorage.getItem('who')")) === 'default', 30000))
  await optionsMenu(page)
  await page.getByRole('menuitemradio', { name: 'Work' }).click()
  check('and the other one kept its own', await until(async () => (await stored(app, "localStorage.getItem('who')")) === 'work', 30000))
} finally {
  await closeApp(app).catch(() => {})
  site.close()
}
if (failed) {
  console.log(`${failed} failed`)
  process.exit(1)
}
console.log('all passed')

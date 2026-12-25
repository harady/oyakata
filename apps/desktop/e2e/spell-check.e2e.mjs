// End-to-end check of the Spell check setting: misspelled words are underlined until it is turned off, at once
// and after a restart, in the app's window and in a page of the built-in browser. On Linux, where the
// dictionary is downloaded, none is fetched while it is off. Hidden like layout.e2e.mjs.
//
//   pnpm build && node e2e/spell-check.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const linux = process.platform === 'linux'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const rest = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await rest(200)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}

const server = createServer((_req, res) => res.setHeader('content-type', 'text/html').end('<title>Write</title><textarea></textarea>')).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const stateOf = (settings) => JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:w1' } }],
  activeWorkbenchId: 'wb_main',
  browserPages: [{ id: 'w1', url: `http://127.0.0.1:${server.address().port}/`, title: 'Write' }],
  settings,
})
const launch = async (userData, language = 'en') => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_KEEP_SESSIONS: '0' },
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.web-frame', { timeout: 40000 })
  await until(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getTitle() === 'Write')))
  return { app, page }
}
/** Whether each page's session marks words: the window's, then the browser page's. */
const marks = (app) => app.evaluate(({ webContents }) => {
  const all = webContents.getAllWebContents()
  return [all.find((w) => w.getType() === 'window'), all.find((w) => w.getType() === 'webview')].map((w) => w?.session.isSpellCheckerEnabled())
})
const both = async (app, on) => JSON.stringify(await marks(app)) === JSON.stringify([on, on])
/** Writes misspelled words in a box laid over the window. The letters are not drawn: Windows colors their edges, and only the underline is counted. */
const write = async (page) => {
  await page.evaluate(() => {
    document.getElementById('words')?.remove()
    const box = document.body.appendChild(document.createElement('textarea'))
    box.id = 'words'
    box.lang = 'en-US'
    box.style.cssText = 'position:fixed;left:300px;top:200px;width:400px;height:80px;z-index:9999;background:#fff;color:transparent;caret-color:#000;border:0;outline:0;font:20px sans-serif'
    box.focus()
  })
  await page.keyboard.type('thiss sentense is wrogn ', { delay: 30 })
}
const red = (app) => app.evaluate(async ({ BrowserWindow }) => {
  const contents = BrowserWindow.getAllWindows()[0].webContents
  contents.invalidate()
  await new Promise((r) => setTimeout(r, 300))
  const pixels = (await contents.capturePage({ x: 300, y: 200, width: 400, height: 80 })).toBitmap()
  let n = 0
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 2] > 180 && pixels[i + 1] < 120 && pixels[i] < 120) n++
  return n
})

let app
try {
  // Turned off before it starts: the first thing Chromium hears of it.
  const off = tempFolder()
  writeFileSync(join(off, 'state.json'), stateOf({ spellCheck: false }))
  let page
  ;({ app, page } = await launch(off))
  check('turned off, neither the window nor a browser page marks words', await until(() => both(app, false)), JSON.stringify(await marks(app)))
  await write(page)
  // Linux: the dictionary comes within a minute where it is wanted.
  await rest(linux ? 60_000 : 2000)
  check('and nothing is underlined', (await red(app)) === 0, String(await red(app)))
  if (linux) check('no dictionary is fetched', !existsSync(join(off, 'Dictionaries')) || !readdirSync(join(off, 'Dictionaries')).length, String(existsSync(join(off, 'Dictionaries')) && readdirSync(join(off, 'Dictionaries'))))
  await closeApp(app)

  const on = tempFolder()
  writeFileSync(join(on, 'state.json'), stateOf({}))
  ;({ app, page } = await launch(on))
  check('by default both mark words', await until(() => both(app, true)), JSON.stringify(await marks(app)))
  if (linux) console.log(`dictionary fetched: ${await until(() => existsSync(join(on, 'Dictionaries')) && readdirSync(join(on, 'Dictionaries')).some((f) => f.endsWith('.bdic')), 60_000)}`)
  await write(page)
  const underlined = await until(async () => (await red(app)) > 20)
  // A Mac or a Linux machine with no dictionary to use has nothing to show.
  if (process.platform === 'win32') check('a misspelled word is underlined', underlined, String(await red(app)))
  else console.log(`underlined: ${underlined} (${await red(app)})`)
  await page.evaluate(() => document.getElementById('words')?.style.setProperty('color', '#000'))
  await captureWindow(app, join(shotsDir, 'spell-check-1-on.png'))
  await page.evaluate(() => document.getElementById('words')?.style.setProperty('color', 'transparent'))

  await page.evaluate(() => document.getElementById('words')?.blur())
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const box = settings.getByRole('checkbox', { name: 'Spell check' })
  check('Settings has it, on', await box.isChecked())
  await box.uncheck()
  check('turned off, it is off everywhere at once', await until(() => both(app, false)), JSON.stringify(await marks(app)))
  await box.scrollIntoViewIfNeeded()
  await page.evaluate(() => document.getElementById('words')?.style.setProperty('visibility', 'hidden'))
  await captureWindow(app, join(shotsDir, 'spell-check-2-setting.png'))
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await page.evaluate(() => document.getElementById('words')?.style.removeProperty('visibility'))
  check('and what was underlined is no more', await until(async () => (await red(app)) === 0), String(await red(app)))
  await closeApp(app)

  ;({ app, page } = await launch(on, 'ja'))
  check('started again, it stays off', await until(() => both(app, false)), JSON.stringify(await marks(app)))
  await page.getByRole('button', { name: '設定' }).first().click()
  const again = page.getByRole('dialog', { name: '設定' }).getByRole('checkbox', { name: 'スペルチェック' })
  await again.scrollIntoViewIfNeeded()
  await captureWindow(app, join(shotsDir, 'spell-check-3-ja.png'))
  await again.check()
  check('and is turned on again', await until(() => both(app, true)), JSON.stringify(await marks(app)))
} catch (error) {
  check('the check ran to its end', false, String(error?.stack ?? error))
} finally {
  await closeApp(app)
  server.close()
}
process.exit(failed ? 1 : 0)

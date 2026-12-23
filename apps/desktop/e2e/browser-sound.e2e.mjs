// End-to-end check of the sound of the app's browser tabs: a tab making sound is marked, and is
// muted by itself, from its mark or its menu. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e browser-sound
//
// Runs hidden like layout.e2e.mjs. The pages come from a small server this check runs on 127.0.0.1;
// the one with sound plays a tone too faint to hear. (With Chromium's --mute-audio, no page counts as making sound.)

import { _electron as electron } from 'playwright-core'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const userData = tempFolder()
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// One second of a 440 Hz tone at 0.2% of full volume, 16-bit mono.
const RATE = 22_050
const tone = Buffer.alloc(44 + RATE * 2)
tone.write('RIFF', 0)
tone.writeUInt32LE(36 + RATE * 2, 4)
tone.write('WAVEfmt ', 8)
tone.writeUInt32LE(16, 16)
tone.writeUInt16LE(1, 20)
tone.writeUInt16LE(1, 22)
tone.writeUInt32LE(RATE, 24)
tone.writeUInt32LE(RATE * 2, 28)
tone.writeUInt16LE(2, 32)
tone.writeUInt16LE(16, 34)
tone.write('data', 36)
tone.writeUInt32LE(RATE * 2, 40)
for (let i = 0; i < RATE; i++) tone.writeInt16LE(Math.round(Math.sin((i * 440 * 2 * Math.PI) / RATE) * 65), 44 + i * 2)

const wanted = []
const server = createServer((req, res) => {
  wanted.push(`${Date.now() % 1e6} ${req.url} ${req.headers.range ?? ''}`)
  res.on('close', () => wanted.push(`${Date.now() % 1e6} closed ${req.url} ${res.writableFinished}`))
  if (req.url.startsWith('/tone.wav')) return res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': tone.length }).end(tone)
  // Never finished, so its page plays without ever being ready.
  if (req.url === '/slow') {
    res.writeHead(200, { 'content-type': 'text/html' })
    return res.write(`<!doctype html><title>Slow page</title><h1>Slow page</h1><audio autoplay loop src="/tone.wav"></audio>${' '.repeat(4096)}`)
  }
  const title = req.url === '/music' ? 'Music page' : 'Docs page'
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(`<!doctype html><title>${title}</title><h1>${title}</h1><audio loop src="/tone.wav?${title.slice(0, 5)}"></audio>`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const music = `${base}/music`
const docs = `${base}/docs`
const slow = `${base}/slow`

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [],
  workbenches: [
    { id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 'web:docs', tabs: ['web:docs', 'web:music'] } },
    { id: 'wb_other', name: 'Other', layout: { kind: 'pane', id: 'p_2', sessionId: 'web:blank' } },
    { id: 'wb_slow', name: 'Slow', layout: { kind: 'pane', id: 'p_3', sessionId: 'web:slow' } },
  ],
  browserPages: [{ id: 'docs', url: docs, title: 'Docs page' }, { id: 'music', url: music, title: 'Music page' }, { id: 'blank', url: '' }, { id: 'slow', url: slow, title: 'Slow page' }],
  activeWorkbenchId: 'wb_main',
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
let app = await launch()
let win = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** Runs a script in the page at an address, as a person's doing (so it may play sound). */
const inPage = (url, script) => app.evaluate(({ webContents }, [url, script]) =>
  webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.executeJavaScript(script, true), [url, script])
/** Whether the page at an address is muted; null when there is none. */
const isMuted = (url) => app.evaluate(({ webContents }, url) =>
  webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.isAudioMuted() ?? null, url)
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
/** Has the page play its sound. One just loaded may not be able to yet: it is tried again, and why it could not is told. */
const play = async (url) => {
  let first
  const playing = await until(async () => {
    const said = await inPage(url, "(async () => document.querySelector('audio').play())().then(() => true, (error) => { const a = document.querySelector('audio'); return `${error} / ${a?.error?.code} ${a?.error?.message} network ${a?.networkState} ready ${a?.readyState}` })")
    if (said !== true) first ??= String(said)
    return said === true
  })
  if (first) console.log(`The page could not play at first: ${first}`)
  if (first) console.log(`Requests: ${wanted.slice(-24).join('; ')}`)
  if (!playing) throw new Error(`The page never played its sound: ${first}`)
}
const pause = (url) => inPage(url, "document.querySelector('audio').pause()")
const tab = (title) => win.locator('.pane .tab.web-tab', { hasText: title })
const mark = (title) => tab(title).locator('.tab-sound')
// Read at once: one that goes in between would be waited for.
const label = (title) => mark(title).evaluateAll(([button]) => button?.getAttribute('aria-label') ?? null)
const fromMenu = async (title, item) => {
  await win.evaluate(() => {
    if (globalThis.seen) return
    globalThis.seen = []
    const at = () => Math.round(performance.now())
    for (const kind of ['mousedown', 'mouseup', 'click', 'contextmenu']) window.addEventListener(kind, (e) => seen.push(`${at()} ${kind} ${e.button} ${e.target.className} "${(e.target.textContent ?? '').slice(0, 30)}"`), true)
    window.addEventListener('blur', () => seen.push(`${at()} blur`))
    let last
    setInterval(() => {
      const now = [...document.querySelectorAll('.pane .tab.web-tab')].map((tab) => `${tab.querySelector('.tab-title').textContent}:${tab.querySelector('.tab-sound')?.getAttribute('aria-label') ?? '-'}`).join() + (document.querySelector('.options-menu') ? ' menu' : '')
      if (now !== last) seen.push(`${at()} ${last = now}`)
    }, 5)
  })
  await tab(title).click({ button: 'right' })
  await win.getByRole('menuitem', { name: item, exact: true }).click()
}

try {
  check('both pages load', await until(async () => (await isMuted(music)) === false && (await isMuted(docs)) === false))
  check('tabs without sound have no mark', (await win.locator('.tab-sound').count()) === 0)

  await play(music)
  check('a tab making sound behind another is marked', await until(async () => (await label('Music page')) === 'Mute tab'), String(await label('Music page')))
  check('the other tab is not', (await label('Docs page')) === null)
  await shot('browser-sound-1-playing.png')

  await mark('Music page').click()
  check('pressing the mark mutes that tab', await until(async () => (await isMuted(music)) === true && (await label('Music page')) === 'Unmute tab'))
  check('only that tab', (await isMuted(docs)) === false && (await label('Docs page')) === null)
  check('the tab shown stays', (await tab('Docs page').getAttribute('aria-selected')) === 'true')
  await shot('browser-sound-2-muted.png')

  await pause(music)
  await win.waitForTimeout(4000)
  check('a muted tab keeps its mark when its sound stops', (await label('Music page')) === 'Unmute tab')

  await win.evaluate((url) => document.querySelector('.web-frame[data-page="music"] webview').loadURL(`${url}?again`), music)
  check('it stays muted on another page', await until(async () => (await isMuted(`${music}?again`)) === true))
  await win.evaluate((url) => document.querySelector('.web-frame[data-page="music"] webview').loadURL(url), music)
  await until(async () => (await isMuted(music)) === true)

  // Its workbench in a window of its own: the page is loaded there anew.
  await win.locator('.workbench', { hasText: 'Other' }).click()
  await until(() => saved().activeWorkbenchId === 'wb_other')
  await win.evaluate(() => window.oyakata.openWindow('wb_main'))
  // Read from the main process: Playwright tells of the browser's pages as windows too.
  const inSecond = (script) => app.evaluate(({ BrowserWindow }, script) => {
    const windows = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)
    return windows.length > 1 ? windows.at(-1).webContents.executeJavaScript(script) : null
  }, script)
  const there = () => inSecond("[...document.querySelectorAll('.pane .tab.web-tab')].map((tab) => [tab.querySelector('.tab-title').textContent, tab.querySelector('.tab-sound')?.getAttribute('aria-label') ?? null])")
  const expected = JSON.stringify([['Docs page', null], ['Music page', 'Unmute tab']])
  check('it stays muted in another window', await until(async () =>
    JSON.stringify(await there()) === expected && (await isMuted(music)) === true), JSON.stringify(await there()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).at(-1).destroy())
  await win.locator('.workbench', { hasText: 'Main' }).click()
  check('it stays muted back in the first window', await until(async () =>
    (await label('Music page')) === 'Unmute tab' && (await isMuted(music)) === true))

  await app.close()
  app = await launch()
  win = await app.firstWindow()
  await tab('Music page').waitFor({ timeout: 30_000 })
  check('it stays muted when the app starts again', await until(async () =>
    (await label('Music page')) === 'Unmute tab' && (await isMuted(music)) === true))

  await fromMenu('Music page', 'Unmute tab')
  check('its menu unmutes it, and a tab with no sound has no mark', await until(async () =>
    (await isMuted(music)) === false && (await label('Music page')) === null))
  await play(music)
  if (failed) console.log(`Seen: ${(await win.evaluate(() => globalThis.seen)).join('; ')} SAVED ${JSON.stringify(saved().browserPages)}`)
  check('its sound is marked again', await until(async () => (await label('Music page')) === 'Mute tab'))
  await pause(music)
  check('the mark goes when the sound stops', await until(async () => (await label('Music page')) === null))

  await fromMenu('Docs page', 'Mute tab')
  check('a silent tab can be muted from its menu', await until(async () =>
    (await isMuted(docs)) === true && (await label('Docs page')) === 'Unmute tab'), JSON.stringify({ muted: await isMuted(docs), mark: await label('Docs page'), saved: saved().browserPages }))
  if (failed) console.log(`Seen: ${(await win.evaluate(() => globalThis.seen)).join('; ')} SAVED ${JSON.stringify(saved().browserPages)}`)
  await win.locator('.workbench', { hasText: 'Slow' }).click()
  check('a page still loading is marked when it makes sound', await until(async () => (await label('Slow page')) === 'Mute tab'))
  await mark('Slow page').click()
  check('it can be muted while it loads', await until(async () => (await isMuted(slow)) === true && (await label('Slow page')) === 'Unmute tab'))
  await mark('Slow page').click()
  check('and unmuted', await until(async () => (await isMuted(slow)) === false && (await label('Slow page')) === 'Mute tab'))
  check('it was loading all along', await app.evaluate(({ webContents }, url) =>
    webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === url)?.isLoadingMainFrame() ?? null, slow))
  const kept = saved().browserPages ?? []
  check('no other page was muted', kept.every((p) => p.id === 'docs' || !p.muted))
} finally {
  await app.close().catch(() => {})
  server.close()
  server.closeAllConnections()
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

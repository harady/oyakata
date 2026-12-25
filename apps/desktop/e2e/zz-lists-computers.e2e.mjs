// A trial, not for main: the sessions of other computers in the sidebar, few and many: at rest, and
// with one of them changing a second on each; listed, folded, and with the page telling no list at all.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, tempFolder } from './testData.mjs'
import { compare, launch, sleep, until, use } from './zz-lists.mjs'

await compare('computers', { '1 of 5': [1, 5], '5 of 5': [5, 5], '5 of 60': [5, 60] }, 3, async ([computers, count]) => {
  const at = Date.now() - 3_600_000
  const folder = (sessions, more = {}, shown = null) => {
    const userData = tempFolder('lists-')
    const work = join(userData, 'work'); mkdirSync(work)
    writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: Array.from({ length: sessions }, (_, i) => ({ id: `s${i}`, vendor: 'shell', cwd: work, title: `Session s${i}`, createdAt: at + i, lastActiveAt: at + i })), workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: shown } }], activeWorkbenchId: 'wb', ...more }))
    return userData
  }
  const homes = []
  let book
  try {
    for (let i = 0; i < computers; i++) {
      const port = 20000 + Math.floor(Math.random() * 20000)
      const home = await launch(folder(count, { settings: { mobile: true } }), { OYAKATA_MOBILE_PORT: String(port) })
      homes.push({ ...home, origin: `http://127.0.0.1:${port}` })
      await until(async () => (await fetch(`http://127.0.0.1:${port}`)).status === 200)
    }
    book = await launch(folder(10, {}, 's0'))
    const { app, page } = book
    await until(async () => (await page.locator('.sidebar .session').count()) >= 10)
    await sleep(5000)
    const alone = await use(app, 15)
    for (const home of homes) {
      const code = await home.page.evaluate(async () => (await window.oyakata.mobilePair()).code)
      await page.locator('.pane .tab-new').first().click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Open another computer…' }).click()
      const dialog = page.locator('dialog.other-computer')
      await dialog.getByLabel('Link from the other computer').fill(`${home.origin}/#pair=${code}`)
      await dialog.getByRole('button', { name: 'Connect' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await sleep(1500)
    }
    const rowsWanted = computers * Math.min(count, 10)
    await until(async () => (await page.locator('.computer-sessions .sessions:not(.unreached) .session').count()) >= rowsWanted, 90_000)
    // The tab of the last computer is in front; the other pages are behind it.
    const inPages = (js) => app.evaluate(({ webContents, session }, js) => Promise.all(webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && w.session !== session.fromPartition('persist:oyakata-browser')).map((w) => w.executeJavaScript(js, true))), js)
    await inPages('void (() => { const own = window.oyakataList; window.__own = own; window.__asks = 0; window.oyakataList = (a) => { window.__asks++; return own(a) } })()')
    const asks = async () => (await inPages('(() => { const n = window.__asks; window.__asks = 0; return n })()')).reduce((a, b) => a + b, 0)
    const out = {}
    const read = async (label, seconds = 15) => {
      await asks()
      const got = await use(app, seconds)
      out[`${label}: cpu window`] = got['cpu window']
      out[`${label}: cpu webviews`] = got['cpu webviews']
      out[`${label}: cpu main`] = got['cpu main']
      out[`${label}: asks a second`] = (await asks()) / seconds
      return got
    }
    await sleep(8000)
    out['alone: cpu window'] = alone['cpu window']
    out['alone: MB all'] = Object.entries(alone).filter(([k]) => k.startsWith('MB')).reduce((n, [, v]) => n + v, 0)
    const rest = await read('rest', 30)
    out['rest: MB window'] = rest['MB window']; out['rest: MB webviews'] = rest['MB webviews']
    for (const home of homes) await home.page.evaluate(() => {
      let n = 0
      window.__titles = setInterval(() => window.oyakata.sendStatePatch(1e6 + ++n, { sessions: { change: [{ id: 's0', set: { title: `Working ${n}` } }] } }), 1000)
    })
    await until(async () => (await page.locator('.computer-sessions .session', { hasText: 'Working' }).count()) >= 1 || count > 10)
    await sleep(2000)
    await read('changing')
    for (const head of await page.locator('.computer-sessions .section-toggle').all()) await head.click()
    await sleep(1000)
    await read('changing, folded')
    for (const head of await page.locator('.computer-sessions .section-toggle').all()) await head.click()
    // As with the window put away: the hidden test window says it is shown.
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }))
    await sleep(3000)
    await read('changing, window hidden', 30)
    await page.evaluate(() => { delete document.hidden })
    await sleep(11_000)
    await inPages('void (window.oyakataList = () => { window.__asks++; return new Promise(() => {}) })')
    await sleep(3000)
    await read('changing, no list told')
    return out
  } finally {
    if (book) await closeApp(book.app)
    for (const home of homes) await closeApp(home.app)
  }
})

// A trial, not for main: past conversations on the phone, few and many.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, tempFolder } from './testData.mjs'
import { asksSince, compare, countAsks, launch, mainStall, pressed, sleep, until, use, watchMain } from './zz-lists.mjs'

await compare('phone history', { '100': 100, '1800': 1800 }, 5, async (count) => {
  const userData = tempFolder('lists-')
  const work = join(userData, 'work'); mkdirSync(work)
  const port = 20000 + Math.floor(Math.random() * 20000)
  const claude = join(userData, 'claude-home')
  const dir = join(claude, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const said = 'The table has a row for each region and the tests of it pass as they did before. '.repeat(12)
  for (let i = 0; i < count; i++) {
    const id = `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`
    const when = new Date(Date.now() - i * 1_200_000)
    const line = (more) => JSON.stringify({ sessionId: id, cwd: work, gitBranch: 'main', timestamp: when.toISOString(), ...more })
    const lines = []
    for (let k = 0; k < 25; k++) lines.push(line({ type: 'user', uuid: `u${k}`, message: { role: 'user', content: `Step ${k} of ${i}: ${said.slice(0, 200)}` } }), line({ type: 'assistant', uuid: `a${k}`, message: { id: `m${k}`, role: 'assistant', model: 'example-model', content: [{ type: 'text', text: said }] } }))
    lines.push(JSON.stringify({ type: 'custom-title', customTitle: `Conversation number ${i}`, sessionId: id }))
    const file = join(dir, `${id}.jsonl`)
    writeFileSync(file, lines.join('\n') + '\n'); utimesSync(file, when, when)
  }
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [{ id: 's0', vendor: 'claude', cwd: work, title: 'Here', createdAt: 1, lastActiveAt: Date.now() }], workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: null } }], activeWorkbenchId: 'wb', settings: { mobile: true, trustedFolders: [work] } }))
  const { app, page, startMs } = await launch(userData, { CLAUDE_CONFIG_DIR: claude, OYAKATA_MOBILE_PORT: String(port) })
  try {
    const base = `http://127.0.0.1:${port}`
    await until(async () => (await fetch(base)).status === 200)
    const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
    const opened = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = new BrowserWindow({ width: 390, height: 844, useContentSize: true, frame: false, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false, partition: 'phone' } })
      w.once('ready-to-show', () => w.showInactive()); void w.loadURL(url)
    }, `${base}/#pair=${code}`)
    const phone = await opened
    await phone.locator('.phone-new').first().waitFor({ timeout: 60_000 })
    await sleep(8000)
    const rest = await use(app, 10)
    const newPage = async () => { await phone.locator('.phone-new').first().click(); await phone.locator('.phone-new-form').waitFor() }
    const toHistory = "[...document.querySelectorAll('.phone button')].find((e) => e.textContent.includes('History')).click()"
    const shown = (n) => `document.querySelectorAll('.phone-past .phone-session').length >= ${n} && document.querySelector('.phone-past .phone-sessions').getAttribute('aria-busy') === 'false'`
    await newPage()
    await watchMain(app)
    const first = await pressed(phone, toHistory, shown(20))
    const firstStall = await mainStall(app)
    await sleep(3000)
    await countAsks(app)
    const open = await use(app, 15)
    const asks = await asksSince(app)
    const type = (word) => `const e = document.querySelector('.phone-past-search input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(word)}); e.dispatchEvent(new Event('input', { bubbles: true }))`
    // Of 400 ms, typing rests.
    await watchMain(app)
    const titles = await pressed(phone, type(`number ${count - 1}`), "document.querySelectorAll('.phone-past .phone-session').length === 1")
    await until(async () => (await phone.locator('.phone-past .phone-sessions').getAttribute('aria-busy')) === 'false')
    const none = await pressed(phone, type('zebra crossing'), "document.querySelectorAll('.phone-past .phone-session').length === 0 && document.querySelector('.phone-past .phone-sessions').getAttribute('aria-busy') === 'false'")
    const searchStall = await mainStall(app)
    await pressed(phone, type(''), shown(20))
    const more = []
    await watchMain(app)
    while (await phone.locator('.phone-past-more').count()) {
      const now = await phone.locator('.phone-past .phone-session').count()
      more.push(await pressed(phone, "document.querySelector('.phone-past-more').click()", shown(now + 1)))
    }
    const moreStall = await mainStall(app)
    const rows = await phone.locator('.phone-past .phone-session').count()
    const all = await use(app, 15)
    await sleep(1000)
    return { startMs, 'rest: cpu main': rest['cpu main'], 'rest: MB main': rest['MB main'], 'open ms': first, 'open: main held ms': firstStall, 'open: cpu main': open['cpu main'], 'open: cpu phone': open['cpu phone'], asks,
      'find a title ms': titles, 'look in all text ms': none, 'search: main held ms': searchStall, rows, 'last Show more ms': more.at(-1), 'show more: main held ms': more.length ? moreStall : undefined, 'all shown: cpu phone': all['cpu phone'], 'all shown: cpu main': all['cpu main'], 'after all: MB main': all['MB main'], 'all shown: MB phone': all['MB phone'] }
  } finally { await closeApp(app) }
})

// A one-run observation alongside the first cut of far-reconnect on Linux.
// All peers are stand-ins in this check. No change to the computer's network or clock.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { standInRelay } from './standInRelay.mjs'

export async function networkMove({ appDir, userData, root, agent, until, wait }) {
  let away = false
  const report = (name, facts) => console.log('MOVE ' + name + ' ' + JSON.stringify(facts))
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }
  const relay = await standInRelay((req, res) => {
    const path = new URL(req.url, 'http://relay').pathname
    const file = join(appDir, 'out/renderer', path === '/' ? 'mobile.html' : path)
    if (!existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
  }, () => !away)
  relay.relay.prependListener('connection', (s) => { if (away) s.destroy() })
  const live = () => relay.computers.filter((c) => !c.closed).length
  const visits = []
  let pending
  const site = createServer((req, res) => {
    if (req.url === '/favicon.ico') return res.writeHead(204).end()
    visits.push([req.url, away])
    if (away) return req.socket.destroy()
    if (req.url === '/notes' && !pending) {
      pending = req.socket
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    res.end('<title>Trip notes</title><a href="/notes">Read</a>')
  })
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + site.address().port + '/'
  const work = join(userData, 'trip')
  mkdirSync(work)
  const log = join(work, 'bot.log')
  const local = join(root, 'ours', 'claude')
  const script = join(work, 'local.cjs')
  writeFileSync(local, '#!/bin/sh\nexec "' + process.execPath + '" "' + script + '" "$@"\n', { mode: 0o755 })
  writeFileSync(script, agent.replace("appendFileSync('received.log',", 'appendFileSync(' + JSON.stringify(log) + ','))
  writeFileSync(join(userData, 'relay.json'), JSON.stringify({ url: relay.url, invite: 'test-invitation' }))
  const stateFile = join(userData, 'state.json')
  const state = JSON.parse(readFileSync(stateFile, 'utf8'))
  Object.assign(state.settings, { mobile: true, mobileRelay: true })
  state.settings.trustedFolders.push(work)
  writeFileSync(stateFile, JSON.stringify(state))
  const env = {
    OYAKATA_MOBILE_PORT: String(20000 + Math.floor(Math.random() * 20000)),
    OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'user@example.com', httpsReady: true }),
    OYAKATA_TEST_BOT_GATHER_MS: '1000',
    DO_NOT_TRACK: '1',
  }
  let phone, due, bot
  const read = (file) => existsSync(file) ? readFileSync(file, 'utf8') : ''
  const online = async (p) => p.evaluate(() => window.dispatchEvent(new Event('online')))
  const resume = (app) => app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
  const look = (app, at) => app.evaluate((_e, time) => globalThis.oyakataLookAtScheduled(time), at)
  const rows = () => phone.locator('.phone-session .ps-title')
  const lost = () => phone.locator('.phone-lost')
  const error = (page) => page.locator('.web-frame:not(.hidden) .web-failed')
  const record = () => {
    const saved = JSON.parse(read(join(userData, 'scheduled-tasks.json')) || '{}')
    const runs = (id) => (saved.runs?.[id] ?? []).map((r) => [r.status, r.detail])
    return {
      local: runs('sched-trip'), bot: runs('sched-trip-bot'),
      shellCalls: read(join(work, 'ran.txt')).trim().split('\n').filter(Boolean).length,
      botCalls: read(log).split('Trip check.').length - 1,
    }
  }
  const begin = async (app, page, shell) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    const modal = page.locator('.modal.settings')
    await modal.locator('.settings-nav').getByRole('button', { name: 'Phone' }).click()
    await modal.locator('[data-relay-state="connected"]').waitFor({ timeout: 20000 })
    await modal.getByRole('button', { name: 'Show a pairing code' }).click()
    const address = await modal.locator('.mobile-qr').getAttribute('data-text')
    await page.keyboard.press('Escape')
    const opened = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, target) => {
      const win = new BrowserWindow({ width: 390, height: 844, show: false, focusable: false, webPreferences: { backgroundThrottling: false } })
      void win.loadURL(target)
    }, address)
    phone = await opened
    await rows().first().waitFor({ timeout: 20000 })
    report('paired', { titles: await rows().allTextContents(), live: live() })
    const made = await page.evaluate(() => window.oyakata.createBot({ name: 'Planning', role: 'Review the plan.', projects: [], vendor: 'claude' }))
    if (!made.ok) throw Error('Bot was not created')
    bot = made.bot
    const t = new Date(Date.now() + 180000)
    t.setSeconds(0, 0)
    due = t.getTime()
    const schedule = { kind: 'daily', hour: t.getHours(), minute: t.getMinutes() }
    for (const task of [
      { id: 'sched-trip', name: 'Shift', vendor: 'shell', cwd: work, prompt: "echo one >> ran.txt" },
      { id: 'sched-trip-bot', name: 'Plan', vendor: 'claude', cwd: bot.folder, prompt: 'Trip check.', botId: bot.id },
    ]) await page.evaluate((args) => window.oyakata.saveScheduledTask(args), { ...task, enabled: true, schedule, createdAt: Date.now() })
    await look(app, due - 30000)
    report('before-due', record())
    await shell.locator('.tab', { hasText: 'The shell' }).click()
    await page.evaluate((link) => window.dispatchEvent(new CustomEvent('oyakata:open-in-browser', { detail: link })), url)
    await page.locator('.web-tab', { hasText: 'Trip notes' }).waitFor({ timeout: 12000 })
    await app.evaluate(({ webContents }, link) => {
      const view = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL() === link)
      if (view) void view.loadURL(link + 'notes').catch(() => {})
    }, url)
    report('browser-request', await until(() => !!pending, 3000))
  }
  const suspend = async (app) => {
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('suspend'))
    away = true
    pending?.destroy()
    relay.silence(true)
    for (const c of relay.computers) c.cut()
    if (phone) await phone.evaluate(() => window.dispatchEvent(new Event('offline')))
  }
  const wake = async (app, page) => {
    await resume(app)
    if (due) await look(app, due + 300000)
    await wait(3500)
    report('resume-offline', { live: live(), banner: phone ? await lost().allTextContents() : [], web: await error(page).allTextContents(), ...record() })
    away = false
    relay.silence()
  }
  const reconnect = async (app, page) => {
    const since = Date.now()
    await online(page)
    if (phone) await online(phone)
    await resume(app)
    if (due) await look(app, due + 300000)
    await online(page)
    if (phone) await online(phone)
    report('relay-back-ms', await until(() => live() === 1, 20000) ? Date.now() - since : null)
  }
  const finish = async (app, page) => {
    if (phone) {
      const seen = await until(async () => !(await lost().count()) && (await rows().allTextContents()).includes('The chat'), 15000)
      report('phone-list', { seen, count: await rows().count(), live: live(), banner: await lost().allTextContents() })
      await phone.locator('.phone-session', { hasText: 'The chat' }).first().click({ timeout: 5000 })
      report('phone-fresh-answer', await until(async () => (await phone.locator('.phone-chat').innerText()).includes('Answer to hello 1.'), 12000))
      await phone.close()
    }
    const tab = page.locator('.web-tab').first()
    if (await tab.count()) {
      await tab.click()
      await wait(500)
      report('browser-after', { error: await error(page).allTextContents(), visits })
      if (await error(page).count()) await error(page).getByRole('button', { name: 'Try again' }).click({ timeout: 3000 })
      report('browser-retry', { restored: await until(async () => !(await error(page).count()) && visits.filter(([path, off]) => path === '/notes' && !off).length > 1, 5000), visits })
      await tab.click({ button: 'middle' })
    }
    report('after', record())
  }
  const end = () => {
    report('final', record())
    relay.relay.close()
    site.close()
  }
  return { env, begin, suspend, wake, reconnect, finish, end }
}

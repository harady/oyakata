// End-to-end check of a long conversation on the phone's page. Opened, it was sent whole from its
// start, tens of megabytes, and drawn again for each piece that came. Here one of about 28 MB is
// opened: the phone is sent a few hundred kilobytes of its end, shows nothing of it until that is
// there, and then its latest turn, once. Scrolled up, what came before is added above while the
// view stays on the turn it was on, also when the connection breaks as it is asked for. A command's
// output is sent when its row is opened. A tapped note that its turn is over shows its end. The page and the computer's Oyakata can be of different
// versions (a relay serves the page): the page opens the conversation from an app of before this,
// and the app still gives a page of before this the whole.
//
//   pnpm build && node e2e/mobile-long-chat.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs. The phone reaches the app through a server of this check, which
// counts what it is sent, breaks the connection, and stands in for the app of before.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)
const work = join(userData, 'web')
mkdirSync(work)

// Turns of a question, a command and its output, and an answer.
const TURNS = 5400
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
const output = 'output line of the command, long enough to make the conversation long\n'.repeat(56)
const lines = []
for (let i = 0; i < TURNS; i++) {
  lines.push(
    { type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } },
    { type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}`, description: `Run step ${i}` } }] } },
    { type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: `of step ${i}\n${output}` }] } },
    { type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}. ${'It went as planned. '.repeat(i % 30)}` }] } },
  )
}
const file = join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`)
writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
const MB = 1024 * 1024
const size = statSync(file).size
/** The most the phone is sent as the conversation is opened, or for one part before. */
const SENT_MOST = 0.5 * MB

const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, `console.log(process.argv[2] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')\n`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_long', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, lastActiveAt: Date.now() - 3_600_000, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}

/**
 * How long the app of before leaves between its pieces. The phone takes the conversation for all there
 * when nothing has come for half a second, so a gap well under that leaves room for a busy machine
 * to be slow once without the phone drawing it in two.
 */
const PIECE_GAP_MS = 30

/** What the phone was sent of the conversation, and what it asked; `older`: the app is one of before; `breaks`: requests to cut off. */
const way = { sent: 0, asked: [], older: false, breaks: 0 }
const proxy = createServer((req, res) => {
  const url = new URL(req.url, 'http://phone')
  const chat = url.pathname.startsWith('/api/chat')
  if (chat) way.asked.push(url.pathname)
  if (way.older && (url.pathname === '/api/chat-older' || url.pathname === '/api/chat-detail')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Not found"}')
  if (url.pathname === '/api/chat-older' && way.breaks > 0) {
    way.breaks--
    return req.socket.destroy()
  }
  if (way.older) url.searchParams.delete('end')
  const up = request({ host: '127.0.0.1', port, path: `${url.pathname}${url.search}`, method: req.method, headers: req.headers }, (from) => {
    res.writeHead(from.statusCode, from.headers)
    if (!chat) return from.pipe(res)
    let rest = ''
    from.setEncoding('utf8')
    let turn = Promise.resolve()
    from.on('data', (data) => {
      way.sent += Buffer.byteLength(data)
      if (!way.older) return res.write(data)
      // As the app of before wrote it: only what it read, piece by piece, each a moment after the last.
      rest += data
      for (let at; (at = rest.indexOf('\n')) >= 0; rest = rest.slice(at + 1)) {
        const { caughtUp: _caughtUp, before: _before, ...line } = JSON.parse(rest.slice(0, at))
        turn = turn.then(() => new Promise((r) => setTimeout(r, PIECE_GAP_MS))).then(() => res.write(`${JSON.stringify(line)}\n`))
      }
    })
    from.on('end', () => void turn.then(() => res.end()))
  })
  up.on('error', () => res.destroy())
  res.on('close', () => up.destroy())
  req.pipe(up)
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${proxy.address().port}`

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome },
})
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
    w.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await w.webContents.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
  }, `${base}/#pair=${code}`)
  const phone = await opened
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const list = phone.locator('.phone-chat .chat-list')
  const latest = `Answer ${TURNS - 1}.`

  /** Opens the conversation, noting what each frame shows of it until a second after its latest turn is there. */
  const open = async () => {
    way.sent = 0
    way.asked = []
    await phone.evaluate(() => {
      window.frames_ = []
      window.watching = true
      const look = () => {
        const el = document.querySelector('.phone-chat .chat-list')
        if (el) {
          const rows = [...el.children].filter((c) => !c.matches('.chat-history-space, .chat-empty, .chat-tail'))
          const now = { rows: rows.length > 0, last: rows.at(-1)?.textContent.slice(0, 14) ?? '', gap: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) }
          const was = window.frames_.at(-1)
          if (JSON.stringify(was) !== JSON.stringify(now)) window.frames_.push(now)
        }
        if (window.watching) requestAnimationFrame(look)
      }
      look()
    })
    const start = Date.now()
    await phone.locator('.phone-session', { hasText: 'Long' }).click()
    const shown = await until(async () => (await list.innerText()).includes(latest), 60_000)
    const ms = Date.now() - start
    await phone.waitForTimeout(1000)
    const frames = await phone.evaluate(() => {
      window.watching = false
      return window.frames_
    })
    return { shown, ms, frames }
  }
  /** Every frame that showed any of the conversation showed its latest turn, at the bottom of the view. */
  const shownOnce = (frames) => frames.some((f) => f.rows) && frames.filter((f) => f.rows).every((f) => f.last.startsWith(latest) && f.gap <= 1)

  await until(async () => (await phone.locator('.phone-session').count()) === 1)
  const first = await open()
  check('a long conversation opens at its latest turn', first.shown, `${first.ms} ms`)
  check('the phone is sent a little of it', way.sent > 0 && way.sent < SENT_MOST, `${Math.round(way.sent / 1024)} KB of ${Math.round(size / MB)} MB`)
  check('it comes in at once, at its end, and is not drawn over', shownOnce(first.frames), JSON.stringify(first.frames.slice(0, 6)))
  await shot('mobile-long-chat-1-opened.png')

  // A command's output, left out, comes when its row is opened.
  const sentBefore = way.sent
  const row = list.locator('details.chat-tool', { hasText: `Run step ${TURNS - 1}` }).first()
  // With the finished turn's steps, which are folded into one row.
  await row.evaluate((el) => {
    for (let at = el; at; at = at.parentElement) if (at.tagName === 'DETAILS') at.open = true
  })
  check('a command opened shows its output', await until(async () => (await row.locator('.tool-result').innerText()).startsWith(`of step ${TURNS - 1}`)))
  check('which was sent then', way.asked.includes('/api/chat-detail') && way.sent - sentBefore < 64 * 1024, `${Math.round((way.sent - sentBefore) / 1024)} KB`)

  // Scrolled up to where the part before is asked for, the connection breaking twice on the way.
  way.breaks = 2
  for (let part = 0; part < 2; part++) {
    way.sent = 0
    const asked = way.asked.filter((p) => p === '/api/chat-older').length
    const was = await list.evaluate(async (el) => {
      const place = () => {
        const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.offsetTop + c.offsetHeight > el.scrollTop)
        return { text: row?.textContent.slice(0, 40) ?? '', top: Math.round((row?.offsetTop ?? 0) - el.scrollTop) }
      }
      // Where it was as the part before was asked for. Taken as the row that says so comes in: what is
      // asked for can be here, and the row gone, before the next step.
      let at = null
      const look = () => {
        if (!at && document.querySelector('.chat-earlier')) at = place()
      }
      const watch = new MutationObserver(look)
      watch.observe(document.body, { childList: true, subtree: true })
      look()
      for (let step = 0; step < 3000 && !at; step++) {
        el.scrollTop -= Math.round(el.clientHeight * 0.6)
        el.dispatchEvent(new Event('scroll'))
        await new Promise((r) => setTimeout(r, 16))
      }
      watch.disconnect()
      return at ?? place()
    })
    const came = await until(async () => way.asked.filter((p) => p === '/api/chat-older').length > asked && (await phone.locator('.chat-earlier').count()) === 0, 30_000)
    await phone.waitForTimeout(300)
    const now = await list.evaluate((el, text) => {
      const row = [...el.children].find((c) => !c.classList.contains('chat-history-space') && c.textContent.slice(0, 40) === text)
      return row ? Math.round(row.offsetTop - el.scrollTop) : null
    }, was.text)
    check('scrolled up, what came before is added', came && way.sent > 0 && way.sent < SENT_MOST, `${Math.round(way.sent / 1024)} KB`)
    check('and the view stays where it was', now !== null && Math.abs(now - was.top) <= 2, `"${was.text.slice(0, 16)}" at ${was.top}, then ${now}`)
  }
  check('also when the connection broke as it was asked for', way.breaks === 0)

  // Still up there. A tapped note reaches an open page by its service worker (see public/mobile-sw.js).
  const tap = (done) => phone.evaluate((done) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { kind: 'open-session', session: 's_long', done } })), done)
  const gap = () => list.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  const atEnd = () => until(async () => (await gap()) <= 1 && (await list.innerText()).includes(latest))
  const readAbove = () => list.evaluate(async (el) => {
    for (let step = 0; step < 5; step++) {
      el.scrollTop -= el.clientHeight
      el.dispatchEvent(new Event('scroll'))
      await new Promise((r) => setTimeout(r, 50))
    }
  })
  await tap(false)
  await phone.waitForTimeout(1000)
  check('a tapped note that asks something leaves the chat where it was being read', (await gap()) > 500, String(await gap()))
  await tap(true)
  check('one that says the turn is over takes the open chat to its end', await atEnd(), String(await gap()))
  await readAbove()
  const back = async () => {
    await phone.locator('.phone-chat .phone-back').click()
    await until(async () => (await phone.locator('.phone-session').count()) === 1 && (await phone.locator('.phone-chat').count()) === 0)
  }
  await back()
  await phone.locator('.phone-session', { hasText: 'Long' }).click()
  await phone.waitForTimeout(1000)
  check('opened from the list, it is where it was being read', (await gap()) > 500, String(await gap()))
  await back()
  await tap(true)
  check('opened from a note that says the turn is over, it is at its end', await atEnd(), String(await gap().catch(() => 'not open')))
  await back()

  // What the app gives a page of before this, which does not say it can ask for the rest.
  const token = await phone.evaluate(() => localStorage.getItem('oyakata-phone-token'))
  const stop = new AbortController()
  const res = await fetch(`http://127.0.0.1:${port}/api/chat?session=s_long&from=0`, { headers: { authorization: `Bearer ${token}` }, signal: stop.signal })
  let text = ''
  let last = null
  const pieces = []
  for await (const data of res.body.pipeThrough(new TextDecoderStream())) {
    text += data
    for (let at; (at = text.indexOf('\n')) >= 0; text = text.slice(at + 1)) pieces.push((last = JSON.parse(text.slice(0, at))))
    if (last?.caughtUp) break
  }
  stop.abort()
  const all = pieces.flatMap((p) => p.entries)
  check('a page of before is given the whole, as it was', pieces[0].reset && !pieces.some((p) => p.before) && all.length === TURNS * 4 && all[0].text === 'Question 0' && !all.some((e) => e.cut), `${pieces.length} pieces, ${all.length} entries`)
  const ask = async (path, init = {}) => (await fetch(`http://127.0.0.1:${port}${path}`, init)).status
  check('without a phone’s token nothing more is given', (await ask(`/api/chat-older?session=s_long&conversation=${conversation}&before=1000`)) === 401 && (await ask('/api/chat-detail', { method: 'POST', body: '{}' })) === 401)
  check('nor for a place that is none', (await ask('/api/chat-older?session=s_long&before=x', { headers: { authorization: `Bearer ${token}` } })) === 400)

  // This page with an app of before: all of it comes, and is shown once it is all there.
  way.older = true
  await phone.reload()
  await until(async () => (await phone.locator('.phone-session').count()) === 1)
  const old = await open()
  check('from an app of before, the conversation opens at its latest turn', old.shown, `${old.ms} ms, ${Math.round(way.sent / MB)} MB sent`)
  check('and comes in at once there too', shownOnce(old.frames), JSON.stringify(old.frames.slice(0, 6)))
  check('the page has no errors', errors.length === 0, errors.join('; '))
} finally {
  await app.close().catch(() => {})
  proxy.closeAllConnections()
  proxy.close()
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

// End-to-end check of what is written on the phone while its computer is away (see
// renderer/src/mobile/waitingMessages.ts): it waits in cards and goes in order once the computer is
// reached; it stays for the person when something else was said meanwhile, or when the app on the
// computer is an older one; a command does not wait; and a page opened again has it in the box.
//
//   pnpm build && node e2e/mobile-messages-wait.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs. The phone reaches the app through a server of this check, which
// can stop answering; the agent is a stand-in that keeps what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const port = 20000 + Math.floor(Math.random() * 20000)
const work = join(userData, 'web')
mkdirSync(work)
const claudeHome = join(userData, 'claude-home')
mkdirSync(join(claudeHome, 'projects', 'e2e-project'), { recursive: true })
const conversation = 'd1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f9'
writeFileSync(
  join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), cwd: work, message: { role: 'user', content: 'Hello' } },
    { type: 'assistant', uuid: 'a1', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Hello from the agent' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)
const agent = join(userData, 'stand-in-claude.mjs')
const typedFile = join(userData, 'typed.txt')
writeFileSync(
  agent,
  `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typedFile)}, d))
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_build', vendor: 'claude', cwd: work, title: 'Build', createdAt: 1, lastActiveAt: Date.now() - 60_000, vendorSessionId: conversation, view: 'chat' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
    activeWorkbenchId: 'wb_main',
    settings: { mobile: true, commands: { claude: `node '${agent}'` }, trustedFolders: [work] },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 20_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn().catch(() => false)) return true
  return false
}
const typed = (words) => (existsSync(typedFile) ? readFileSync(typedFile, 'utf8').split(words).length - 1 : 0)

/** Nothing of the app is reached (its page's files still are). */
let away = false
/** The app on the computer is one from before messages waited. */
let older = false
let language = 'en'
const open = new Set()
const proxy = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://phone')
  if (away && pathname.startsWith('/api/')) return res.destroy()
  const up = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (from) => {
    res.writeHead(from.statusCode, from.headers)
    if (pathname.startsWith('/api/')) {
      open.add(res)
      res.on('close', () => (open.delete(res), up.destroy()))
    }
    if (pathname !== '/api/events') return from.pipe(res)
    let rest = ''
    from.setEncoding('utf8')
    from.on('data', (data) => {
      rest += data
      for (let at; (at = rest.indexOf('\n')) >= 0; rest = rest.slice(at + 1)) {
        const line = JSON.parse(rest.slice(0, at))
        if (line.kind === 'snapshot') {
          line.snapshot.language = language
          if (older) line.snapshot.can = line.snapshot.can.filter((c) => c !== 'message-waits')
        }
        res.write(`${JSON.stringify(line)}\n`)
      }
    })
    from.on('end', () => res.end())
  })
  up.on('error', () => res.destroy())
  req.pipe(up)
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${proxy.address().port}`

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await page.locator('.sidebar .session', { hasText: 'Build' }).click()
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
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  const box = phone.locator('.phone-chat .composer-box textarea')
  const cards = phone.locator('.waiting-message')
  const lost = phone.locator('.phone-lost')
  const says = async () => (await cards.locator('.chat-sent-state').allInnerTexts()).join(' | ')
  const leave = async () => {
    away = true
    for (const stream of open) stream.destroy()
    return until(async () => (await lost.count()) > 0)
  }
  const reach = async () => {
    away = false
    await phone.evaluate(() => window.dispatchEvent(new Event('online')))
    return until(async () => (await lost.count()) === 0, 30_000)
  }
  const say = async (words) => {
    await box.fill(words)
    await phone.locator('.composer-box .send').click()
  }
  const shot = async (name, dark = false) => {
    await phone.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
    await phone.waitForTimeout(300)
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getSize()[0] < 500)
      w.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(shotsDir, name), Buffer.from(png, 'base64'))
  }
  /** How the cards stand in their list: how far it is scrolled, its height and its content's, and those of the box around it. */
  const cardsStand = () => phone.evaluate(() => {
    const list = document.querySelector('.chat-waiting')
    const around = list.parentElement
    const last = [...list.querySelectorAll('button')].at(-1)
    return { scrolled: list.scrollTop, height: list.clientHeight, content: list.scrollHeight, cards: [...list.children].reduce((sum, c) => sum + c.offsetHeight, 0), box: around.clientHeight, boxContent: around.scrollHeight, shrink: getComputedStyle(around).flexShrink, button: getComputedStyle(last, '::after').height }
  })
  const whole = async (when) => {
    const s = await cardsStand()
    check(`the cards are shown whole, ${when}`, s.scrolled === 0 && s.content <= s.height, JSON.stringify(s))
  }
  /** The agent's conversation has these now, as it would once it read them. */
  let read = 0
  const inConversation = (...words) => appendFileSync(join(claudeHome, 'projects', 'e2e-project', `${conversation}.jsonl`),
    words.map((w) => `${JSON.stringify({ type: 'user', uuid: `w${++read}`, timestamp: new Date().toISOString(), cwd: work, message: { role: 'user', content: w } })}\n`).join(''))
  const order = (...words) => {
    const all = existsSync(typedFile) ? readFileSync(typedFile, 'utf8') : ''
    const at = words.map((w) => all.indexOf(w))
    return at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])) && words.every((w) => typed(w) === 1)
  }
  check('the chat can be written to', await until(() => box.isEnabled()))

  check('the page notices that the computer is away', await leave())
  await say('First words')
  await say('Second words')
  check('what is written then waits in cards', await until(async () => (await cards.count()) === 2) && (await box.inputValue()) === '')
  check('which say when they go', /^Sends when reconnected to .+ \| Sends when reconnected to .+$/.test(await says()), await says())
  await shot('mobile-messages-wait-1-away.png')
  await whole('away')
  await say('/compact')
  check('a command does not wait: it stays in the box, and the page says why', await until(async () => (await phone.locator('.composer-note', { hasText: 'cannot wait here' }).count()) === 1) && (await box.inputValue()) === '/compact' && (await cards.count()) === 2)
  await box.fill('')
  await cards.nth(1).getByRole('button', { name: 'Edit' }).click()
  await cards.nth(1).locator('textarea').fill('Second words, better')
  await cards.nth(1).getByRole('button', { name: 'Save' }).click()
  await say('Third words')
  await cards.nth(2).getByRole('button', { name: 'Remove the waiting message' }).click()
  check('one can be changed, and one taken out', await until(async () => (await cards.count()) === 2) && (await cards.nth(1).innerText()).includes('Second words, better'))
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  check('nothing is wider than the phone', wide <= 0, String(wide))
  check('nothing went meanwhile', typed('words') === 0)
  // The computer forgets which chats a phone shows when its connection goes away.
  let shownAgain = false
  const shown = (r) => {
    if (new URL(r.url()).pathname === '/api/shown' && r.postDataJSON().sessions.includes('s_build')) shownAgain = true
  }
  phone.on('request', shown)
  await reach()
  check('the chat left open is reported again so the next prompt can appear there', await until(async () => shownAgain))
  phone.off('request', shown)
  check('reached again, they go in order, each once', await until(async () => order('First words', 'Second words, better')), typed('words'))
  check('and the cards go', await until(async () => (await cards.count()) === 0))
  await phone.waitForTimeout(500)
  check('the one taken out does not', typed('Third words') === 0)
  inConversation('First words', 'Second words, better')
  check('the chat has them once, as sent', await until(async () => (await phone.locator('.chat-sent-card').count()) === 0) && (await phone.locator('.chat').getByText('First words', { exact: true }).count()) === 1)

  language = 'ja'
  await leave()
  await say('ログイン画面の文言も直してください')
  await say('終わったらテストを回してください')
  await until(async () => (await cards.count()) === 2)
  // Said on the computer meanwhile.
  await page.locator('.composer-box textarea').first().fill('On the computer')
  await page.locator('.composer-box textarea').first().press('Enter')
  check('meanwhile something is said on the computer', await until(async () => /On the computer[^\r]*\r/.test(readFileSync(typedFile, 'utf8'))))
  inConversation('On the computer')
  await reach()
  check('then what waited stays, and says why, in the words of the computer', await until(async () => (await says()).includes('ほかのメッセージが送信されています') && (await says()).includes('前のメッセージの後に送信します')), await says())
  await shot('mobile-messages-wait-2-stopped-ja.png')
  await shot('mobile-messages-wait-3-stopped-ja-dark.png', true)
  await phone.locator('.phone-back').click()
  check('the list says so too', await until(async () => (await phone.locator('.ps-waiting').innerText()) === '未送信のメッセージ 2 件'))
  await shot('mobile-messages-wait-6-list-ja.png')
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  await phone.waitForTimeout(500)
  check('nothing went by itself', typed('ログイン画面') === 0 && typed('終わったら') === 0)
  await cards.first().getByRole('button', { name: '送信', exact: true }).click()
  check('sent by hand, it goes', await until(async () => typed('ログイン画面') === 1) && await until(async () => (await cards.count()) === 1))
  check('the next, not seen to fit either, is asked about too', await until(async () => (await says()).includes('ほかのメッセージが送信されています')) && typed('終わったら') === 0, await says())
  await cards.first().getByRole('button', { name: '送信', exact: true }).click()
  check('and goes the same way', await until(async () => typed('終わったら') === 1) && await until(async () => (await cards.count()) === 0))
  inConversation('ログイン画面の文言も直してください', '終わったらテストを回してください')
  await until(async () => (await phone.locator('.chat-sent-card').count()) === 0)
  await leave()
  await say('ログイン画面の色も、ほかの画面とそろえてください')
  await until(async () => (await cards.count()) === 1)
  await shot('mobile-messages-wait-4-away-ja.png')
  await shot('mobile-messages-wait-5-away-ja-dark.png', true)
  await whole('with one of two lines')
  await reach()
  check('with nothing said meanwhile, it goes by itself', await until(async () => typed('ほかの画面とそろえて') === 1))
  // The conversation never shows this one.
  const maybeLost = phone.locator('.chat-sent-card.lost')
  check('one the conversation does not show is said not to have arrived, perhaps', await until(async () => (await maybeLost.count()) === 1, 30_000))
  const fits = await maybeLost.evaluate((card) => {
    const text = card.querySelector('.chat-sent-text')
    return { cut: text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight + 1, buttons: [...card.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().height)) }
  })
  check('all of it can be read, with buttons high enough to press', !fits.cut && fits.buttons.length === 2 && fits.buttons.every((h) => h >= 36), JSON.stringify(fits))
  await shot('mobile-messages-wait-7-maybe-lost-ja.png')
  await maybeLost.getByRole('button', { name: '閉じる' }).click()
  check('and it can be closed', await until(async () => (await maybeLost.count()) === 0))

  language = 'en'
  await leave()
  await say('Left one')
  await say('Left two')
  await box.fill('A draft')
  await until(async () => (await cards.count()) === 2)
  away = false
  await phone.reload()
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  check('a page opened again has them in the box, in order, before what was there', await until(async () => (await box.inputValue()) === 'Left one\n\nLeft two\n\nA draft'), JSON.stringify(await box.inputValue().catch(() => '')))
  await phone.waitForTimeout(1000)
  check('and sends none of them', typed('Left') === 0 && (await cards.count()) === 0)
  await box.fill('')

  away = true
  await phone.reload()
  await phone.locator('.phone-session', { hasText: 'Build' }).click()
  await until(async () => (await lost.count()) > 0)
  await say('Before it is reached')
  check('on a page opened with the computer away, what is written waits too', await until(async () => (await cards.count()) === 1), await says())
  await reach()
  check('and goes by itself', await until(async () => typed('Before it is reached') === 1), await says())

  older = true
  await leave()
  await say('To an older app')
  await until(async () => (await cards.count()) === 1)
  await reach()
  check('an older app on the computer has nothing sent by itself', await until(async () => (await says()).includes('needs you to tap Send')) && typed('To an older app') === 0, await says())
  await cards.first().getByRole('button', { name: 'Send', exact: true }).click()
  check('it goes when the person sends it', await until(async () => typed('To an older app') === 1) && await until(async () => (await cards.count()) === 0))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await closeApp(app)
  proxy.closeAllConnections()
  proxy.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

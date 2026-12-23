// End-to-end check that a message from the phone goes to its session once, whatever becomes of the
// computer's answer (see main/phoneMessagesOnce.ts): the answer lost, with the computer reached
// again at once, or a while later when the message is back in the box; a message that never came,
// sent again; and an older app on the computer, which knows no message by an ID.
//
//   pnpm build && node e2e/mobile-message-once.e2e.mjs
//
// Runs hidden like mobile.e2e.mjs. The phone reaches the app through a server of this check, which
// loses what it is told to; the agent is a stand-in that keeps what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

/**
 * `answer`: the next message's answer is lost as it comes; `connection`: before any of it, when the
 * browser itself may send the message again; `message`: the message itself.
 */
let lose = ''
/** Nothing is reached. */
let away = false
/** The app on the computer is one from before messages had an ID. */
let older = false
const open = new Set()
const sent = []
let settles = 0
const proxy = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://phone')
  if (pathname === '/api/message-settle' && !away) settles++
  if (away || (older && pathname === '/api/message-settle')) return away ? res.destroy() : res.writeHead(404).end()
  const parts = []
  req.on('data', (d) => parts.push(d))
  req.on('end', () => {
    const body = Buffer.concat(parts)
    const losing = pathname === '/api/act' ? lose : ''
    if (losing) lose = ''
    if (pathname === '/api/act') sent.push(JSON.parse(body.toString('utf8')))
    if (losing) away = true
    if (losing === 'message') return cutOff(res)
    const up = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (from) => {
      // It came to the computer, and the phone is never told.
      if (losing === 'connection') return from.resume().on('end', () => cutOff(res))
      if (losing === 'answer') {
        res.writeHead(from.statusCode, from.headers)
        res.flushHeaders()
        return from.resume().on('end', () => setTimeout(() => cutOff(res), 100))
      }
      res.writeHead(from.statusCode, from.headers)
      if (pathname !== '/api/events') return from.pipe(res)
      open.add(res)
      res.on('close', () => (open.delete(res), up.destroy()))
      let rest = ''
      from.setEncoding('utf8')
      from.on('data', (data) => {
        rest += data
        for (let at; (at = rest.indexOf('\n')) >= 0; rest = rest.slice(at + 1)) {
          const line = JSON.parse(rest.slice(0, at))
          if (older && line.kind === 'snapshot') line.snapshot.can = line.snapshot.can.filter((c) => c !== 'message-once')
          res.write(`${JSON.stringify(line)}\n`)
        }
      })
      from.on('end', () => res.end())
    })
    up.on('error', () => res.destroy())
    up.end(body)
  })
})
/** What becomes of the network as a message is lost: `back` at once, or not until `return`. */
let back = false
function cutOff(res) {
  if (back) away = false
  res.destroy()
  for (const stream of open) stream.destroy()
}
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
  const box = phone.locator('.phone-chat textarea')
  const notSent = phone.locator('.composer-note', { hasText: 'could not be sent' })
  const connected = () => phone.locator('.phone-lost').count().then((n) => n === 0)
  const reachAgain = async () => {
    away = false
    await phone.evaluate(() => window.dispatchEvent(new Event('online')))
    return until(connected, 30_000)
  }
  check('the chat can be written to', await until(() => box.isEnabled()))
  const say = async (words) => {
    await box.fill(words)
    await box.press('Enter')
  }

  await say('First words')
  check('a message goes, with an ID', await until(async () => typed('First words') === 1) && /^[a-f0-9]{32}$/.test(sent[0]?.id ?? ''), JSON.stringify(sent[0]))

  back = true
  lose = 'answer'
  await say('Second words')
  check('its answer lost and the computer there, it is asked what became of it', await until(async () => settles > 0))
  await phone.waitForTimeout(1500)
  check('it counts as sent, and went once', (await box.inputValue()) === '' && (await notSent.count()) === 0 && typed('Second words') === 1, `${await box.inputValue()} / ${typed('Second words')}`)
  await until(connected)

  const sentBefore = sent.length
  lose = 'connection'
  await say('Other words')
  await until(async () => (await box.inputValue()) === '' && typed('Other words') > 0)
  await phone.waitForTimeout(1500)
  check('the connection lost before any answer, it counts as sent, and went once', (await box.inputValue()) === '' && (await notSent.count()) === 0 && typed('Other words') === 1,
    `came ${sent.length - sentBefore} times, with ${new Set(sent.slice(sentBefore).map((m) => m.id)).size} ID; typed ${typed('Other words')}`)
  await until(connected)

  back = false
  lose = 'answer'
  await say('Third words')
  check('the computer out of reach, the message is given back, as one that did not go', await until(async () => (await box.inputValue()) === 'Third words') && await until(async () => (await notSent.count()) === 1))
  check('though it had gone', typed('Third words') === 1)
  await reachAgain()
  check('reached again, it is taken out of the box, and nothing says it was not sent', await until(async () => (await box.inputValue()) === '' && (await notSent.count()) === 0), await box.inputValue())

  lose = 'answer'
  await say('Fourth words')
  await until(async () => (await box.inputValue()) === 'Fourth words')
  await box.fill('Fourth words, and more')
  await reachAgain()
  await phone.waitForTimeout(1500)
  check('changed in the box since, it is left there', (await box.inputValue()) === 'Fourth words, and more')
  await box.fill('')

  lose = 'message'
  await say('Fifth words')
  check('one that never came is given back', await until(async () => (await box.inputValue()) === 'Fifth words') && typed('Fifth words') === 0)
  await reachAgain()
  await phone.waitForTimeout(1500)
  check('and stays in the box', (await box.inputValue()) === 'Fifth words')
  await box.press('Enter')
  check('sent again, it goes once', await until(async () => typed('Fifth words') === 1) && await until(async () => (await box.inputValue()) === ''))

  older = true
  for (const stream of open) stream.destroy()
  await until(async () => open.size > 0)
  await phone.waitForTimeout(500)
  const before = settles
  await say('Sixth words')
  check('with an older app a message goes as it did, with no ID', await until(async () => typed('Sixth words') === 1) && sent.at(-1).act.text === 'Sixth words' && !('id' in sent.at(-1)))
  lose = 'message'
  await say('Seventh words')
  check('one that did not go is given back', await until(async () => (await box.inputValue()) === 'Seventh words'))
  await reachAgain()
  await box.press('Enter')
  check('and goes when sent again, with nothing asked that it does not know', await until(async () => typed('Seventh words') === 1) && settles === before)
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await closeApp(app)
  proxy.closeAllConnections()
  proxy.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

// End-to-end check of what is being written in "Your turn" on the phone. A reply whose answer was
// lost is cleared once it is found to have gone, and goes once only. An answer of the person's own to
// an item's question stays while another session ends, and when the asking chat is looked at and left.
// Stand-in agents, hidden windows.
//
//   pnpm build && node e2e/mobile-your-turn-kept.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const work = join(userData, 'web')
mkdirSync(work)
const git = (...a) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...a], { cwd: work, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
git('init', '-q', '-b', 'main')
writeFileSync(join(work, 'README.md'), '# a\n')
git('add', 'README.md')
git('commit', '-qm', 'first')
writeFileSync(join(work, 'README.md'), '# b\n')

const claudeHome = join(userData, 'claude-home')
const project = join(claudeHome, 'projects', 'e2e-project')
mkdirSync(project, { recursive: true })
// The stand-in agent of the phone's own check.
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(agent, (0, eval)(/writeFileSync\(\s*agent,\s*(`[\s\S]*?\n`),\s*\)/.exec(readFileSync(join(here, 'mobile.e2e.mjs'), 'utf8').replaceAll('\r\n', '\n'))[1]))
const conversation = (n) => `b1b2b3b4-c5c6-4d7d-8e8e-f9f9f9f9f9f${n}`
for (const n of [1, 2, 3]) {
  const at = new Date().toISOString()
  writeFileSync(join(project, conversation(n) + '.jsonl'), [
    { type: 'user', uuid: 'u1', timestamp: at, cwd: work, message: { role: 'user', content: 'Hello' } },
    { type: 'assistant', uuid: 'a1', timestamp: at, message: { content: [{ type: 'text', text: 'Hello from the agent' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
}
const session = (id, title, n) => ({ id, vendor: 'claude', cwd: work, title, createdAt: n, lastActiveAt: Date.now() - 600_000, vendorSessionId: conversation(n), view: 'chat' })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_build', 'Build', 1), session('s_ask', 'Asker', 2), session('s_other', 'Other', 3)],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { mobile: true, commands: { claude: `node '${agent}'` }, trustedFolders: [work] },
}))
const at = Date.now() - 300_000
writeFileSync(join(userData, 'items.json'), JSON.stringify({ lastN: 1, items: [{ n: 1, title: 'Name of the page', state: 'needs-you', owner: { session: 's_ask' }, links: { sessions: ['s_ask'], urls: [] }, log: [], createdAt: at, updatedAt: at, fromPerson: true, ask: { question: 'Which name?', choices: ['Red', 'Blue'], by: 's_ask', at } }] }))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 120))) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
// Between the page and the app: loses the answer to one message, and the connection with it.
let lose = false
let away = false
const open = new Set()
const proxy = createServer((req, res) => {
  if (away) return res.destroy()
  const parts = []
  req.on('data', (d) => parts.push(d))
  req.on('end', () => {
    const losing = lose && req.url === '/api/act'
    if (losing) lose = false
    const up = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (from) => {
      if (losing) {
        away = true
        for (const o of open) o.destroy()
        from.resume()
        res.destroy()
        return
      }
      res.writeHead(from.statusCode, from.headers)
      open.add(res)
      res.on('close', () => {
        open.delete(res)
        up.destroy()
      })
      from.pipe(res)
    })
    up.on('error', () => res.destroy())
    up.end(Buffer.concat(parts))
  })
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${proxy.address().port}`
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !/^OYAKATA_(CLI|SESSION)/.test(k))), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_MOBILE_PORT: String(port), CLAUDE_CONFIG_DIR: claudeHome }
const app = await electron.launch({ executablePath: createRequire(join(appDir, 'package.json'))('electron'), args: [appDir, ...rootArgs], env })
const openPhone = async (url) => {
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, u) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(u)
  }, url)
  return opened
}
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const phone = await openPhone(`${base}/#pair=${code}`)
  phone.setDefaultTimeout(10_000)
  const errors = []
  phone.on('pageerror', (e) => errors.push(e.message))
  const shot = (name) => phone.screenshot({ path: join(shots, `phone-turn-kept-${name}.png`), timeout: 10_000 }).catch(() => {})
  const row = (title) => phone.locator('.phone-turns .turn-list > li', { has: phone.locator('.turn-row', { hasText: title }) })
  const box = phone.locator('.phone-chat .composer-box textarea')
  const fresh = async () => {
    await phone.goto('about:blank')
    await phone.goto(base)
    await phone.locator('.phone-session').first().waitFor()
  }
  const own = phone.getByRole('textbox', { name: 'Answer in your own words' })
  const value = (of) => of.inputValue({ timeout: 2000 }).catch(() => null)
  const fromComputer = async (words) => {
    await page.locator('.sidebar .session', { hasText: 'Build' }).click()
    const field = page.locator('.composer-box textarea').first()
    await until(() => field.isEnabled())
    await field.fill(words)
    await field.press('Enter')
    await page.waitForTimeout(150)
    await page.locator('.sidebar .session', { hasText: 'Other' }).click()
  }

  // The question is open from the start; another session ends while it is being written.
  check('the question is open', await until(async () => (await own.count()) === 1))
  await own.click()
  await own.pressSequentially('Call it Harbor, because')
  await fromComputer('from the computer')
  check('another session is listed', await until(async () => (await row('Build').count()) === 1, 40_000))
  await phone.waitForTimeout(500)
  check('the question stays open, with what was written', (await value(own)) === 'Call it Harbor, because', JSON.stringify(await value(own)))
  check('and with the keyboard', await phone.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'Answer in your own words')
  await shot('1-question')
  // Looked at the conversation that asked, and left.
  if (!(await own.count())) await row('Name of the page').locator('.turn-pick').click()
  await own.fill('Call it Harbor again')
  await row('Name of the page').getByRole('button', { name: 'Open', exact: true }).click()
  await box.waitFor()
  await phone.evaluate(() => history.back())
  await row('Name of the page').waitFor()
  if (!(await own.count())) await row('Name of the page').locator('.turn-pick').click()
  check('after Open and back it is there', (await value(own)) === 'Call it Harbor again', JSON.stringify(await value(own)))

  // A reply that arrived, its answer lost.
  await fresh()
  await row('Build').locator('.turn-pick').click()
  const reply = phone.getByRole('textbox', { name: 'Reply to Build' })
  const words = 'Ship it please'
  const arrived = () => readFileSync(join(project, conversation(1) + '.jsonl'), 'utf8').split('\n').filter((l) => l.includes(words) && l.includes('"type":"user"')).length
  const notSent = row('Build').getByText('It could not be sent.')
  await reply.fill(words)
  lose = true
  await row('Build').getByRole('button', { name: 'Send', exact: true }).click()
  check('the reply arrives', await until(() => arrived() === 1))
  check('with no answer, the page says it was not sent and keeps it', await until(async () => (await notSent.count()) === 1) && (await value(reply)) === words)
  away = false
  await phone.evaluate(() => window.dispatchEvent(new Event('online')))
  check('reached again', await until(async () => (await phone.locator('.phone-link.on').count()) === 1))
  await until(async () => (await row('Build').count()) === 1)
  if (!(await reply.count())) await row('Build').locator('.turn-pick').click()
  check('found to have gone, the box is emptied', await until(async () => (await value(reply)) === ''), JSON.stringify(await value(reply)))
  check('and no longer says it was not sent', await until(async () => (await notSent.count()) === 0))
  await shot('2-reply')
  check('it went once', arrived() === 1, String(arrived()))
  check('nothing on the page failed', errors.length === 0, errors.join(' / '))
} finally {
  await closeApp(app)
  proxy.closeAllConnections()
  proxy.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

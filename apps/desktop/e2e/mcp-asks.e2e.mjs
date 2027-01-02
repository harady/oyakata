// End-to-end check of what an MCP server asks the person (MCP's elicitation) in a Claude chat with no
// terminal: its card names the server, takes values of each kind, a yes or no, or shows the address of a
// page that opens only when pressed; what is answered, declined or closed gets to the server, and what
// the card cannot show is set aside, so that no tool waits for ever. The phone's page shows the same.
// Drives a build of the app with Playwright.
//
// No real agent is started: Claude Code's command is a small stand-in (written below), which asks as
// Claude Code does in its stream mode. The phone is a window of the phone's size with no bridge to the
// app, which opens the page over HTTP.
//
//   pnpm build && pnpm e2e mcp-asks

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('mcp-asks-')
const claudeConfig = join(userData, 'claude')
const conversations = join(claudeConfig, 'projects', 'e2e')
const work = join(userData, 'work')
for (const dir of [conversations, work, shotsDir]) mkdirSync(dir, { recursive: true })
const conversation = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c50'
writeFileSync(join(conversations, conversation + '.jsonl'), JSON.stringify({ type: 'user', uuid: 'first', sessionId: conversation, message: { role: 'user', content: 'Start' } }) + '\n')

// Claude Code: each message has a tool of the server "deploy" ask something; it replies with the answer it got.
const claude = join(userData, 'claude.mjs')
writeFileSync(claude, `import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.includes('--version')) console.log('2.1.358 (Claude Code)')
else if (args[0] === 'auth') console.log('{"loggedIn": true}')
else if (args.includes('stream-json')) {
  const value = (name) => args[args.indexOf(name) + 1]
  const id = args.includes('--session-id') ? value('--session-id') : value('--resume')
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  const keep = (o) => appendFileSync(${JSON.stringify(conversations)} + '/' + id + '.jsonl', JSON.stringify({ sessionId: id, ...o }) + '\\n')
  const FORM = { mode: 'form', message: 'Where should the site go?', requested_schema: { type: 'object', required: ['name', 'place'], properties: {
    name: { type: 'string', title: 'Site name', description: 'Letters and dashes', minLength: 3 },
    copies: { type: 'integer', title: 'Copies', minimum: 1, maximum: 5, default: 2 },
    place: { type: 'string', title: 'Region', oneOf: [{ const: 'eu', title: 'Europe' }, { const: 'us', title: 'America' }] },
    notify: { type: 'boolean', title: 'Tell the team' },
  } } }
  const ASKS = {
    form: FORM,
    confirm: { mode: 'form', message: 'Do you want to continue?', requested_schema: { type: 'object', properties: {} } },
    titled: { mode: 'form', display_name: 'Payments', title: 'Allow a transfer', description: 'To the shop', message: 'Go on?', requested_schema: { type: 'object', properties: {} } },
    page: { mode: 'url', message: 'Sign in to the hosting service to go on.', url: 'https://hosting.example/connect?id=1', elicitation_id: 'e1' },
    long: { mode: 'url', message: 'Sign in\\u200b here.', url: 'https://hosting.example/connect?next=' + 'a-long-way-'.repeat(120), elicitation_id: 'e2' },
    unknown: { mode: 'form', message: 'Nested', requested_schema: { type: 'object', properties: { deep: { type: 'object', properties: {} } } } },
  }
  let rest = ''
  let n = 0
  const inTurn = new Set()
  const ask = (what) => {
    const rid = 'ask' + randomUUID() + '-' + ++n
    // Asked twice in the turn: said once.
    if (what === 'new') out({ type: 'control_request', request_id: rid + '-first', request: { subtype: 'ask_in_a_new_way' } })
    out({ type: 'control_request', request_id: rid, request: what === 'new' ? { subtype: 'ask_in_a_new_way' } : { subtype: 'elicitation', mcp_server_name: 'deploy', ...ASKS[what] } })
    return rid
  }
  const say = (text) => {
    keep({ type: 'assistant', uuid: 'a' + randomUUID() + ++n, message: { id: 'msg_' + randomUUID() + n, role: 'assistant', content: [{ type: 'text', text }] } })
  }
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type === 'control_response' && m.response.request_id.startsWith('ask')) {
        say(m.response.subtype === 'error' ? 'It was let go of.' : 'The server got ' + JSON.stringify(m.response.response) + '.')
        if (inTurn.delete(m.response.request_id)) out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      }
      if (m.type !== 'user') continue
      const text = m.message.content.map((c) => c.text ?? '').join('')
      keep({ type: 'user', uuid: 'u' + randomUUID() + ++n, message: { role: 'user', content: text } })
      out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
      const what = text.split(' ')[0]
      if (what === 'later') {
        // The server asks once the turn is over.
        say('It asks later.')
        out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
        setTimeout(() => ask('confirm'), 1500)
      } else inTurn.add(ask(what))
    }
  })
}
`)

const port = 20000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 'work', vendor: 'claude', cwd: work, title: 'work', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p_work', sessionId: 'work' } }],
  activeWorkbenchId: 'wb',
  settings: { mobile: true, commands: { claude: `node "${claude}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const opened = () => app.evaluate(() => globalThis.oyakataTestOpened)
const launch = (language) => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_MOBILE_PORT: String(port), OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig },
})

let app = await launch('en')
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  let box = page.locator('.pane .composer textarea').last()
  let card = page.locator('.pane .mcp-ask')
  const chat = () => page.locator('.pane .chat-list').innerText()
  const idle = () => page.locator('.pane .composer .stop').count().then((n) => n === 0)
  const send = async (text) => {
    await until(async () => (await box.isEnabled()) && (await idle()), 40_000)
    await box.fill(text)
    await box.press('Enter')
  }
  const shot = (name) => captureWindow(app, join(shotsDir, name))

  await send('form please')
  check('what an MCP server asks shows as a card', await until(async () => (await card.count()) === 1, 40_000), await page.locator('.pane .composer').innerText())
  if (await card.count()) {
  check('it names the server and says what it asks', (await card.innerText()).includes('The MCP server deploy asks') && (await card.innerText()).includes('Where should the site go?'), await card.innerText())
  check('with what a value starts as', (await card.getByLabel('Copies').inputValue()) === '2')
  await card.getByRole('button', { name: 'Submit' }).click()
  check('what is missing is said, and nothing is sent', await until(async () => (await card.locator('.mcp-ask-problem').count()) === 2) && !(await chat()).includes('The server got'))
  await card.getByLabel('Site name').fill('my-site')
  await card.getByLabel('Copies').fill('9')
  await card.getByRole('button', { name: 'Europe' }).click()
  await card.getByRole('button', { name: 'Yes', exact: true }).click()
  check('a number out of its range is said', await until(async () => (await card.locator('.mcp-ask-problem').allInnerTexts()).join() === 'Check this value.'))
  await shot('mcp-asks-1-form.png')
  await card.getByLabel('Copies').fill('3')
  await card.getByLabel('Copies').press('Enter')
  check('the server gets the values, each of its kind', await until(async () => (await chat()).includes('The server got {"action":"accept","content":{"name":"my-site","copies":3,"place":"eu","notify":true}}.')), (await chat()).slice(-300))
  check('and the card is gone', await until(async () => (await card.count()) === 0 && (await idle())))

  await send('confirm it')
  await card.waitFor()
  await shot('mcp-asks-2-confirm.png')
  await card.getByRole('button', { name: 'Decline' }).click()
  check('it can be declined', await until(async () => (await chat()).includes('The server got {"action":"decline"}.')), (await chat()).slice(-300))

  await send('confirm once more')
  await card.waitFor()
  await card.getByRole('button', { name: 'Dismiss' }).click()
  check('or closed without an answer', await until(async () => (await chat()).includes('The server got {"action":"cancel"}.')), (await chat()).slice(-300))

  await send('titled one')
  await card.waitFor()
  const titled = await card.innerText()
  check('the server keeps the name the person gave it, and all it says is there', titled.includes('The MCP server deploy asks') && ['Payments', 'Allow a transfer', 'To the shop', 'Go on?'].every((said) => titled.includes(said)), titled)
  await card.getByRole('button', { name: 'Decline' }).click()
  await until(async () => (await card.count()) === 0 && (await idle()))

  await send('page to open')
  await card.waitFor()
  check('a page’s address is shown, and it is not opened by itself', (await card.locator('.mcp-ask-url code').innerText()) === 'https://hosting.example/connect?id=1' && (await opened()) === undefined)
  await shot('mcp-asks-3-page.png')
  await card.getByRole('button', { name: 'Open page' }).click()
  check('pressed, it opens in the person’s browser and the server is told', await until(async () => (await opened()) === 'https://hosting.example/connect?id=1' && (await chat()).includes('The server got {"action":"accept"}.')), (await chat()).slice(-300))

  await send('long address')
  await card.waitFor()
  const host = await card.locator('.mcp-ask-url b').boundingBox()
  const around = await card.boundingBox()
  check('whose page it is stays in sight with a long address', (await card.locator('.mcp-ask-url b').innerText()) === 'hosting.example' && host.y >= around.y && host.y + host.height <= around.y + around.height && (await card.locator('.mcp-ask-url code').boundingBox()).height < 120)
  check('and a letter that cannot be seen as its code', (await card.innerText()).includes('Sign in<U+200B> here.'))
  await shot('mcp-asks-8-long.png')
  await card.getByRole('button', { name: 'Decline' }).click()

  await send('unknown shape')
  check('what the card cannot show is set aside, and the turn ends', await until(async () => (await chat()).split('The server got {"action":"cancel"}.').length === 3 && (await idle())) && (await card.count()) === 0, (await chat()).slice(-300))
  check('and the chat says that it was not answered', (await chat()).includes('The MCP server deploy asked for something that this chat cannot show'))
  await send('new kind')
  check('a request of a kind the app does not know is told so, and the turn ends', await until(async () => (await chat()).includes('It was let go of.') && (await idle())), (await chat()).slice(-300))
  check('and said in the chat once, with what it is called', (await chat()).split('Claude asked for something that this chat cannot show (ask_in_a_new_way), so it was not answered.').length === 2)
  await shot('mcp-asks-9-not-shown.png')

  // The phone, where the next ones are answered.
  await until(async () => (await fetch(base)).status === 200)
  const code = await page.evaluate(async () => (await window.oyakata.mobilePair())?.code)
  const opening = app.waitForEvent('window')
  const phoneId = await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, x: -32000, y: -32000, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    w.once('ready-to-show', () => w.showInactive())
    void w.loadURL(url)
    return w.id
  }, `${base}/#pair=${code}`)
  const phone = await opening
  await phone.locator('.phone-session .ps-title').getByText('work', { exact: true }).click()
  const phoneCard = phone.locator('.phone-chat .mcp-ask')
  await send('form for the phone')
  check('the phone shows the same card', await until(async () => (await phoneCard.innerText()).includes('The MCP server deploy asks')))
  const sizes = await phoneCard.locator('.approval-actions button, .question-option').evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right, r.height]))
  check('with buttons inside the page that a finger can press', sizes.every(([left, right, height]) => left >= 0 && right <= 390 && height >= 38), JSON.stringify(sizes))
  const line = await phoneCard.locator('.question-head > *').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => r.top + r.height / 2))
  check('with its server’s name and the way to close it on one line', Math.abs(line[0] - line[1]) < 2, line.join())
  const png = await app.evaluate(async ({ BrowserWindow }, id) => {
    const { webContents } = BrowserWindow.fromId(id)
    webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    return (await webContents.capturePage()).toPNG().toString('base64')
  }, phoneId)
  writeFileSync(join(shotsDir, 'mcp-asks-4-phone.png'), Buffer.from(png, 'base64'))
  await phoneCard.getByLabel('Site name').fill('from-phone')
  await phoneCard.getByRole('button', { name: 'America' }).click()
  await phoneCard.getByRole('button', { name: 'Submit' }).click()
  check('and answers it', await until(async () => (await chat()).includes('The server got {"action":"accept","content":{"name":"from-phone","copies":2,"place":"us"}}.')) && await until(async () => (await card.count()) === 0), (await chat()).slice(-300))
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), phoneId)

  await send('later')
  check('one asked between two turns shows too', await until(async () => (await card.count()) === 1))
  await card.getByRole('button', { name: 'Accept' }).click()
  check('and once answered, the session is not left working', await until(async () => (await chat()).includes('The server got {"action":"accept","content":{}}.')) && await until(async () => (await card.count()) === 0 && (await idle())) && (await page.locator('.pane .chat-working').count()) === 0)
  await app.close()

  // The same in Japanese, for its pictures.
  app = await launch('ja')
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar')
  box = page.locator('.pane .composer textarea').last()
  card = page.locator('.pane .mcp-ask')
  for (const [text, name] of [['form ja', 'mcp-asks-5-form-ja.png'], ['page ja', 'mcp-asks-6-page-ja.png'], ['confirm ja', 'mcp-asks-7-confirm-ja.png']]) {
    await send(text)
    const shown = await until(async () => (await card.innerText()).includes('MCP サーバー「deploy」からの質問'), 40_000)
    check(`in Japanese: ${text}`, shown)
    if (!shown) break
    await shot(name)
    await card.getByRole('button', { name: '拒否' }).click()
    await until(async () => (await card.count()) === 0 && (await idle()))
  }
  }
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)

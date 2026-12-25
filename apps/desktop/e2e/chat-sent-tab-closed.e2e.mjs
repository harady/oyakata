// End-to-end check of messages an agent had not read as the app closed, where no chat says so: their tab was closed, or
// the agent, started again, goes on with the turn that was cut off. The session is marked unread, and its chat says at
// once what was not delivered, to put back in the box. What was read is told of nowhere, and nothing is sent again: nor
// where the conversation was gone on from in a new one since, or has grown past the part of it that is read.
//
//   pnpm build && node e2e/chat-sent-tab-closed.e2e.mjs
//
// Hidden like layout.e2e.mjs. No real agent is started: the Claude Code stand-in logs each message it is given, and
// takes only those that do not say "unread" into the conversation, as an agent does that is still at the one before.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { questionsOf } from './dialogs.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const port = 20000 + Math.floor(Math.random() * 20000)
const endpoint = join(userData, 'sender.json')
const work = join(userData, 'work')
mkdirSync(work)
const log = join(userData, 'heard.log')
const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
if (process.env.OYAKATA_SESSION_ID === 's_sender') writeFileSync(${JSON.stringify(endpoint)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL }))
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
let id = after('--resume') ?? after('--session-id') ?? crypto.randomUUID()
const settings = after('--settings') ? JSON.parse(readFileSync(after('--settings'), 'utf8')) : {}
const hook = async (name, extra = {}) => {
  const url = settings.hooks?.[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// Each turn goes on until the app closes.
const given = (text) => {
  appendFileSync(${JSON.stringify(log)}, process.env.OYAKATA_SESSION_ID + ' ' + text.replace(/\\s+/g, ' ') + '\\n')
  if (text.includes('unread')) return
  mkdirSync(folder, { recursive: true })
  if (text === 'Begin anew') id = crypto.randomUUID()
  // More than the end of a conversation that is read at first (END_BYTES in chatRead.ts).
  if (text === 'Grow long') for (let i = 0; i < 90; i++) appendFileSync(join(folder, id + '.jsonl'), JSON.stringify({ type: 'assistant', uuid: crypto.randomUUID(), sessionId: id, timestamp: new Date().toISOString(), message: { role: 'assistant', id: 'msg_' + i, content: [{ type: 'text', text: 'word '.repeat(20_000) }] } }) + '\\n')
  appendFileSync(join(folder, id + '.jsonl'), JSON.stringify({ type: 'user', uuid: crypto.randomUUID(), sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: 'user', content: text } }) + '\\n')
  void hook('UserPromptSubmit', { prompt: text })
}
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let end
  while ((end = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, end))
    rest = rest.slice(end + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
    if (m.type === 'user') given(typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join(''))
  }
}).on('end', () => process.exit(0))
`)
const session = (id, title) => ({ id, vendor: 'claude', cwd: work, title, createdAt: 1, view: 'chat', chatOnly: true })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [session('s_here', 'Here'), session('s_closed', 'Tab closed'), session('s_read', 'Release notes'), session('s_on', 'Goes on'), session('s_phone', 'Phone'), session('s_anew', 'Moved on'), session('s_long', 'Grown'), session('s_sender', 'Sender')],
  workbenches: [
    { id: 'wb_here', name: 'Here now', layout: { kind: 'pane', id: 'p_here', sessionId: 's_here' } },
    { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_away', sessionId: 's_closed', tabs: ['s_closed', 's_read', 's_on', 's_phone', 's_anew', 's_long', 's_sender'] } },
  ],
  activeWorkbenchId: 'wb_away',
  settings: { mobile: true, trustedFolders: [work], commands: { claude: `node "${agent}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const heard = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
const times = (line) => heard().filter((l) => l === line).length
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const mobile = {
  OYAKATA_MOBILE_PORT: String(port),
  OYAKATA_TEST_TAILSCALE: JSON.stringify({ installed: true, running: true, host: 'desk.example.ts.net', ownerLogin: 'owner@example.com', httpsReady: true }),
}
const start = async (language = 'en') => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: { ...env, ...mobile, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
  })
  const page = await app.firstWindow()
  await page.locator('.workbench-list .workbench').first().waitFor({ timeout: 40_000 })
  return { app, page }
}

let { app, page } = await start()
const row = (id) => page.locator(`.project .session[data-session-id=${id}]`).first()
const unread = async (id) => (await row(id).getAttribute('class')).split(' ').includes('unread')
const cards = () => page.locator('.chat-sent-card')
const mail = async (text) => {
  const { url } = JSON.parse(readFileSync(endpoint, 'utf8'))
  if (new URL(url).hostname !== '127.0.0.1') throw Error('Expected the test agent on this computer')
  const reply = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's_sender', args: ['session', 'send', '--to', 'Release notes', '--message', text] }),
  })
  return (await reply.json()).ok
}
const notices = () => heard().filter((line) => line.startsWith('s_sender [Oyakata:') && line.includes('自動では送り直していません'))
try {
  const send = async (words, surface = page) => {
    const box = surface.locator('.composer textarea:visible')
    await box.fill(words)
    await box.press('Enter')
  }
  for (const [id, title] of [['s_sender', 'Sender'], ['s_phone', 'Phone'], ['s_anew', 'Moved on'], ['s_long', 'Grown'], ['s_on', 'Goes on'], ['s_closed', 'Tab closed'], ['s_read', 'Release notes']]) {
    await page.locator('.pane .tab', { hasText: title }).click()
    await send(`Start with ${id}`)
    await until(() => times(`${id} Start with ${id}`) === 1)
    await until(async () => (await row(id).locator('.status').getAttribute('title')) === 'Working')
    if (id === 's_read' || id === 's_sender') continue
    if (['s_phone', 's_anew', 's_long'].includes(id)) {
      await page.keyboard.press(command('Control+W'))
      await until(async () => (await page.locator('.pane .tab', { hasText: title }).count()) === 0)
      continue
    }
    await send(`Left unread by ${id}`)
    check(`the agent of ${title} is given both`, await until(() => times(`${id} Left unread by ${id}`) === 1), heard().join(' | '))
    if (id === 's_on') continue
    await page.keyboard.press(command('Control+W'))
    await until(async () => (await page.locator('.pane .tab', { hasText: title }).count()) === 0)
  }
  // One sent and its tab closed before the chat has shown it: it was read.
  await page.locator('.pane .tab', { hasText: 'Release notes' }).click()
  await send('And this one too')
  await page.keyboard.press(command('Control+W'))
  await until(() => times('s_read And this one too') === 1)
  // Neither destination has a chat open on the computer.
  let code
  if (!await until(async () => !!(code = (await page.evaluate(() => window.oyakata.mobilePair()))?.code))) throw Error('No pairing code')
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ width: 390, height: 844, show: false, skipTaskbar: true, focusable: false, webPreferences: { backgroundThrottling: false } })
    void w.loadURL(url)
  }, 'http://127.0.0.1:' + port + '/#pair=' + code)
  const phone = await opened
  await phone.locator('.phone-session', { hasText: 'Phone' }).first().click()
  for (const text of ['Phone recorded', 'Phone unread']) {
    await send(text, phone)
    check(text + ' reached the agent', await until(() => times('s_phone ' + text) === 1))
    if (text === 'Phone recorded') {
      // The agent hears it before the phone has the reply to its first send.
      await phone.locator('.phone-chat').getByText(text, { exact: true }).first().waitFor()
      await phone.locator('.chat-sent-card').waitFor({ state: 'detached' })
    }
  }
  for (const [id, title, then] of [['s_anew', 'Moved on', 'Begin anew'], ['s_long', 'Grown', 'Grow long']]) {
    await phone.getByRole('button', { name: 'Back', exact: true }).click()
    await phone.locator('.phone-session', { hasText: title }).first().click()
    for (const text of [`Read by ${id}`, then]) {
      await send(text, phone)
      check(`${text} reached the agent`, await until(() => times(`${id} ${text}`) === 1), heard().join(' | '))
      await phone.locator('.phone-chat').getByText(text, { exact: true }).first().waitFor()
      await phone.locator('.chat-sent-card').waitFor({ state: 'detached' })
    }
    const kept = await page.evaluate((id) => JSON.parse(localStorage.getItem('oyakata.sentCards') ?? '{}')[id]?.map((c) => c.text) ?? [], id)
    console.log(`kept for ${id}: ${JSON.stringify(kept)}`)
  }
  for (const text of ['Mail recorded', 'Mail unread']) {
    check(text + ' was accepted', await mail(text))
    check(text + ' reached the agent', await until(() => heard().some((line) => line.startsWith('s_read ') && line.endsWith(text))))
  }
  await phone.close()
  await page.locator('.workbench-list .workbench', { hasText: 'Here now' }).click()

  const questions = questionsOf(page)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Quit anyway?' })
  await page.evaluate(() => void window.oyakata.menuAction('quit'))
  check('quitting says that what was not read is not sent again', await until(async () => (await questions.asked()).some((q) => q.includes('Messages not read yet are not sent again.'))), (await questions.asked()).join(' | '))
  await questions.sayNoTo(null)
} finally {
  await closeApp(app)
}

// The sender's notice can be prepared before a window is open. Use a different language at restart.
;({ app, page } = await start('ja'))
try {
  check('opened again, the session whose tab was closed is unread', await until(() => unread('s_closed')), await row('s_closed').getAttribute('class'))
  check('the other goes on with its turn', await until(() => heard().filter((l) => l.startsWith('s_on')).length === 3, 60_000), heard().join(' | '))
  await until(async () => (await row('s_on').locator('.status').getAttribute('title')) === '作業中')
  await row('s_on').click()
  check('and says what was not delivered while it works', await until(async () => (await cards().allInnerTexts()).some((c) => c.includes('届いていないようです') && c.includes('Left unread by s_on')), 6_000), (await cards().allInnerTexts()).join(' | '))
  check('it works still', (await row('s_on').locator('.status').getAttribute('title')) === '作業中')
  check('one whose messages were all read is not unread', !(await unread('s_read')), await row('s_read').getAttribute('class'))
  for (const [id, last] of [['s_anew', 'Begin anew'], ['s_long', 'Grow long']]) {
    check(`${id}, whose phone messages were all read, is not unread`, !(await unread(id)), await row(id).getAttribute('class'))
    await row(id).click()
    await page.locator('.chat').getByText(last, { exact: true }).waitFor({ timeout: 20_000 })
    // Longer than a chat waits before it says that one was not delivered.
    await new Promise((r) => setTimeout(r, 10_000))
    check(`nor does ${id} say that one was not delivered`, (await cards().count()) === 0, (await cards().allInnerTexts()).join(' | '))
  }
  await row('s_closed').click()
  check('the closed one says so as it is opened', await until(async () => (await cards().allInnerTexts()).some((c) => c.includes('届いていないようです') && c.includes('Left unread by s_closed')), 3_000), (await cards().allInnerTexts()).join(' | '))
  check('only of the one not read', (await cards().count()) === 1, (await cards().allInnerTexts()).join(' | '))
  await cards().getByRole('button', { name: '入力欄に戻す' }).click()
  check('it can be put back in the box', (await page.locator('.composer textarea:visible').inputValue()).includes('Left unread by s_closed') && (await cards().count()) === 0)
  await row('s_read').click()
  await page.locator('.chat').getByText('And this one too').waitFor({ timeout: 10_000 })
  check('nothing is said of what was read', (await cards().count()) === 0, (await cards().allInnerTexts()).join(' | '))
  check('the phone message marks its session unread on the computer', await until(() => unread('s_phone')))
  await row('s_phone').click()
  check('only the missing phone message is offered', await until(async () => {
    const texts = await cards().allInnerTexts()
    return texts.length === 1 && texts[0].includes('届いていないようです') && texts[0].includes('Phone unread')
  }), (await cards().allInnerTexts()).join(' | '))
  if (await cards().count() === 1) {
    await cards().getByRole('button', { name: '入力欄に戻す' }).click()
    check('the phone text goes back into the box', (await page.locator('.composer textarea:visible').inputValue()) === 'Phone unread')
  }
  await row('s_sender').click()
  check('the sender alone hears about the missing message', await until(() => notices().length > 0), heard().join(' | '))
  check('just the recipient and time, once, without the body', notices().length === 1 && /\d+時\d+分に"Release notes"へ送った文は、読まれないまま相手が終わったようです。/.test(notices()[0]) && !notices()[0].includes('Mail unread'))
  const notice = page.locator('.chat-user-text', { hasText: '自動では送り直していません' })
  await notice.waitFor({ timeout: 10_000 })
  await notice.screenshot({ path: join(appDir, '../../.scratch/e2e/mail-at-restart-ja.png') })
  check('nothing was sent twice', new Set(heard()).size === heard().length, heard().join(' | '))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

// End-to-end check of messages an agent had not read as the app closed, where no chat says so: their tab was closed, or
// the agent, started again, goes on with the turn that was cut off. The session is marked unread, and its chat says at
// once what was not delivered, to put back in the box. What was read is told of nowhere, and nothing is sent again.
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
const work = join(userData, 'work')
mkdirSync(work)
const log = join(userData, 'heard.log')
const agent = join(userData, 'stand-in.mjs')
writeFileSync(agent, `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.333 (Claude Code)')
  process.exit(0)
}
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const id = after('--resume') ?? after('--session-id') ?? crypto.randomUUID()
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
  sessions: [session('s_here', 'Here'), session('s_closed', 'Tab closed'), session('s_read', 'All read'), session('s_on', 'Goes on')],
  workbenches: [
    { id: 'wb_here', name: 'Here now', layout: { kind: 'pane', id: 'p_here', sessionId: 's_here' } },
    { id: 'wb_away', name: 'Away', layout: { kind: 'pane', id: 'p_away', sessionId: 's_closed', tabs: ['s_closed', 's_read', 's_on'] } },
  ],
  activeWorkbenchId: 'wb_away',
  settings: { commands: { claude: `node "${agent}"` } },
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
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const start = async () => {
  const app = await electron.launch({
    executablePath: createRequire(join(appDir, 'package.json'))('electron'),
    args: [...rootArgs, appDir],
    env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
  })
  const page = await app.firstWindow()
  await page.locator('.workbench-list .workbench').first().waitFor({ timeout: 40_000 })
  return { app, page }
}

let { app, page } = await start()
const row = (id) => page.locator(`.project .session[data-session-id=${id}]`).first()
const unread = async (id) => (await row(id).getAttribute('class')).split(' ').includes('unread')
const cards = () => page.locator('.chat-sent-card')
try {
  const send = async (words) => {
    const box = page.locator('.composer textarea:visible')
    await box.fill(words)
    await box.press('Enter')
  }
  for (const [id, title] of [['s_on', 'Goes on'], ['s_closed', 'Tab closed'], ['s_read', 'All read']]) {
    await page.locator('.pane .tab', { hasText: title }).click()
    await send(`Start with ${id}`)
    await until(() => times(`${id} Start with ${id}`) === 1)
    if (id === 's_read') continue
    await until(async () => (await row(id).locator('.status').getAttribute('title')) === 'Working')
    await send(`Left unread by ${id}`)
    check(`the agent of ${title} is given both`, await until(() => times(`${id} Left unread by ${id}`) === 1), heard().join(' | '))
    if (id === 's_on') continue
    await page.keyboard.press(command('Control+W'))
    await until(async () => (await page.locator('.pane .tab', { hasText: title }).count()) === 0)
  }
  // One sent and its tab closed before the chat has shown it: it was read.
  await page.locator('.pane .tab', { hasText: 'All read' }).click()
  await send('And this one too')
  await page.keyboard.press(command('Control+W'))
  await until(() => times('s_read And this one too') === 1)
  await page.locator('.workbench-list .workbench', { hasText: 'Here now' }).click()

  const questions = questionsOf(page)
  await page.evaluate(() => { globalThis.oyakataTestSayNoTo = 'Quit anyway?' })
  await page.evaluate(() => void window.oyakata.menuAction('quit'))
  check('quitting says that what was not read is not sent again', await until(async () => (await questions.asked()).some((q) => q.includes('Messages not read yet are not sent again.'))), (await questions.asked()).join(' | '))
} finally {
  await closeApp(app)
}

;({ app, page } = await start())
try {
  check('opened again, the session whose tab was closed is unread', await until(() => unread('s_closed')), await row('s_closed').getAttribute('class'))
  check('the other goes on with its turn', await until(() => heard().filter((l) => l.startsWith('s_on')).length === 3, 60_000), heard().join(' | '))
  await until(async () => (await row('s_on').locator('.status').getAttribute('title')) === 'Working')
  await row('s_on').click()
  check('and says what was not delivered while it works', await until(async () => (await cards().allInnerTexts()).some((c) => c.includes('Not delivered?') && c.includes('Left unread by s_on')), 6_000), (await cards().allInnerTexts()).join(' | '))
  check('it works still', (await row('s_on').locator('.status').getAttribute('title')) === 'Working')
  check('one whose messages were all read is not unread', !(await unread('s_read')), await row('s_read').getAttribute('class'))
  await row('s_closed').click()
  check('the closed one says so as it is opened', await until(async () => (await cards().allInnerTexts()).some((c) => c.includes('Not delivered?') && c.includes('Left unread by s_closed')), 3_000), (await cards().allInnerTexts()).join(' | '))
  check('only of the one not read', (await cards().count()) === 1, (await cards().allInnerTexts()).join(' | '))
  await cards().getByRole('button', { name: 'Put back in the box' }).click()
  check('it can be put back in the box', (await page.locator('.composer textarea:visible').inputValue()).includes('Left unread by s_closed') && (await cards().count()) === 0)
  await row('s_read').click()
  await page.locator('.chat').getByText('And this one too').waitFor({ timeout: 10_000 })
  check('nothing is said of what was read', (await cards().count()) === 0, (await cards().allInnerTexts()).join(' | '))
  check('nothing was sent twice', new Set(heard()).size === heard().length, heard().join(' | '))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

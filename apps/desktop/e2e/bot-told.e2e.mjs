// End-to-end check of what a bot asked to be told of: a session it watches and one it started with
// --report, asked in its work conversation, are told to the bot. So they reach the conversation
// that has taken that one's place on a new day, and are still told after the app is started again.
//
//   pnpm build && node e2e/bot-told.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that speaks its stream mode, calls
// the hooks the app gives it as a turn starts and ends, and keeps what it is given. Hidden like
// layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true
  return false
}
const read = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const data = tempFolder()
const work = join(data, 'work')
mkdirSync(work, { recursive: true })

/** Claude Code in its stream mode: it keeps each message it is given, one JSON line each. */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = ${JSON.stringify(data)}
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(data, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID, pid: process.pid }))
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...more }) }).catch(() => {}) : Promise.resolve()
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, process.env.OYAKATA_SESSION_ID + '.heard'), JSON.stringify(text) + '\\n')
    await hook('UserPromptSubmit', { prompt: text })
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
    await hook('Stop')
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  }
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_plain', vendor: 'claude', title: 'Plain chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_plain' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

/** What a session was given, one message each. */
const heard = (id) => read(join(data, `${id}.heard`)).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))

const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_BOT_GATHER_MS: '2000', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
/** The app's command, as the session `id`, at its address since `after` (it is another each time the app starts). */
const commandOf = async (id, after = '') => {
  const file = join(data, `where-${id}.json`)
  await until(() => read(file) && read(file) !== after, 40_000)
  const where = JSON.parse(read(file))
  return async (...args) => (await fetch(where.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: where.session, args }) })).json()
}
let app = await launch()
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const bot = (await page.evaluate(() => window.oyakata.createBot({ name: 'News', role: 'Read the news.', projects: [], vendor: 'claude' }))).bot
  const openBot = async () => {
    const row = page.locator('.side-section.bots button.workbench.bot', { hasText: 'News' })
    await until(async () => (await row.count()) === 1)
    await row.click()
  }
  const workId = async () => (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)?.workSessionId
  /** The clock of the app's main process moved on, also past the limit of messages in a minute. */
  const later = (ms) => app.evaluate((_electron, ms) => {
    const now = Date.now
    Date.now = () => now() + ms
  }, ms)
  await openBot()
  let asPlain = await commandOf('s_plain')
  check('(the bot is known to the app’s command)', await until(async () => (await asPlain('session', 'list')).message?.includes('News')))
  await asPlain('session', 'send', '--to', 'News', 'Start.')
  check('(it has a work conversation)', await until(async () => heard((await workId()) ?? '-').length === 1, 60_000))
  const first = await workId()
  const asFirst = await commandOf(first)

  const watching = await asFirst('session', 'watch', 'Plain chat')
  check('a watch asked in it is the bot’s, and says so', watching.ok === true && /you are given it with what else comes in for you$/.test(watching.message), JSON.stringify(watching))
  const started = await asFirst('session', 'new', '--agent', 'claude', '--name', 'Kid', '--cwd', work, '--report')
  check('(it starts a session that reports)', started.ok === true, JSON.stringify(started))

  // A new day: another work conversation takes its place.
  await later(24 * 3_600_000)
  await asPlain('session', 'send', '--to', 'News', 'A new day.')
  check('(on a new day it has another)', await until(async () => (await workId()) !== first && heard(await workId()).some((t) => t.includes('A new day.')), 60_000))
  const second = await workId()
  let asSecond = await commandOf(second)
  const told = (id, what) => heard(id).filter((t) => t.includes(what)).length
  const WATCHED = 'the session "Plain chat" (Claude) you watch finished its turn'
  const REPORTED = 'the session "Kid" (Claude) you started finished its turn'
  await asSecond('session', 'send', '--to', 'Plain chat', 'One.')
  await asSecond('session', 'send', '--to', 'Kid', 'One.')
  check('what it watched is told to the new one', await until(() => told(second, WATCHED) === 1, 30_000), JSON.stringify(heard(second)))
  check('and what it started', await until(() => told(second, REPORTED) === 1, 30_000), JSON.stringify(heard(second)))

  // Watched again, and the app started again.
  await later(61_000)
  const ownHome = await asSecond('session', 'watch', 'News')
  check('it may not watch the bot’s own conversation with the person', ownHome.ok === false && /its own conversations/.test(ownHome.message), JSON.stringify(ownHome))
  check('(it watches again)', (await asSecond('session', 'watch', 'Plain chat')).ok === true)
  const whereSecond = read(join(data, `where-${second}.json`))
  const wherePlain = read(join(data, 'where-s_plain.json'))
  await app.close()
  // Its work conversation started on the day the clock was moved to: today's, for the app started again.
  const wakesFile = join(data, 'bot-wakes.json')
  const wakes = JSON.parse(read(wakesFile))
  wakes.bots[bot.id].workStartedAt = Date.now()
  wakes.bots[bot.id].wakes = []
  writeFileSync(wakesFile, JSON.stringify(wakes))
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  // Sent to the row itself: a click waits for the row to hold still for two frames, which a window out of sight may not draw.
  for (const title of ['Kid', 'Plain chat']) await page.locator('.sidebar-list').getByText(title, { exact: true }).first().dispatchEvent('click')
  asPlain = await commandOf('s_plain', wherePlain)
  await asPlain('session', 'send', '--to', 'Kid', 'Two.')
  check('started again, what it started still reports', await until(() => told(second, REPORTED) === 2, 60_000), JSON.stringify(heard(second)))
  asSecond = await commandOf(second, whereSecond)
  await asSecond('session', 'send', '--to', 'Plain chat', 'Two.')
  check('and what it watched is told', await until(() => told(second, WATCHED) === 2, 60_000), JSON.stringify(heard(second)))
  await asSecond('session', 'send', '--to', 'Plain chat', 'Three.')
  await until(() => heard('s_plain').some((t) => t.includes('Three.')))
  await sleep(6_000)
  check('once: not for the turn after', told(second, WATCHED) === 2, String(told(second, WATCHED)))

  // A bot is also named by its own name, once no session has it.
  await later(61_000)
  const renamed = await asPlain('session', 'rename', '--session', 'News', 'Morning read')
  // The command is answered by the window; the main process reads the new name from the state saved just after.
  const named = async (title) => (await asPlain('session', 'list')).message?.includes(title)
  check('(the bot’s conversation is renamed)', renamed.ok === true && await until(() => named('Morning read')), JSON.stringify(renamed))
  const itself = await asSecond('session', 'send', '--to', 'News', 'To myself.')
  check('a bot cannot send to itself by its name', itself.ok === false && /cannot send to itself/.test(itself.message), JSON.stringify(itself))
  const byName = await asPlain('session', 'send', '--to', 'News', 'By its name.')
  check('a message to the bot’s name is kept for it', byName.ok === true && /^Kept for the bot "News"/.test(byName.message), JSON.stringify(byName))
  check('and wakes it', await until(async () => heard((await workId()) ?? '-').some((t) => t.includes('By its name.')), 60_000))
  const taken = await asPlain('session', 'rename', '--session', 'Kid', 'News')
  check('(another session takes the name)', taken.ok === true && await until(async () => !(await named('Kid'))), JSON.stringify(taken))
  await later(61_000)
  const toSession = await asPlain('session', 'send', '--to', 'News', 'For the session.')
  check('a session of that name gets it instead', toSession.ok === true && !/Kept for the bot/.test(toSession.message), JSON.stringify(toSession))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

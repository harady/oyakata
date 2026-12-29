// End-to-end check of bots waking by themselves: messages another session sends a bot are kept,
// not typed into its conversation with the person, and given together, once they have waited, to a
// work conversation of its own, made in its folder and listed nowhere. Past its wakes for the day
// it waits for tomorrow, or for more the person allows; a work conversation that cannot start
// three times pauses it, saying why, in its row and in Your turn. On a new day a new work
// conversation takes the place of the last, which is stopped; not while the last is at work, also
// when that began as the new one was made ready, nor while it is shown in a pane. What a usage limit
// stopped is given to it again once the limit resets, once; stopped twice, it waits in Your turn. What
// the person wrote in its work conversation themselves is gone on with there, as in any chat.
//
//   pnpm build && node e2e/bot-wakes.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that speaks its stream mode, keeps
// what it is given, and says where the app's command answers. What comes in waits 2 s, not 10 min
// (OYAKATA_TEST_BOT_GATHER_MS). Hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { advancePageTime } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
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
// The app's own clock is moved past the minute the send limit counts, rather than waiting it out.
const overTheMinute = () => app.evaluate(() => {
  const now = Date.now
  Date.now = () => now() + 61_000
})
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
const failFlag = join(data, 'fail-in-bot-folders')

/** Claude Code in its stream mode: it keeps each message it is given, one JSON line each. */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = ${JSON.stringify(data)}
// Told to by the check, an agent started in a bot's folder fails at once.
if (existsSync(join(data, 'fail-in-bot-folders')) && /[\\\\/]bots[\\\\/]/.test(process.cwd())) process.exit(1)
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(data, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID, pid: process.pid }))
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
// A turn's start and end are told by the hooks the app gives it, as by Claude Code.
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in', ...more }) }).catch(() => {}) : Promise.resolve()
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
// What it was given is kept in the conversation's record, as Claude Code keeps it, for the chat to show.
const idAt = Math.max(args.indexOf('--session-id'), args.indexOf('--resume'))
const record = (message) => {
  if (idAt < 0) return
  const folder = join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  appendFileSync(join(folder, args[idAt + 1] + '.jsonl'), JSON.stringify({ type: 'user', uuid: 'u' + Date.now(), timestamp: new Date().toISOString(), sessionId: args[idAt + 1], cwd: process.cwd(), message }) + '\\n')
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    if (m.type !== 'user') continue
    const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync(join(data, process.env.OYAKATA_SESSION_ID + '.heard'), JSON.stringify(text) + '\\n')
    record(m.message)
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
    // Told to by the check, its turns end as Claude Code's do when it is not signed in.
    if (existsSync(join(data, 'signed-out'))) {
      const said = 'Not logged in · Please run /login'
      out({ type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { id: 'msg_' + Date.now(), model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: said }] } })
      void hook('StopFailure', { error: 'authentication_failed' }).then(() => out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', api_error_status: null, result: said }))
      continue
    }
    // Told to, its usage limit stops it: the file says when that resets.
    if (existsSync(join(data, 'limited'))) {
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Number(readFileSync(join(data, 'limited'), 'utf8')) } })
      out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
      continue
    }
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_' + Date.now() } } })
    const end = () => out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    // Told to, it stays at work until the check says.
    if (!text.includes('Stay at work.')) end()
    else {
      void hook('UserPromptSubmit', { prompt: text })
      const look = setInterval(() => existsSync(join(data, 'work-over')) && (clearInterval(look), hook('Stop').then(end)), 100)
    }
  }
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_plain', vendor: 'claude', title: 'Plain chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 1 }, { id: 's_auto', vendor: 'claude', title: 'Auto chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 2, launch: { permission: 'auto' }, chosenPermission: 'auto' }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'split', id: 'sp_0', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p_0', sessionId: 's_plain' }, { kind: 'pane', id: 'p_1', sessionId: 's_auto' }] } }],
  activeWorkbenchId: 'wb_main',
  // Chats go on by themselves after a usage limit: a bot is woken for it, and not told to twice.
  settings: { continueLimitedChats: true, commands: { claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

/** What a session was given, one message each. */
const heard = (id) => read(join(data, `${id}.heard`)).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_BOT_GATHER_MS: '2000', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const made = await page.evaluate(() => window.oyakata.createBot({ name: 'News', role: 'Read the news.', projects: [], vendor: 'claude' }))
  check('a bot is made', made.ok, JSON.stringify(made))
  const bot = made.bot
  // Opened, as when made on the page: its conversation with the person is in the app's state.
  const openBot = async (name) => {
    const row = page.locator('.side-section.bots button.workbench.bot', { hasText: name })
    await until(async () => (await row.count()) === 1)
    await row.click()
    return until(async () => (await row.getAttribute('aria-current')) === 'true')
  }
  check('its workbench opens', await openBot('News'))
  // The plain chat is shown, so it starts, and says where the app's command answers.
  const whereFile = join(data, 'where-s_plain.json')
  check('the plain chat can use the app’s command', await until(() => existsSync(whereFile), 30_000))
  const where = JSON.parse(read(whereFile))
  const asPlain = async (...args) => (await fetch(where.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: where.session, args }) })).json()

  // The app's command knows a bot once the page has made its conversation.
  const known = (name) => until(async () => (await asPlain('session', 'list')).message?.includes(name))
  check('(the bot is known to the app’s command)', await known('News'))

  // Two messages, sent while its conversation is not running, are kept and given together.
  const first = await asPlain('session', 'send', '--to', 'News', 'The build is green.')
  check('a message to a bot not running is kept for it, saying so', first.ok === true && /^Kept for the bot "News": it is given what comes in for it together, within about 1 minute$/.test(first.message), JSON.stringify(first))
  const waited = await asPlain('session', 'send', '--to', 'News', '--wait', 'Answer me now.')
  check('a bot is not waited for (--wait): it is given messages later', waited.ok === false && /send without --wait/.test(waited.message), JSON.stringify(waited))
  const second = await asPlain('session', 'send', '--to', 'News', 'The docs are out.')
  check('and so is the next', second.ok === true, JSON.stringify(second))
  const botNow = async () => (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)
  check('once they have waited, the bot is given a work conversation', await until(async () => !!(await botNow())?.workSessionId, 20_000))
  const workId = (await botNow()).workSessionId
  check('which is given both together, in one message', await until(() => heard(workId).length === 1, 30_000) &&
    /2 things came in for you/.test(heard(workId)[0]) && heard(workId)[0].includes('The build is green.') && heard(workId)[0].includes('The docs are out.') && heard(workId)[0].includes('"Plain chat" (session s_plain)'), JSON.stringify(heard(workId)))
  check('and starts in the bot’s folder', existsSync(join(bot.folder, 'AGENTS.md')))
  check('its conversation with the person is given nothing', heard(bot.homeSessionId).length === 0)
  const listed = await page.locator('.sidebar-list').innerText()
  check('the work conversation is listed nowhere', !listed.includes('News · Work'), listed.slice(0, 300))
  const info = async () => (await page.evaluate(() => window.oyakata.botWakes()))[bot.id]
  // Its turns are not the person's: not in Your turn.
  await sleep(1_000)
  const turnBox = page.getByRole('dialog', { name: 'Your turn' })
  // With nothing for the person, there is no Your turn to open.
  let turnText = ''
  if (await page.locator('.sidebar .side-turn').count()) {
    await page.locator('.sidebar .side-turn').click()
    turnText = await turnBox.innerText()
  }
  check('the work conversation’s turn is not in Your turn', !turnText.includes('News · Work'), turnText.slice(0, 200))
  await page.keyboard.press('Escape')
  check('the wake is counted, and nothing is left kept', await until(async () => (await info())?.wakes === 1 && (await info())?.kept === 0), JSON.stringify(await info()))

  // Past its wakes for the day, it waits; more allowed, it wakes again, in the same work conversation.
  await page.evaluate((id) => window.oyakata.updateBot(id, { limits: { wakesPerDay: 1 } }), bot.id)
  const third = await asPlain('session', 'send', '--to', 'News', 'Third.')
  check('past its wakes for today, a message is kept for tomorrow', third.ok === true && /tomorrow/.test(third.message), JSON.stringify(third))
  // Messages to a bot count as any: a fourth within the minute is refused.
  const fourth = await asPlain('session', 'send', '--to', 'News', 'One too many.')
  check('a fourth message within a minute is refused, as to any session', fourth.ok === false && /in the last minute/.test(fourth.message), JSON.stringify(fourth))
  await sleep(4_000)
  check('and not given', heard(workId).length === 1 && (await info())?.stop?.kind === 'limit' && (await info())?.kept === 1, JSON.stringify(await info()))
  const newsRow = page.locator('.side-section.bots button.workbench.bot', { hasText: 'News' })
  check('its row says it has used its wakes for today', await until(async () => (await newsRow.innerText()).includes('Used its wakes for today')), await newsRow.innerText())
  await captureWindow(app, join(shotsDir, 'bot-wakes-limit.png'))
  await newsRow.click({ button: 'right' })
  const menu = page.locator('.options-menu.tab-menu')
  check('its menu offers ten more wakes today', await until(async () => (await menu.locator('.menu-item').allInnerTexts()).join('|') === 'Show in this workbench|Open its work conversation|New conversation|New task|Bot settings…|Allow 10 more wakes today|Remove bot…'), (await menu.locator('.menu-item').allInnerTexts()).join('|'))
  await menu.getByRole('menuitem', { name: 'Allow 10 more wakes today' }).click()
  check('ten more allowed today, it is given what was kept', await until(() => heard(workId).length === 2 && heard(workId)[1].includes('Third.'), 30_000), JSON.stringify(heard(workId)))
  check('in the same work conversation', (await botNow()).workSessionId === workId)
  check('and its row says how many more times it may wake today', await until(async () => (await newsRow.innerText()).includes('9 wakes left today')), await newsRow.innerText())

  // A work conversation that cannot start (its folder gone): three failed wakes pause the bot, saying why.
  // Its conversation with the person fails to start here, so nothing runs in its folder to keep it.
  writeFileSync(failFlag, '')
  const desk = (await page.evaluate(() => window.oyakata.createBot({ name: 'Desk', role: '', projects: [], vendor: 'claude' }))).bot
  check('(another bot, opened)', await openBot('Desk') && await known('Desk'))
  const deskRole = readFileSync(join(desk.folder, 'AGENTS.md'), 'utf8')
  check('its role file lists the other bot, and how to hand work to it', deskRole.includes('- "News": Read the news.') && deskRole.includes('oyakata session send --to'), deskRole)
  await sleep(3_000)
  rmSync(desk.folder, { recursive: true, force: true, maxRetries: 10 })
  check('(its folder removed)', !existsSync(desk.folder))
  const deskInfo = async () => (await page.evaluate(() => window.oyakata.botWakes()))[desk.id]
  const deskNow = async () => (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === desk.id)
  // The minute of the messages above over first.
  await overTheMinute()
  const started = Date.now()
  await asPlain('session', 'send', '--to', 'Desk', 'Fourth.')
  check('three failed wakes pause the bot', await until(async () => (await deskNow())?.paused === true, 60_000), `${JSON.stringify(await deskInfo())} after ${Math.round((Date.now() - started) / 1000)} s`)
  console.log(`(paused after ${Math.round((Date.now() - started) / 1000)} s)`)
  check('saying why', typeof (await deskInfo())?.failed === 'string' && (await deskInfo()).stop?.kind === 'paused', JSON.stringify(await deskInfo()))
  check('and what came in is still kept', (await deskInfo())?.kept === 1, JSON.stringify(await deskInfo()))
  const deskRow = page.locator('.side-section.bots button.workbench.bot', { hasText: 'Desk' })
  check('its row says it is paused', await until(async () => (await deskRow.innerText()).includes('Paused')), await deskRow.innerText())
  // Your turn has it, saying why, to be resumed or kept paused.
  const turnButton = page.locator('.sidebar .side-turn')
  check('it is in Your turn', await until(async () => (await turnButton.count()) === 1), await turnButton.innerText().catch(() => 'none'))
  await turnButton.click()
  const pausedRow = turnBox.locator('.turn-list > li', { hasText: 'Desk' })
  await pausedRow.locator('.turn-pick').click()
  check('as a paused bot, saying why', await until(async () => (await pausedRow.locator('.turn-meta').innerText().catch(() => '')).includes('Paused') && (await pausedRow.locator('.turn-done').innerText().catch(() => '')).startsWith('It could not wake by itself three times in a row: ')), await pausedRow.innerText().catch(() => 'no row'))
  await captureWindow(app, join(shotsDir, 'bot-wakes-paused-turn.png'))
  await pausedRow.getByRole('button', { name: 'Keep paused' }).click()
  check('kept paused there, it leaves Your turn and stays paused', await until(async () => (await pausedRow.count()) === 0) && (await deskNow())?.paused === true && (await deskInfo())?.failedSeen === true, JSON.stringify(await deskInfo()))
  await page.keyboard.press('Escape')
  // "Resume" from a window that still shows it is refused: it was kept paused since.
  const resumedLate = await page.evaluate(([id, at]) => window.oyakata.botFailureResume(id, at), [desk.id, (await deskInfo()).failedAt])
  check('resumed from an older showing after it was kept paused, it stays paused', resumedLate === false && (await deskNow())?.paused === true, String(resumedLate))
  rmSync(failFlag, { force: true })
  // Its settings saved, its folder is written again.
  await page.evaluate((id) => window.oyakata.updateBot(id, { role: 'Keep the desk.' }), desk.id)
  check('(its folder back)', existsSync(join(desk.folder, 'AGENTS.md')))
  // Unpaused by the person, it wakes again, its failures counted from none.
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: false }), desk.id)
  // Its failures count from none at once: paused by hand right away, it is not paused for them.
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: true }), desk.id)
  check('unpaused, its failures are let go at once', !(await deskInfo())?.failed, JSON.stringify(await deskInfo()))
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: false }), desk.id)
  check('unpaused, it is given what was kept', await until(async () => {
    const id = (await deskNow())?.workSessionId
    return !!id && heard(id).some((t) => t.includes('Fourth.'))
  }, 120_000), JSON.stringify(await deskInfo()))
  check('and is not paused', !(await deskNow())?.paused && !(await deskInfo())?.failed)

  // On a new day its work conversation is replaced: the last one is stopped, and the name the bot's
  // messages are answered to is the new one's.
  const running = (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const last = JSON.parse(read(join(data, `where-${workId}.json`)))
  check('(its work conversation runs)', running(last.pid))
  const nextDay = () => app.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 24 * 3_600_000
  })
  // The minute of the messages above over first.
  await overTheMinute()
  // The last one is given work as the new one is made ready (held there by the check).
  await app.evaluate(({ ipcMain }, folder) => {
    ipcMain.removeHandler('folder:missing')
    ipcMain.handle('folder:missing', async (_e, folders) => {
      if (folders.includes(folder)) globalThis.makingReady = true
      while (globalThis.makingReady && !globalThis.goOn) await new Promise((r) => setTimeout(r, 50))
      return []
    })
  }, bot.folder)
  await page.evaluate((id) => window.oyakata.updateBot(id, { limits: { wakesPerDay: 30 } }), bot.id)
  await nextDay()
  await asPlain('session', 'send', '--to', 'News · Work', 'A new day.')
  check('(a new work conversation is being made ready)', await until(() => app.evaluate(() => globalThis.makingReady === true), 30_000))
  const home = JSON.parse(read(join(data, `where-${(await botNow()).homeSessionId}.json`)))
  const own = await (await fetch(home.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: home.session, args: ['session', 'send', '--to', workId, 'Stay at work.'] }) })).json()
  check('(the last one is given work meanwhile)', own.ok === true && await until(() => heard(workId).some((t) => t.includes('Stay at work.'))), JSON.stringify(own))
  await sleep(1_000)
  await app.evaluate(() => void (globalThis.goOn = true))
  const nextId = async () => (await botNow()).workSessionId
  check('given work as the new one is made ready, the last one stays the bot’s', await until(async () => (await nextId()) === workId, 15_000), await nextId())
  await sleep(3_000)
  check('and goes on, what came in still kept', running(last.pid) && (await nextId()) === workId && (await info())?.kept === 1 && !heard(workId).some((t) => t.includes('A new day.')), JSON.stringify([await info(), heard(workId).slice(2)]))
  writeFileSync(join(data, 'work-over'), '')
  check('on a new day, it is given what came in a new work conversation', await until(async () => (await nextId()) !== workId && heard(await nextId()).some((t) => t.includes('A new day.')), 60_000), await nextId())
  check('the last one is stopped', await until(() => !running(last.pid), 15_000), String(last.pid))
  const again = await asPlain('session', 'send', '--to', 'News · Work', 'And again.')
  check('and one put away by the same name is not in the way of it', again.ok === true && /^Kept for the bot "News"/.test(again.message), JSON.stringify(again))

  // Shown in a pane on the next new day, it is not taken from there: it goes on as the bot's.
  const shownId = await nextId()
  check('(that is given to it)', await until(() => heard(shownId).some((t) => t.includes('And again.')), 30_000))
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', id), shownId)
  const inPane = async () => (JSON.parse(read(join(data, 'state.json')) || '{}').workbenches ?? []).some((w) => JSON.stringify(w.layout).includes(shownId))
  check('(the work conversation is opened in a pane)', await until(inPane, 15_000))
  await nextDay()
  await asPlain('session', 'send', '--to', 'News', 'Another day.')
  check('shown in a pane, it is given what comes in on a new day too', await until(() => heard(shownId).some((t) => t.includes('Another day.')), 30_000), JSON.stringify(heard(shownId)))
  check('and stays there', (await nextId()) === shownId && (await inPane()))

  // A scheduled task for a bot gives it its prompt, and the run says so; one for a bot that is gone fails.
  const botTask = (id, botId) => ({ id, name: 'Morning look', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: bot.folder, prompt: 'Look at the open items.', botId, createdAt: Date.now() })
  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), botTask('t_for_bot', bot.id))
  const givenRun = await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_bot'))
  check('a scheduled task for a bot is recorded as given to it', givenRun?.status === 'completed' && givenRun.detail === 'Given to the bot', JSON.stringify(givenRun))
  check('and the bot is given its prompt, named as a scheduled task', await until(() => heard(shownId).some((t) => t.includes('Scheduled task "Morning look"') && t.includes('Look at the open items.')), 30_000), JSON.stringify(heard(shownId).slice(-2)))
  // The person finds what it did: from the bot's menu, and from the task's last run.
  const workTab = page.locator('.pane .tab', { hasText: 'News · Work' })
  const workChat = page.locator(`.pane .chat[data-session-id="${shownId}"]`)
  const closeWork = async () => {
    await workTab.first().click({ button: 'middle' })
    return until(async () => (await workChat.count()) === 0 && !(await inPane()), 15_000)
  }
  check('(its work conversation is closed)', await closeWork())
  const botRow = page.locator('.side-section.bots button.workbench.bot', { hasText: 'News' })
  await botRow.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open its work conversation' }).click()
  check('the bot’s menu opens its work conversation', await until(() => workChat.isVisible(), 15_000))
  const wake = workChat.locator('.chat-mail', { hasText: 'Scheduled task “Morning look”' }).last()
  check('what it was woken with is shown by where it came from', await until(async () => (await wake.locator('.chat-mail-text').innerText().catch(() => '')) === 'Look at the open items.'), await workChat.innerText())
  await wake.getByRole('button', { name: 'Show the message' }).click()
  check('with the whole message a click away', (await workChat.locator('.chat-mail').last().innerText()).includes('[Oyakata: for you, as a bot]'))
  check('beside the one with the person', await until(async () => await page.locator(`.pane .chat[data-session-id="${bot.homeSessionId}"]`).isVisible()))
  await captureWindow(app, join(shotsDir, 'bot-work-conversation.png'))
  check('(and it is closed again)', await closeWork())
  await page.locator('button.side-nav', { hasText: 'Scheduled' }).click()
  await page.locator('.scheduled-item', { hasText: 'Morning look' }).click()
  const openRun = page.locator('.scheduled-runs').getByRole('button', { name: 'Open session' })
  await openRun.first().waitFor()
  check('the task’s last run has a way to it', (await openRun.count()) === 1)
  const words = [await page.locator('.scheduled-runs li .sr-what').first().innerText(), await page.locator('.scheduled-item', { hasText: 'Morning look' }).locator('.si-last').innerText()]
  check('a run handed to the bot says that, not that it is completed', words[0] === 'Given to the bot' && words[1].startsWith('Last run: Given to the bot'), words.join(' | '))
  const runState = page.locator('.scheduled-runs li').first().locator('.status')
  check('and says what its work conversation is doing', await until(async () => (await runState.innerText().catch(() => '')).includes('Done')), await page.locator('.scheduled-runs').innerText())
  await captureWindow(app, join(shotsDir, 'bot-task-run.png'))
  await openRun.click()
  check('which opens it too', await until(() => workChat.isVisible(), 15_000))
  // Run again: what the conversation shows is of the run before until the bot has been given this one.
  await page.locator('button.side-nav', { hasText: 'Scheduled' }).click()
  await page.locator('.scheduled-item', { hasText: 'Morning look' }).click()
  const given = () => heard(shownId).filter((t) => t.includes('Scheduled task "Morning look"')).length
  const givenBefore = given()
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_bot'))
  const rows = page.locator('.scheduled-runs li')
  await until(async () => (await rows.count()) === 2)
  const atOnce = await rows.first().locator('.status').count()
  check('a run the bot has not taken yet says nothing of its conversation', atOnce === 0 && given() === givenBefore, `${atOnce} ${given()} ${givenBefore}`)
  check('and once taken, says what it is doing', await until(async () => given() > givenBefore && (await runState.innerText().catch(() => '')).includes('Done'), 60_000), await page.locator('.scheduled-runs').innerText())
  check('(and it is closed again)', (await workChat.count()) === 0 || (await closeWork()))

  // Its agent signed out since: each run's turn fails, the history says so, and three in a row pause the bot.
  writeFileSync(join(data, 'signed-out'), '')
  const lastRun = async () => (await page.evaluate(() => window.oyakata.scheduledTasks())).runs.t_for_bot.at(-1)
  for (const n of [1, 2, 3]) {
    await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_bot'))
    check(`a run whose turn failed says so (${n})`, await until(async () => (await lastRun()).status === 'failed', 30_000) && (await lastRun()).detail === 'Given to the bot: Not logged in · Please run /login', JSON.stringify(await lastRun()))
    if (n === 2) check('two do not pause the bot', !(await botNow()).paused)
  }
  check('three in a row pause it, saying why', await until(async () => (await botNow()).paused === true) && (await info())?.failed === 'Not logged in · Please run /login', JSON.stringify(await info()))
  await page.locator('button.side-nav', { hasText: 'Scheduled' }).click()
  await page.locator('.scheduled-item', { hasText: 'Morning look' }).click()
  check('the task’s last run reads as failed, and still has a way to its conversation', await until(async () => (await page.locator('.scheduled-runs li').first().innerText()).includes('Failed (Given to the bot: Not logged in')) && (await openRun.count()) === 1, await page.locator('.scheduled-runs').innerText())
  await captureWindow(app, join(shotsDir, 'bot-task-run-failed.png'))
  await turnButton.click()
  const signedOutRow = turnBox.locator('.turn-list > li', { hasText: 'News' })
  await signedOutRow.locator('.turn-pick').first().click()
  check('Your turn says why it is paused', await until(async () => (await signedOutRow.locator('.turn-done').innerText().catch(() => '')).includes('Not logged in')), await turnBox.innerText())
  rmSync(join(data, 'signed-out'), { force: true })
  await signedOutRow.getByRole('button', { name: 'Resume' }).click()
  check('resumed there, it goes on', await until(async () => !(await botNow()).paused))
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_bot'))
  await sleep(6_000)
  check('and a run whose turn goes through stays completed', (await lastRun()).status === 'completed' && !(await botNow()).paused, JSON.stringify(await lastRun()))

  // Its agent's usage limit stops a run: the history says so, it is kept, and given again at the reset, once.
  await advancePageTime(page, (await app.evaluate(() => Date.now())) - Date.now())
  const appNow = () => app.evaluate(() => Date.now())
  const limitedFor = async (ms) => writeFileSync(join(data, 'limited'), String(Math.ceil(((await appNow()) + ms) / 1000)))
  const workNow = (await botNow()).workSessionId
  const before = heard(workNow).length
  const lately = () => heard(workNow).slice(before)
  await limitedFor(15_000)
  await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_bot'))
  check('a run its usage limit stopped says so', await until(async () => (await lastRun()).status === 'limited', 30_000), JSON.stringify(await lastRun()))
  check('and is kept, the bot not paused', (await info())?.kept === 1 && (await info()).stop?.kind === 'usage' && !(await botNow()).paused, JSON.stringify(await info()))
  check('its row says when it is back', await until(async () => (await newsRow.innerText()).includes('Usage 100%: back at')), await newsRow.innerText())
  await page.locator('button.side-nav', { hasText: 'Scheduled' }).click()
  await page.locator('.scheduled-item', { hasText: 'Morning look' }).click()
  check('the task’s last run reads as at the limit', await until(async () => (await page.locator('.scheduled-runs li').first().innerText()).includes('Limit reached (Given to the bot)')), await page.locator('.scheduled-runs').innerText())
  await captureWindow(app, join(shotsDir, 'bot-task-run-limited.png'))
  check('at the reset it is given again, saying that it was stopped', await until(() => lately().length === 2, 40_000) && lately()[1].includes('stopped by the usage limit') && lately()[1].includes('Look at the open items.'), JSON.stringify(lately()))
  // Stopped again: the person is asked.
  check('stopped twice, the bot is paused, and what it was given is still kept', await until(async () => (await botNow()).paused === true) && (await info())?.kept === 1 && (await info())?.failedAtLimit === true, JSON.stringify(await info()))
  await turnButton.click()
  await signedOutRow.locator('.turn-pick').first().click()
  check('Your turn says that the limit stopped it twice', await until(async () => (await signedOutRow.locator('.turn-done').innerText().catch(() => '')) === 'Its usage limit stopped the same work twice. Resume it to try again.'), await turnBox.innerText())
  await captureWindow(app, join(shotsDir, 'bot-limit-turn.png'))
  rmSync(join(data, 'limited'), { force: true })
  await signedOutRow.getByRole('button', { name: 'Resume' }).click()
  await page.keyboard.press('Escape')
  check('resumed, it is given it once more, and the run is completed', await until(() => lately().length === 3, 40_000) && await until(async () => (await lastRun()).status === 'completed'), JSON.stringify([lately(), await lastRun()]))
  await sleep(4_000)
  check('and nothing had its conversation go on as well', lately().length === 3, JSON.stringify(lately()))

  // What the person writes there and the limit stops is theirs: gone on with as in any chat, and the button to choose shows.
  await newsRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Open its work conversation' }).click()
  const limitedChat = page.locator(`.chat[data-session-id="${workNow}"]`)
  const box = limitedChat.locator('.composer-box textarea')
  await limitedFor(12_000)
  await box.fill('Only mine.')
  await box.press('Enter')
  check('(the person’s own message is given there)', await until(() => lately().length === 4 && lately()[3].includes('Only mine.'), 20_000), JSON.stringify(lately()))
  const bar = page.locator('.pane', { has: limitedChat }).locator('.usage-limit')
  check('stopped by the limit, the chat offers the choice, as any does', await until(() => bar.getByRole('button', { name: 'Do not continue automatically' }).isVisible().catch(() => false)), await bar.allInnerTexts().then((x) => x.join(' | ')))
  check('and nothing is kept for the bot', (await info())?.kept === 0, JSON.stringify(await info()))
  await sleep(1_000)
  rmSync(join(data, 'limited'), { force: true })
  check('at the reset it goes on', await until(() => lately().length === 5, 60_000), JSON.stringify(lately()))
  await sleep(4_000)
  check('once', lately().length === 5, JSON.stringify(lately()))

  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), botTask('t_for_gone', 'bot_gone'))
  const goneRun = await page.evaluate(() => window.oyakata.runScheduledTaskNow('t_for_gone'))
  check('one for a bot that is gone fails, saying so', goneRun?.status === 'failed' && /not there/.test(goneRun.detail ?? ''), JSON.stringify(goneRun))

  // A session that runs commands unasked sends to a bot only while none of its conversations may do more.
  const autoFile = join(data, 'where-s_auto.json')
  check('(the chat in Auto can use the app’s command)', await until(() => existsSync(autoFile), 30_000))
  const auto = JSON.parse(read(autoFile))
  const asAuto = async (...args) => (await fetch(auto.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: auto.session, args }) })).json()
  const modes = async (permission) => page.evaluate(([id, p]) => window.oyakata.updateBot(id, { launch: { permission: p } }), [bot.id, permission])
  await modes('manual')
  const may = await asAuto('session', 'send', '--to', bot.homeSessionId, 'Within its mode.')
  check('a chat in Auto sends to a bot that may do no more', may.ok === true, JSON.stringify(may))
  const kept = async () => (await page.evaluate(() => window.oyakata.scheduledTasks())).tasks.find((t) => t.id === 't_for_bot')
  await page.evaluate((t) => window.oyakata.saveScheduledTask(t), { ...botTask('t_bot_spare', bot.id), name: 'Spare look' })
  const each = []
  for (const doing of ['run', 'pause', 'resume']) each.push(await asAuto('schedule', doing, 't_for_bot'))
  each.push(await asAuto('schedule', 'remove', 't_bot_spare'))
  check('and runs, pauses, resumes and removes a task for it', each.every((r) => r.ok === true) && each[0].message === 'Gave the prompt of "Morning look" to its bot', JSON.stringify(each))
  await modes('bypassPermissions')
  const mayNot = await asAuto('session', 'send', '--to', bot.homeSessionId, 'Past its mode.')
  check('and not to one whose next conversation may do more', mayNot.ok === false && /may do more than this session/.test(mayNot.message), JSON.stringify(mayNot))
  const noneOf = []
  for (const doing of ['run', 'pause', 'resume', 'remove']) noneOf.push(await asAuto('schedule', doing, 't_for_bot'))
  check('nor does it change or run a task for that one', noneOf.every((r) => r.ok === false && /may do more than this session/.test(r.message)) && (await kept())?.enabled === true, JSON.stringify(noneOf))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

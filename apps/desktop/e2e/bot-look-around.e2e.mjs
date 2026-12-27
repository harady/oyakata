// End-to-end check of a bot looking around: at an hour it looks, its agent is run once, reading
// only, in its folder and those it works in, given what it should look at; its suggestions become
// suggested items of its own, left alone until the person takes them up. A look counts as a wake;
// it looks once an hour at most; an answer not in the set form is dropped; a paused bot does not look.
// It is given only the first part of its memory. Its wake is taken before the look ends, so a
// message cannot pass a limit of one, and is kept through a restart; a look is stopped, and what it
// would say dropped, when its bot is removed or the app goes.
// It is turned on in the bot's settings; its suggestions wait in Items, apart, until the person
// presses Do it (its bot is given it) or Not this one.
//
//   pnpm build && node e2e/bot-look-around.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that keeps how it was run and what
// it was given, and answers as Claude Code's print mode does. Hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true
  return false
}

const data = tempFolder()
const work = join(data, 'work')
const looks = join(data, 'looks')
mkdirSync(work, { recursive: true })
mkdirSync(looks, { recursive: true })

/**
 * Claude Code's print mode (a look, run with --tools): it keeps how it was run, and answers with suggestions (or, told to, with
 * words around them, or after a minute). In its stream mode (a bot's work conversation, a chat) it
 * keeps what it is given, and says where the app's command answers.
 */
writeFileSync(join(data, 'stand-in.mjs'), `import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
const data = ${JSON.stringify(data)}
if (!args.includes('--tools')) {
  if (process.env.OYAKATA_CLI_URL) writeFileSync(join(data, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: 'stand-in', ...o }) + '\\n')
  out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const m = JSON.parse(rest.slice(0, i))
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
      if (m.type !== 'user') continue
      const text = m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
      appendFileSync(join(data, process.env.OYAKATA_SESSION_ID + '.heard'), JSON.stringify(text) + '\\n')
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + Date.now(), model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  })
} else {
let given = ''
process.stdin.setEncoding('utf8').on('data', (d) => (given += d)).on('end', async () => {
  writeFileSync(join(${JSON.stringify(looks)}, Date.now() + '-' + process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd(), given, pid: process.pid }))
  if (given.includes('SLOW')) await new Promise((r) => setTimeout(r, 60_000))
  const suggestions = [
    { title: 'Tidy the release notes', why: 'Two releases have none.', ask: 'Write release notes for the last two releases.' },
    { title: 'Check the broken link', why: 'The docs link to a page that moved.', ask: 'Find the moved page and fix the link.' },
  ]
  if (given.includes('SLOW')) for (const s of suggestions) s.title = 'Late: ' + s.title
  const result = given.includes('WORDS-AROUND') ? 'Here you are: ' + JSON.stringify({ suggestions }) : JSON.stringify({ suggestions })
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result }))
})
}
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_plain', vendor: 'claude', title: 'Plain chat', view: 'chat', chatOnly: true, cwd: work, createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: 's_plain' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node "${join(data, 'stand-in.mjs')}"` } },
}))

/** The looks (the app also runs `claude -p /usage` to read its usage: not one). */
const lookFiles = () => readdirSync(looks).sort().map((f) => JSON.parse(readFileSync(join(looks, f), 'utf8'))).filter((l) => l.args.includes('--tools'))
const everyHour = Array.from({ length: 24 }, (_, h) => h)
const lookOf = (name) => lookFiles().find((l) => l.given.startsWith(`You are ${name},`))
const running = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const heard = (id) => { try { return readFileSync(join(data, `${id}.heard`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_BOT_GATHER_MS: '2000', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
let tightLook
let tightId

const app = await launch()
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const items = () => page.evaluate(() => window.oyakata.items())
  const wakes = (id) => page.evaluate(async (id) => (await window.oyakata.botWakes())[id], id)

  // A paused bot that would look every hour: it does not.
  const resting = (await page.evaluate(() => window.oyakata.createBot({ name: 'Resting', role: 'Rest.', projects: [], vendor: 'claude' }))).bot
  await page.evaluate((id) => window.oyakata.updateBot(id, { paused: true }), resting.id)
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'Nothing.' } }), [resting.id, everyHour])

  const made = await page.evaluate((work) => window.oyakata.createBot({ name: 'Scout', role: 'Keep the docs right.', projects: [work], vendor: 'claude' }), work)
  check('a bot is made', made.ok, JSON.stringify(made))
  const bot = made.bot
  const before = (await wakes(bot.id))?.wakes ?? 0
  // Its memory, longer than it is given.
  writeFileSync(join(bot.folder, 'MEMORY.md'), 'MEMSTART ' + 'x'.repeat(30_000) + ' MEMEND')

  // Turned on in its settings: off at first; hours it cannot use are refused.
  const row = page.locator('.side-section.bots button.workbench.bot', { hasText: 'Scout' })
  await row.click({ button: 'right' })
  await page.locator('.options-menu.tab-menu').getByRole('menuitem', { name: 'Bot settings…' }).click()
  const dialog = page.locator('dialog.create-bot')
  await dialog.waitFor()
  const lookBox = dialog.getByLabel('Look for work nobody asked for, and suggest it')
  check('looking around is off at first', !(await lookBox.isChecked()) && (await dialog.getByLabel('At these hours').count()) === 0)
  await lookBox.check()
  await dialog.getByLabel('At these hours').fill('9, 25')
  await dialog.locator('footer button.primary').click()
  check('hours it cannot use are refused', await until(async () => (await dialog.locator('[role="alert"]').innerText().catch(() => '')) === 'Give the hours it looks around, from 0 to 23.'))
  await dialog.getByLabel('At these hours').fill(everyHour.join(', '))
  await dialog.getByLabel('Weekdays only').uncheck()
  await dialog.getByLabel('What to look at').fill('The docs and their links.')
  await dialog.locator('footer button.primary').click()
  check('saved, the bot looks around at those hours', await until(async () => (await dialog.count()) === 0) &&
    JSON.stringify((await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)?.lookAround) === JSON.stringify({ hours: everyHour, weekdaysOnly: false, focus: 'The docs and their links.' }))

  check('at an hour it looks, it looks around', await until(() => lookFiles().length >= 1), `${lookFiles().length} looks`)
  // Looked at this hour: its row says when it looks next, at the start of a later hour.
  check('its row says when it looks next', await until(async () => /Next look (\S+ )?\d{1,2}[:.]00/.test(await row.innerText())), await row.innerText())
  const look = lookFiles()[0]
  const arg = (name) => look?.args[look.args.indexOf(name) + 1]
  check('in its own folder', look?.cwd.toLowerCase() === bot.folder.toLowerCase(), `${look?.cwd} / ${bot.folder}`)
  check('printing once, with only the tools that read', look?.args.includes('-p') && arg('--tools') === 'Read,Grep,Glob' && arg('--permission-mode') === 'dontAsk', JSON.stringify(look?.args))
  check('reading in the folders it works in', arg('--add-dir')?.toLowerCase() === work.toLowerCase(), JSON.stringify(look?.args))
  check('with no settings, MCP servers or slash commands of its own, and nothing kept', ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'].every((a) => look?.args.includes(a)) && arg('--setting-sources') === '', JSON.stringify(look?.args))
  check('given what to look at', !!look?.given.includes('The docs and their links.') && look.given.includes('Keep the docs right.'), look?.given.slice(0, 200))
  check('and only the first part of its memory', !!look?.given.includes('MEMSTART') && !look.given.includes('MEMEND'))

  check('its suggestions become suggested items of its own', await until(async () => (await items()).filter((i) => i.suggested).length === 2), JSON.stringify((await items()).map((i) => [i.n, i.title, i.state, i.owner])))
  const suggested = (await items()).filter((i) => i.suggested)
  check('planned, and saying why and what it would do', suggested.every((i) => i.state === 'planned' && i.suggested.why && i.suggested.ask) && suggested.some((i) => i.title === 'Tidy the release notes'), JSON.stringify(suggested))
  check('owned by the bot', suggested.every((i) => i.owner && typeof i.owner === 'object' && i.owner.bot === bot.id), JSON.stringify(suggested.map((i) => i.owner)))
  check('the look counts as a wake', await until(async () => (await wakes(bot.id))?.wakes === before + 1), JSON.stringify(await wakes(bot.id)))

  // Looked at in this hour: not again, though the bots are looked at every 2 s.
  await sleep(7_000)
  check('once an hour at most', lookFiles().length === 1, `${lookFiles().length} looks`)
  check('a paused bot does not look', !lookFiles().some((l) => l.given.includes('You are Resting')))

  // An answer with words around it is dropped.
  const loose = (await page.evaluate(() => window.oyakata.createBot({ name: 'Loose', role: 'Talk.', projects: [], vendor: 'claude' }))).bot
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'WORDS-AROUND' } }), [loose.id, everyHour])
  check('another bot looks', await until(() => lookFiles().some((l) => l.given.includes('WORDS-AROUND'))))
  await sleep(2_000)
  check('an answer not in the set form is dropped', (await items()).filter((i) => i.suggested).length === 2, JSON.stringify((await items()).map((i) => [i.n, i.title])))

  // In Items, apart, until the person takes them up.
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const itemsPage = page.locator('.items-page')
  const groups = async () => (await itemsPage.locator('.items-group summary').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join(' | ')
  check('suggestions wait in a group of their own, first', await until(async () => (await groups()) === 'Suggested 2'), await groups())
  const notes = itemsPage.locator('.items-row', { hasText: 'Tidy the release notes' })
  check('a row says why, and whose it is', (await notes.locator('.items-said').innerText()) === 'Two releases have none.' && (await notes.locator('.items-owner').innerText()) === 'Scout')
  // Passing on all at once asks first, and saying no leaves them.
  const dismissAll = itemsPage.getByRole('button', { name: 'Dismiss all' })
  await page.evaluate(() => {
    window.confirm = (message) => { window.dismissAsked = message; return false }
  })
  await dismissAll.click()
  const asked = await page.evaluate(() => window.dismissAsked)
  check('all at once asks how many first', asked === 'Dismiss all 2 suggestions?', asked)
  await sleep(1_000)
  check('and saying no leaves them', (await items()).filter((i) => i.suggested && i.state === 'planned').length === 2)
  await notes.locator('.items-pick').click()
  check('opened, it says what it would do', await until(async () => (await notes.locator('.items-ask').innerText().catch(() => '')).includes('Write release notes for the last two releases.')))
  check('and its log says where it came from', (await notes.locator('.items-log li').allInnerTexts()).some((x) => x.endsWith('Looking around: Suggested')), (await notes.locator('.items-log li').allInnerTexts()).join(' | '))
  await notes.getByRole('button', { name: 'Do it' }).click()
  check('taken up, it is planned work of its bot', await until(async () => {
    const it = (await items()).find((i) => i.title === 'Tidy the release notes')
    return !!it && !it.suggested && it.state === 'planned' && it.goal === 'Write release notes for the last two releases.'
  }), JSON.stringify((await items()).find((i) => i.title === 'Tidy the release notes')))
  check('and its bot is given it', await until(async () => {
    const id = (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === bot.id)?.workSessionId
    return !!id && heard(id).some((t) => t.includes('took up your suggestion') && t.includes('Write release notes for the last two releases.'))
  }, 60_000))
  const link = itemsPage.locator('.items-row', { hasText: 'Check the broken link' })
  await link.locator('.items-pick').click()
  await link.getByRole('button', { name: 'Not this one' }).click()
  check('passed on, it is closed', await until(async () => (await items()).find((i) => i.title === 'Check the broken link')?.state === 'canceled'))
  const closedGroup = itemsPage.locator('.items-group', { hasText: 'Closed items' })
  if ((await closedGroup.getAttribute('open')) === null) await closedGroup.locator('summary').click()
  check('shown as passed on', await until(async () => (await link.locator('.items-said').innerText().catch(() => '')) === 'Passed on' && (await link.locator('.items-log li').allInnerTexts()).some((x) => x.endsWith('You: Passed on'))), (await link.innerText().catch(() => '')).replace(/\s+/g, ' '))
  check('and nothing is left suggested', await until(async () => !(await groups()).includes('Suggested')), await groups())
  check('(one suggestion or none has no way to pass on all)', (await itemsPage.getByRole('button', { name: 'Dismiss all' }).count()) === 0)

  // Said yes to, every suggestion shown is passed on.
  const again = (await page.evaluate(() => window.oyakata.createBot({ name: 'Again', role: 'Look.', projects: [], vendor: 'claude' }))).bot
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'Again.' } }), [again.id, everyHour])
  check('(two more suggestions wait)', await until(async () => (await groups()).startsWith('Suggested 2')), await groups())
  await page.evaluate(() => {
    window.confirm = () => true
  })
  await itemsPage.getByRole('button', { name: 'Dismiss all' }).click()
  const theirs = async () => (await items()).filter((i) => i.owner?.bot === again.id)
  check('said yes to, all of them are closed', await until(async () => (await theirs()).length === 2 && (await theirs()).every((i) => i.state === 'canceled')), JSON.stringify((await theirs()).map((i) => [i.title, i.state])))
  check('and the group is gone', await until(async () => !(await groups()).includes('Suggested')), await groups())
  await page.evaluate((id) => window.oyakata.removeBot(id), again.id)

  // A bot removed while it looks: its look is stopped, and what it would say dropped.
  const gone = (await page.evaluate(() => window.oyakata.createBot({ name: 'Gone', role: 'Go.', projects: [], vendor: 'claude' }))).bot
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'SLOW' } }), [gone.id, everyHour])
  check('(a slow look starts)', await until(() => !!lookOf('Gone')))
  await page.evaluate((id) => window.oyakata.removeBot(id), gone.id)
  check('its bot removed, the look is stopped', await until(() => !running(lookOf('Gone').pid), 15_000), String(lookOf('Gone')?.pid))
  await sleep(3_000)
  check('and nothing it would say is kept', !(await items()).some((i) => i.title.startsWith('Late: ')), JSON.stringify((await items()).map((i) => i.title)))

  // A limit of one: the look takes it as it starts, so a message that comes meanwhile waits.
  const tight = (await page.evaluate(() => window.oyakata.createBot({ name: 'Tight', role: 'Look.', projects: [], vendor: 'claude' }))).bot
  tightId = tight.id
  await page.evaluate((id) => window.oyakata.updateBot(id, { limits: { wakesPerDay: 1 } }), tight.id)
  const tightRow = page.locator('.side-section.bots button.workbench.bot', { hasText: 'Tight' })
  await until(async () => (await tightRow.count()) === 1)
  await tightRow.click()
  const whereFile = join(data, 'where-s_plain.json')
  check('(the plain chat can use the app’s command)', await until(() => existsSync(whereFile), 30_000), readdirSync(data).filter((f) => f.startsWith('where-')).join())
  const where = JSON.parse(readFileSync(whereFile, 'utf8'))
  const asPlain = async (...args) => (await fetch(where.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: where.session, args }) })).json()
  check('(the bot is known to the app’s command)', await until(async () => (await asPlain('session', 'list')).message?.includes('Tight')))
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'SLOW' } }), [tight.id, everyHour])
  check('(its slow look starts)', await until(() => !!lookOf('Tight')))
  tightLook = lookOf('Tight')
  check('the look takes its wake as it starts', (await wakes(tight.id))?.wakes === 1, JSON.stringify(await wakes(tight.id)))
  await asPlain('session', 'send', '--to', 'Tight', 'Look at this.')
  await sleep(6_000)
  const tightNow = (await page.evaluate(() => window.oyakata.bots())).find((b) => b.id === tightId)
  check('a message meanwhile waits for tomorrow, not passing the limit', (await wakes(tight.id))?.wakes === 1 && (await wakes(tight.id))?.kept === 1 && (!tightNow?.workSessionId || heard(tightNow.workSessionId).length === 0), JSON.stringify(await wakes(tight.id)))
} finally {
  await app.close().catch(() => {})
}

// The app gone while a look runs: the look is stopped, its wake kept, and it does not look again this hour.
if (tightLook) {
  check('the app gone, its look is stopped', await until(() => !running(tightLook.pid), 15_000), String(tightLook.pid))
  const keptWakes = JSON.parse(readFileSync(join(data, 'bot-wakes.json'), 'utf8')).bots?.[tightId]
  check('and its wake and the hour it looked are kept', keptWakes?.wakes?.length === 1 && typeof keptWakes?.lookedAt === 'number', JSON.stringify(keptWakes))
  const looksBefore = lookFiles().length
  const again = await launch()
  try {
    await (await again.firstWindow()).waitForSelector('.sidebar-list', { timeout: 40_000 })
    await sleep(8_000)
    check('started again, it does not look again in that hour', lookFiles().length === looksBefore, `${lookFiles().length - looksBefore} more`)
  } finally {
    await again.close().catch(() => {})
  }
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

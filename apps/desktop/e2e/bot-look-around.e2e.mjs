// End-to-end check of a bot looking around: at an hour it looks, its agent is run once, reading
// only, in its folder and those it works in, given what it should look at; its suggestions become
// suggested items of its own, left alone until the person takes them up. A look counts as a wake;
// it looks once an hour at most; an answer not in the set form is dropped; a paused bot does not look.
//
//   pnpm build && node e2e/bot-look-around.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that keeps how it was run and what
// it was given, and answers as Claude Code's print mode does. Hidden like layout.e2e.mjs.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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

/** Claude Code's print mode: it keeps how it was run, and answers with suggestions (or, told to, with words around them). */
writeFileSync(join(data, 'stand-in.mjs'), `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) process.exit(1)
let given = ''
process.stdin.setEncoding('utf8').on('data', (d) => (given += d)).on('end', () => {
  writeFileSync(join(${JSON.stringify(looks)}, Date.now() + '-' + process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd(), given }))
  const suggestions = [
    { title: 'Tidy the release notes', why: 'Two releases have none.', ask: 'Write release notes for the last two releases.' },
    { title: 'Check the broken link', why: 'The docs link to a page that moved.', ask: 'Find the moved page and fix the link.' },
  ]
  const result = given.includes('WORDS-AROUND') ? 'Here you are: ' + JSON.stringify({ suggestions }) : JSON.stringify({ suggestions })
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result }))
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

/** The looks (the app also runs `claude -p /usage` to read its usage: not one). */
const lookFiles = () => readdirSync(looks).sort().map((f) => JSON.parse(readFileSync(join(looks, f), 'utf8'))).filter((l) => l.args.includes('--tools'))
const everyHour = Array.from({ length: 24 }, (_, h) => h)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_BOT_GATHER_MS: '2000', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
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
  await page.evaluate(([id, hours]) => window.oyakata.updateBot(id, { lookAround: { hours, weekdaysOnly: false, focus: 'The docs and their links.' } }), [bot.id, everyHour])

  check('at an hour it looks, it looks around', await until(() => lookFiles().length >= 1), `${lookFiles().length} looks`)
  const look = lookFiles()[0]
  const arg = (name) => look?.args[look.args.indexOf(name) + 1]
  check('in its own folder', look?.cwd.toLowerCase() === bot.folder.toLowerCase(), `${look?.cwd} / ${bot.folder}`)
  check('printing once, with only the tools that read', look?.args.includes('-p') && arg('--tools') === 'Read,Grep,Glob' && arg('--permission-mode') === 'dontAsk', JSON.stringify(look?.args))
  check('reading in the folders it works in', arg('--add-dir')?.toLowerCase() === work.toLowerCase(), JSON.stringify(look?.args))
  check('with no settings, MCP servers or slash commands of its own, and nothing kept', ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'].every((a) => look?.args.includes(a)) && arg('--setting-sources') === '', JSON.stringify(look?.args))
  check('given what to look at', !!look?.given.includes('The docs and their links.') && look.given.includes('Keep the docs right.'), look?.given.slice(0, 200))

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
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

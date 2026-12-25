// End-to-end check of a bot's memory being tidied: a long MEMORY.md is tidied once, its agent run with
// no tools and told what to do with numbered entries; the memory as it was is kept first, whole
// entries (the lines under one too) go or move to a topic file, and a pointer is left. A memory that is
// too short costs no wake, and one the bot wrote to meanwhile is left as it is.
//
//   pnpm build && node e2e/bot-memory-tidy.e2e.mjs
//
// No real agent is started: Claude Code's command is a stand-in that keeps how it was run and what it
// was given, and answers as Claude Code's print mode does. Hidden like layout.e2e.mjs. The hours a
// tidy may run in are all hours here (OYAKATA_TEST_TIDY_ANY_HOUR).

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'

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
const tidies = join(data, 'tidies')
mkdirSync(work, { recursive: true })
mkdirSync(tidies, { recursive: true })

// Claude Code's print mode with no tools (a tidy): it keeps how it was run and what it was given, and
// answers with what to do with the entries: the third entry goes, the fourth and fifth move to a topic.
writeFileSync(join(data, 'stand-in.mjs'), `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.351 (Claude Code)')
  process.exit(0)
}
if (args.includes('--tools')) {
  let given = ''
  process.stdin.setEncoding('utf8').on('data', (d) => (given += d)).on('end', async () => {
    writeFileSync(join(${JSON.stringify(tidies)}, Date.now() + '-' + process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd(), given }))
    if (given.includes('SLOW-MEMORY')) await new Promise((r) => setTimeout(r, 5_000))
    const result = JSON.stringify({ actions: [{ do: 'retire', lines: [3] }, { do: 'move', topic: 'deploy', lines: [4, 5] }] })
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

const tidyFiles = () => readdirSync(tidies).sort().map((f) => JSON.parse(readFileSync(join(tidies, f), 'utf8'))).filter((l) => l.args.includes('--tools'))
const tidyOf = (name) => tidyFiles().find((l) => l.given.startsWith(`You are ${name},`))
const memoryOf = (count, first) => [first, ...Array.from({ length: count - 1 }, (_, i) => `- entry number ${i + 2}`)].join('\n') + '\n'

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TEST_BOT_GATHER_MS: '2000', OYAKATA_TEST_TIDY_ANY_HOUR: '1', CLAUDE_CONFIG_DIR: join(data, 'claude-home') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.sidebar-list', { timeout: 40_000 })
  const wakes = (id) => page.evaluate(async (id) => (await window.oyakata.botWakes())[id], id)
  const make = async (name) => (await page.evaluate(([name, work]) => window.oyakata.createBot({ name, role: 'Keep notes.', projects: [work], vendor: 'claude' }), [name, work])).bot

  // A short memory: no tidy, no wake.
  const short = await make('Short')
  writeFileSync(join(short.folder, 'MEMORY.md'), memoryOf(6, '- first'))

  // A long one, its third entry having a line under it.
  const long = await make('Tidy')
  const original = memoryOf(44, '- first').replace('- entry number 3', '- entry number 3\n  - a line under it')
  writeFileSync(join(long.folder, 'MEMORY.md'), original)

  check('a long memory is tidied', await until(() => !!tidyOf('Tidy')), `${tidyFiles().length} tidies`)
  const run = tidyOf('Tidy')
  const arg = (name) => run?.args[run.args.indexOf(name) + 1]
  check('with no tools, nothing kept, in its own folder', arg('--tools') === '' && run?.args.includes('--no-session-persistence') && run.cwd.toLowerCase() === long.folder.toLowerCase(), JSON.stringify(run?.args))
  check('given the entries numbered, the lines under one with it', !!run?.given.includes('3. entry number 3\n     - a line under it') && run.given.includes('1. first'), run?.given.slice(0, 300))
  const memory = () => readFileSync(join(long.folder, 'MEMORY.md'), 'utf8')
  check('the memory is replaced, whole entries gone and moved', await until(() => !memory().split('\n').includes('- entry number 3')), memory().slice(0, 200))
  check('the line under a retired entry goes with it', !memory().includes('a line under it'))
  check('the moved entries leave one pointer', memory().split('\n').filter((l) => l === '- More on deploy is in memory/deploy.md').length === 1 && !memory().split('\n').includes('- entry number 4') && memory().split('\n').includes('- entry number 6'))
  const topic = join(long.folder, 'memory', 'deploy.md')
  check('and are in the topic file', existsSync(topic) && readFileSync(topic, 'utf8').includes('- entry number 4\n- entry number 5'), existsSync(topic) ? readFileSync(topic, 'utf8') : 'no file')
  const history = join(long.folder, 'memory', '.history')
  const backups = existsSync(history) ? readdirSync(history) : []
  check('the memory as it was is kept first', backups.length === 1 && readFileSync(join(history, backups[0]), 'utf8') === original, backups.join(','))
  check('the tidy counts as a wake', (await wakes(long.id))?.wakes === 1, JSON.stringify(await wakes(long.id)))
  check('a short memory is not tidied and costs no wake', !tidyOf('Short') && !((await wakes(short.id))?.wakes > 0), JSON.stringify(await wakes(short.id)))

  // Once a day: not again, though the bots are looked at every 2 s.
  await sleep(6_000)
  check('once a day at most', tidyFiles().filter((t) => t.given.startsWith('You are Tidy,')).length === 1)

  // A memory the bot wrote to while its agent answered is left as it is.
  const racy = await make('Racy')
  const racyMemory = memoryOf(44, '- SLOW-MEMORY first')
  writeFileSync(join(racy.folder, 'MEMORY.md'), racyMemory)
  check('another bot is tidied', await until(() => !!tidyOf('Racy')))
  appendFileSync(join(racy.folder, 'MEMORY.md'), '- written while it was answering\n')
  await sleep(7_000)
  const after = readFileSync(join(racy.folder, 'MEMORY.md'), 'utf8')
  check('a memory changed meanwhile is left as the bot has it', after === racyMemory + '- written while it was answering\n', after.slice(-120))
  check('and nothing moved out', !existsSync(join(racy.folder, 'memory', 'deploy.md')))

  // A saved version can be restored, and the restore can itself be undone.
  const tidied = memory()
  const panel = page.locator('dialog.create-bot .bot-memory')
  await page.locator('.side-section.bots button.workbench.bot', { hasText: 'Short' }).click({ button: 'right' })
  await page.getByText('Bot settings…', { exact: true }).click()
  await page.locator('dialog.create-bot').waitFor()
  check('no history to offer for a new bot', !await page.evaluate((id) => window.oyakata.hasBotMemoryHistory(id), short.id) && await panel.count() === 0)
  await page.locator('dialog.create-bot footer button', { hasText: 'Cancel' }).click()
  await page.locator('.side-section.bots button.workbench.bot', { hasText: 'Tidy' }).click({ button: 'right' })
  await page.getByText('Bot settings…', { exact: true }).click()
  await panel.waitFor()
  check('history starts closed', !await panel.evaluate((el) => el.open))
  const shots = resolve(appDir, '../../.scratch/e2e')
  mkdirSync(shots, { recursive: true })
  await panel.scrollIntoViewIfNeeded()
  await captureWindow(app, join(shots, 'bot-memory-closed.png'))
  await panel.locator('summary').click()
  const restore = panel.getByRole('button', { name: 'Restore this version' })
  await restore.waitFor()
  check('the preview shows the saved contents', await panel.locator('pre').textContent() === original)
  await restore.scrollIntoViewIfNeeded()
  await captureWindow(app, join(shots, 'bot-memory-history.png'))
  await restore.click()
  check('restore replaces the memory and keeps its previous contents first', await until(async () =>
    memory() === original && await panel.locator('pre').textContent() === tidied && await panel.locator('option').count() === 2))
  check('the restore is confirmed without saving the settings', (await panel.getByRole('status').innerText()).includes('Memory restored'))
  await captureWindow(app, join(shots, 'bot-memory-restored.png'))
  check('the topic is still there', readFileSync(topic, 'utf8').includes('- entry number 4'))
  await restore.click()
  check('the person can undo the restore', await until(() => memory() === tidied))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

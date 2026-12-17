// End-to-end check of an item's question in "Your turn": asked with `oyakata item ask`, it is
// counted at the top of the sidebar, shown with its choices as buttons (the recommended one
// marked), and answered with one of them or in the person's own words. The answer is kept on the
// item and given to the session that asked as the person's words.
//
//   pnpm build && node e2e/item-your-turn.e2e.mjs
//
// The asking session is a stand-in for Claude Code that says where the app's command answers and
// writes down what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)
mkdirSync(join(userData, 'claude-home'), { recursive: true })

const where = join(userData, 'where.json')
const typed = join(userData, 'typed.txt')
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
if (process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(where)}, JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('stand-in agent ready\\r\\n> ')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typed)}, d))
`,
)
const session = (id, title, at) => ({ id, vendor: 'claude', cwd: work, title, createdAt: at, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_lead', 'Release lead', 1), session('s_other', 'Other work', 2)],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead', tabs: ['s_lead', 's_other'] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const items = () => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items
const typedText = () => (existsSync(typed) ? readFileSync(typed, 'utf8').replace(/\r/g, '\n') : '')

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  check('the asking session is running', await until(() => existsSync(where), 20_000))
  const { url, session: asking } = JSON.parse(readFileSync(where, 'utf8'))
  const oyakata = async (...args) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: asking, args, cwd: work }) })).json()
  // The other tab is shown, so the asking one is out of sight, as it would be.
  await page.locator('.pane .tab', { hasText: 'Other work' }).click()

  const turn = page.locator('.sidebar .side-turn')
  check('nothing waits yet', (await turn.count()) === 0)
  await oyakata('item', 'add', 'Release 1.2')
  const asked = await oyakata('item', 'ask', '1', 'Publish today?', '--choice', 'Yes', '--choice', 'After the review', '--recommend', '2', '--detail', 'The checks passed; one review is open.')
  check('the question is asked', asked.ok, asked.message)
  check('an item’s question is counted in Your turn', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')), await turn.innerText().catch(() => 'none'))

  await turn.click()
  const box = page.getByRole('dialog', { name: 'Your turn' })
  const row = box.locator('.turn-list > li').first()
  check('it shows as the item, with the session that asked', await until(async () => (await row.locator('.turn-title').innerText()) === 'Release 1.2' && (await row.locator('.turn-meta').innerText()).includes('Release lead')), await row.innerText().catch(() => ''))
  check('with its question and what was added', (await box.locator('.item-question').innerText()) === 'Publish today?' && (await box.locator('.item-detail').innerText()).includes('one review is open'))
  const choices = box.locator('.item-choices button')
  check('its choices are buttons, the recommended one marked', (await choices.count()) === 2 && (await choices.nth(1).innerText()).includes('Recommended') && (await choices.nth(1).getAttribute('class')) === 'primary', (await choices.allInnerTexts()).join(' | '))
  await shot('item-your-turn.png')

  await choices.nth(1).click()
  check('a choice reaches the session that asked, as the person’s words', await until(() => typedText().includes('Answer: After the review')), typedText().slice(-300))
  check('and says which item and question it answers', typedText().includes('The person answered your question on item 1 (Release 1.2).') && typedText().includes('Question: Publish today?'))
  check('the item is in progress again, with the answer and its sending in its log', await until(() => items()[0]?.state === 'active' && items()[0]?.answer?.text === 'After the review' && items()[0]?.log.at(-1)?.what === 'The answer was sent to the session that asked'), JSON.stringify(items()[0]?.log.slice(-2)))
  check('and leaves Your turn', await until(async () => (await turn.count()) === 0))

  // Answered in the person's own words.
  await oyakata('item', 'ask', '1', 'Which notes go first?', '--choice', 'Fixes', '--choice', 'Features')
  await until(async () => (await turn.count()) === 1)
  await page.keyboard.press('Escape')
  await turn.click()
  const own = box.locator('.item-own textarea')
  await own.fill('Neither: start with the breaking change')
  await own.press('Enter')
  check('an answer of one’s own reaches the session too', await until(() => typedText().includes('Answer: Neither: start with the breaking change')), typedText().slice(-200))
  check('and is kept on the item', await until(() => items()[0]?.answer?.text === 'Neither: start with the breaking change'))

  // A question taken back by its session (the item moved on) is no longer offered.
  await oyakata('item', 'ask', '1', 'Tag it now?', '--choice', 'Yes', '--choice', 'No')
  check('a new question shows again', await until(async () => (await turn.count()) === 1))
  await oyakata('item', 'set', '1', '--waiting', 'the tag to be signed')
  check('one taken back leaves Your turn', await until(async () => (await turn.count()) === 0))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

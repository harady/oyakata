// End-to-end check of starting a session from an item on the items' page: the New session page opens
// with the item's title and goal, in the folder of the session last linked to it, and nothing starts
// until the person starts it; the session is then linked to the item. A folder nobody trusted is
// asked about as for any other new session.
//
//   pnpm build && node e2e/item-start-session.e2e.mjs
//
// The agent is a stand-in for Claude Code that says where the app's command answers and writes down
// what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const [site, notes, recent] = ['site', 'notes', 'recent'].map(folder)
mkdirSync(join(userData, 'claude-home'))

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
if (process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(userData)} + '/where-' + process.env.OYAKATA_SESSION_ID + '.json', process.env.OYAKATA_CLI_URL)
process.stdout.write('stand-in agent ready\\r\\n> ')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typed)}, d))
`,
)
const session = (id, title, cwd, createdAt) => ({ id, vendor: 'claude', cwd, title, createdAt, view: 'terminal', launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_lead', 'Release lead', recent, 3), session('s_site', 'Site work', site, 1), session('s_notes', 'Notes work', notes, 2)],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead', tabs: ['s_lead'] } }],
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
const item = (n) => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items.find((i) => i.n === n)
const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
const started = () => sessions().filter((s) => !s.draft && !['s_lead', 's_site', 's_notes'].includes(s.id))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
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
  const where = join(userData, 'where-s_lead.json')
  check('the session that keeps the items is running', await until(() => existsSync(where), 20_000))
  const oyakata = async (...args) => (await fetch(readFileSync(where, 'utf8'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', args, cwd: recent }) })).json()
  await oyakata('item', 'add', 'Release 1.2', '--goal', 'Published on the site, with its notes', '--link', 'Site work')
  await oyakata('item', 'set', '1', '--active')
  await oyakata('item', 'add', 'Tidy the notes', '--link', 'Notes work')
  await oyakata('item', 'set', '2', '--active')
  await oyakata('item', 'add', 'Full of links', ...Array.from({ length: 20 }, (_, i) => ['--link', `https://example.com/n/${i}`]).flat())
  await oyakata('item', 'set', '3', '--active')
  await oyakata('item', 'add', 'Done already')
  await oyakata('item', 'done', '4')

  const openItems = () => page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const row = (title) => page.locator('.items-row', { hasText: title })
  const openRow = async (title) => {
    await openItems()
    if ((await row(title).locator('.items-pick').getAttribute('aria-expanded')) !== 'true') await row(title).locator('.items-pick').click()
    return row(title)
  }
  const start = (r) => r.getByRole('button', { name: 'Start session' })
  const draft = page.locator('.new-page')
  const message = draft.locator('.composer-box textarea')
  const note = draft.locator('.composer-note[role="note"]')

  await openItems()
  check('an item’s row offers nothing until it is opened', (await page.locator('.items-page').getByRole('button', { name: 'Start session' }).count()) === 0)
  await page.locator('.items-group', { hasText: 'Closed items' }).locator('summary').click()
  check('a closed item starts no session', (await start(await openRow('Done already')).count()) === 0)
  check('one with no room for a link cannot start one', await start(await openRow('Full of links')).isDisabled())

  const release = await openRow('Release 1.2')
  await shot('item-start-session.png')
  await start(release).click()
  check('the New session page opens with the title and goal as the first message', await until(async () => (await message.inputValue()) === 'Release 1.2\n\nPublished on the site, with its notes'), await message.inputValue().catch(() => 'no page'))
  check('it says which item it is for', (await note.innerText()).includes('Will be linked to item #1: Release 1.2'), await note.innerText().catch(() => 'none'))
  check('in the folder of the session last linked to it', await until(() => sessions().find((s) => s.draft)?.cwd === site), sessions().find((s) => s.draft)?.cwd)
  await shot('item-start-session-page.png')
  check('nothing is started or linked yet', started().length === 0 && item(1).links.sessions.length === 1, JSON.stringify(item(1).links))

  await message.fill('Release 1.2: write the notes first')
  await start(await openRow('Release 1.2')).click()
  check('asked again, the page open for it is shown as it was left', await until(async () => (await message.inputValue()) === 'Release 1.2: write the notes first') && sessions().filter((s) => s.draft).length === 1, await message.inputValue().catch(() => 'no page'))

  // Another item takes a page of its own, and leaves that one alone.
  await start(await openRow('Tidy the notes')).click()
  check('another item opens a page of its own', await until(async () => (await message.inputValue()) === 'Tidy the notes'), await message.inputValue().catch(() => 'no page'))
  await start(await openRow('Release 1.2')).click()
  await until(async () => (await message.inputValue()).startsWith('Release'))
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  check('started, the session is linked to the item', await until(() => started().length === 1 && item(1).links.sessions.includes(started()[0].id)), JSON.stringify(item(1).links))
  check('it runs in that folder and is given the message', started()[0]?.cwd === site && await until(() => existsSync(typed) && readFileSync(typed, 'utf8').includes('write the notes first'), 20_000))
  const linked = (await openRow('Release 1.2')).locator('.items-links button')
  check('and the item shows it', await until(async () => (await linked.count()) === 2), (await linked.allInnerTexts()).join(' | '))

  // A chat in a folder nobody trusted: the same question as for any new session, before anything runs.
  await start(await openRow('Tidy the notes')).click()
  await until(async () => (await message.inputValue()) === 'Tidy the notes')
  await draft.getByRole('button', { name: /^Start chat/ }).click()
  check('a folder nobody trusted is asked about first', await page.locator('.folder-trust').first().waitFor({ timeout: 10_000 }).then(() => true, () => false))
  check('and that session is linked to its item', await until(() => started().some((s) => s.cwd === notes && item(2).links.sessions.includes(s.id))), JSON.stringify(item(2).links))

  // Not for the item after all.
  await start(await openRow('Tidy the notes')).click()
  await note.getByRole('button', { name: 'Do not link' }).click()
  check('the link can be left out', await until(async () => (await note.count()) === 0) && (await message.inputValue()) === 'Tidy the notes')
  const before = item(2).links.sessions.length
  const count = started().length
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  check('and then nothing is linked', await until(() => started().length === count + 1) && item(2).links.sessions.length === before, JSON.stringify(item(2).links))
  // The item filled up while its page was open: the session starts all the same, and its pane says it is not linked.
  await start(await openRow('Tidy the notes')).click()
  await until(async () => (await note.count()) === 1)
  const room = 20 - item(2).links.sessions.length - item(2).links.urls.length
  await oyakata('item', 'link', '2', ...Array.from({ length: room }, (_, i) => `https://example.com/m/${i}`))
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  const unlinked = page.locator('.sign-in-bar', { hasText: 'This session could not be linked to item #2.' })
  check('a session that could not be linked starts, and its pane says so', await unlinked.waitFor({ timeout: 10_000 }).then(() => true, () => false) && await until(() => started().length === count + 2))
  await shot('item-start-session-unlinked.png')
  await unlinked.getByRole('button', { name: 'Close' }).click()
  check('until closed', await until(async () => (await unlinked.count()) === 0))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

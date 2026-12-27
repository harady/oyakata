// End-to-end check of an item's question in "Your turn": asked with `oyakata item ask`, it is
// counted at the top of the sidebar, shown with its choices as buttons (the recommended one
// marked), and answered with one of them or in the person's own words. The answer is kept on the
// item and given to the session that asked as the person's words. A bot's conversation adds items
// as the bot, and removing the bot cancels them. One it adds in its conversation with the person is
// shown in Your turn once done, until marked read.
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

const whereOf = (id) => join(userData, `where-${id}.json`)
const where = whereOf('s_lead')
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
if (process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(userData)} + '/where-' + process.env.OYAKATA_SESSION_ID + '.json', JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('stand-in agent ready\\r\\n> ')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typed)}, d))
`,
)
// "Other work" is a bot's conversation.
writeFileSync(join(userData, 'bots.json'), JSON.stringify({ bots: [{ id: 'bot_releaser', name: 'Releaser', folder: join(userData, 'bots', 'releaser'), vendor: 'claude', workbenchId: 'wb', homeSessionId: 's_other', createdAt: 1 }] }))
// What the asking session's conversation already holds: an answer given to it before.
const conversation = '00000000-0000-4000-8000-000000000001'
mkdirSync(join(userData, 'claude-home', 'projects', 'work'), { recursive: true })
writeFileSync(
  join(userData, 'claude-home', 'projects', 'work', `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u0', message: { role: 'user', content: 'The person answered your question on item 1 (Release 1.2).\nQuestion: Which day?\nAnswer: After lunch' } },
    { type: 'assistant', uuid: 'a0', parentUuid: 'u0', message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn' } },
  ].map((line) => JSON.stringify(line)).join('\n') + '\n',
)
const session = (id, title, at) => ({ id, vendor: 'claude', cwd: work, title, createdAt: at, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ ...session('s_lead', 'Release lead', 1), vendorSessionId: conversation }, session('s_other', 'Other work', 2)],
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
  const asked = await oyakata('item', 'ask', '1', 'Publish today?', '--choice', 'Yes', '--choice', 'After the review', '--recommend', '2', '--detail', 'The checks passed; one review is open (https://example.com/pr/7).')
  check('the question is asked', asked.ok, asked.message)
  // Out of sight, the computer says so as it does for a session that needs the person; clicked, it opens Your turn.
  const told = () => app.evaluate(() => globalThis.oyakataTestNotifications ?? [])
  check('the computer is told of the question, as for a session that needs the person', await until(async () => (await told()).some((n) => n.title === 'Release 1.2 - asks you' && n.body === 'Publish today?' && n.sessionId === 'item:1')), JSON.stringify(await told()))
  check('an item’s question is counted in Your turn', await until(async () => (await turn.count()) === 1 && (await turn.innerText()).includes('1')), await turn.innerText().catch(() => 'none'))

  // The notification, clicked, opens Your turn with the question.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('notify:clicked', 'item:1'))
  const box = page.getByRole('dialog', { name: 'Your turn' })
  check('clicking the notification opens Your turn', await box.waitFor({ timeout: 5000 }).then(() => true, () => false))
  await page.keyboard.press('Escape')
  await turn.click()
  const row = box.locator('.turn-list > li').first()
  check('it shows as the item, with the session that asked', await until(async () => (await row.locator('.turn-title').innerText()) === 'Release 1.2' && (await row.locator('.turn-meta').innerText()).includes('Release lead')), await row.innerText().catch(() => ''))
  check('with its question and what was added', (await box.locator('.item-question').innerText()) === 'Publish today?' && (await box.locator('.item-detail').innerText()).includes('one review is open'))
  const choices = box.locator('.item-choices button')
  check('its choices are buttons of one size, the recommended one marked', (await choices.count()) === 2 && (await choices.nth(1).innerText()).includes('Recommended') && (await choices.nth(1).getAttribute('class')).includes('item-choice-recommended') &&
    (await choices.nth(0).evaluate((b) => getComputedStyle(b).fontSize)) === (await choices.nth(1).evaluate((b) => getComputedStyle(b).fontSize)), (await choices.allInnerTexts()).join(' | '))
  await shot('item-your-turn.png')
  const link = box.locator('.item-detail a')
  check('an address in what was added can be pressed', (await link.count()) === 1 && (await link.getAttribute('href')) === 'https://example.com/pr/7' && (await box.locator('.item-detail').innerText()).endsWith('(https://example.com/pr/7).'))

  // Open: the conversation, with the question quoted in the box, for the person to say what they will about it.
  await row.getByRole('button', { name: 'Open' }).click()
  const band = page.locator('.composer-reply')
  check('Open shows the chat of the session that asked, the question quoted', await until(async () => (await band.count()) === 1 && (await band.locator('b').innerText()) === 'Replying to a question' && (await band.locator('.composer-reply-words').getAttribute('title')) === '#1 Release 1.2\nPublish today?'), await band.innerText().catch(() => 'no band'))
  const answered = page.locator('.chat-user-text').first()
  check('an answer given before reads as a reply', await until(async () => (await answered.innerText().catch(() => '')) === '> #1 Release 1.2\n> Which day?\n\nAfter lunch'), await answered.innerText().catch(() => 'no message'))
  await shot('item-open-wide.png')
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 700))
  await shot('item-open-narrow.png')
  await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), size)
  const composer = page.locator('.composer-box textarea')
  const quoted = () => band.locator('.composer-reply-words').getAttribute('title').catch(() => '')
  // Another question from the same session, opened with nothing written under the first one.
  const askAgain = async (question) => {
    await oyakata('item', 'set', '1', '--active')
    check('(' + question + ' is asked)', (await oyakata('item', 'ask', '1', question, '--choice', 'Yes', '--choice', 'After the review', '--recommend', '2', '--detail', 'The checks passed; one review is open (https://example.com/pr/7).')).ok)
  }
  await askAgain('And the notes?')
  await turn.click()
  await row.getByRole('button', { name: 'Open' }).click()
  check('with nothing written, another question takes the quote’s place', await until(async () => (await quoted()) === '#1 Release 1.2\nAnd the notes?'), await quoted())
  await askAgain('Publish today?')
  await turn.click()
  await row.getByRole('button', { name: 'Open' }).click()
  check('and so does the next', await until(async () => (await quoted()) === '#1 Release 1.2\nPublish today?'), await quoted())
  await composer.fill('Tell me more first')
  // Opened again: what is being written stays as it is.
  await turn.click()
  await row.getByRole('button', { name: 'Open' }).click()
  check('opened again, the words in the box and the quote stay', (await composer.inputValue()) === 'Tell me more first' && (await band.count()) === 1)
  await composer.press('Enter')
  check('the quote and the person’s words are all that is sent', await until(() => typedText().includes('> #1 Release 1.2\n> Publish today?\n\nTell me more first')), typedText().slice(-300))
  check('the question still waits', items()[0]?.state === 'needs-you')
  await turn.click()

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
  // With Your turn open in front, the question is in sight: the computer says nothing more.
  await page.keyboard.press('Control+Enter')
  check('Your turn opens from the keyboard', await box.waitFor({ timeout: 5000 }).then(() => true, () => false))
  const toldBefore = (await told()).length
  await oyakata('item', 'ask', '1', 'Sign it first?', '--choice', 'Yes', '--choice', 'No')
  check('the question is in sight', await box.locator('.item-question', { hasText: 'Sign it first?' }).waitFor({ timeout: 5000 }).then(() => true, () => false))
  await new Promise((r) => setTimeout(r, 1000))
  check('and the computer does not tell of it', (await told()).length === toldBefore, JSON.stringify((await told()).slice(toldBefore)))
  await page.keyboard.press('Escape')
  await oyakata('item', 'ask', '1', 'Tag it now?', '--choice', 'Yes', '--choice', 'No')
  check('a new question shows again', await until(async () => (await turn.count()) === 1))
  await oyakata('item', 'set', '1', '--waiting', 'the tag to be signed')
  check('one taken back leaves Your turn', await until(async () => (await turn.count()) === 0))

  // A bot's conversation acts as the bot: the items it adds are the bot's, and go when the bot does.
  check('the bot’s conversation is running', await until(() => existsSync(whereOf('s_other')), 20_000))
  const bot = JSON.parse(readFileSync(whereOf('s_other'), 'utf8'))
  const asBot = async (...args) => (await fetch(bot.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: bot.session, args, cwd: work }) })).json()
  const byBot = await asBot('item', 'add', 'Weekly notes')
  check('its conversation adds an item', byBot.ok, byBot.message)
  const botItem = () => items().find((i) => i.title === 'Weekly notes')
  check('which the bot owns', botItem()?.owner?.bot === 'bot_releaser', JSON.stringify(botItem()?.owner))
  // Asked for in its conversation with the person, an item it does is told to them once done.
  const asked2 = await asBot('item', 'add', 'Changelog')
  const changelogN = asked2.message.match(/item (\d+)/)?.[1]
  check('nothing waits while it is at work on it', (await turn.count()) === 0)
  await asBot('item', 'done', changelogN, '--result', 'Written in CHANGELOG.md')
  check('done, it is counted in Your turn', await until(async () => (await turn.count()) === 1), await turn.innerText().catch(() => 'none'))
  await page.keyboard.press('Escape')
  await turn.click()
  const doneRow = box.locator('.turn-list > li', { hasText: 'Changelog' })
  check('it shows as done, with how it ended', await until(async () => (await doneRow.locator('.turn-meta').innerText().catch(() => '')).includes('Done') && (await doneRow.locator('.turn-done').innerText().catch(() => '')) === 'Written in CHANGELOG.md'), await doneRow.innerText().catch(() => 'no row'))
  await shot('item-done-your-turn.png')
  // Done again since it was shown, it is not marked read by the older showing.
  const firstDone = items().find((i) => i.title === 'Changelog')?.closedAt
  await asBot('item', 'set', changelogN, '--active')
  await asBot('item', 'done', changelogN, '--result', 'Moved to the docs')
  await until(() => items().find((i) => i.title === 'Changelog')?.closedAt !== firstDone)
  await page.evaluate(([n, at]) => window.oyakata.itemSeen(n, at), [Number(changelogN), firstDone])
  check('read from an older showing, its new ending stays to be read', await until(async () => (await doneRow.locator('.turn-done').innerText().catch(() => '')) === 'Moved to the docs') && items().find((i) => i.title === 'Changelog')?.doneUnseen === true, JSON.stringify(items().find((i) => i.title === 'Changelog')))
  await doneRow.getByRole('button', { name: 'Mark as read' }).click()
  check('marked read, it leaves Your turn', await until(async () => (await turn.count()) === 0))
  check('and is seen, for good', await until(() => !items().find((i) => i.title === 'Changelog')?.doneUnseen))
  // The items' page shows one bot's items when asked; once that bot is gone, all of them again.
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const filter = page.locator('.items-page select')
  const titles = async () => (await page.locator('.items-page .items-title').allTextContents()).sort().join(',')
  check('the items can be shown by their bot', await until(async () => (await filter.count()) === 1))
  await filter.selectOption({ label: 'Releaser' })
  check('showing only that bot’s', await until(async () => (await titles()) === 'Changelog,Weekly notes'), await titles())
  const removed = await page.evaluate(() => window.oyakata.removeBot('bot_releaser'))
  check('the bot is removed', removed.ok, removed.error)
  check('removing the bot cancels its open items, saying why', await until(() => botItem()?.state === 'canceled' && JSON.stringify(botItem()?.log).includes('the bot was removed')), JSON.stringify(botItem()?.log.slice(-1)))
  check('and leaves the others as they were', items().find((i) => i.title === 'Release 1.2')?.state === 'waiting')
  check('the page shows them all again, with no filter left', await until(async () => (await filter.count()) === 0 && (await titles()) === 'Changelog,Release 1.2,Weekly notes'), await titles())

  // An answer that cannot be given to the session that asked (removed since) is kept on the item,
  // and its row stays to say so: the item's change must not take the row, and the word, with it.
  const docs = await asBot('item', 'add', 'Docs pass')
  const docsN = docs.message.match(/item (\d+)/)?.[1]
  await asBot('item', 'ask', docsN, 'Merge the docs?', '--choice', 'Yes', '--choice', 'No')
  check('its question shows', await until(async () => (await turn.count()) === 1))
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .session', { hasText: 'Other work' }).click({ button: 'right' })
  await page.locator('.session-menu .menu-item', { hasText: 'Remove…' }).click()
  check('the session that asked is removed', await until(() => !JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.some((x) => x.id === 's_other')))
  await turn.click()
  const gone = box.locator('.turn-list > li', { hasText: 'Docs pass' })
  await gone.locator('.item-choices button', { hasText: 'Yes' }).click()
  check('the answer is kept on the item', await until(() => items().find((i) => i.title === 'Docs pass')?.answer?.text === 'Yes'))
  check('and its row stays, saying it could not be given', await until(async () => (await gone.locator('[role="alert"]').innerText().catch(() => '')).includes('could not be reached')), await gone.innerText().catch(() => 'row gone'))
  check('its choices can no longer be pressed', await gone.locator('.item-choices button').first().isDisabled())
  check('and the item’s log says so', JSON.stringify(items().find((i) => i.title === 'Docs pass')?.log).includes('could not be sent'))

  // The items' page: a tab, opened from the sidebar, with the items in groups by state.
  await oyakata('item', 'ask', '1', 'Ship the notes?', '--choice', 'Yes', '--choice', 'Not yet', '--recommend', '1', '--detail', 'The changelog is written.')
  await page.keyboard.press('Escape')
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const itemsPage = page.locator('.items-page')
  check('the items open as a tab', await until(async () => (await page.locator('.pane .tab.items-tab.on').count()) === 1 && (await itemsPage.count()) === 1))
  const groups = async () => (await itemsPage.locator('.items-group summary').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join(' | ')
  check('in groups by state, with their counts', await until(async () => (await groups()) === 'Your turn 1 | In progress 1 | Closed items 2'), await groups())
  check('the first groups open, the closed ones folded', await itemsPage.locator('.items-group').nth(0).evaluate((d) => d.open) && !(await itemsPage.locator('.items-group').nth(2).evaluate((d) => d.open)))
  const release = itemsPage.locator('.items-row', { hasText: 'Release 1.2' })
  check('a row says its question and its owner', (await release.locator('.items-said').innerText()) === 'Ship the notes?' && (await release.locator('.items-owner').innerText()) === 'Release lead')
  await release.locator('.items-pick').click()
  check('opened, it shows the question with its choices, the last answer and the log', await until(async () => (await release.locator('.item-question').innerText().catch(() => '')) === 'Ship the notes?' &&
    (await release.locator('.item-choices button').count()) === 2 && (await release.locator('.items-detail').innerText()).includes('Neither: start with the breaking change') && (await release.locator('.items-log li').count()) > 3), await release.innerText())
  const logText = await release.locator('.items-log').innerText()
  check('an answer and its sending are one line of the log, today’s with the time only', /Answered: After the review \(sent to the session that asked\)/.test(logText) && !logText.includes('The answer was sent') && !logText.includes(String(new Date().getFullYear())), logText)
  await shot('items-page.png')
  await release.locator('.items-detail').getByRole('button', { name: 'Open', exact: true }).click()
  check('the items’ page opens the question too', await until(async () => (await page.locator('.composer-reply .composer-reply-words').getAttribute('title').catch(() => '')) === '#1 Release 1.2\nShip the notes?'))
  await page.locator('.composer-reply button').click()
  await page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  await until(async () => (await release.count()) === 1)
  if (!(await release.locator('.items-detail').count())) await release.locator('.items-pick').click()
  await release.locator('.item-choices button', { hasText: 'Yes' }).click()
  check('its question is answered there, and reaches the session that asked', await until(() => typedText().includes('Answer: Yes') && items()[0]?.answer?.text === 'Yes'), typedText().slice(-120))
  check('the item moves on to In progress, still open', await until(async () => (await groups()).startsWith('In progress 2') && (await release.locator('.items-detail').count()) === 1), await groups())

  // The person moves it to a bot from the page: the bot owns it, its links and log staying.
  const shipper = (await page.evaluate(() => window.oyakata.createBot({ name: 'Shipper', role: 'Ship.', projects: [], vendor: 'claude' }))).bot
  page.on('dialog', (dialog) => void dialog.accept())
  await release.getByRole('combobox', { name: 'Owner' }).selectOption({ label: 'Shipper' })
  check('moved to a bot, the item is the bot’s', await until(() => items()[0]?.owner?.bot === shipper.id && items()[0]?.log.at(-1)?.what === 'Moved to Shipper'), JSON.stringify(items()[0]?.log.slice(-2)))
  check('and its row says so', await until(async () => (await release.locator('.items-owner').innerText()) === 'Shipper'), await release.innerText())
  await shot('items-moved.png')
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

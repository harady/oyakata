// End-to-end check of `oyakata item`: items added, moved and asked about by sessions' commands are
// kept by the app in items.json; only the owner moves an item, a session it links to may add notes;
// numbers are never used again, also after the app starts again. Drives a build of the app with
// Playwright.
//
//   pnpm build && node e2e/items-command.e2e.mjs
//
// The sessions giving the commands are stand-ins, which tell the test where the app's command
// answers; the test posts there what the `oyakata` command would.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
mkdirSync(work)

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(${JSON.stringify(userData)}, 'where-' + process.env.OYAKATA_SESSION_ID + '.json'), JSON.stringify({ url: process.env.OYAKATA_CLI_URL, session: process.env.OYAKATA_SESSION_ID }))
process.stdout.write('stand-in ready\\r\\n> ')
setInterval(() => {}, 1000)
`,
)
const session = (id, title) => ({ id, vendor: 'claude', cwd: work, title, createdAt: Date.now(), launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_owner', 'Release lead'), session('s_helper', 'Release helper')],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [0.5, 0.5], children: [{ kind: 'pane', id: 'p1', sessionId: 's_owner' }, { kind: 'pane', id: 'p2', sessionId: 's_helper' }] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node "${standIn}"` } },
  }),
)

const itemsFile = join(userData, 'items.json')
const saved = () => JSON.parse(readFileSync(itemsFile, 'utf8'))
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const caller = (id) => {
  const { url, session } = JSON.parse(readFileSync(join(userData, `where-${id}.json`), 'utf8'))
  return async (...args) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, args, cwd: work }) })).json()
}

let app = await launch()
try {
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  check('both sessions are running', await until(() => existsSync(join(userData, 'where-s_owner.json')) && existsSync(join(userData, 'where-s_helper.json'))))
  const owner = caller('s_owner')
  const helper = caller('s_helper')

  const added = await owner('item', 'add', 'Release 1.2', '--goal', 'Published on the site', '--link', 'Release helper', '--link', 'https://example.com/pr/12')
  check('add answers with the item’s number', added.ok && added.message === 'Added item 1: Release 1.2', added.message)
  const first = () => saved().items.find((i) => i.n === 1)
  check('kept in items.json, owned by the session that added it, linked as named', first()?.state === 'planned' && first()?.owner?.session === 's_owner' &&
    JSON.stringify(first()?.links) === JSON.stringify({ sessions: ['s_helper'], urls: ['https://example.com/pr/12'] }), JSON.stringify(first()))
  const unknown = await owner('item', 'link', '1', 'Release')
  check('a link to no session by that name is refused, naming those close to it', !unknown.ok && /no session is named "Release"; close to it: "Release lead"/.test(unknown.message), unknown.message)

  const asked = await owner('item', 'ask', '1', 'Publish today?', '--choice', 'Yes', '--choice', 'After the review', '--recommend', '2')
  check('a question with its choices puts the item in Needs you', asked.ok && first()?.state === 'needs-you' && first()?.ask?.recommended === 1 && first()?.ask?.by === 's_owner', JSON.stringify(first()?.ask))
  const one = await owner('item', 'ask', '1', 'Only one?', '--choice', 'Yes')
  check('a question with one choice is refused, saying how many', !one.ok && /2 to 6 choices/.test(one.message), one.message)

  const moved = await helper('item', 'set', '1', '--active')
  check('a session that does not own it cannot move it', !moved.ok && /not this session's to change/.test(moved.message), moved.message)
  const noted = await helper('item', 'note', '1', 'Notes drafted')
  check('a session it links to may add a note', noted.ok && first()?.log.at(-1)?.what === 'Notes drafted' && first()?.log.at(-1)?.by === 's_helper', noted.message)

  const listed = await owner('item', 'list')
  check('the list shows it as needing you, with its question', listed.ok && /^#1 +Needs you +Release 1\.2 +\(Release lead \(s_owner\)\) — asks: Publish today\?$/.test(listed.message), listed.message)
  const shown = await helper('item', 'show', '1')
  check('show gives its choices, links and log', shown.ok && /2\. After the review \(recommended\)/.test(shown.message) && /Sessions: Release helper \(s_helper\)/.test(shown.message) && /Release helper \(s_helper\): Notes drafted/.test(shown.message), shown.message)

  const waiting = await owner('item', 'set', '1', '--waiting', 'the review of the notes', '--until', '2d')
  check('waiting says what for, and until when', waiting.ok && first()?.state === 'waiting' && first()?.ask === undefined && first()?.waitingFor?.until > Date.now() + 47 * 3_600_000, JSON.stringify(first()?.waitingFor))
  const wrongTime = await owner('item', 'set', '1', '--waiting', 'x', '--until', 'soon')
  check('a time it cannot read is refused with the forms it takes', !wrongTime.ok && /30m, 2h, 3d/.test(wrongTime.message), wrongTime.message)

  const done = await owner('item', 'done', '1', '--result', 'Published')
  check('done, with its result', done.ok && first()?.state === 'done' && first()?.result === 'Published', done.message)
  const changeClosed = await owner('item', 'note', '1', 'Late note')
  check('a closed item still takes notes', changeClosed.ok)
  const askClosed = await owner('item', 'ask', '1', 'Again?', '--choice', 'a', '--choice', 'b')
  check('but is opened again before it changes', !askClosed.ok && /open it again first with oyakata item set 1 --active/.test(askClosed.message), askClosed.message)

  const second = await helper('item', 'add', 'Tidy the docs')
  check('another session’s item is its own', second.ok && saved().items.find((i) => i.n === 2)?.owner?.session === 's_helper', second.message)
  await helper('item', 'cancel', '2', '--reason', 'Folded into the release')

  await closeApp(app)
  app = await launch()
  const again = await app.firstWindow({ timeout: 20_000 })
  await again.locator('.sidebar').waitFor({ timeout: 20_000 })
  // The stand-ins write where to post again as they start.
  await until(() => existsSync(join(userData, 'where-s_owner.json')))
  await sleep(1500)
  const third = await caller('s_owner')('item', 'add', 'Next release')
  check('after the app starts again, the items are there and numbers go on', third.ok && third.message === 'Added item 3: Next release' && saved().items.length === 3, third.message)
  const all = await caller('s_owner')('item', 'list', '--all', '--json')
  check('list --all --json gives every item', all.ok && JSON.parse(all.message).map((i) => `${i.n}:${i.state}`).join(',') === '3:planned,2:canceled,1:done', all.message.slice(0, 200))

  // A session started for an item is linked to it; one the caller could not link is not started.
  const sessionCount = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.length
  const before = sessionCount()
  const refused = await caller('s_helper')('session', 'new', '--agent', 'claude', '--name', 'Not for it', '--item', '3')
  check('session new --item is refused for an item the caller may not link, before it starts', !refused.ok && /not this session's to change/.test(refused.message) && sessionCount() === before, refused.message)
  const started = await caller('s_owner')('session', 'new', '--agent', 'claude', '--name', 'Release notes', '--item', '3')
  const third3 = () => saved().items.find((i) => i.n === 3)
  check('session new --item links the session it starts to the item', started.ok && /Linked it to item 3\./.test(started.message) && third3()?.links.sessions.length === 1 && third3()?.links.sessions[0] !== 's_owner', started.message)
  // Full (20 links, the caller among them): the new session would be one more, so none is started.
  const filled = await caller('s_owner')('item', 'link', '3', 'Release lead', ...Array.from({ length: 18 }, (_, i) => `https://example.com/n/${i}`))
  const startedBefore = sessionCount()
  const full = await caller('s_owner')('session', 'new', '--agent', 'claude', '--name', 'One too many', '--item', '3')
  check('session new --item is refused for an item with no room left, even when the caller is linked', filled.ok && third3()?.links.sessions.length + third3()?.links.urls.length === 20 && !full.ok && sessionCount() === startedBefore, `${filled.message} / ${full.message}`)
} finally {
  await closeApp(app)
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)

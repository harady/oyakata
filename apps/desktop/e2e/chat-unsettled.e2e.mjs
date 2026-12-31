// The rows a chat draws depend on their heights, and their heights on which are drawn. Should that
// never settle, React gave up on the whole page and the window went blank. Here a list is made that
// cannot settle (its width is another one each time it is read), in one of two chats side by side:
// both stay, the conversation can be read, the app's log has one line of it with no words of the
// conversation, and once the width holds still the next change lays the chat out as ever.
//
//   pnpm build && node e2e/chat-unsettled.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-unsettled-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

const TURNS = 80
const conversation = (name) => {
  const id = randomUUID()
  const lines = []
  for (let i = 0; i < TURNS; i++) {
    lines.push(JSON.stringify({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `${name} question ${i}` } }))
    lines.push(JSON.stringify({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `${name} answer ${i}. ${'Some more words of it. '.repeat(i % 12)}` }] } }))
  }
  writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')
  return id
}
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
const session = (id, title, n) => ({ id, vendor: 'claude', cwd: work, title, createdAt: n, view: 'chat', chatOnly: true, vendorSessionId: conversation(title), launch: { permission: 'default' }, chosenPermission: 'default' })
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId, tabs: [sessionId] })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'split', id: 'split', direction: 'row', sizes: [0.5, 0.5], children: [pane('p1', 's-first'), pane('p2', 's-second')] } }],
  sessions: [session('s-first', 'First', 1), session('s-second', 'Second', 2)],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const list = page.locator('.chat[data-session-id="s-first"] .chat-list')
  const other = page.locator('.chat[data-session-id="s-second"] .chat-list')
  await list.getByText(`First answer ${TURNS - 1}.`).waitFor({ timeout: 30_000 })
  await other.getByText(`Second answer ${TURNS - 1}.`).waitFor({ timeout: 30_000 })
  const logPath = await app.evaluate(({ app }) => app.getPath('logs'))
  const logFile = [join(userData, 'logs', 'main.log'), join(logPath, 'main.log')].find((file) => existsSync(file))
  const unsettled = () => readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes('rows did not settle'))
  assert.equal(unsettled().length, 0, 'a chat as ever settles')

  // Each time it is read, the width is the next of three that rows wrap differently at. All three are
  // wide enough for the marks of the person's messages, which read it too: were one not, they would come
  // and go with each reading, and their coming lay the chat out once more than this is about.
  await list.evaluate((el) => {
    let reads = 0
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => [540, 620, 700][reads++ % 3] })
  })
  // The rows in view, and whether any of the view is room of rows not drawn.
  const inView = (l) => l.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const seen = [...el.children].filter((c) => {
      const r = c.getBoundingClientRect()
      return r.bottom > box.top + 1 && r.top < box.bottom - 1
    })
    return { rows: seen.filter((c) => !c.classList.contains('chat-history-space')).length, blank: seen.some((c) => c.classList.contains('chat-history-space')), atEnd: el.scrollHeight - el.scrollTop - el.clientHeight < 2 }
  })
  const readable = async (what) => {
    await page.waitForTimeout(300)
    for (const l of [list, other]) {
      assert.equal(await l.count(), 1, `${what}: both chats are still there ${errors.slice(0, 1)}`)
      const seen = await inView(l)
      assert.ok(seen.rows > 0 && !seen.blank, `${what}: the conversation can be read: ${JSON.stringify(seen)}`)
    }
  }
  // A pixel taller, as a window moved to another place of the screen may be.
  const taller = (px) => page.evaluate((px) => { document.querySelector('.app').style.height = `calc(100% - ${px}px)` }, px)
  await taller(1)
  await readable('a pixel of height')
  // The page's line goes to the log through the app, a moment later on a slow computer: it is waited
  // for, and then a while longer, so that a second one would be there too.
  for (const until = Date.now() + 10_000; unsettled().length === 0 && Date.now() < until; ) await page.waitForTimeout(100)
  await page.waitForTimeout(500)
  const lines = unsettled()
  assert.equal(lines.length, 1, 'the log says so in one line')
  assert.ok(!/question|answer|words/i.test(lines[0]), lines[0])
  console.log(lines[0].trim())

  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 3
  })
  await readable('scrolled up')
  await taller(40)
  await readable('reading above, another height')

  // The width holds still: the next change lays the chat out as ever.
  await list.evaluate((el) => {
    delete el.clientWidth
  })
  const before = unsettled().length
  await page.getByRole('button', { name: 'Jump to the latest' }).click()
  await taller(80)
  await readable('settled again')
  assert.ok((await inView(list)).atEnd, 'back at the end')
  assert.ok((await list.locator(':scope > .chat-user').count()) < TURNS / 2, 'only the rows near the view are drawn')
  // A line comes to the log a moment late: as long as for a second one above.
  await page.waitForTimeout(500)
  assert.equal(unsettled().length, before, 'nothing more in the log')
  assert.deepEqual(errors, [])
  console.log('chat-unsettled: ok')
} finally {
  await closeApp(app)
}

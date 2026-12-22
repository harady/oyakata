// The scrollbar of a chat held with the mouse as the chat's size changes. The list is kept as tall as
// it was while it is held, with room where rows turn out shorter than they were taken to be (here
// replies that are a link to a very long address); with the view in that room, the first rows and
// the last took turns being drawn without end, which once blanked the window. The app's log says so
// when a chat's rows do not settle: it must have no such line, and rows must be in view.
//
//   pnpm build && node e2e/chat-held-scrollbar.e2e.mjs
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
const userData = tempFolder('chat-held-scrollbar-')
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
    lines.push(JSON.stringify({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `${name} answer ${i}. [A link](https://example.com/${'long/'.repeat(i % 3 ? 1000 : 10)})` }] } }))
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
  // The size of a small laptop's window, where the rows drawn first once ended above the view while
  // the room above them was none (they start at the first): on a larger screen that went unseen.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 768))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const list = page.locator('.chat[data-session-id="s-first"] .chat-list')
  await list.getByText(`First answer ${TURNS - 1}.`).waitFor({ timeout: 30_000 })
  const logPath = await app.evaluate(({ app }) => app.getPath('logs'))
  const logFile = [join(userData, 'logs', 'main.log'), join(logPath, 'main.log')].find((file) => existsSync(file))
  assert.ok(logFile, 'the log is there to read')
  const unsettled = () => readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes('rows did not settle'))
  // While it is held, the rows at its thumb's place are drawn over the list.
  const inView = () => list.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [...(el.closest('.chat').querySelector('.chat-peek-rows') ?? el).children].filter((c) => !c.classList.contains('chat-history-space')).some((c) => {
      const r = c.getBoundingClientRect()
      return r.bottom > box.top + 1 && r.top < box.bottom - 1
    })
  })
  // A pixel taller or shorter, as a window moved to another place of the screen may be.
  const shorter = (px) => page.evaluate((px) => new Promise((done) => {
    document.querySelector('.app').style.height = `calc(100% - ${px}px)`
    setTimeout(done, 60)
  }), px)

  let blank = 0
  for (const part of [0.97, 0.8, 0.5, 0.2, 0.03]) {
    const box = await list.boundingBox()
    const x = box.x + box.width - 5
    // Held where the thumb is at the end, then moved up with it.
    await page.getByRole('button', { name: 'Jump to the latest' }).first().click({ timeout: 500 }).catch(() => {})
    await page.waitForTimeout(100)
    // The thumb is at the bottom of the track, above the arrow if there is one: on it, a drag moves far.
    let from = null
    for (const up of [20, 24, 30, 10]) {
      const was = await list.evaluate((el) => el.scrollTop)
      await page.mouse.move(x, box.y + box.height - up)
      await page.mouse.down()
      await page.mouse.move(x, box.y + box.height - up - 4)
      await page.waitForTimeout(60)
      if (was - (await list.evaluate((el) => el.scrollTop)) > 10) {
        from = box.y + box.height - up
        break
      }
      await page.mouse.up()
    }
    assert.ok(from !== null, 'the thumb is taken hold of')
    for (let step = 1; step <= 6; step++) {
      await page.mouse.move(x, from - ((1 - part) * (box.height - 40) * step) / 6)
      await shorter(step % 3)
      if (!(await inView())) blank++
    }
    await page.mouse.up()
    await page.waitForTimeout(150)
    assert.ok(await inView(), `let go at ${part}: rows are in view`)
  }
  console.log(`moments without a row in view while held: ${blank} of 30`)
  assert.deepEqual(unsettled(), [], 'the rows settle')
  assert.equal(blank, 0, 'rows are in view all the while')
  assert.deepEqual(errors, [])
  console.log('chat-held-scrollbar: ok')
} finally {
  await closeApp(app)
}

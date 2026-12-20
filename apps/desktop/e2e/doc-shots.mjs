// Takes the pictures of the guides (docs/images, all but the README's: see readme-shots.mjs) from a
// build of the app, with made-up sample data.
//
// No real agent is started: Claude Code and Codex are small stand-ins (written below), the other
// agents are shown as not installed, and every folder is a temporary one. The app runs hidden, like
// the screen tests.
//
//   pnpm build && node e2e/doc-shots.mjs [folder for the pictures]

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] ?? join(appDir, '../..', 'docs', 'images'))
mkdirSync(out, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Did not show: ${what}`)
}
const settle = () => new Promise((r) => setTimeout(r, 800))

// Claude Code: signed in; in its stream mode it takes the first message, writes a task list and
// stays working, so that the next message waits in the queue.
const standInClaude = `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'sample')
mkdirSync(dir, { recursive: true })
const record = (o) => appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), cwd: process.cwd(), ...o }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = (() => { try { return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} } catch { return {} } })()
const hook = (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: join(dir, id + '.jsonl') }) }).catch(() => {}) : Promise.resolve()
}
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let asked = false
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user' || asked) continue
    asked = true
    record({ type: 'user', uuid: 'u1', message: { role: 'user', content: m.message.content } })
    await hook('UserPromptSubmit')
    const todo = (content, status, activeForm) => ({ content, status, activeForm })
    record({ type: 'assistant', uuid: 'a1', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [todo('Read the roadmap', 'completed', 'Reading the roadmap'), todo('Draft the summary', 'in_progress', 'Drafting the summary'), todo('Check the links', 'pending', 'Checking the links')] } }] } })
    record({ type: 'user', uuid: 'r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } })
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm2' } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Drafting the summary. ' } } })
  }
})
`

// Codex: installed, not signed in.
const standInCodex = `if (process.argv.slice(2).join(' ') === 'login status') { console.log('Not logged in'); process.exit(1) }
console.log('codex-cli 0.173.0')
`

/** The app on a temporary data folder of its own, with these sessions and workbenches. */
async function withApp({ sessions, workbenches, size }, take) {
  const userData = tempFolder('doc-shots-')
  const claudeConfig = join(userData, 'claude-config')
  const project = join(userData, 'projects', 'frontend')
  mkdirSync(project, { recursive: true })
  const history = join(claudeConfig, 'projects', 'sample')
  mkdirSync(history, { recursive: true })
  writeFileSync(join(userData, 'fake-claude.mjs'), standInClaude)
  writeFileSync(join(userData, 'fake-codex.mjs'), standInCodex)
  const command = (name) => (process.platform === 'win32' ? `node "${join(userData, name)}"` : `node '${join(userData, name)}'`)

  const at = Date.now() - 3_600_000
  const saved = sessions.map(({ id, title, ask, answer }, n) => {
    const session = { id, vendor: 'claude', cwd: project, title, createdAt: at + n * 60_000, view: 'chat', chatOnly: true }
    if (!ask) return session
    const vendorSessionId = randomUUID()
    const lines = [
      { type: 'user', uuid: `${id}-u`, message: { role: 'user', content: ask } },
      { type: 'assistant', uuid: `${id}-a`, message: { content: [{ type: 'text', text: answer }] } },
    ]
    writeFileSync(join(history, `${vendorSessionId}.jsonl`), lines.map((l) => JSON.stringify({ sessionId: vendorSessionId, ...l })).join('\n') + '\n')
    return { ...session, vendorSessionId }
  })
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: saved,
    workbenches,
    activeWorkbenchId: workbenches[0].id,
    // A command that is not on any computer shows its agent as not installed.
    settings: { commands: { claude: command('fake-claude.mjs'), codex: command('fake-codex.mjs'), grok: 'sample-not-installed', antigravity: 'sample-not-installed' } },
  }))

  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    // Every agent's own folder is a temporary one: nothing of the computer's real sign-ins or usage
    // can reach a picture.
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
  })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size)
    await page.reload()
    // No mark of a build from source: the installed app has none.
    await page.addStyleTag({ content: '.dev-mark { display: none !important; }' })
    const shot = async (name, area) => {
      // The temporary folder is under the user's own: a made-up path stands in for it.
      await page.evaluate((real) => {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        const plain = (s) => s.replaceAll('\\', '/')
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          if (plain(node.nodeValue).includes(real)) node.nodeValue = plain(node.nodeValue).replace(real, 'C:/projects')
        }
      }, join(userData, 'projects').replaceAll('\\', '/'))
      await captureWindow(app, join(out, name), area)
      console.log(`Wrote ${join(out, name)}`)
    }
    await take(page, shot)
  } finally {
    await closeApp(app)
  }
}

/** The part of the window these elements cover together, with a margin. */
async function around(page, locators, margin = 0) {
  const boxes = []
  for (const locator of locators) boxes.push(await locator.boundingBox())
  const left = Math.min(...boxes.map((b) => b.x)) - margin
  const top = Math.min(...boxes.map((b) => b.y)) - margin
  const right = Math.max(...boxes.map((b) => b.x + b.width)) + margin
  const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + margin
  return { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(right - left), height: Math.ceil(bottom - top) }
}

/** Nothing focused and the pointer out of the way, as the window looks at rest. */
async function atRest(page) {
  await page.mouse.move(700, 600)
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  await settle()
}

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const sideBySide = (id, left, right) => ({ kind: 'split', id, direction: 'row', sizes: [1, 1], children: [left, right] })
const WINDOW = [1400, 900]

let failed = false
try {
  // The workbenches guide: three jobs, the list, a switch and the menu.
  await withApp({
    size: WINDOW,
    sessions: [
      { id: 's_api', title: 'Release: API', ask: 'Bump the API version to 2.3.', answer: 'The version is 2.3 now, and the changelog has its entry.' },
      { id: 's_web', title: 'Release: web', ask: 'Check the web build for 2.3.', answer: 'The build passes. No warnings.' },
      { id: 's_fix', title: 'Fix: login timeout', ask: 'Why does the login time out after a minute?', answer: 'The session cookie is set to expire after 60 seconds. It should be 60 minutes.' },
      { id: 's_tests', title: 'Tests: login', ask: 'Add a test for the login timeout.', answer: 'Added one test. It fails now, and passes with the fix.' },
      { id: 's_docs', title: 'Docs: setup', ask: 'Update the setup steps.', answer: 'The steps now match the current install.' },
    ],
    workbenches: [
      { id: 'wb_release', name: 'Release', color: 'orange', layout: sideBySide('sp1', pane('p1', 's_api'), pane('p2', 's_web')) },
      { id: 'wb_bugs', name: 'Bug triage', color: 'blue', layout: sideBySide('sp2', pane('p3', 's_fix'), pane('p4', 's_tests')) },
      { id: 'wb_docs', name: 'Docs', color: 'green', layout: pane('p5', 's_docs') },
    ],
  }, async (page, shot) => {
    const row = (name) => page.locator('.sidebar').getByText(name, { exact: true }).first()
    await until('the release chats', async () => (await page.getByText('No warnings.').count()) > 0)
    // Every workbench opened once, so that no session reads as not started yet.
    await row('Docs').click()
    await until('the docs chat', async () => (await page.getByText('match the current install').count()) > 0)
    await row('Bug triage').click()
    await until('the bug triage chats', async () => (await page.getByText('passes with the fix').count()) > 0)
    await row('Release').click()
    await until('the release chats', async () => (await page.getByText('No warnings.').count()) > 0)
    await until('the usage line', async () => (await page.getByText('Not signed in').count()) > 0)
    await atRest(page)
    await shot('workbenches-sidebar.png')
    await row('Bug triage').click()
    await until('the bug triage chats', async () => (await page.getByText('passes with the fix').count()) > 0)
    await atRest(page)
    await shot('workbenches-switched.png')
    await row('Release').click()
    await until('the release chats again', async () => (await page.getByText('No warnings.').count()) > 0)
    await atRest(page)
    await row('Bug triage').click({ button: 'right' })
    await until('the menu', async () => (await page.getByText('Open in new window').count()) > 0)
    await settle()
    await shot('workbenches-menu.png')
    await page.locator('.wb-swatch[aria-checked="false"]').first().click()
    await row('Bug triage').click({ button: 'right' })
    await page.getByText('Rename…', { exact: true }).click()
    await page.locator('.wb-edit').fill('Issues')
    await page.locator('.wb-edit').press('Enter')
    await page.locator('.workbench-list li', { hasText: 'Issues' }).locator('.wb-twisty').click()
    await page.locator('.wb-sessions .session').first().click()
    await until('the selected workbench', async () => await page.locator('.workbench[aria-current="true"]', { hasText: 'Issues' }).count() === 1)
    await page.getByRole('button', { name: 'New workbench' }).click()
    await until('two panes in a new workbench', async () => await page.locator('.pane:visible').count() === 2 && await page.locator('.workbench[aria-current="true"]', { hasText: 'Workbench 4' }).count() === 1)
    console.log('PASS workbench menu, session list and layout')
  })

  // The getting started guide: the New session page, with Codex chosen.
  await withApp({
    size: WINDOW,
    sessions: [{ id: 's_one', title: 'Readme', ask: 'Tidy up the readme.', answer: 'Done: the headings are in order now.' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: pane('p1', 's_one') }],
  }, async (page, shot) => {
    await until('the chat', async () => (await page.getByText('headings are in order').count()) > 0)
    await page.getByRole('button', { name: /New session/ }).first().click()
    await page.getByText('Codex', { exact: true }).first().click()
    await until('what the agents are', async () => (await page.getByText('Not signed in').count()) > 0 && (await page.getByText('Not installed').count()) >= 2)
    await atRest(page)
    await shot('getting-started-new-session.png')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const modal = page.locator('.modal.settings')
    await modal.locator('.setting', { hasText: 'Send messages with' }).locator('input.switch').check()
    await modal.locator('.settings-nav button', { hasText: 'New sessions' }).click()
    await modal.locator('#default-session-view').selectOption('terminal')
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    await page.locator('.new-page').getByText('Claude', { exact: true }).first().click()
    const first = page.locator('.new-page textarea')
    await first.fill('A short message')
    await first.press('Enter')
    await until('a new line in the first message', async () => (await first.inputValue()).endsWith('\n'))
    await until('reversed start buttons', async () => (await page.locator('.new-page .primary.start').innerText()).includes('Start in the terminal'))
    await first.press('Control+Alt+Enter')
    const box = page.locator('.composer textarea:visible')
    await until('chat started in the alternate view', async () => await page.locator('.task-panel').count() === 1)
    await box.fill('Next, read the notes.')
    await box.press('Enter')
    await until('a new line while working', async () => (await box.inputValue()).endsWith('\n'))
    await box.press('Control+Alt+Enter')
    await page.getByRole('button', { name: 'Steer', exact: true }).waitFor()
    await box.press('ArrowUp')
    await until('Up restores the queue entry', async () => (await box.inputValue()).includes('Next, read the notes.'))
    await box.press('Control+Alt+Enter')
    await page.getByRole('button', { name: 'Cancel queued message' }).click()
    await until('cancel restores the queue entry', async () => (await box.inputValue()).includes('Next, read the notes.'))
    await box.press('Control+N')
    await first.waitFor()
    await first.press('Control+Enter')
    await page.locator('.xterm:visible').first().waitFor()
    console.log('PASS session defaults, alternate shortcuts and queue controls')
  })

  // The chat guide: a message waiting in the queue, and a long paste kept as a file.
  await withApp({
    size: [1200, 700],
    sessions: [{ id: 's_chat', title: 'Summary' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: pane('p1', 's_chat') }],
  }, async (page, shot) => {
    const box = page.locator('.composer textarea')
    await box.waitFor()
    await box.fill('Summarize the roadmap.')
    await box.press('Enter')
    await until('the task list', async () => (await page.locator('.task-panel').count()) > 0)
    await box.fill('Also check the tests')
    await box.press(command('Control+Enter'))
    await until('the queued message', async () => (await page.getByRole('button', { name: 'Steer', exact: true }).count()) > 0)
    await atRest(page)
    // As wide as the box, down to the row of the model and the permissions under it.
    const wide = await around(page, [page.locator('.task-panel'), page.locator('.composer-box')], 8)
    const bottom = await around(page, [page.locator('.composer')])
    await shot('chat-queued.png', { ...wide, height: bottom.y + bottom.height - wide.y })

    await box.fill('Existing draft')
    await box.evaluate((el) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'A line of a long log.\n'.repeat(2000))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await until('the attached file', async () => (await page.getByRole('button', { name: 'Remove pasted.txt' }).count()) > 0)
    await atRest(page)
    await shot('chat-attachment.png', await around(page, [page.locator('.composer-box')], 2))
  })
} catch (err) {
  failed = true
  console.error(err)
}
process.exit(failed ? 1 : 0)

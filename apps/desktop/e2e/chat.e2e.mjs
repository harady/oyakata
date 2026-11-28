// End-to-end check of the chat view, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Claude Code
// command is set to a small stand-in (written below) that writes a
// conversation file the way Claude Code does, in a temporary config folder
// (CLAUDE_CONFIG_DIR), and answers what it receives in its terminal.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = mkdtempSync(join(tmpdir(), 'oyakata-e2e-'))
const claudeConfig = join(userData, 'claude-config')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// A conversation so far: a question, a tool call with its result, and an answer with a table.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
const history = [
  { type: 'user', uuid: 'h1', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }, { type: 'text', text: 'Which files are in the docs folder?' }] } },
  { type: 'assistant', uuid: 'h2', message: { content: [{ type: 'tool_use', id: 'toolu_e2e', name: 'Glob', input: { pattern: 'docs/*.md' } }] } },
  { type: 'user', uuid: 'h3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_e2e', content: 'docs/requirements.md\ndocs/roadmap.md' }] } },
  { type: 'assistant', uuid: 'h4', message: { content: [{ type: 'text', text: 'Two files:\n\n| File | What |\n|---|---|\n| requirements.md | The requirements |\n| roadmap.md | What is next |\n\nSee **roadmap.md** for the plan.' }] } },
  { type: 'user', uuid: 'h5', isSidechain: true, message: { content: 'a subagent prompt that must not show' } },
]
const template = join(userData, 'history.jsonl')
writeFileSync(template, history.map((h) => JSON.stringify(h)).join('\n') + '\n')

// The stand-in agent. It turns on bracketed paste like Claude Code, so a message arrives as one paste.
const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const at = Math.max(args.indexOf('--session-id'), args.indexOf('--resume'))
const id = at >= 0 ? args[at + 1] : 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
if (!existsSync(file)) copyFileSync(process.env.OYAKATA_E2E_HISTORY, file)
process.stdout.write('\\x1b[?2004h' + 'stand-in agent ready\\r\\n')
let n = 0
let buf = ''
// The app's hooks, from the settings file it passes with --settings.
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks : {}
const hookUrl = (name) => hooks[name]?.[0]?.hooks?.[0]?.url
const post = (name, body) =>
  fetch(hookUrl(name), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...body }) })
const say = (text) => appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\\n')
// 'write <name>' asks for permission like Claude Code: the terminal prompt and the hook at the same time.
let asking = false
async function ask(name) {
  asking = true
  process.stdout.write('Do you want to create ' + name + '? 1. Yes 2. No\\r\\n')
  const res = await post('PermissionRequest', {
    tool_name: 'Write',
    tool_input: { file_path: name, content: 'hello' },
    permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
  })
  const text = await res.text()
  if (!asking) return // answered in the terminal first; a late reply is ignored, as Claude Code does
  asking = false
  const d = text ? JSON.parse(text).hookSpecificOutput?.decision : undefined
  const how = d ? d.behavior + (d.updatedPermissions ? ' with ' + d.updatedPermissions[0].mode : '') : 'none'
  say('Decision for ' + name + ': ' + how)
  process.stdout.write('decision: ' + how + '\\r\\n')
}
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  if (asking && d === '1') {
    asking = false
    say('Decision: answered in the terminal')
    void post('PostToolUse', { tool_name: 'Write' })
    return
  }
  buf += d
  let i
  while ((i = buf.search(/[\\r\\n]/)) >= 0) {
    const raw = buf.slice(0, i)
    buf = buf.slice(i + 1)
    const text = raw.replace(/\\x1b\\[20[01]~/g, '').trim()
    if (!text) continue
    if (text.startsWith('write ')) {
      void ask(text.slice(6))
      continue
    }
    n++
    const lines = [
      { type: 'user', uuid: 'u' + n, message: { role: 'user', content: text } },
      { type: 'assistant', uuid: 'a' + n, message: { content: [{ type: 'text', text: 'Echo: ' + text }] } },
    ]
    appendFileSync(file, lines.map((l) => JSON.stringify(l)).join('\\n') + '\\n')
    process.stdout.write('got: ' + text + '\\r\\n')
  }
})
`,
)
const quote = (p) => (process.platform === 'win32' ? `'${p}'` : `'${p}'`)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    // A conversation to resume, as after an app restart.
    sessions: [{ id: 's_claude', vendor: 'claude', cwd: repo, title: 'Docs', createdAt: 0, vendorSessionId: '6f1e2d3c-4b5a-4987-8765-0123456789ab' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node ${quote(fake)}` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_E2E_HISTORY: template },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}


// Terminal or chat is chosen from the tab's right-click menu, as in Orca.
const tabMenuItems = async () => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  const items = await page.locator('.tab-menu .menu-item .mi-label').allInnerTexts()
  await page.keyboard.press('Escape')
  return items
}
const showAs = async (name) => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name, exact: true }).click()
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in agent ready'), null, { timeout: 30_000 })
  check('a Claude Code tab offers Chat and Terminal on right-click', (await tabMenuItems()).join(',') === 'Chat,Terminal,Close tab')
  check('the pane header has no Terminal | Chat switch', (await page.locator('.view-switch').count()) === 0)

  await showAs('Chat')
  const chat = page.locator('.chat')
  await chat.locator('.md table').waitFor({ timeout: 15_000 })
  check('the terminal is hidden, not stopped', await page.locator('.pane-body.hidden').count() === 1)
  check('the question is shown as the user’s message', (await chat.locator('.chat-user-text').first().innerText()) === 'Which files are in the docs folder?')
  check('a pasted image is shown', (await chat.locator('.chat-images img').count()) === 1)
  const tool = chat.locator('.chat-tool').first()
  check('the tool call shows its name and what it worked on', (await tool.locator('summary').innerText()).replace(/\s+/g, ' ').includes('Glob docs/*.md'))
  check('and that it finished', (await tool.getAttribute('class')).includes('done'))
  check('the answer’s table is a real table', (await chat.locator('.md table td').count()) === 4)
  check('bold text is rendered', (await chat.locator('.md strong').innerText()) === 'roadmap.md')
  check('subagent lines are left out', !(await chat.innerText()).includes('a subagent prompt'))
  await page.waitForTimeout(500)
  check('the view is saved with the session', saved().sessions[0].view === 'chat')
  await shot('chat-1-history.png')

  // Shift+Enter is a new line; Enter sends.
  const box = chat.getByRole('textbox')
  await box.click()
  await box.type('first line')
  await box.press('Shift+Enter')
  check('Shift+Enter starts a new line instead of sending', (await box.inputValue()) === 'first line\n')
  await box.fill('Please summarize the roadmap')
  await box.press('Enter')
  check('the message box empties after sending', (await box.inputValue()) === '')
  await chat.getByText('Echo: Please summarize the roadmap').waitFor({ timeout: 15_000 })
  check('the message reached the agent and its answer is shown', true)
  const users = await chat.locator('.chat-user-text').allInnerTexts()
  check('the sent message appears once', users.filter((t) => t === 'Please summarize the roadmap').length === 1, users.join(' | '))
  await shot('chat-2-sent.png')

  // The same conversation in the terminal.
  await showAs('Terminal')
  check('Terminal shows the terminal again', (await page.locator('.chat').count()) === 0 && (await page.locator('.pane-body.hidden').count()) === 0)
  const reached = await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('got: Please summarize the roadmap'), null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('the agent got the message in its terminal, which is redrawn', reached, reached ? '' : await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent.slice(0, 300)))

  await showAs('Chat')
  // A permission prompt, answered from the chat.
  const card = chat.locator('.approval')
  await box.fill('write notes.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  check('a permission prompt shows in the chat with the tool, the file and what goes in it', (await card.innerText()).includes('Write — notes.md') && (await card.locator('.approval-detail').innerText()) === 'hello')
  check('Claude Code’s own suggestion is offered', (await card.getByRole('button').allInnerTexts()).join('|') === 'Yes|Yes, and auto-accept edits|No|Show terminal')
  await shot('chat-4-approval.png')
  await card.getByRole('button', { name: 'Yes, and auto-accept edits' }).click()
  await chat.getByText('Decision for notes.md: allow with acceptEdits').waitFor({ timeout: 10_000 })
  check('Yes with the suggestion reaches the agent', true)
  check('the prompt goes away once answered', (await card.count()) === 0)

  await box.fill('write draft.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  await card.getByRole('button', { name: 'No', exact: true }).click()
  await chat.getByText('Decision for draft.md: deny').waitFor({ timeout: 10_000 })
  check('No declines it', (await card.count()) === 0)

  // Answered in the terminal instead: the chat lets go of the question.
  await box.fill('write later.md')
  await box.press('Enter')
  await card.waitFor({ timeout: 15_000 })
  await showAs('Terminal')
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('1')
  await showAs('Chat')
  await chat.getByText('Decision: answered in the terminal').waitFor({ timeout: 10_000 })
  const gone = await card.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false)
  check('a prompt answered in the terminal leaves the chat', gone)
  await page.waitForTimeout(500)
  check('and the late reply from the app changes nothing', !(await chat.innerText()).includes('Decision for later.md'))

  // Dark theme, for the report.
  await showAs('Chat')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('radio', { name: 'Dark' }).click()
  await page.keyboard.press('Escape')
  await chat.locator('.md table').waitFor()
  await shot('chat-3-dark.png')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

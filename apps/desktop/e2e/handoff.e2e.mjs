// End-to-end check of handing a conversation to another vendor, driving a
// build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: a Claude Code
// conversation file is written in a temporary CLAUDE_CONFIG_DIR and a Grok Build
// one in a temporary GROK_HOME, and the vendor commands are set to a stand-in for
// the source terminal and the new chat.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const ID = '6f1e2d3c-4b5a-4987-8765-0123456789ab'
const projectDir = join(claudeConfig, 'projects', 'e2e-project')
mkdirSync(projectDir, { recursive: true })
const transcript = join(projectDir, `${ID}.jsonl`)
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const lines = [
  { type: 'user', uuid: 'h1', message: { role: 'user', content: 'Add a dark mode switch to the settings page' } },
  { type: 'assistant', uuid: 'h2', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'src/settings.tsx' } }] } },
  { type: 'user', uuid: 'h3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'export function Settings() {}' }] } },
  { type: 'assistant', uuid: 'h4', message: { content: [{ type: 'text', text: 'I added the switch. The test for it still fails.' }] } },
  { type: 'assistant', uuid: 'h6', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'AskUserQuestion', input: { questions: [{ question: 'A switch or a list?', header: 'Look', options: [{ label: 'Switch' }, { label: 'List' }] }] } }] } },
  { type: 'user', uuid: 'h7', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'Your questions have been answered: "A switch or a list?"="Switch". You can now continue with these answers in mind.' }] } },
  { type: 'assistant', uuid: 'h8', message: { content: [{ type: 'tool_use', id: 'toolu_3', name: 'Bash', input: { command: 'git push' } }] } },
  { type: 'user', uuid: 'h9', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_3', is_error: true, content: 'The user declined this in Oyakata and said: Not before the test passes' }] } },
  { type: 'user', uuid: 'h5', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PICTURE } }, { type: 'text', text: 'Please fix that test next' }] } },
]
writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')

// A Grok Build conversation, as its own file keeps it (Grok Build 1.0.92's form).
const GROK_ID = '7a2b3c4d-5e6f-4a1b-8c2d-0123456789ab'
const grokHome = join(userData, 'grok-home')
const grokDir = join(grokHome, 'sessions', 'e2e-project', GROK_ID)
mkdirSync(grokDir, { recursive: true })
const grokFile = join(grokDir, 'chat_history.jsonl')
writeFileSync(grokFile, [
  { type: 'system', content: 'You are Grok.' },
  { type: 'user', content: [{ type: 'text', text: '<user_query>\nMake the search page faster\n</user_query>' }], prompt_index: 0 },
  { type: 'assistant', content: 'The index is now built once.' },
  { type: 'user', content: [{ type: 'text', text: '<user_query>\nNow cache the results\n</user_query>' }], prompt_index: 1 },
].map((l) => JSON.stringify(l)).join('\n') + '\n')

// Where Codex keeps the conversation it was handed first: written below, once it has the brief.
const CODEX_ID = '12345678-1111-4222-8333-0123456789ab'
const codexDir = join(userData, 'codex-home', 'sessions', '2026', '12', '26')
const codexFile = join(codexDir, `rollout-2026-12-26T09-00-00-${CODEX_ID}.jsonl`)

// The source draws a prompt. The destination writes down the prompt it receives over app-server.
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const who = process.argv[2]
const out = join(process.env.OYAKATA_E2E_OUT, who + '.txt')
// OpenCode's chat has ended: its conversation went with it.
if (who === 'opencode') process.exit(0)
if (process.argv.includes('app-server')) {
  const thread = '${CODEX_ID}'
  const reply = (value) => console.log(JSON.stringify(value))
  createInterface({ input: process.stdin }).on('line', (line) => {
    const request = JSON.parse(line)
    if (request.method === 'initialize') reply({ id: request.id, result: { userAgent: 'stand-in' } })
    else if (request.method === 'thread/start') reply({ id: request.id, result: { thread: { id: thread, cwd: request.params.cwd } } })
    else if (request.method === 'turn/start') {
      appendFileSync(out, request.params.input.map((input) => input.text ?? '').join(''))
      appendFileSync(join(process.env.OYAKATA_E2E_OUT, who + '-pictures.txt'), request.params.input.filter((input) => input.type === 'localImage').map((input) => input.path + '\\n').join(''))
      reply({ id: request.id, result: { turn: { id: 'turn', status: 'inProgress' } } })
      reply({ method: 'turn/completed', params: { threadId: thread, turn: { id: 'turn', status: 'completed' } } })
    }
  })
} else if (process.argv.includes('stdio')) {
  // Grok Build's chat, over the Agent Client Protocol.
  const reply = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') reply(id, { protocolVersion: 1, agentCapabilities: { promptCapabilities: {} } })
    else if (method === 'session/new') reply(id, { sessionId: '7a2b3c4d-9999-4a1b-8c2d-0123456789ab' })
    else if (method === 'session/prompt') {
      appendFileSync(out, params.prompt.map((block) => block.text ?? '').join(''))
      reply(id, { stopReason: 'end_turn' })
    } else if (id !== undefined && method) reply(id, {})
  })
} else {
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n> ')
let buf = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  // A paste ends with its closing marker; Enter after it sends.
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0 && /\\r/.test(buf.slice(end))) {
    const text = buf.slice(0, end).replace('\\x1b[200~', '')
    appendFileSync(out, text)
    buf = ''
    process.stdout.write('\\r\\ngot ' + text.length + ' characters\\r\\n')
  }
})
}
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Dark mode', createdAt: 0, vendorSessionId: ID },
      { id: 's_grok', vendor: 'grok', cwd: repo, title: 'Search', createdAt: 0, vendorSessionId: GROK_ID },
      // An OpenCode chat whose conversation is gone with its run: nothing can be handed on from it.
      { id: 's_opencode', vendor: 'opencode', cwd: repo, title: 'Notes', createdAt: 0, vendorSessionId: 'ses_e2e', view: 'chat', chatOnly: true },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_claude', tabs: ['s_claude', 's_grok', 's_opencode'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}' claude`, codex: `node '${fake}' codex`, grok: `node '${fake}' grok`, opencode: `node '${fake}' opencode`, antigravity: 'no-such-agent' } },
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
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: grokHome, OYAKATA_E2E_OUT: userData },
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

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('claude stand-in ready'), null, { timeout: 30_000 })

  // Asked for while the agent is at work: a line says it waits for the turn to end, and it can be called off.
  // What Claude Code tells the app through its hooks is posted from here.
  const hookUrl = (name) => JSON.parse(readFileSync(join(userData, 'session-hooks', 's_claude', 'claude-settings.json'), 'utf8')).hooks[name][0].hooks[0].url
  const hook = (name, more = {}) => fetch(hookUrl(name), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: ID, ...more }) }).catch(() => {})
  await page.evaluate(() => { window.alert = (m) => { window.__said = String(m) } })
  const claudeTab = page.locator('.pane .tab[data-vendor="claude"]')
  const handTo = async (name) => {
    await claudeTab.click({ button: 'right' })
    await page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true }).hover()
    const agent = page.getByRole('menu', { name: 'Hand off to', exact: true }).getByRole('menuitemradio', { name, exact: true })
    await agent.hover()
    await agent.click()
  }
  const toCodexNow = () => handTo('Codex')
  const line = page.locator('.pane .hand-off-waiting')
  const lineSays = (text) => line.filter({ hasText: text }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const tabCount = () => page.locator('.pane .tab').count()
  await hook('UserPromptSubmit', { prompt: 'Please fix that test next' })
  await page.waitForTimeout(1_000)
  await toCodexNow()
  check('asked for during a turn, a line says it waits for the turn to end', await lineSays('Hands off to Codex once this turn ends.'))
  await shot('handoff-0-working.png')
  await toCodexNow()
  await page.waitForTimeout(500)
  check('asked for again, it waits once', (await line.count()) === 1)
  await handTo('Grok Build')
  check('another agent picked meanwhile takes the place of the first', (await lineSays('Hands off to Grok Build once this turn ends.')) && (await line.count()) === 1)
  await line.getByRole('button', { name: 'Cancel', exact: true }).click()
  await line.waitFor({ state: 'detached', timeout: 5_000 })
  await hook('Stop')
  await page.waitForTimeout(3_000)
  check('called off, nothing is handed off when the turn ends', (await tabCount()) === 3 && !existsSync(join(userData, 'codex.txt')))
  check('and nothing is said to be wrong', (await page.evaluate(() => window.__said)) === undefined)

  // While it asks for an approval, from the menu of a tab that is not the one shown.
  await hook('UserPromptSubmit', { prompt: 'Please fix that test next' })
  const asked = hook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'a.txt', content: 'hello' } })
  await page.locator('.pane .tab[data-vendor="grok"]').click()
  await page.waitForTimeout(1_000)
  await toCodexNow()
  check('while it asks, the line says an answer comes first', await lineSays('Hands off to Codex once you have answered and this turn ends.'))
  check('and the tab it is about is shown', await claudeTab.evaluate((el) => el.classList.contains('on')))
  await shot('handoff-0-asks.png')
  await page.waitForTimeout(1_500)
  check('nothing is handed off before that', (await tabCount()) === 3)
  await hook('PostToolUse', { tool_name: 'Write', tool_input: { file_path: 'a.txt', content: 'hello' } })
  check('answered, it still waits for the turn to end', await lineSays('Hands off to Codex once this turn ends.'))
  await line.getByRole('button', { name: 'Cancel', exact: true }).click()
  await hook('Stop')
  await Promise.race([asked, page.waitForTimeout(3_000)])

  // Not called off: it goes through once the turn ends.
  await hook('UserPromptSubmit', { prompt: 'Please fix that test next' })
  await page.waitForTimeout(1_000)
  await handTo('Grok Build')
  await lineSays('Hands off to Grok Build once this turn ends.')
  await claudeTab.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Tab', exact: true })
  const handOff = menu.getByRole('menuitem', { name: 'Hand off to', exact: true })
  check('the tab’s menu groups hand-off into a single row', (await handOff.count()) === 1 &&
    (await menu.locator(':scope > .menu-list > .menu-item', { hasText: 'Hand off' }).count()) === 0)
  await handOff.hover()
  const sub = menu.getByRole('menu', { name: 'Hand off to', exact: true })
  await sub.waitFor()
  let choices = []
  for (const until = Date.now() + 10_000; choices.length !== 2 && Date.now() < until; await page.waitForTimeout(100)) choices = await sub.getByRole('menuitemradio').allInnerTexts()
  check('the hand-off submenu lists the other agents that are here', choices.join(',') === 'Codex,Grok Build', choices.join(','))
  await shot('handoff-1-menu.png')
  await sub.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
  check('picked during a turn, in place of another agent, it waits', (await lineSays('Hands off to Codex once this turn ends.')) && (await line.count()) === 1 && (await tabCount()) === 3)
  await hook('Stop')

  await page.waitForFunction(() => document.querySelectorAll('.pane .tab').length === 4, null, { timeout: 10_000 })
  const tabs = await page.locator('.pane .tab').evaluateAll((els) => els.map((e) => e.dataset.vendor + (e.classList.contains('on') ? ' on' : '')))
  check('Codex opens in a tab after Claude Code, and no pane is split', (await page.locator('.pane').count()) === 1 && tabs.join(',') === 'claude,codex on,grok,opencode', tabs.join(','))
  const title = await page.locator('.pane .tab.on .tab-title').innerText()
  check('its title says where it came from', title === 'Dark mode → Codex', title)

  const out = join(userData, 'codex.txt')
  const deadline = Date.now() + 30_000
  while (!existsSync(out) && Date.now() < deadline) await page.waitForTimeout(300)
  const got = existsSync(out) ? readFileSync(out, 'utf8') : ''
  check('Codex gets the brief as its first message, once ready', got.includes('started with Claude in this folder'), got.slice(0, 120))
  check('the brief has the first request and the latest one', got.includes('User: Add a dark mode switch to the settings page') && got.includes('User: [image 1 attached to this message] Please fix that test next'))
  const pictures = existsSync(join(userData, 'codex-pictures.txt')) ? readFileSync(join(userData, 'codex-pictures.txt'), 'utf8').trim().split('\n') : []
  check('the picture of the latest request goes with it', pictures.length === 1 && existsSync(pictures[0]) && readFileSync(pictures[0]).toString('base64') === PICTURE, pictures.join())
  check('with the answer and the tool call in order', /User: Add a dark mode[\s\S]*\(Read: src\/settings\.tsx — done\)[\s\S]*Claude: I added the switch[\s\S]*Please fix that test next/.test(got))
  check('what the person answered and refused goes as their words', got.includes('User: [answering "A switch or a list?"] Switch\n') && got.includes('(Bash: git push — not run)\nUser: [said no to Bash: git push] Not before the test passes\n'))
  check('and where the full conversation is', got.includes(transcript))
  check('the brief is sent only once', got.split('started with Claude in').length === 2)
  check('Claude Code was not sent anything', !existsSync(join(userData, 'claude.txt')))
  await page.waitForTimeout(600)
  const sessions = saved().sessions
  check('the new session is saved as a chat in the same folder', sessions.length === 4 && sessions[3].vendor === 'codex' && sessions[3].cwd === repo && sessions[3].chatOnly === true)
  check('the source conversation file is untouched', readFileSync(transcript, 'utf8') === lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  check('the line is gone once it is handed off', (await line.count()) === 0)
  await shot('handoff-2-tab.png')

  // From Grok Build, whose conversation the chat view does not read: the brief comes from its own file.
  await page.locator('.pane .tab[data-vendor="grok"]').click({ button: 'right' })
  const grokHandOff = page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true })
  check('a Grok Build conversation can be handed off too', (await grokHandOff.count()) === 1)
  await grokHandOff.hover()
  const grokSub = page.getByRole('menu', { name: 'Hand off to', exact: true })
  await grokSub.waitFor()
  await grokSub.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
  const grokDeadline = Date.now() + 30_000
  const briefs = () => (existsSync(out) ? readFileSync(out, 'utf8') : '')
  while (!briefs().includes('started with Grok Build') && Date.now() < grokDeadline) await page.waitForTimeout(300)
  const fromGrok = briefs().slice(briefs().indexOf('I am handing you a task that was started with Grok Build'))
  check('Codex gets a brief from Grok Build’s conversation', fromGrok.startsWith('I am handing you a task that was started with Grok Build'), fromGrok.slice(0, 120))
  check('with what was said, in order, past what Grok Build was told', /User: Make the search page faster\nGrok Build: The index is now built once\.\nUser: Now cache the results/.test(fromGrok) && !fromGrok.includes('You are Grok'))
  check('and where Grok Build’s file is', fromGrok.includes(grokFile))
  check('Grok Build was not sent anything', !existsSync(join(userData, 'grok.txt')))
  check('Grok Build’s file is untouched', readFileSync(grokFile, 'utf8').includes('Now cache the results'))

  // From a chat whose conversation cannot be read now: it says so, and opens and sends nothing.
  await page.waitForFunction(() => document.querySelectorAll('.pane .tab').length === 5, null, { timeout: 10_000 })
  const sent = briefs()
  // Shown first, so the tab bar has settled before its menu is opened.
  await page.locator('.pane .tab[data-vendor="opencode"]').click()
  await page.waitForTimeout(5_000)
  // What the app says is kept here instead of shown (a page's alert holds the page).
  await page.evaluate(() => { window.alert = (m) => { window.__said = String(m) } })
  await page.locator('.pane .tab[data-vendor="opencode"]').click({ button: 'right' })
  const emptyHandOff = page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true })
  await emptyHandOff.hover()
  const emptySub = page.getByRole('menu', { name: 'Hand off to', exact: true })
  await emptySub.waitFor()
  const toCodex = emptySub.getByRole('menuitemradio', { name: 'Codex', exact: true })
  await toCodex.hover()
  await toCodex.click()
  const saidDeadline = Date.now() + 15_000
  let said = ''
  while (!said && Date.now() < saidDeadline) said = (await page.evaluate(() => window.__said)) ?? (await page.waitForTimeout(200), '')
  check('an unreadable conversation is not handed off, and the person is told', said.includes('"Notes" cannot be read now'), said)
  await page.waitForTimeout(1_000)
  check('no session is opened for it', (await page.locator('.pane .tab').count()) === 5)
  check('and no brief is sent', briefs() === sent)

  // Codex did its part, and its conversation is handed on to a third agent.
  mkdirSync(codexDir, { recursive: true })
  const item = (role, content) => ({ timestamp: '2026-12-26T09:00:01.000Z', type: 'response_item', payload: { type: 'message', role, content } })
  for (const line of [
    { timestamp: '2026-12-26T09:00:00.000Z', type: 'session_meta', payload: { id: CODEX_ID, cwd: repo, timestamp: '2026-12-26T09:00:00.000Z' } },
    item('user', [{ type: 'input_image', image_url: `data:image/png;base64,${PICTURE}` }, { type: 'input_text', text: got }]),
    item('assistant', [{ type: 'output_text', text: 'The test passes now.' }]),
    item('user', [{ type: 'input_text', text: 'Write the docs for it' }]),
  ]) appendFileSync(codexFile, JSON.stringify(line) + '\n')
  await page.locator('.pane .tab[data-vendor="codex"]').first().click()
  await page.locator('.pane .tab[data-vendor="codex"]').first().click({ button: 'right' })
  const again = page.getByRole('menu', { name: 'Tab', exact: true }).getByRole('menuitem', { name: 'Hand off to', exact: true })
  await again.hover()
  const againSub = page.getByRole('menu', { name: 'Hand off to', exact: true })
  await againSub.waitFor()
  await againSub.getByRole('menuitemradio', { name: 'Grok Build', exact: true }).click()
  const third = join(userData, 'grok.txt')
  const written = () => (existsSync(third) ? readFileSync(third, 'utf8').replaceAll('\r', '\n') : '')
  // The file is there before all of the brief is: its last words are waited for.
  for (const until = Date.now() + 30_000; !written().includes('User: Write the docs for it\n') && Date.now() < until; ) await page.waitForTimeout(300)
  const passed = written()
  check('a third agent reads the words and work of both before it, in their order',
    /User: Add a dark mode[\s\S]*Claude: I added the switch[\s\S]*User: \[image 1 attached to this message\] Please fix that test next\nCodex: The test passes now\.\nUser: Write the docs for it\n/.test(passed) && passed.split('--- Conversation ---').length === 2, passed.slice(0, 1500))
  check('with the picture given to the first', /^[^\n]+\.png\n/.test(passed), passed.slice(0, 200))
  check('and where the conversation of each is', passed.includes(transcript) && passed.includes(codexFile))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

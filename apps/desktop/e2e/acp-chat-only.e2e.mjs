// End-to-end check of chat-only sessions over the Agent Client Protocol (ACP): Antigravity run
// with `agy acp`, with no terminal. Drives a build of the app with Playwright, hidden like
// layout.e2e.mjs.
//
// No real agent is started: the Antigravity command is set to a small stand-in (written below)
// that speaks ACP the way `agy acp` does and keeps its history in a file, which a loaded session
// replays. It answers a message with a reply in chunks; asks to run a command for "run"; and holds
// its reply for "slow" until the turn is cancelled. The app is started again at the end, to check
// that the session loads its conversation and the chat shows it.
//
//   pnpm build && pnpm e2e acp-chat-only

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { captureWindow } from './captureWindow.mjs'
import { command, mac, shownKeys } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const sentLog = join(userData, 'sent.log')
const finishRefusal = join(userData, 'finish-refusal')
const askAgain = join(userData, 'ask-again')
const historyFile = join(userData, 'history.json')
const COPILOT_SESSION = '0a0b0c0d-4444-4444-8444-055566677788'
const CLINE_SESSION = '0a0b0c0d-8888-4888-8888-499900011122'
const KILO_SESSION = '0a0b0c0d-7777-4777-8777-388899900011'
const KIMI_SESSION = '0a0b0c0d-5555-4555-8555-166677788899'
const QWEN_SESSION = '0a0b0c0d-6666-4666-8666-277788899900'
const OPEN_COPY = 'ses_sampleCopy123'
const OPEN_SESSION = 'ses_sampleOpenCode123'
const SESSION = '0a0b0c0d-2222-7222-8333-944455566677'
// The ID the agent gives a copy of it: a UUID, as only such an ID is kept.
const COPY = '0a0b0c0d-3333-7333-8333-944455566677'
// Grok Build keeps the images it makes in its own folder; this one stands in for it.
const grokHome = join(userData, 'grok-home')
const madeFolder = join(grokHome, 'sessions', 'C%3A%5Cwork', '0a0b0c0d-3333-7333-8444-055566677788', 'images')
mkdirSync(madeFolder, { recursive: true })
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const madeImage = join(madeFolder, '1.jpg')
writeFileSync(madeImage, Buffer.from(PIXEL, 'base64'))

const oldVersion = join(userData, 'old-version')
// While this is there, the agent asks for a sign-in before it opens or loads anything.
const signedOut = join(userData, 'signed-out')
const fake = join(userData, 'fake-agy.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const copilot = args.includes('--acp') && !args.includes('--qwen') && !args.includes('--cline')
const kimi = args.includes('--kimi')
const cline = args.includes('--cline')
const kilo = args.includes('--kilo')
const qwen = args.includes('--qwen')
const openCode = args.includes('--opencode')
const agentInfo = openCode ? { name: 'OpenCode', version: existsSync(${JSON.stringify(oldVersion)}) ? '1.19.6' : '2.6.1' } : undefined
const sessionId = copilot ? '${COPILOT_SESSION}' : kimi ? '${KIMI_SESSION}' : kilo ? '${KILO_SESSION}' : cline ? '${CLINE_SESSION}' : qwen ? '${QWEN_SESSION}' : openCode ? '${OPEN_SESSION}' : '${SESSION}'
const historyPath = ${JSON.stringify(historyFile)} + (copilot ? '.copilot' : kimi ? '.kimi' : kilo ? '.kilo' : cline ? '.cline' : qwen ? '.qwen' : openCode ? '.open' : '')
const configOptions = [
  { id: 'model', name: 'Model', type: 'select', currentValue: 'sample/small', options: [{ group: 'sample', name: 'Sample', options: [{ value: 'sample/small', name: 'Small model' }, { value: 'sample/large', name: 'Large model' }] }] },
  { id: 'mode', name: 'Mode', type: 'select', currentValue: 'build', options: [{ value: 'build', name: 'Build' }, { value: 'plan', name: 'Plan' }] },
]
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId, update: u } })
const history = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : []
const remember = (role, text) => {
  history.push({ role, text })
  writeFileSync(historyPath, JSON.stringify(history))
}
let held = null
const asked = new Map()
const reply = async (promptId, text) => {
  for (const w of text.split(/(?<= )/)) {
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w } })
    await new Promise((r) => setTimeout(r, 120))
  }
  remember('agent', text)
  update({ sessionUpdate: 'usage_update', used: 52000, size: 200000 })
  update({ sessionUpdate: 'session_info_update', title: 'Named by the agent' })
  out({ id: promptId, result: { stopReason: 'end_turn' } })
}
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo, agentCapabilities: { loadSession: true } } })
    else if ((m.method === 'session/new' || m.method === 'session/load') && existsSync(${JSON.stringify(signedOut)})) out({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
    else if (m.method === 'session/new') {
      out({ id: m.id, result: { sessionId, ...(openCode ? { configOptions } : {}) } })
      update({ sessionUpdate: 'available_commands_update', availableCommands: copilot ? [{ name: 'usage', description: 'Show usage' }] : [{ name: 'compact', description: 'Summarize the conversation so far' }, { name: 'context', description: 'Show the context used' }, { name: '/review', description: 'Review the changes' }] })
    }
    else if (m.method === 'session/fork') out({ id: m.id, result: { sessionId: openCode ? '${OPEN_COPY}' : '${COPY}' } })
    else if (openCode && m.method === 'session/set_config_option') {
      const option = configOptions.find((o) => o.id === m.params.configId)
      option.currentValue = m.params.value
      out({ id: m.id, result: { configOptions } })
    }
    else if (m.method === 'session/set_mode' || m.method === 'session/set_config_option') out({ id: m.id, result: {} })
    else if (m.method === 'session/load') {
      for (const h of history) update({ sessionUpdate: h.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text: h.text } })
      out({ id: m.id, result: openCode ? { configOptions } : null })
    } else if (m.method === 'session/cancel') {
      if (held) {
        held.stop()
        held = null
      }
    } else if (m.method === 'session/prompt') {
      // A file the agent can not take as a picture is named on a line above the words: only the last line is the message.
      const text = m.params.prompt.filter((p) => p.type === 'text').slice(0, 1).map((p) => p.text).join('').split('\\n').pop()
      remember('user', text)
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking' } })
      if ((openCode || copilot || kimi || cline || kilo || qwen) && text === 'sign-in test') {
        out({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
      } else if (copilot && text === '/usage') {
        await reply(m.id, 'Usage from Copilot')
      } else if (text === 'run' || text === 'run again') {
        const id = text === 'run' ? 50 : 51
        if (id === 51) while (!existsSync(${JSON.stringify(askAgain)})) await new Promise((r) => setTimeout(r, 50))
        const toolCallId = 'call_' + id
        const title = id === 50 ? 'echo hi > c.txt' : 'echo bye > d.txt'
        update({ sessionUpdate: 'tool_call', toolCallId, status: 'pending', kind: 'execute', title })
        asked.set(id, m.id)
        out({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId, kind: 'execute', title, rawInput: { CommandLine: title } }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } })
      } else if (text === 'change a line' || text === 'write a file') {
        const id = text === 'change a line' ? 52 : 53
        const before = Array.from({ length: 200 }, (_, n) => 'line ' + (n + 1) + ' of a file that is long').join('\\n')
        const fresh = Array.from({ length: 70 }, (_, n) => 'line ' + (n + 1) + ' of the new file').join('\\n')
        const title = id === 52 ? 'Edit long.txt' : 'Write new.txt'
        update({ sessionUpdate: 'tool_call', toolCallId: 'call_' + id, status: 'pending', kind: 'edit', title })
        asked.set(id, m.id)
        out({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'call_' + id, kind: 'edit', title, ...(id === 52
          ? { content: [{ type: 'content', content: { type: 'text', text: 'Why:\\n- the line is wrong' } }, { type: 'diff', path: 'long.txt', oldText: before, newText: before.replace('line 120 of a file', 'the line of a file') }] }
          : { rawInput: { path: 'new.txt', content: fresh }, content: [{ type: 'diff', path: 'new.txt', newText: fresh }] }) }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } })
      } else if (openCode && text === 'Update the shop title') {
        update({ sessionUpdate: 'tool_call', toolCallId: 'title', status: 'in_progress', kind: 'edit', title: 'Edit shop.txt' })
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'title', status: 'completed', content: [
          { type: 'diff', path: 'shop.txt', oldText: 'Orders', newText: 'Recent orders' },
        ] })
        await reply(m.id, 'Updated the title.')
      } else if (text === 'draw') {
        // An image file read (its data comes back), and an image made (the file it was saved to).
        update({ sessionUpdate: 'tool_call', toolCallId: 'call_read', status: 'pending', kind: 'read', title: 'read_file' })
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_read', status: 'completed', content: [{ type: 'content', content: { type: 'image', data: ${JSON.stringify(PIXEL)}, mimeType: 'image/png' } }] })
        update({ sessionUpdate: 'tool_call', toolCallId: 'call_made', status: 'pending', kind: 'other', title: 'image_gen' })
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_made', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '{"path":"made"}' } }], rawOutput: { type: 'ImageGen', path: ${JSON.stringify(madeImage)}, filename: '1.jpg' } })
        await reply(m.id, 'Drew it.')
      } else if (text === '/compact' || text === '/context') {
        // Both are done without a word, as Grok and Antigravity do.
        out({ id: m.id, result: { stopReason: 'end_turn' } })
      } else if (text === 'too long') {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The first half, and' } })
        out({ id: m.id, result: { stopReason: 'max_tokens' } })
      } else if (text === 'refuse') {
        while (!existsSync(${JSON.stringify(finishRefusal)})) await new Promise((r) => setTimeout(r, 50))
        out({ id: m.id, error: { code: -32603, message: 'Internal error', data: 'API error (status 403 Forbidden): permission-denied' } })
      } else if (m.params.prompt[0]?.text?.startsWith('Answer only the following side question')) {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Aside: ' + text } })
        out({ id: m.id, result: { stopReason: 'end_turn' } })
      } else if (text.startsWith('slow ')) {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Thinking about ' + text } })
        const promptId = m.id
        const timer = setTimeout(() => {}, 600_000)
        held = { stop: () => (clearTimeout(timer), out({ id: promptId, result: { stopReason: 'cancelled' } })) }
      } else await reply(m.id, 'Got it: ' + text + '. This reply came in chunks.')
    } else if (m.id !== undefined && asked.has(m.id)) {
      const promptId = asked.get(m.id)
      asked.delete(m.id)
      const chose = m.result?.outcome?.optionId ?? 'cancelled'
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_' + m.id, status: chose === 'allow' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: chose === 'allow' ? 'hi written' : 'Denied' } }] })
      await reply(promptId, 'Ran it: ' + chose + '.')
    }
  }
})
`,
)

const writeState = (extra = {}) =>
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions: [{ id: 's_agy', vendor: 'antigravity', cwd: work, title: 'Antigravity chat only', createdAt: 1, view: 'chat', chatOnly: true, ...extra }],
      workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_agy' } }],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { copilot: `node '${fake}'`, antigravity: `node '${fake}'`, opencode: `node '${fake}' --opencode`, kimi: `node '${fake}' --kimi`, cline: `node '${fake}' --cline`, kilo: `node '${fake}' --kilo`, qwen: `node '${fake}' --qwen` } },
    }),
  )
writeState({ launch: { model: 'm-low', effort: 'low', permission: 'plan' } })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const launch = () =>
  electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, GROK_HOME: grokHome, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const idle = (page) => until(async () => (await page.locator('.composer .stop').count()) === 0)

let app = await launch()
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  // What else ran it first (a check of the agent's models) may come before, as the system times it.
  const runs = () => (existsSync(argsLog) ? readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  check('it starts the agent’s ACP command, with no shell', await until(() => runs().some((a) => a[0] === 'acp')), JSON.stringify(runs()))
  check('says hello, offering no file system or terminal of its own', await until(() => sent().some((m) => m.method === 'initialize' && m.params.clientCapabilities.terminal === false)))
  check('and opens a session in the session’s folder', await until(() => sent().some((m) => m.method === 'session/new' && m.params.cwd === work)))
  // The options chosen reach the agent as its session opens: its mode, then its model and effort.
  check('its permission mode, model and effort are set once it is open', await until(() => {
    const asked = sent()
    const open = asked.findIndex((m) => m.method === 'session/new')
    const mode = asked.findIndex((m) => m.method === 'session/set_mode' && m.params.sessionId === SESSION && m.params.modeId === 'plan')
    const model = asked.findIndex((m) => m.method === 'session/set_config_option' && m.params.configId === 'model' && m.params.value === 'm-low')
    const effort = asked.findIndex((m) => m.method === 'session/set_config_option' && m.params.configId === 'thought_level' && m.params.value === 'low')
    return open >= 0 && open < mode && mode < model && model < effort
  }), JSON.stringify(sent().map((m) => m.method)))
  check('whose ID is kept', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].vendorSessionId === SESSION))
  check('it shows as a chat, with no terminal', (await page.locator('.pane .xterm:visible').count()) === 0)

  const box = page.locator('.composer textarea')
  const list = page.locator('.chat-list')
  // The slash commands the agent says it takes are in the list, with the app's own.
  await box.fill('/')
  const commandList = page.getByRole('listbox', { name: 'Commands and skills' })
  check('the commands the agent takes are listed when typing a slash', await until(async () => {
    const shown = await commandList.innerText().catch(() => '')
    return shown.includes('/compact') && shown.includes('Summarize the conversation so far') && shown.includes('/review')
  }), await commandList.innerText().catch(() => 'no list'))
  await box.fill('')
  await box.fill('hello')
  await box.press('Enter')
  check('a message goes as a prompt', await until(() => sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'hello'))))
  check('the message and the reply show', await until(async () => (await list.innerText()).includes('This reply came in chunks.') && (await page.locator('.chat-user', { hasText: 'hello' }).count()) === 1))
  await idle(page)
  await page.waitForTimeout(400)
  const text = await list.innerText()
  check('each once', text.split('This reply came in chunks.').length === 2 && text.split('hello').length === 3, text.slice(-300))
  // /fork copies the conversation into a new tab: the agent copies its session, and the copy is loaded.
  await box.fill('/fork')
  await box.press('Enter')
  check('/fork asks the agent to copy its session', await until(() => sent().some((m) => m.method === 'session/fork' && m.params.sessionId === SESSION)))
  check('and loads the copy it made', await until(() => sent().some((m) => m.method === 'session/load' && m.params.sessionId === COPY)))
  check('the box is emptied and the copy has a tab of its own', (await box.inputValue()) === '' && (await page.getByText('Antigravity chat only (fork)').count()) >= 1)
  const copied = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.title.endsWith('(fork)'))
  check('the copy keeps its own ID, with nothing left to fork from', await until(() => copied()?.vendorSessionId === COPY && !copied()?.forkOf), JSON.stringify(copied()))
  // Back to the chat it was copied from, where the rest of the checks go on.
  await page.getByText('Antigravity chat only', { exact: true }).first().click()
  // Text selected in a reply can be asked about in the side chat.
  await page.locator('.chat-list .md[data-quotable] p').last().click({ clickCount: 3 })
  const side = page.getByRole('region', { name: 'Side chat' })
  const aside = page.locator('.quote-selection', { hasText: 'Ask in side chat' })
  check('selecting text in a reply offers Ask in side chat', await until(async () => (await aside.count()) === 1))
  await aside.click()
  check('which opens the side chat with the text quoted', (await until(() => side.locator('.composer-reply').isVisible())) && (await side.locator('textarea').inputValue()) === '')
  await side.locator('textarea').press('Escape')
  // /btw asks a side question in a copy of the conversation, in plan mode, and the chat does not show it.
  await box.fill('/btw what is this about?')
  await box.press('Enter')
  check('/btw shows the answer beside the chat', await until(async () => (await side.innerText().catch(() => '')).includes('Aside: what is this about?')), await side.innerText().catch(() => 'none'))
  check('it was asked of a copy, put in plan mode', sent().some((m) => m.method === 'session/set_mode' && m.params.sessionId === COPY && m.params.modeId === 'plan') && sent().some((m) => m.method === 'session/prompt' && m.params.sessionId === COPY))
  check('and the chat does not show it', !(await list.innerText()).includes('what is this about?'))
  await side.locator('textarea').press('Escape')
  // Its terminal has no option to copy a conversation: the agent copies it, and the terminal opens the copy.
  const forks = () => sent().filter((m) => m.method === 'session/fork').length
  const forksBefore = forks()
  await page.locator('.tab', { hasText: 'Antigravity chat only' }).first().click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Continue in terminal').click()
  const inTerminal = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.vendor === 'antigravity' && !s.chatOnly)
  check('Continue in terminal asks the agent for a copy', await until(() => forks() === forksBefore + 1))
  check('and the terminal tab is that copy of the conversation', await until(() => inTerminal()?.vendorSessionId === COPY), JSON.stringify(inTerminal()))
  // The terminal tab has the chat's title: the chat's own tab is the first.
  await page.locator('.pane .tab').first().click()
  // A command the app knows from another agent that this one does not list is not sent as words to the model.
  const promptsBefore = sent().filter((m) => m.method === 'session/prompt').length
  await box.fill('/rewind')
  await box.press('Enter')
  check('a command this agent has not got is not sent, and says so', await until(async () => (await page.locator('.composer-note', { hasText: 'has no /rewind' }).count()) === 1))
  check('its words stay in the box', (await box.inputValue()) === '/rewind' && sent().filter((m) => m.method === 'session/prompt').length === promptsBefore)
  await box.fill('/compact')
  await box.press('Enter')
  check('a command the agent lists still goes as a prompt', await until(() => sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === '/compact'))))
  await idle(page)
  await box.fill('')
  check('the context ring shows how full it is', await until(async () => (await page.locator('.context-chip').innerText()).includes('26%')), await page.locator('.context-chip').innerText().catch(() => 'none'))

  // /compact and /context are answered in no words, so the chat says they were done.
  // The /compact above has already left its line.
  const compactedLines = page.locator('.chat-compaction', { hasText: 'Session compacted' })
  check('the first /compact left its line', await until(async () => (await compactedLines.count()) === 1))
  await box.fill('/compact')
  await box.press('Enter')
  check('a /compact that ended says the conversation was compacted', await until(async () => (await compactedLines.count()) === 2))
  await idle(page)
  await box.fill('/context')
  await box.press('Enter')
  check('a /context says how much of the context is used', await until(async () => (await page.locator('.chat-compaction', { hasText: 'Context used' }).innerText().catch(() => '')).includes('26%')), await page.locator('.chat-compaction').allInnerTexts().catch(() => 'none'))
  await idle(page)

  await box.fill('run')
  await box.press('Enter')
  const allow = page.locator('.composer .approval').filter({ hasText: 'wants to use' })
  check('a permission request shows as an approval', await until(async () => (await allow.count()) === 1))
  check('a choice of permission options offers no denial reason', !(await allow.getByRole('button', { name: 'Decline with reason' }).count()))
  check('with no terminal to show', (await allow.getByText('Show terminal').count()) === 0)
  await page.locator('.sidebar .side-turn').click()
  const turnBox = page.getByRole('dialog', { name: 'Your turn' })
  check('"Your turn" asks for it too, with no terminal to show', await until(async () => (await turnBox.getByRole('button', { name: 'Yes', exact: true }).count()) === 1) && (await turnBox.getByText('Show terminal').count()) === 0)
  await turnBox.getByRole('button', { name: 'Close', exact: true }).click()
  // With Enter in the empty message box, once the card shows that it would.
  await box.focus()
  await allow.locator('.approval-yes kbd').waitFor()
  await box.press('Enter')
  check('allowing it with Enter answers with the agent’s own option', await until(() => sent().some((m) => m.id === 50 && m.result?.outcome?.optionId === 'allow')))
  check('the tool call shows, and the reply', await until(async () => (await list.innerText()).includes('Ran it: allow.')))
  await idle(page)

  await box.fill('run again')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await box.fill('after declining a tool')
  await box.press('Enter')
  await page.locator('.chat-sent-card', { hasText: 'after declining a tool' }).waitFor()
  writeFileSync(askAgain, '')
  await allow.getByRole('button', { name: 'No', exact: true }).click()
  check('declining a tool does not pause the queue after a successful turn', await until(async () => {
    const log = await list.innerText()
    return log.includes('Ran it: deny.') && log.includes('Got it: after declining a tool.')
  }))
  await idle(page)

  // A change given as the whole file before and after, and a new file that is also in the input.
  const frame = allow.locator('.approval-detail')
  await box.fill('change a line')
  await box.press('Enter')
  await allow.waitFor()
  check('a change in a long file shows its own lines, and those around them', await until(async () => (await frame.innerText()).includes('+ the line of a file that is long')) &&
    JSON.stringify(await frame.locator('.diff-line').allInnerTexts()) === JSON.stringify(['- line 120 of a file that is long', '+ the line of a file that is long']) &&
    (await frame.innerText()).split('\n').length === 14, await frame.innerText().catch(() => 'none'))
  await captureWindow(app, join(shotsDir, 'acp-change.png'))
  await allow.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and is allowed', await until(() => sent().some((m) => m.id === 52 && m.result?.outcome?.optionId === 'allow')))
  await idle(page)
  await box.fill('write a file')
  await box.press('Enter')
  await allow.waitFor()
  check('a new file shows once, as its lines', (await frame.innerText()).split('line 70 of the new file').length === 2 && (await frame.locator('.diff-line.add').count()) === 70, await frame.innerText())
  check('under the name of its field', (await frame.innerText()).includes('"content": "…"'), await frame.innerText())
  await frame.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await box.focus()
  check('and Enter allows it once read to its end', await allow.locator('.approval-yes kbd').waitFor({ timeout: 10000 }).then(() => true, () => false))
  await captureWindow(app, join(shotsDir, 'acp-new-file.png'))
  await box.press('Enter')
  check('which answers it', await until(() => sent().some((m) => m.id === 53 && m.result?.outcome?.optionId === 'allow')))
  if (await allow.count()) await allow.getByRole('button', { name: 'Yes', exact: true }).click()
  await idle(page)

  // The images a tool gave show in the chat: the one it read from the app's own copy, the one it made from the file it was saved to.
  await box.fill('draw')
  await box.press('Enter')
  const thumbs = list.locator('.row-images .row-image')
  check('the images a tool gave show in the chat', await until(async () => (await thumbs.count()) >= 2), String(await thumbs.count()))
  const sources = []
  for (let i = 0; i < 2; i++) {
    await thumbs.nth(i).click()
    const big = page.locator('.image-viewer img').first()
    await big.waitFor()
    sources.push(await big.getAttribute('src'))
    check(`image ${i + 1} loads when opened`, await until(async () => big.evaluate((el) => el.complete && el.naturalWidth > 0)))
    await page.keyboard.press('Escape')
    await page.locator('.image-viewer').waitFor({ state: 'detached' })
  }
  check('one from the app’s own copy, one from the file the agent saved', sources.some((s) => s?.startsWith('oyakata-image://chat/')) && sources.some((s) => s?.startsWith('oyakata-image://grok/')), JSON.stringify(sources))
  await idle(page)
  await box.fill('refuse')
  await box.press('Enter')
  await page.locator('.composer .stop').waitFor()
  await box.fill('after refusal')
  await box.press('Enter')
  const afterRefusal = page.locator('.chat-sent-card').filter({ hasText: 'after refusal' })
  await afterRefusal.waitFor()
  writeFileSync(finishRefusal, '')
  check('a refused turn shows the reason, not only "Internal error"', await until(async () => (await list.innerText()).includes('permission-denied')), await list.innerText())
  await idle(page)
  const resume = page.locator('.composer-note').getByRole('button', { name: 'Resume', exact: true })
  await resume.waitFor()
  check('a failed prompt leaves its follow-up editable until resumed', await afterRefusal.getByRole('button', { name: 'Edit' }).isVisible() &&
    !sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'after refusal')))
  await resume.click()
  check('a message sent after it is answered', await until(async () => (await list.innerText()).includes('Got it: after refusal.')))
  await idle(page)
  await page.waitForTimeout(9000)
  check('and is not marked as not delivered', (await page.getByText('Not delivered?').count()) === 0, JSON.stringify(await page.locator('.chat-sent-card').allInnerTexts()))
  check('and it shows once', (await page.locator('.chat-user', { hasText: 'after refusal' }).count()) === 1, String(await page.locator('.chat-user', { hasText: 'after refusal' }).count()))

  const startLongTurn = async (label) => {
    const prompt = 'slow ' + label
    await box.fill(prompt)
    await box.press('Enter')
    check('the long reply is visible for ' + label, await until(async () => (await list.innerText()).includes('Thinking about ' + prompt)))
  }
  await startLongTurn('cancel')
  await page.locator('.composer .stop').click()
  check('Stop cancels the turn', await until(() => sent().some((m) => m.method === 'session/cancel' && m.params.sessionId === SESSION)))
  check('which shows as interrupted', await until(async () => (await list.innerText()).includes('Interrupted')))
  check('and its status is done again', await idle(page))
  await page.screenshot({ path: join(shotsDir, 'acp-chat-only.png') })

  // A reply the agent's limit cut off does not pass for a whole one.
  await box.fill('too long')
  await box.press('Enter')
  check('a reply cut off by a limit says so', await until(async () => (await list.locator('.chat-notice', { hasText: 'was cut off' }).count()) === 1))
  await idle(page)

  // The agent said in its hello that it takes no images: pasting one says so before it is sent, and
  // the message carries the picture's path in place of a picture.
  await box.focus()
  await page.evaluate(() => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([png], 'shot.png', { type: 'image/png' }))
    document.querySelector('.composer-box textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  check('pasting an image for an agent that takes none says so', await until(async () => (await page.locator('.composer-note', { hasText: 'does not take images' }).count()) === 1))
  await box.fill('see this')
  await box.press('Enter')
  const withPicture = () => sent().find((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text?.includes('see this')))
  check('the message goes with no picture block', (await until(() => !!withPicture())) && !withPicture().params.prompt.some((p) => p.type === 'image'), JSON.stringify(withPicture()?.params.prompt.map((p) => p.type)))
  check('and names the file instead', (withPicture()?.params.prompt ?? []).some((p) => /\.png/i.test(p.text ?? '')))
  await idle(page)
  // A message typed while a turn runs is kept by the app: it can be cancelled, and goes when the turn ends.
  await startLongTurn('edit')
  const queuedCards = page.locator('.chat-sent-card')
  await box.fill('dropme')
  await box.press('Enter')
  check('a message typed mid-turn shows as queued, with a way to cancel it', await until(async () => (await queuedCards.filter({ hasText: 'dropme' }).locator('button[aria-label="Cancel queued message"]').count()) === 1))
  check('and is not sent to the agent yet', !sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'dropme')))
  await queuedCards.filter({ hasText: 'dropme' }).locator('button[aria-label="Cancel queued message"]').click()
  check('cancelling it takes it away', await until(async () => (await queuedCards.filter({ hasText: 'dropme' }).count()) === 0))
  check('and puts its words back in the box', await until(async () => (await box.inputValue()) === 'dropme'), await box.inputValue())
  // The cursor goes to their end a frame later: words filled in just then would be added to them.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await box.fill('later')
  await box.press('Enter')
  await box.fill('next draft')
  await box.press('Enter')
  const secondCard = queuedCards.filter({ hasText: 'next draft' })
  await secondCard.getByRole('button', { name: 'Move queued message up' }).click()
  check('the moved message is now first', (await queuedCards.first().locator('.chat-sent-text').innerText()) === 'next draft')
  await secondCard.getByRole('button', { name: 'Edit', exact: true }).click()
  await queuedCards.first().getByRole('textbox').fill('next')
  await queuedCards.first().getByRole('button', { name: 'Save' }).click()
  const interrupt = queuedCards.first().getByRole('button', { name: 'Interrupt & send', exact: true })
  check('the queued action explains the interruption and its shortcut',
    /Stops the current step/.test(await interrupt.getAttribute('title')) && (await interrupt.getAttribute('title')).includes(`(${shownKeys('Ctrl+Shift+Enter')})`))
  check('the composer names the queue and interrupt shortcuts for this agent',
    (await box.getAttribute('title')) === shownKeys('Queue (Enter) · Interrupt & send (Ctrl+Enter)'))
  await captureWindow(app, join(shotsDir, 'acp-interrupt-and-send.png'))
  await interrupt.click()
  check('Interrupt & send stops the turn', await until(() => sent().filter((m) => m.method === 'session/cancel').length >= 2))
  check('the agent answers the edited messages in display order', await until(async () => {
    const transcript = await list.innerText()
    const first = transcript.indexOf('Got it: next.')
    return first >= 0 && transcript.indexOf('Got it: later.') > first
  }))
  const allPrompts = sent().filter((m) => m.method === 'session/prompt').flatMap((m) => m.params.prompt.map((p) => p.text))
  const queuedPrompts = allPrompts.slice(allPrompts.indexOf('slow edit') + 1)
  check('only the saved texts go, once each in the chosen order', JSON.stringify(queuedPrompts) === JSON.stringify(['next', 'later']), JSON.stringify(queuedPrompts))
  check('Send now hides the interruption and marks the message as sent now',
    (await list.locator('.chat-notice', { hasText: 'Interrupted' }).count()) === 1 &&
    (await list.locator('.chat-user.sent-now', { hasText: 'next' }).count()) === 1)
  await idle(page)

  // Asked to go now while one of them is being changed: they go all the same, not once that is done.
  await startLongTurn('by hand')
  for (const text of ['by hand one', 'by hand two']) {
    await box.fill(text)
    await box.press('Enter')
    await queuedCards.filter({ hasText: text }).waitFor()
  }
  await queuedCards.filter({ hasText: 'by hand two' }).getByRole('button', { name: 'Edit', exact: true }).click()
  await queuedCards.getByRole('textbox').waitFor()
  await interrupt.click()
  const wentByHand = (text) => sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === text))
  check('Interrupt & send sends the queued messages although one is being changed', await until(() => wentByHand('by hand one') && wentByHand('by hand two')))
  await until(async () => (await list.innerText()).includes('Got it: by hand two.'))
  await idle(page)

  // Two messages queued mid-turn go one turn at a time, and a mid-turn attachment queues without splitting the reply.
  await startLongTurn('sequence')
  await box.fill('queued one')
  await box.press('Enter')
  await box.fill('queued two')
  await box.press('Enter')
  await queuedCards.filter({ hasText: 'queued two' }).waitFor()
  check('multiple mid-turn text messages stay queued until the turn ends',
    !sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'queued one' || p.text === 'queued two')))
  await page.locator('.composer .stop').click()
  await until(() => sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'queued one')))
  await until(async () => (await list.innerText()).includes('Got it: queued one.'))
  // Second queued message must not start before the first finishes.
  await until(async () => (await list.innerText()).includes('Got it: queued two.'))
  const orderText = await list.innerText()
  const q1At = orderText.indexOf('queued one')
  const r1At = orderText.indexOf('Got it: queued one.')
  const q2At = orderText.indexOf('queued two')
  const r2At = orderText.indexOf('Got it: queued two.')
  check('multiple queued messages run in turn order without overlapping',
    q1At >= 0 && q1At < r1At && r1At < q2At && q2At < r2At, orderText.slice(-300))
  await idle(page)

  // Ctrl+Enter in an empty box interrupts and sends the first queued message only: the next one
  // waits for the turn that message starts, as it would have.
  await startLongTurn('keyed')
  await box.fill('slow keyed first')
  await box.press('Enter')
  await box.fill('keyed second')
  await box.press('Enter')
  await queuedCards.filter({ hasText: 'keyed second' }).waitFor()
  const heldCancelsBefore = sent().filter((m) => m.method === 'session/cancel').length
  const keyPromptSent = (text) => sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === text))
  await box.evaluate((el, onMac) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: !onMac, metaKey: onMac, repeat: true, bubbles: true, cancelable: true })), mac)
  await page.waitForTimeout(500)
  check('a repeated Ctrl+Enter interrupts nothing', sent().filter((m) => m.method === 'session/cancel').length === heldCancelsBefore, String(sent().filter((m) => m.method === 'session/cancel').length - heldCancelsBefore))
  check('and both messages stay queued', (await queuedCards.count()) === 2, JSON.stringify(await queuedCards.allInnerTexts()))
  await box.focus()
  await box.press(command('Control+Enter'))
  check('Ctrl+Enter in an empty box interrupts and sends the first queued message', await until(() => sent().filter((m) => m.method === 'session/cancel').length > heldCancelsBefore && keyPromptSent('slow keyed first')))
  await page.waitForTimeout(1500)
  check('and the second stays queued while the first one runs', !keyPromptSent('keyed second') && (await queuedCards.filter({ hasText: 'keyed second' }).count()) === 1 &&
    // Still kept by the app (it can be cancelled), not handed to the agent to wait there.
    (await queuedCards.filter({ hasText: 'keyed second' }).locator('button[aria-label="Cancel queued message"]').count()) === 1,
    JSON.stringify([keyPromptSent('keyed second'), await queuedCards.allInnerTexts(), await queuedCards.filter({ hasText: 'keyed second' }).locator('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') ?? x.textContent))]))
  await page.locator('.composer .stop').click()
  check('it goes when that turn ends', await until(() => keyPromptSent('keyed second')))
  await idle(page)

  // A message with an image attached mid-turn queues behind the running turn instead of splitting it.
  await startLongTurn('attachment')
  await page.evaluate((b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'mid.png', { type: 'image/png' }))
    document.querySelector('.composer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, PIXEL)
  await page.locator('.composer-attachments .attachment img').waitFor({ timeout: 5000 })
  await box.fill('attached mid-turn')
  await box.press('Enter')
  await queuedCards.filter({ hasText: 'attached mid-turn' }).waitFor()
  check('a mid-turn message with an attachment shows as queued and does not send yet',
    !sent().some((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'attached mid-turn')) &&
    (await list.locator('.chat-user', { hasText: 'attached mid-turn' }).count()) === 0)
  const interruptedBefore = await list.locator('.chat-notice', { hasText: 'Interrupted' }).count()
  await queuedCards.filter({ hasText: 'attached mid-turn' }).locator('.chat-sent-now').click()
  check('Send now on a queued attachment message runs it next and gets its reply',
    await until(async () => (await list.innerText()).includes('Got it: attached mid-turn.')))
  check('the attachment message sent now is marked Sent now without showing Interrupted',
    (await list.locator('.chat-notice', { hasText: 'Interrupted' }).count()) <= interruptedBefore &&
    (await list.locator('.chat-user.sent-now', { hasText: 'attached mid-turn' }).count()) === 1)
  await idle(page)

  // Options changed in a turn: a mode the agent takes as it runs goes at once; never asking, a flag
  // it starts with, waits for the turn to end. Neither stops the turn.
  const runsBefore = runs().length
  const cancels = () => sent().filter((m) => m.method === 'session/cancel').length
  const cancelsBefore = cancels()
  await startLongTurn('options')
  const permissionChip = page.locator('.pane .permission-chip')
  await permissionChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Accept edits/ }).click()
  check('a mode chosen in a turn goes to the agent at once', await until(() => sent().some((m) => m.method === 'session/set_mode' && m.params.modeId === 'accept-edits')), JSON.stringify(sent().slice(-3)))
  await permissionChip.click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Bypass permissions/ }).click()
  await page.waitForTimeout(1500)
  check('never asking, chosen in a turn, starts nothing again yet', runs().length === runsBefore && cancels() === cancelsBefore, JSON.stringify(runs().slice(runsBefore)))
  // A message kept meanwhile goes as the turn ends, before it is started again.
  await box.fill('kept')
  await box.press('Enter')
  await page.locator('.chat-sent-card', { hasText: 'kept' }).waitFor()
  await page.locator('.composer .stop').click()
  check('a message kept in that turn still goes to the agent', await until(async () => (await list.innerText()).includes('Got it: kept.')), JSON.stringify(sent().slice(-4).map((m) => m.method)))
  check('once the turn has ended, it starts again never asking', await until(() => runs().slice(runsBefore).some((a) => a[0] === 'acp' && a.includes('--dangerously-skip-permissions'))), JSON.stringify(runs().slice(runsBefore)))
  check('and goes on with its conversation', await until(() => sent().filter((m) => m.method === 'session/load' && m.params.sessionId === SESSION).length >= 1))
  check('its status is done again', await idle(page))

  // From the New session page, Antigravity starts as a chat with no terminal too.
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  // Grok Build's chat carries plan (a mode) and never asking (a flag): the page offers no other.
  await draft.getByRole('radio', { name: /Grok/ }).click()
  await draft.locator('[aria-label="Folder"] .pick-item').first().click()
  await draft.locator('.permission-chip').click()
  const modes = page.getByRole('menu').last()
  await modes.waitFor()
  const offered = await modes.innerText()
  check('a Grok chat is offered only the modes it can carry', offered.includes('Bypass permissions') && offered.includes('Plan mode') && !/Accept edits|Auto/.test(offered), offered)
  await page.keyboard.press('Escape')
  await draft.getByRole('radio', { name: /Antigravity/ }).click()
  await draft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('the New session page offers Antigravity as a chat, and in the terminal', (await draft.getByRole('button', { name: /Start chat/ }).count()) === 1 && (await draft.getByRole('button', { name: /Start in the terminal/ }).count()) === 1)
  const before = readFileSync(argsLog, 'utf8').trim().split('\n').length
  await draft.getByRole('textbox').fill('hello again')
  await draft.getByRole('button', { name: /Start chat/ }).click()
  const started = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id !== 's_agy' && s.vendor === 'antigravity' && !s.draft && s.vendorSessionId !== COPY)
  check('started as a chat, it runs over ACP with no terminal', await until(() => started()?.chatOnly === true && readFileSync(argsLog, 'utf8').trim().split('\n').length > before), JSON.stringify(started()))
  check('and its first message goes as a prompt', await until(() => sent().filter((m) => m.method === 'session/prompt' && m.params.prompt.some((p) => p.text === 'hello again')).length === 1))
  await idle(page)
  check('its tab takes the title the agent gives the conversation', await until(() => started()?.title === 'Named by the agent'), started()?.title)
  check('a session with a name of its own keeps it', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_agy').title === 'Antigravity chat only')

  // Started again: the session loads its conversation, which the agent replays.
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  check('started again, it loads its session', await until(() => sent().some((m) => m.method === 'session/load' && m.params.sessionId === SESSION)))
  check('and the chat shows what came before', await until(async () => (await page.locator('.chat-list').innerText()).includes('This reply came in chunks.')), await page.locator('.chat-list').innerText().catch(() => ''))
  const reloadedText = await page.locator('.chat-list').innerText()
  const rq1 = reloadedText.indexOf('queued one')
  const rr1 = reloadedText.indexOf('Got it: queued one.')
  const rq2 = reloadedText.indexOf('queued two')
  const rr2 = reloadedText.indexOf('Got it: queued two.')
  const ra = reloadedText.indexOf('attached mid-turn')
  const rra = reloadedText.indexOf('Got it: attached mid-turn.')
  check('reopening preserves the exact order of mid-turn queued and attached messages',
    rq1 >= 0 && rq1 < rr1 && rr1 < rq2 && rq2 < rr2 && rr2 < ra && ra < rra)

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const openDraft = page.locator('.new-page')
  await openDraft.getByRole('radio', { name: /OpenCode/ }).click()
  await openDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('OpenCode does not ask for sign-in without an authentication error', !await openDraft.getByRole('button', { name: 'Sign in', exact: true }).isVisible())
  check('OpenCode still offers the terminal', await openDraft.getByRole('button', { name: /Start in the terminal/ }).isVisible())
  await captureWindow(app, join(shotsDir, 'opencode-new-session.png'))
  await openDraft.getByRole('textbox').fill('hello OpenCode')
  await openDraft.getByRole('button', { name: /Start chat/ }).click()
  const openChat = page.locator('.chat-list')
  check('OpenCode replies over its ACP command', await until(async () => (await openChat.innerText()).includes('Got it: hello OpenCode.')) && runs().some((args) => args.join(' ') === '--opencode acp'))
  await idle(page)
  await page.getByRole('button', { name: 'Small model', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Large model', exact: true }).click()
  check('the chip follows the model acknowledged by the session', await until(async () => page.getByRole('button', { name: 'Large model', exact: true }).isVisible()))
  await page.getByRole('button', { name: 'Build', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Plan', exact: true }).click()
  check('the selected primary agent goes to this session', await until(() => sent().some((m) => m.method === 'session/set_config_option' && m.params.sessionId === OPEN_SESSION && m.params.configId === 'mode' && m.params.value === 'plan')))
  await page.getByRole('button', { name: 'Plan', exact: true }).waitFor()
  await captureWindow(app, join(shotsDir, 'opencode-acp-chat.png'))
  const openBox = page.locator('.composer textarea')
  await openBox.fill('Update the shop title')
  await openBox.press('Enter')
  const changes = openChat.locator('.turn-changes')
  await changes.locator('summary').click()
  await changes.getByRole('button', { name: 'shop.txt' }).click()
  check('the finished turn shows the edit the agent reported', (await changes.locator('.diff-line.del').innerText()).includes('Orders') &&
    (await changes.locator('.diff-line.add').innerText()).includes('Recent orders'))
  await captureWindow(app, join(shotsDir, 'opencode-changed-file.png'))
  await openBox.fill('sign-in test')
  await openBox.press('Enter')
  check('an authentication error explains how to sign in from a terminal', await until(async () => (await openChat.innerText()).includes('opencode auth login')))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('OpenCode reloads its own session and history after restart', await until(async () => sent().some((m) => m.method === 'session/load' && m.params.sessionId === OPEN_SESSION) && (await page.locator('.chat-list').innerText()).includes('Got it: hello OpenCode.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Continue in terminal').click()
  check('OpenCode opens a copy in the terminal', await until(() =>
    sent().some((m) => m.method === 'session/fork' && m.params.sessionId === OPEN_SESSION) &&
    runs().some((args) => args.join(' ') === '--opencode --session ' + OPEN_COPY)))

  // Not signed in: the agent refuses to open its session, and ends.
  await app.close()
  writeFileSync(signedOut, '')
  writeState()
  app = await launch()
  page = await app.firstWindow()
  check('an agent not signed in says which command signs in', await until(async () =>
    /Antigravity is not signed in\. Run agy in a terminal/.test(await page.locator('.composer-error').innerText({ timeout: 1000 })), 40000))
  check('and its chat does not say it is still loading', !(await page.locator('.chat').innerText()).includes('Loading the conversation'))
  await captureWindow(app, join(shotsDir, 'acp-signed-out.png'))

  await app.close()
  writeState({ vendor: 'copilot', title: 'Copilot chat' })
  app = await launch()
  page = await app.firstWindow()
  check('Copilot explains how to sign in when session/new requires authentication', await until(async () =>
    (await page.locator('.composer-error').innerText({ timeout: 1000 })).includes('GitHub Copilot is not signed in. Run copilot login in a terminal, then try again.'), 40000))
  await captureWindow(app, join(shotsDir, 'copilot-signed-out.png'))

  await app.close()
  rmSync(signedOut)
  writeFileSync(oldVersion, '')
  writeState({ vendor: 'opencode', title: 'OpenCode chat' })
  app = await launch()
  page = await app.firstWindow()
  check('a stalled release offers an upgrade or the terminal', await until(async () =>
    /OpenCode 1\.19\.6.*2\.6\.1.*terminal/.test(await page.locator('.composer-error').innerText({ timeout: 1000 })), 40000))
  await captureWindow(app, join(shotsDir, 'opencode-upgrade.png'))

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const copilotDraft = page.locator('.new-page')
  await copilotDraft.getByRole('radio', { name: /GitHub Copilot/ }).click()
  await copilotDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  await captureWindow(app, join(shotsDir, 'copilot-new-session.png'))
  await copilotDraft.getByRole('textbox').fill('hello Copilot')
  await copilotDraft.getByRole('button', { name: /Start chat/ }).click()
  const copilotChat = page.locator('.chat-list')
  const copilotBox = page.locator('.composer textarea')
  check('Copilot starts over stdio and replies', await until(async () =>
    runs().some((args) => args.join(' ') === '--acp') && (await copilotChat.innerText()).includes('Got it: hello Copilot.')))
  await idle(page)
  await copilotBox.fill('run')
  await copilotBox.press('Enter')
  const approval = page.locator('.composer .approval')
  check('Copilot waits for approval', await until(async () => approval.isVisible()))
  await approval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('Copilot continues after approval', await until(async () => (await copilotChat.innerText()).includes('Ran it: allow.')))
  await idle(page)
  await copilotBox.fill('/usage')
  await copilotBox.press('Enter')
  check('the advertised usage command shows the CLI response', await until(async () => (await copilotChat.innerText()).includes('Usage from Copilot')))
  await idle(page)
  await captureWindow(app, join(shotsDir, 'copilot-acp-chat.png'))
  await copilotBox.fill('sign-in test')
  await copilotBox.press('Enter')
  check('Copilot explains terminal sign-in after an authentication error', await until(async () => (await copilotChat.innerText()).includes('copilot login')))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('Copilot reloads its own conversation after restart', await until(async () =>
    sent().some((m) => m.method === 'session/load' && m.params.sessionId === COPILOT_SESSION) &&
    (await page.locator('.chat-list').innerText()).includes('Got it: hello Copilot.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  check('Copilot does not offer a terminal copy it cannot make', await page.locator('.tab-menu').getByText('Continue in terminal').count() === 0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const kimiDraft = page.locator('.new-page')
  await kimiDraft.getByRole('radio', { name: /Kimi Code/ }).click()
  await kimiDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('Kimi Code says its chat is in beta in the list', (await kimiDraft.getByRole('radio', { name: /Kimi Code/ }).innerText()).includes('Chat in beta'))
  check('and still offers the terminal', await kimiDraft.getByRole('button', { name: /Start in the terminal/ }).isVisible())
  await captureWindow(app, join(shotsDir, 'kimi-new-session.png'))
  await kimiDraft.getByRole('textbox').fill('hello Kimi')
  await kimiDraft.getByRole('button', { name: /Start chat/ }).click()
  const kimiChat = page.locator('.chat-list')
  const kimiBox = page.locator('.composer textarea')
  check('Kimi Code starts over `kimi acp` and replies', await until(async () =>
    runs().some((args) => args.join(' ') === '--kimi acp') && (await kimiChat.innerText()).includes('Got it: hello Kimi.')))
  await idle(page)
  await kimiBox.fill('run')
  await kimiBox.press('Enter')
  const kimiApproval = page.locator('.composer .approval')
  check('Kimi Code waits for approval', await until(async () => kimiApproval.isVisible()))
  await kimiApproval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and continues after it', await until(async () => (await kimiChat.innerText()).includes('Ran it: allow.')))
  await idle(page)
  await kimiBox.fill('sign-in test')
  await kimiBox.press('Enter')
  check('Kimi Code explains terminal sign-in after an authentication error', await until(async () => (await kimiChat.innerText()).includes('kimi login')))
  await captureWindow(app, join(shotsDir, 'kimi-acp-chat.png'))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('Kimi Code reloads its own conversation after restart', await until(async () =>
    sent().some((m) => m.method === 'session/load' && m.params.sessionId === KIMI_SESSION) &&
    (await page.locator('.chat-list').innerText()).includes('Got it: hello Kimi.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  check('Kimi Code does not offer a terminal copy it cannot make', await page.locator('.tab-menu').getByText('Continue in terminal').count() === 0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const clineDraft = page.locator('.new-page')
  await clineDraft.getByRole('radio', { name: /Cline/ }).click()
  await clineDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('Cline says its chat is in beta in the list', (await clineDraft.getByRole('radio', { name: /Cline/ }).innerText()).includes('Chat in beta'))
  check('and still offers the terminal', await clineDraft.getByRole('button', { name: /Start in the terminal/ }).isVisible())
  await clineDraft.getByRole('textbox').fill('hello Cline')
  await clineDraft.getByRole('button', { name: /Start chat/ }).click()
  const clineChat = page.locator('.chat-list')
  const clineBox = page.locator('.composer textarea')
  check('Cline starts over `cline --acp` and replies', await until(async () =>
    runs().some((args) => args.join(' ') === '--cline --acp') && (await clineChat.innerText()).includes('Got it: hello Cline.')))
  await idle(page)
  await clineBox.fill('run')
  await clineBox.press('Enter')
  const clineApproval = page.locator('.composer .approval')
  check('Cline waits for approval', await until(async () => clineApproval.isVisible()))
  await clineApproval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and continues after it', await until(async () => (await clineChat.innerText()).includes('Ran it: allow.')))
  await idle(page)
  await clineBox.fill('sign-in test')
  await clineBox.press('Enter')
  check('Cline explains terminal sign-in after an authentication error', await until(async () => (await clineChat.innerText()).includes('cline auth')))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('Cline reloads its own conversation after restart', await until(async () =>
    sent().some((m) => m.method === 'session/load' && m.params.sessionId === CLINE_SESSION) &&
    (await page.locator('.chat-list').innerText()).includes('Got it: hello Cline.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  check('Cline does not offer a terminal copy it cannot make', await page.locator('.tab-menu').getByText('Continue in terminal').count() === 0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const kiloDraft = page.locator('.new-page')
  await kiloDraft.getByRole('radio', { name: /Kilo Code/ }).click()
  await kiloDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('Kilo Code says its chat is in beta in the list', (await kiloDraft.getByRole('radio', { name: /Kilo Code/ }).innerText()).includes('Chat in beta'))
  check('and still offers the terminal', await kiloDraft.getByRole('button', { name: /Start in the terminal/ }).isVisible())
  await kiloDraft.getByRole('textbox').fill('hello Kilo')
  await kiloDraft.getByRole('button', { name: /Start chat/ }).click()
  const kiloChat = page.locator('.chat-list')
  const kiloBox = page.locator('.composer textarea')
  check('Kilo Code starts over `kilo acp` and replies', await until(async () =>
    runs().some((args) => args.join(' ') === '--kilo acp') && (await kiloChat.innerText()).includes('Got it: hello Kilo.')))
  await idle(page)
  await kiloBox.fill('run')
  await kiloBox.press('Enter')
  const kiloApproval = page.locator('.composer .approval')
  check('Kilo Code waits for approval', await until(async () => kiloApproval.isVisible()))
  await kiloApproval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and continues after it', await until(async () => (await kiloChat.innerText()).includes('Ran it: allow.')))
  await idle(page)
  await kiloBox.fill('sign-in test')
  await kiloBox.press('Enter')
  check('Kilo Code explains terminal sign-in after an authentication error', await until(async () => (await kiloChat.innerText()).includes('kilo auth login')))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('Kilo Code reloads its own conversation after restart', await until(async () =>
    sent().some((m) => m.method === 'session/load' && m.params.sessionId === KILO_SESSION) &&
    (await page.locator('.chat-list').innerText()).includes('Got it: hello Kilo.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  check('Kilo Code does not offer a terminal copy it cannot make', await page.locator('.tab-menu').getByText('Continue in terminal').count() === 0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const qwenDraft = page.locator('.new-page')
  await qwenDraft.getByRole('radio', { name: /Qwen Code/ }).click()
  await qwenDraft.locator('[aria-label="Folder"] .pick-item').first().click()
  check('Qwen Code says its chat is in beta in the list', (await qwenDraft.getByRole('radio', { name: /Qwen Code/ }).innerText()).includes('Chat in beta'))
  check('and still offers the terminal', await qwenDraft.getByRole('button', { name: /Start in the terminal/ }).isVisible())
  await captureWindow(app, join(shotsDir, 'qwen-new-session.png'))
  await qwenDraft.getByRole('textbox').fill('hello Qwen')
  await qwenDraft.getByRole('button', { name: /Start chat/ }).click()
  const qwenChat = page.locator('.chat-list')
  const qwenBox = page.locator('.composer textarea')
  check('Qwen Code starts over `qwen --acp` and replies', await until(async () =>
    runs().some((args) => args.join(' ') === '--qwen --acp') && (await qwenChat.innerText()).includes('Got it: hello Qwen.')))
  await idle(page)
  await qwenBox.fill('run')
  await qwenBox.press('Enter')
  const qwenApproval = page.locator('.composer .approval')
  check('Qwen Code waits for approval', await until(async () => qwenApproval.isVisible()))
  await qwenApproval.getByRole('button', { name: 'Yes', exact: true }).click()
  check('and continues after it', await until(async () => (await qwenChat.innerText()).includes('Ran it: allow.')))
  await idle(page)
  await qwenBox.fill('sign-in test')
  await qwenBox.press('Enter')
  check('Qwen Code explains sign-in after an authentication error', await until(async () => (await qwenChat.innerText()).includes('/auth')))
  await captureWindow(app, join(shotsDir, 'qwen-acp-chat.png'))
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  check('Qwen Code reloads its own conversation after restart', await until(async () =>
    sent().some((m) => m.method === 'session/load' && m.params.sessionId === QWEN_SESSION) &&
    (await page.locator('.chat-list').innerText()).includes('Got it: hello Qwen.'), 40000))
  await page.locator('.pane .tab[aria-selected="true"]').click({ button: 'right' })
  await page.locator('.tab-menu').waitFor()
  check('Qwen Code does not offer a terminal copy it cannot make', await page.locator('.tab-menu').getByText('Continue in terminal').count() === 0)
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

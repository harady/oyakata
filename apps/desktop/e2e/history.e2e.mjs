// End-to-end check of the History tab of the right sidebar: past conversations of Claude Code and
// Codex, read from their own files, found and resumed. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e history
//
// Runs hidden like layout.e2e.mjs. The conversations are test files in test folders (never this
// computer's), and the agents are a stand-in that prints its arguments, so resuming shows the
// exact command line.

import { _electron as electron } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder('history-')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const printArgs = join(userData, 'print-args.mjs')
const starts = join(userData, 'starts.jsonl')
writeFileSync(printArgs, `import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const record = (value) => appendFileSync(${JSON.stringify(starts)}, JSON.stringify(value) + '\\n')
record(args)
if (process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(join(userData, 'where-'))} + process.env.OYAKATA_SESSION_ID + '.json', JSON.stringify(process.env.OYAKATA_CLI_URL))
if (args.includes('stdio') || args.includes('acp')) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const request = JSON.parse(line)
    if (request.method === 'session/load') record(request.params.sessionId)
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: request.method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true } } : {} }) + '\\n')
  })
} else {
  if (args.includes('-p')) {
    const session_id = args[args.indexOf('--resume') + 1]
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id }))
  }
  process.stdin.resume()
}
`)
const echo = `node '${printArgs}'`
const launches = () => existsSync(starts) ? readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []

// Two project folders, and one gone.
const app = join(userData, 'app')
const other = join(userData, 'other')
mkdirSync(app)
mkdirSync(other)
const gone = join(userData, 'gone')

const farId = '5a1e0000-4444-4222-8333-444455556666'
const ids = {
  readme: '11111111-1111-4111-8111-111111111111',
  slow: '22222222-2222-4222-8222-222222222222',
  held: '33333333-3333-4333-8333-333333333333',
  dark: '44444444-4444-4444-8444-444444444444',
  exec: '55555555-5555-4555-8555-555555555555',
  big: '66666666-6666-4666-8666-666666666666',
  gone: '77777777-7777-4777-8777-777777777777',
  grok: '88888888-8888-4888-8888-888888888888',
  grokHeadless: '99999999-9999-4999-8999-999999999999',
  agy: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  olderCodex: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
}

// Claude Code: <config>/projects/<folder>/<id>.jsonl.
const claudeHome = join(userData, 'claude-home')
const claudeFile = (id, folder, lines) => {
  const dir = join(claudeHome, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.jsonl`)
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return file
}
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
const user = (id, cwd, text, uuid, branch = 'main', when = at(60)) => ({ type: 'user', uuid, sessionId: id, cwd, gitBranch: branch, timestamp: when, message: { role: 'user', content: text } })
const agent = (id, cwd, text, uuid) => ({ type: 'assistant', uuid, sessionId: id, cwd, gitBranch: 'main', timestamp: at(59), message: { id: `msg_${uuid}`, role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text }] } })
const readmeFile = claudeFile(ids.readme, app, [
  user(ids.readme, app, 'Tidy the README', 'r1'),
  { type: 'ai-title', aiTitle: 'README cleanup', sessionId: ids.readme },
  agent(ids.readme, app, 'Tidied: the headings are in order now.', 'r2'),
  // Renamed later: the latest title is the one shown.
  { type: 'custom-title', customTitle: 'Readme tidy', sessionId: ids.readme },
])
// Two runs of a scheduled task: each begins with the task's name in a tag.
for (const [i, ago] of [[1, 5], [2, 10]]) {
  const id = `dddddddd-dddd-4ddd-8ddd-${String(i).padStart(12, '0')}`
  claudeFile(id, app, [user(id, app, '<scheduled-task name="nightly-patrol">\nThis is an automated run.\n</scheduled-task>',`p${i}`, 'main', at(ago)), agent(id, app, 'Nothing new.', `q${i}`)])
}
const archivedFiles = []
for (let i = 1; i <= 35; i++) {
  const id = `eeeeeeee-eeee-4eee-8eee-${String(i).padStart(12, '0')}`
  const file = claudeFile(id, other, [user(id, other, `Archived example ${i}`, 'example')])
  const older = new Date(at(24 * 60 + i))
  utimesSync(file, older, older)
  archivedFiles.push(file)
}
claudeFile(ids.slow, other, [user(ids.slow, other, 'Find the slow query in the report', 's1', 'perf'), agent(ids.slow, other, 'It is the join on orders.', 's2')])
claudeFile(ids.held, app, [user(ids.held, app, 'Held by a session already', 'h1'), agent(ids.held, app, 'Yes.', 'h2')])
// Started by another conversation (the record at its head names it): listed right under it.
claudeFile('cccccccc-cccc-4ccc-8ccc-000000000001', app, [{ type: 'derived-from', sessions: [{ type: 'claude_code_session', id: ids.readme, via: 'launch' }] }, user('cccccccc-cccc-4ccc-8ccc-000000000001', app, 'Child task', 'c1', 'main', at(70)), agent('cccccccc-cccc-4ccc-8ccc-000000000001', app, 'On it.', 'c2')])
claudeFile('cccccccc-cccc-4ccc-8ccc-000000000002', app, [{ type: 'derived-from', sessions: [{ type: 'claude_code_session', id: 'cccccccc-cccc-4ccc-8ccc-000000000001', via: 'launch' }] }, user('cccccccc-cccc-4ccc-8ccc-000000000002', app, 'Grandchild task', 'd1', 'main', at(69)), agent('cccccccc-cccc-4ccc-8ccc-000000000002', app, 'Done.', 'd2')])
claudeFile(ids.gone, gone, [user(ids.gone, gone, 'In a folder taken away since', 'g1')])
// A long one: its first prompt at the head, then a lot, then its title at the end (only both ends are read).
const filler = Array.from({ length: 400 }, (_, i) => ({ type: 'user', uuid: `f${i}`, sessionId: ids.big, cwd: app, timestamp: at(30), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'x'.repeat(1000) }] } }))
const bigFile = claudeFile(ids.big, app, [user(ids.big, app, 'Rewrite the parser', 'b1'), ...filler, { type: 'custom-title', customTitle: 'Parser rewrite', sessionId: ids.big }])

// Codex: <home>/sessions/YYYY/MM/DD/rollout-*.jsonl, named in session_index.jsonl.
const codexHome = join(userData, 'codex-home')
const codexDay = join(codexHome, 'sessions', '2026', '11', '29')
mkdirSync(codexDay, { recursive: true })
const codexPath = (id) => join(codexDay, `rollout-2026-11-29T10-00-00-${id}.jsonl`)
const codexFile = (id, meta, prompt) =>
  writeFileSync(
    codexPath(id),
    [
      { timestamp: at(20), type: 'session_meta', payload: { id, cwd: app, timestamp: at(20), git: { branch: 'feature/x' }, ...meta } },
      { timestamp: at(20), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] } },
      { timestamp: at(19), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'On it.' }] } },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  )
codexFile(ids.dark, { source: 'cli', originator: 'codex-tui' }, 'Add a dark mode')
codexFile(ids.olderCodex, { source: 'cli', timestamp: at(48 * 60), git: { branch: 'main' } }, 'Older Codex conversation')
utimesSync(codexPath(ids.olderCodex), new Date(at(48 * 60)), new Date(at(48 * 60)))
// A run no one talked with (a tool ran `codex exec`): not listed.
codexFile(ids.exec, { source: 'exec', originator: 'codex_exec' }, 'Summarize this for a script')
writeFileSync(join(codexHome, 'session_index.jsonl'), JSON.stringify({ id: ids.dark, thread_name: 'Dark mode', updated_at: at(19) }) + '\n')

// Grok Build: <GROK_HOME>/sessions/<folder>/<id>/ with summary.json and chat_history.jsonl.
const grokHome = join(userData, 'grok-home')
const grokConversation = (id, extra) => {
  const dir = join(grokHome, 'sessions', encodeURIComponent(app), id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ info: { id, cwd: app }, created_at: at(15), updated_at: at(14), generated_title: 'Cache the avatars', head_branch: 'main', ...extra }))
  writeFileSync(
    join(dir, 'chat_history.jsonl'),
    [
      { type: 'system', content: 'You are Grok.' },
      { type: 'user', content: [{ type: 'text', text: '<user_query>\nCache the avatars in memory\n</user_query>' }], prompt_index: 0 },
      { type: 'assistant', content: 'Cached: they load once now.' },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  )
}
grokConversation(ids.grok, {})
// A run no one talked with (`grok -p`): not listed.
grokConversation(ids.grokHeadless, { generated_title: 'A scripted grok run', session_kind: 'headless' })

// Antigravity's CLI: brain/<id>/.system_generated/logs/transcript.jsonl, listed in cache/conversation_metadata.json.
const agyHome = join(userData, 'agy-home')
const agyLogs = join(agyHome, 'brain', ids.agy, '.system_generated', 'logs')
mkdirSync(agyLogs, { recursive: true })
mkdirSync(join(agyHome, 'cache'))
writeFileSync(
  join(agyLogs, 'transcript.jsonl'),
  [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: at(10), content: '<USER_REQUEST>\nTranslate the help page\n</USER_REQUEST>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: at(9), content: 'Translated it.' },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n') + '\n',
)
writeFileSync(
  join(agyHome, 'cache', 'conversation_metadata.json'),
  JSON.stringify({ conversations: { [ids.agy]: { summary: { ID: ids.agy, Title: '', WorkspaceURIs: [`file:///${app.replace(/\\/g, '/').replace(/^\//, '')}`], AppDataDir: 'antigravity-cli', UpdatedAt: at(9), Internal: false } } } }),
)

// OpenCode keeps its own conversations and is asked for them over ACP: a stand-in that has one.
const openCode = join(userData, 'fake-opencode.mjs')
writeFileSync(
  openCode,
  `const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const sessionId = 'ses_historyPlan1'
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } } })
    else if (m.method === 'session/list') out({ id: m.id, result: { sessions: [{ sessionId, cwd: ${JSON.stringify(app)}, title: 'Opencode plan', updatedAt: ${JSON.stringify(at(25))} }] } })
    else if (m.method === 'session/load') {
      out({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Planned in OpenCode.' } } } })
      out({ id: m.id, result: {} })
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
process.stdin.on('end', () => process.exit(0))
`,
)

// A session of the app holds one of the conversations already.
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_held', vendor: 'claude', cwd: app, title: 'Held already', titleSince: Date.now() - 3_000_000, createdAt: Date.now() - 3_600_000, vendorSessionId: ids.held },
      { id: 's_away', vendor: 'codex', cwd: app, title: 'Dark mode', titleSince: Date.now() - 3_000_000, createdAt: Date.now() - 3_600_000, vendorSessionId: ids.dark, archived: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_held' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: echo, codex: echo, grok: echo, antigravity: echo, opencode: `node "${openCode}"` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
const until = async (page, fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) if (await fn()) return true
  return false
}

const testEnv = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome, GROK_HOME: grokHome, OYAKATA_ANTIGRAVITY_HOME: agyHome }
const launch = (args = []) => electron.launch({ executablePath: electronPath, args: [appDir, ...args], env: testEnv })
const electronApp = await launch()
let runningApp = electronApp
const page = await electronApp.firstWindow()
const shot = async (name) => {
  const b64 = await electronApp.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.side-toggle').click()
  const side = page.locator('.right-side')
  await side.getByRole('tab', { name: 'History' }).click()
  const rows = side.locator('.history-row')
  const titles = async () => (await side.locator('.history-row .history-title').allInnerTexts()).map((s) => s.trim())
  check('the History tab lists past conversations, read from the agents’ own files', await until(page, async () => (await rows.count()) > 0, 20000))

  // Of the workbench shown at first: its session is in app/.
  const shown = await titles()
  check('those had in the workbench’s project, newest first, from both agents', ['Readme tidy', 'Parser rewrite', 'Dark mode', 'Held already'].every((t) => shown.includes(t)) && !shown.includes('Find the slow query in the report'), shown.join(' | '))
  check('named by its latest title (a /rename), else the agent’s own name for it', shown.includes('Readme tidy') && !shown.includes('README cleanup') && shown.includes('Dark mode'))
  check('a long file: its title read from its end, the rest left unread', shown.includes('Parser rewrite'))
  check('a run no one talked with (codex exec) is left out', !shown.some((t) => t.includes('Summarize this')))
  check('Grok Build’s and Antigravity’s are listed too, Grok’s by its own title, Antigravity’s by what was asked', shown.includes('Cache the avatars') && shown.includes('Translate the help page'), shown.join(' | '))
  check('a run no one talked with (grok -p) is left out', !shown.includes('A scripted grok run'))
  const readmeRow = rows.filter({ hasText: 'Readme tidy' })
  check('a row says where it was had, and on which branch', (await readmeRow.locator('.history-meta').innerText()).includes('app · main'), await readmeRow.locator('.history-meta').innerText())
  check('runs of a scheduled task are not rows of their own, but one group of the list', !shown.includes('This is an automated run.') && (await side.locator('.history-group').count()) === 1)
  const group = side.locator('.history-group')
  await group.locator('.history-group-head').click()
  check('the group opens to a row a task, with its count of runs', (await group.locator('.history-task').count()) === 1 && (await group.locator('.history-task .history-meta').innerText()).includes('2'), await group.innerText())
  await group.locator('.history-task .history-head').click()
  check('a task opens to its runs', (await group.locator('.history-row').count()) === 2)
  await group.locator('.history-group-head').click()
  const order = await titles()
  check('one another conversation started is listed right under it, a step in', order.indexOf('Child task') === order.indexOf('Readme tidy') + 1 && order.indexOf('Child task') > 0 && (await rows.filter({ hasText: 'Child task' }).first().getAttribute('class')).includes('started-here'), order.join(' | '))
  const leftOf = async (title) => Math.round((await rows.filter({ hasText: new RegExp('^' + title) }).first().boundingBox()).x)
  check('one it started in turn is a step further in', order.indexOf('Grandchild task') === order.indexOf('Child task') + 1 && (await leftOf('Grandchild task')) > (await leftOf('Child task')) && (await leftOf('Child task')) > (await leftOf('Readme tidy')))
  check('and goes by the name its session was given, not by what it was begun with', !shown.includes('Held by a session already'), shown.join(' | '))
  check('one a session of the app holds says so', (await rows.filter({ hasText: 'Held already' }).locator('.history-in-app').count()) === 1)

  check('one an archived session holds says so', (await rows.filter({ hasText: 'Dark mode' }).locator('.history-archived').count()) === 1)

  // Nothing found in the workbench's projects: one press looks in all of them.
  const find = side.getByRole('searchbox', { name: 'Search conversations' })
  const kept = await page.evaluate(() => localStorage.getItem('oyakata.historyScope'))
  await find.fill('slow query')
  const wider = side.getByRole('button', { name: 'Search all' })
  check('a search with nothing here offers to search all', await until(page, async () => (await rows.count()) === 0 && (await wider.count()) === 1), await side.innerText())
  await shot('history-0-none.png')
  await wider.click()
  check('and then finds it, the range kept as it was chosen', await until(page, async () => (await titles()).join('|') === 'Find the slow query in the report') &&
    (await page.evaluate(() => localStorage.getItem('oyakata.historyScope'))) === kept, await side.innerText())
  await find.fill('')
  await side.getByRole('radio', { name: 'Workbench' }).click()

  // In a repository, a name that can be a worktree’s is offered as one first: Enter does that still.
  await promisify(execFile)('git', ['init', '-q', app])
  await page.keyboard.press(command('Control+j'))
  const inRepo = page.getByRole('dialog', { name: 'Jump to a session' })
  await inRepo.getByRole('textbox', { name: 'Jump to a session' }).fill('join on orders')
  const create = inRepo.getByRole('option', { name: /Create worktree join-on-orders/ })
  check('with a worktree to create, that row stays chosen and the search of past conversations is under it', await until(page, async () =>
    (await inRepo.getByRole('option').count()) === 2 && (await create.getAttribute('aria-selected')) === 'true' &&
    (await inRepo.getByRole('option').last().innerText()) === 'Search past conversations'), await inRepo.innerText())
  await page.keyboard.press('Escape')
  rmSync(join(app, '.git'), { recursive: true, force: true })

  // Jump finds by titles and first and last words only: what was said inside is offered to History.
  const chosen = await page.evaluate(() => localStorage.getItem('oyakata.historyScope'))
  await side.getByRole('tab', { name: 'Files' }).click()
  await page.keyboard.press(command('Control+j'))
  const jump = page.getByRole('dialog', { name: 'Jump to a session' })
  await jump.getByRole('textbox', { name: 'Jump to a session' }).fill('join on orders')
  const offer = jump.getByRole('option', { name: 'Search past conversations' })
  check('Jump with no match offers to search past conversations', await until(page, async () => (await offer.count()) === 1), await jump.innerText())
  await shot('history-0-jump.png')
  await page.keyboard.press('Enter')
  const search = side.getByRole('searchbox', { name: 'Search conversations' })
  check('Enter looks for the words in all conversations in the History tab', await until(page, async () => (await search.count()) === 1 && (await search.inputValue()) === 'join on orders' &&
    (await side.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')) === 'true' && (await titles()).join('|') === 'Find the slow query in the report'), await side.innerText())
  check('the range chosen before stays the one kept', (await page.evaluate(() => localStorage.getItem('oyakata.historyScope'))) === chosen)
  await search.fill('')

  // All of them, and searching.
  await side.getByRole('radio', { name: 'All' }).click()
  check('All lists those of every folder', await until(page, async () => (await titles()).includes('Find the slow query in the report')))
  check('the first page is limited and offers to read older files', (await rows.count()) === 30 && await side.getByRole('button', { name: 'Show more' }).isVisible())
  const options = side.getByRole('button', { name: 'History options' })
  const historyOptions = side.getByRole('menu', { name: 'History options' })
  await options.click()
  await shot('history-3-options.png')
  await historyOptions.getByRole('menuitemradio', { name: 'Creation date' }).click()
  check('creation date uses the conversation timestamp', (await titles())[0] === 'Translate the help page')
  await options.click()
  await historyOptions.getByRole('menuitemradio', { name: 'Last updated' }).click()
  await options.click()
  for (const name of ['Claude', 'Grok Build', 'Antigravity', 'OpenCode', 'Kimi Code']) {
    await historyOptions.getByRole('menuitemcheckbox', { name, exact: true }).click()
  }
  check('the agent filter lists conversations older than the unfiltered page', await until(page, async () =>
    (await titles()).join('|') === 'Dark mode|Older Codex conversation'))
  await historyOptions.getByRole('menuitemcheckbox', { name: 'Codex', exact: true }).click()
  check('when all agents are deselected the list is empty', await until(page, async () => !(await rows.count()) &&
    await side.getByText('Select an agent in History options.').isVisible()))
  for (const name of ['Claude', 'Codex', 'Grok Build', 'Antigravity', 'OpenCode', 'Kimi Code']) {
    await historyOptions.getByRole('menuitemcheckbox', { name, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  check('restoring all agents also restores pagination', await until(page, async () => (await rows.count()) === 30))
  const ungroupedRows = await rows.count()
  // Grouped by folder: a heading for each folder, its conversations under it, shown or folded.
  await options.click()
  await historyOptions.getByRole('menuitemradio', { name: 'Folder' }).click()
  const folderHeads = side.locator('.history-group-head[title]') // a folder heading carries its path; the scheduled-tasks heading does not
  const appHead = folderHeads.filter({ hasText: 'app' }).first()
  check('grouped by folder, each folder has a heading', await until(page, async () => (await folderHeads.count()) >= 1 && (await appHead.getAttribute('aria-expanded')) === 'true'))
  const before = await rows.count()
  await appHead.click()
  check('a folder heading folds its conversations away', await until(page, async () => (await appHead.getAttribute('aria-expanded')) === 'false' && (await rows.count()) < before))
  await appHead.click()
  check('and shows them again', await until(page, async () => (await rows.count()) === before))
  await options.click()
  await historyOptions.getByRole('menuitemradio', { name: 'None' }).click()
  check('ungrouped, the headings are gone', await until(page, async () => (await folderHeads.count()) === 0 && (await rows.count()) === ungroupedRows))
  await search.fill('Archived example 35')
  check('search reads further than the first page', await until(page, async () => (await titles()).join('|') === 'Archived example 35'))
  await search.fill('slow query')
  check('a search finds by what was asked', (await titles()).join('|') === 'Find the slow query in the report', (await titles()).join('|'))
  await search.fill('feature/x')
  check('and by branch', (await titles()).join('|') === 'Dark mode', (await titles()).join('|'))
  await search.fill('join on orders')
  check('and by what was said inside it, with the words around the match', await until(page, async () => (await titles()).join('|') === 'Find the slow query in the report' && (await rows.first().locator('.history-snippet').innerText()).includes('the join on orders')), (await titles()).join('|'))
  await search.fill('nothing was ever said like this')
  check('a word that is nowhere finds nothing', await until(page, async () => (await rows.count()) === 0))
  check('and once the text is searched, it no longer says it is searching', await until(page, async () => (await page.locator('.history-search-note', { hasText: 'Searching' }).count()) === 0))
  await search.fill('')
  await shot('history-1-list.png')

  // The same from a session, with `oyakata search`: asked at the session's own address, as the command does.
  const where = join(userData, 'where-s_held.json')
  check('the session has the address of the command', await until(page, async () => existsSync(where)))
  const cliUrl = JSON.parse(readFileSync(where, 'utf8'))
  const searchFrom = (...args) => fetch(cliUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_held', args: ['search', ...args] }) }).then((r) => r.json())
  const said = await searchFrom('headings are in order')
  check('oyakata search finds a conversation of the project by what was said, and says how to read it', said.ok && said.message.startsWith('1 conversation in this session\'s project') && said.message.includes('"Readme tidy"') && said.message.includes('the headings are in order now') && said.message.includes(JSON.stringify(readmeFile)), said.message)
  const notHere = await searchFrom('join on orders')
  check('one of another folder is not found, and it says how to look there', notHere.ok && notHere.message.startsWith('No other conversation in this session\'s project') && notHere.message.includes('--all looks in every folder'), notHere.message)
  const everywhere = await searchFrom('join on orders', '--all')
  check('with --all it is', everywhere.ok && everywhere.message.includes('Find the slow query in the report'), everywhere.message)
  const itself = await searchFrom('Held by a session already', '--all')
  check('the conversation that asks is left out', itself.ok && itself.message.startsWith('No other conversation in any folder'), itself.message)
  const some = JSON.parse((await searchFrom('Archived example', '--all', '--limit', '3', '--json')).message)
  check('no more than asked for, and it says there are more', some.conversations.length === 3 && some.complete === false && some.notes.some((n) => n.includes('more than these 3')), JSON.stringify(some))
  // The panel's search still goes by its own list after a command has looked further.
  await search.fill('join on orders')
  check('the History tab searches as before', await until(page, async () => (await titles()).join('|') === 'Find the slow query in the report'))
  await search.fill('')
  await until(page, async () => (await rows.count()) >= 30)

  const readmeHead = readmeRow.locator('.history-head')
  const copyMenu = page.getByRole('menu', { name: 'Conversation actions' })
  const copy = async (label, expected) => {
    await readmeHead.click({ button: 'right' })
    await copyMenu.getByRole('menuitem', { name: label }).click()
    check(label, await until(page, async () => await electronApp.evaluate(() => globalThis.oyakataTestClipboard) === expected))
  }
  await copy('Copy resume command', `${echo} --resume ${ids.readme}`)
  await copy('Copy conversation ID', ids.readme)
  await copy('Copy transcript path', readmeFile)
  await readmeHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Copy resume command' }).waitFor()
  await shot('history-4-copy.png')
  await page.keyboard.press('Escape')
  check('keyboard opens and dismisses the copy menu, returning focus to the row', !(await copyMenu.isVisible()) &&
    await readmeHead.evaluate((el) => el === document.activeElement))
  await readmeHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Open transcript' }).click()
  const transcript = page.getByRole('dialog', { name: 'Conversation transcript' })
  check('the transcript opens in a read-only viewer', await until(page, async () =>
    (await transcript.locator('pre').innerText()).includes('the headings are in order now')) &&
    !(await transcript.getByRole('textbox').count()))
  const workbenchTabs = page.locator('.pane .tab')
  const beforeTranscriptShortcut = await workbenchTabs.allInnerTexts()
  await page.keyboard.press(command('Control+w'))
  check('the transcript keeps Ctrl+W from closing its workbench tab', await transcript.isVisible() &&
    beforeTranscriptShortcut.length > 0 && JSON.stringify(await workbenchTabs.allInnerTexts()) === JSON.stringify(beforeTranscriptShortcut))
  await page.keyboard.press('Escape')
  check('closing the viewer returns to the history row', !(await transcript.isVisible()) &&
    await readmeHead.evaluate((el) => el === document.activeElement))
  await readmeHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Reveal transcript' }).click()
  check('Reveal requests the transcript file in its folder', await until(page, async () => {
    const opened = await electronApp.evaluate(() => globalThis.oyakataTestOpened)
    return opened?.path === readmeFile && opened?.how === 'shown in its folder'
  }))
  const tailMarker = 'the end of an oversized record'
  appendFileSync(bigFile, JSON.stringify(agent(ids.big, app, 'x'.repeat(300 * 1024) + tailMarker, 'b2')) + '\n')
  const bigHead = rows.filter({ hasText: 'Parser rewrite' }).locator('.history-head')
  await bigHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Open transcript' }).click()
  await transcript.getByText('Showing the latest part of this transcript.').waitFor()
  const bigTail = await transcript.locator('pre').textContent()
  check('an oversized final record keeps its readable tail within the display limit',
    bigTail?.includes(tailMarker) && bigTail.length <= 256 * 1024)
  await page.keyboard.press('Escape')

  // A Claude Code conversation goes to the Trash from its menu, after asking, with the folder Claude Code keeps beside it; one a session of the app holds is not offered.
  const heldHead = rows.filter({ hasText: 'Held already' }).locator('.history-head')
  await heldHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Copy conversation ID' }).waitFor()
  check('a conversation a session of the app holds cannot be deleted', !(await copyMenu.getByRole('menuitem', { name: 'Move conversation to Trash…' }).count()))
  await page.keyboard.press('Escape')
  const bigRow = rows.filter({ hasText: 'Parser rewrite' })
  const bigBeside = bigFile.replace(/\.jsonl$/, '')
  mkdirSync(join(bigBeside, 'subagents'), { recursive: true })
  writeFileSync(join(bigBeside, 'subagents', 'agent-a1.jsonl'), '{}\n')
  await bigHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Move conversation to Trash…' }).click()
  const deleteDialog = page.getByRole('dialog', { name: 'Move this conversation to the Trash?' })
  check('removing asks first, and says it goes to the Trash', await until(page, async () => await deleteDialog.isVisible() &&
    (await deleteDialog.innerText()).includes('Parser rewrite') && (await deleteDialog.innerText()).includes('moved to the Trash') && !(await deleteDialog.innerText()).includes('cannot be undone')))
  await shot('history-5-delete.png')
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
  check('cancelling keeps the conversation and its file', !(await deleteDialog.isVisible()) && existsSync(bigFile) && (await bigRow.count()) === 1)
  await bigHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Move conversation to Trash…' }).click()
  // Not every computer has a Trash: a test runner running as a service is refused it. Asked of the
  // app's own process with a throwaway file, so a refusal here is told apart from a fault in the app.
  const probe = join(userData, 'trash-probe.txt')
  writeFileSync(probe, 'x')
  const refusal = await electronApp.evaluate(({ shell }, p) => shell.trashItem(p).then(() => '', (e) => String(e?.message ?? e)), probe)
  console.log(refusal ? `note: this computer refuses the Trash: ${refusal}` : 'note: this computer has a Trash')
  await deleteDialog.getByRole('button', { name: 'Move to Trash', exact: true }).click()
  if (refusal) {
    check('without a Trash, the conversation and what is beside it stay, and it says so', await until(page, async () =>
      (await deleteDialog.getByRole('alert').count()) === 1) && existsSync(bigFile) && existsSync(bigBeside) && (await bigRow.count()) === 1)
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
  } else {
    check('moving it to the Trash takes its file, the folder beside it and its row', await until(page, async () => !existsSync(bigFile) && !existsSync(bigBeside) && (await bigRow.count()) === 0 && !(await deleteDialog.isVisible())))
  }

  // Codex deletes its own conversations, for good: the menu and the question say so (cancelled here, so no Codex runs).
  const darkHead = rows.filter({ hasText: 'dark mode' }).first().locator('.history-head')
  await darkHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Delete conversation permanently…' }).click()
  const codexDialog = page.getByRole('dialog', { name: 'Delete this conversation permanently?' })
  check('a Codex conversation asks before Codex deletes it, and says it cannot be undone', await until(page, async () => await codexDialog.isVisible() &&
    (await codexDialog.innerText()).includes('cannot be undone')))
  await codexDialog.getByRole('button', { name: 'Cancel' }).click()
  check('cancelling keeps the Codex conversation and its file', !(await codexDialog.isVisible()) && existsSync(codexPath(ids.dark)))

  // A row opens to its details, and resumes it.
  await readmeRow.locator('.history-head').click()
  const details = readmeRow.locator('.history-details')
  check('a row opens to what was asked first, and the latest turns', await until(page, async () => (await details.innerText()).includes('Tidy the README') && (await details.innerText()).includes('the headings are in order now')), await details.innerText())
  check('the history details show the model and text message count', (await details.innerText()).includes('Model: fixture-model · 2 text messages'))
  await shot('history-2-details.png')
  await details.getByRole('button', { name: 'Resume' }).click()
  const resumed = () => saved().sessions.find((s) => s.vendorSessionId === ids.readme)
  check('Resume starts a session on that conversation, in its folder', await until(page, async () => resumed()?.cwd === app && resumed()?.vendor === 'claude'), JSON.stringify(saved().sessions.map((s) => [s.title, s.vendorSessionId])))
  check('titled as the conversation is', resumed()?.title === 'Readme tidy', resumed()?.title)
  check('the agent resumes as a chat', await until(page, async () => resumed()?.chatOnly === true &&
    launches().some((args) => Array.isArray(args) && args.includes('-p') && args[args.indexOf('--resume') + 1] === ids.readme), 20000) &&
    (await page.locator('.pane .chat').count()) === 1)
  check('and the row now says it is in the app', await until(page, async () => (await readmeRow.locator('.history-in-app').count()) === 1))

  appendFileSync(readmeFile, JSON.stringify({ type: 'custom-title', customTitle: 'Readme refreshed', sessionId: ids.readme }) + '\n')
  await side.getByRole('button', { name: 'Refresh', exact: true }).click()
  check('refresh picks up a changed file and retains unchanged conversations', await until(page, async () => {
    const refreshed = await titles()
    return refreshed.includes('Readme refreshed') && refreshed.includes('Dark mode') && !refreshed.includes('Readme tidy')
  }))

  // Grok Build's and Antigravity's resume by their conversations' IDs.
  for (const [title, id] of [
    ['Cache the avatars', ids.grok],
    ['Translate the help page', ids.agy],
  ]) {
    const row = rows.filter({ hasText: title })
    await row.locator('.history-head').click()
    const opened = row.locator('.history-details')
    check(`${title}: opens to what was said`, await until(page, async () => (await opened.innerText()).includes(title === 'Cache the avatars' ? 'they load once now' : 'Translated it.')), await opened.innerText())
    await opened.getByRole('button', { name: 'Resume' }).click()
    check(`${title}: resumes as a chat using its ID`, await until(page, async () => launches().includes(id) &&
      saved().sessions.some((s) => s.vendorSessionId === id && s.chatOnly === true), 20000))
  }

  // One held already is shown, not started twice.
  const heldRow = rows.filter({ hasText: 'Held already' })
  await heldRow.locator('.history-head').click()
  await heldRow.getByRole('button', { name: 'Show' }).click()
  check('one a session holds is shown there, never started twice', await until(page, async () => (await page.locator('.pane .tab.on').innerText()).includes('Held already')) && saved().sessions.filter((s) => s.vendorSessionId === ids.held).length === 1)

  // One whose folder is gone cannot be resumed.
  const goneRow = rows.filter({ hasText: 'In a folder taken away since' })
  await goneRow.locator('.history-head').click()
  check('one whose folder is gone says so, and is not resumed', await until(page, async () => (await goneRow.innerText()).includes('Its folder is not there')) && (await goneRow.getByRole('button', { name: 'Resume' }).isDisabled()))

  // The jump palette finds them too, by what was typed.
  await page.keyboard.press(command('Control+Shift+J'))
  const palette = page.locator('.jump-palette')
  await palette.locator('input').fill('slow query')
  check('the jump palette finds past conversations by what was asked', await until(page, async () => (await palette.locator('li[role="option"]').allInnerTexts()).some((t) => t.includes('Find the slow query in the report'))), (await palette.innerText()).slice(0, 300))
  await page.keyboard.press('Enter')
  const slow = () => saved().sessions.find((s) => s.vendorSessionId === ids.slow)
  check('and Enter resumes one, in its own folder', await until(page, async () => slow()?.cwd === other))
  await palette.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  await page.keyboard.press(command('Control+Shift+J'))
  await palette.locator('input').fill('Readme')
  check('one resumed is found as a session then, not twice', await until(page, async () => (await palette.locator('li[role="option"]').allInnerTexts()).filter((t) => t.includes('Readme tidy')).length === 1))
  await page.keyboard.press('Escape')

  // An unrelated project can fill the first page. The scoped empty state must leave room for
  // older conversations from the active project.
  await page.locator('.pane .tab').filter({ hasText: 'Held already' }).click()
  const newer = new Date(Date.now() + 60_000)
  for (const file of archivedFiles) utimesSync(file, newer, newer)
  await side.getByRole('tab', { name: 'Files' }).click()
  await side.getByRole('tab', { name: 'History' }).click()
  await side.getByRole('radio', { name: 'Project' }).click()
  await side.getByRole('button', { name: 'Refresh', exact: true }).click()
  const partial = side.getByText('No matching conversations in the history loaded so far.')
  check('a project outside the latest 32 shows that the loaded history is partial', await until(page, () => partial.isVisible()) && (await rows.count()) === 0)
  await side.getByRole('button', { name: 'Show more' }).click()
  check('showing more finds the older conversations in that project', await until(page, async () => (await titles()).includes('Readme refreshed')) && !(await partial.isVisible()))
  await side.getByRole('radio', { name: 'All' }).click()
  const olderHead = rows.filter({ has: page.getByText('Archived example 1', { exact: true }) }).locator('.history-head')
  await olderHead.press('Shift+F10')
  await copyMenu.getByRole('menuitem', { name: 'Resume in terminal' }).click()
  const olderId = 'eeeeeeee-eeee-4eee-8eee-000000000001'
  check('the history menu resumes in a terminal even with chat as the default', await until(page, async () =>
    saved().sessions.some((session) => session.vendorSessionId === olderId && session.cwd === other && !session.chatOnly) &&
    launches().some((args) => Array.isArray(args) && !args.includes('-p') && args[args.indexOf('--resume') + 1] === olderId)))

  // One OpenCode only listed: no record of it to read here, and resuming loads it from OpenCode.
  const search2 = side.getByRole('searchbox', { name: 'Search conversations' })
  await search2.fill('Opencode plan')
  const asked = rows.filter({ hasText: 'Opencode plan' })
  check('OpenCode is not started for History while no session of it was started here', await until(page, async () => (await rows.count()) === 0))
  writeFileSync(join(userData, 'agents-started.json'), JSON.stringify(['opencode']))
  await side.getByRole('button', { name: 'Refresh', exact: true }).click()
  check('a conversation OpenCode keeps is listed, asked of OpenCode itself', await until(page, async () => (await asked.count()) === 1))
  await asked.locator('.history-head').press('Shift+F10')
  check('its menu offers nothing that needs a record of it',
    (await copyMenu.getByRole('menuitem', { name: 'Copy conversation ID' }).count()) === 1 &&
    (await copyMenu.getByRole('menuitem', { name: 'Open transcript' }).count()) === 0 &&
    (await copyMenu.getByRole('menuitem', { name: 'Copy transcript path' }).count()) === 0)
  await page.keyboard.press('Escape')
  await asked.locator('.history-head').click()
  check('opened, it says OpenCode keeps it', await until(page, async () => (await asked.innerText()).includes('OpenCode keeps this conversation')))
  await asked.getByRole('button', { name: 'Resume', exact: true }).click()
  check('resuming it keeps its ID and loads it from OpenCode', await until(page, async () =>
    saved().sessions.some((session) => session.vendor === 'opencode' && session.vendorSessionId === 'ses_historyPlan1' && session.cwd === app)))
  await search2.fill('')

  // Left open in another program, with what Claude Code keeps of its live sessions: asked about first.
  const liveSessions = join(claudeHome, 'sessions')
  mkdirSync(liveSessions, { recursive: true })
  const openIn = (pid, sessionId, startedAt = Date.now()) => {
    const file = join(liveSessions, `${pid}.json`)
    writeFileSync(file, JSON.stringify({ pid, sessionId, startedAt }))
    return file
  }
  const elsewhere = page.locator('dialog.open-elsewhere')
  const sessionsOf = (id) => saved().sessions.filter((session) => session.vendorSessionId === id || session.forkOf === id)
  const argsWith = (id) => launches().filter((args) => Array.isArray(args) && args[args.indexOf('--resume') + 1] === id)
  const resumeFromHistory = async (title) => {
    await search2.fill(title)
    const row = rows.filter({ hasText: title })
    await row.first().waitFor()
    if (!(await row.first().getByRole('button', { name: 'Resume', exact: true }).count())) await row.first().locator('.history-head').click()
    await row.first().getByRole('button', { name: 'Resume', exact: true }).click()
  }
  const openId = '12121212-1212-4212-8212-000000000001'
  const bothId = '12121212-1212-4212-8212-000000000002'
  const leftId = '12121212-1212-4212-8212-000000000003'
  claudeFile(openId, app, [user(openId, app, 'Plan the harbor tour', 'o1'), agent(openId, app, 'Three stops.', 'o2')])
  claudeFile(bothId, app, [user(bothId, app, 'Count the lanterns', 'o3'), agent(bothId, app, 'Twelve.', 'o4')])
  claudeFile(leftId, app, [user(leftId, app, 'Sort the postcards', 'o5'), agent(leftId, app, 'Sorted.', 'o6')])
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click()
  let live = openIn(process.pid, openId)
  await resumeFromHistory('Plan the harbor tour')
  check('a conversation open in another program is asked about before going on with it', await until(page, () => elsewhere.isVisible()) && !sessionsOf(openId).length && !argsWith(openId).length)
  check('it says how to go on with the original', (await elsewhere.innerText()).includes('To go on with the original, close it there first.'))
  await shot('history-6-open-elsewhere.png')
  check('going on in a copy is what Enter does', await elsewhere.getByRole('button', { name: 'Continue in a copy' }).evaluate((button) => button === document.activeElement))
  await elsewhere.getByRole('button', { name: 'Cancel' }).click()
  check('cancelling starts nothing', !(await elsewhere.count()) && !sessionsOf(openId).length && !argsWith(openId).length)
  await resumeFromHistory('Plan the harbor tour')
  await elsewhere.waitFor()
  await page.keyboard.press('Enter')
  check('a copy is a session of its own, that forks the conversation', await until(page, () => argsWith(openId).length === 1 && argsWith(openId)[0].includes('--fork-session')) &&
    // Started, it goes by the ID of the copy.
    await until(page, () => saved().sessions.some((session) => session.title === 'Plan the harbor tour (fork)' && argsWith(openId)[0].includes(session.vendorSessionId))) && !saved().sessions.some((session) => session.vendorSessionId === openId), JSON.stringify([argsWith(openId), saved().sessions]))
  live = openIn(process.pid, bothId)
  await resumeFromHistory('Count the lanterns')
  await elsewhere.getByRole('button', { name: 'Continue anyway' }).click()
  check('going on anyway resumes the conversation itself', await until(page, () => argsWith(bothId).length === 1 && !argsWith(bothId)[0].includes('--fork-session') && saved().sessions.some((session) => session.vendorSessionId === bothId)), JSON.stringify(argsWith(bothId)))
  rmSync(live)
  // Left by a program that was killed: one whose number is now another's, and one whose number is nobody's.
  live = openIn(process.pid, leftId, Date.now() - 24 * 3_600_000)
  const nobody = openIn(99_999_999, leftId)
  await resumeFromHistory('Sort the postcards')
  check('a record left behind asks nothing', await until(page, () => argsWith(leftId).length === 1 && saved().sessions.some((session) => session.vendorSessionId === leftId)) && !(await elsewhere.count()), JSON.stringify(argsWith(leftId)))
  rmSync(live)
  rmSync(nobody)
  await search2.fill('')

  const outsideId = 'dca8ae18-6bf7-48d6-a9a8-38bf62fd076b'
  claudeFile(outsideId, app, [user(outsideId, app, 'Resume me from the shell', 'resume1')])
  const records = join(claudeHome, 'sessions')
  mkdirSync(records, { recursive: true })
  const liveRecord = join(records, process.pid + '.json')
  writeFileSync(liveRecord, JSON.stringify({ sessionId: outsideId, pid: process.pid }))
  const askDesktop = () => promisify(execFile)(electronPath, [appDir, '--resume-claude', outsideId], {
    windowsHide: true,
    env: testEnv,
  })
  await askDesktop()
  check('a shell launch refuses a conversation still open outside the app', await until(page, async () =>
    (await electronApp.evaluate(() => globalThis.oyakataTestResumeProblems ?? [])).some((message) => message.includes('other terminal'))) &&
    !saved().sessions.some((session) => session.vendorSessionId === outsideId))
  // From here on, one left by a killed program, whose number is another's now.
  writeFileSync(liveRecord, JSON.stringify({ sessionId: outsideId, pid: process.pid, startedAt: Date.now() - 24 * 3_600_000 }))
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  check('a new session draft has reached the running app', await until(page, () => page.evaluate(async () =>
    (await window.oyakata.loadState())?.sessions.some((session) => session.draft))))
  await askDesktop()
  const launchesOf = (id) => launches().filter((args) => Array.isArray(args) && args.includes('--resume') && args[args.indexOf('--resume') + 1] === id)
  check('a shell launch opens the same local conversation past a record left behind, using its existing ID', await until(page, async () =>
    saved().sessions.some((session) => session.vendorSessionId === outsideId) && launchesOf(outsideId).length === 1 &&
    (await page.locator('.pane .tab.on').innerText()).includes('Resume me from the shell')))
  check('opening a conversation from the shell leaves the other draft in its tab', await page.evaluate(async () =>
    (await window.oyakata.loadState())?.sessions.some((session) => session.draft)))
  const otherTab = page.locator('.pane .tab', { hasText: 'Held already' })
  await otherTab.click()
  await askDesktop()
  check('opening the same conversation again switches back to its only tab', await until(page, async () =>
    (await page.locator('.pane .tab.on').innerText()).includes('Resume me from the shell')) &&
    saved().sessions.filter((session) => session.vendorSessionId === outsideId).length === 1 && launchesOf(outsideId).length === 1)

  const coldId = 'f8625e5d-c7b0-4a88-b617-51e1a07ffcd2'
  claudeFile(coldId, app, [user(coldId, app, 'Resume as the app opens', 'resume2')])
  await runningApp.close()
  runningApp = null
  runningApp = await launch(['--resume-claude', coldId])
  const started = await runningApp.firstWindow()
  check('a shell launch also resumes the conversation when the app is closed', await until(started, async () =>
    (await started.locator('.pane .tab.on').innerText()).includes('Resume as the app opens') &&
    launchesOf(coldId).length === 1))

  // One had on another machine, whose session was removed: kept with the state, and listed
  // (without reaching that machine: see far-removed-sessions.e2e.mjs).
  await runningApp.close()
  runningApp = null
  const FAR = 'Tidy the boat list'
  const withFar = saved()
  withFar.farConversations = [{ id: `far:claude:${farId}`, vendor: 'claude', conversation: farId, cwd: 'ssh://dev-box/work/boats', title: FAR, createdAt: 1, updatedAt: Date.now() }]
  writeFileSync(join(userData, 'state.json'), JSON.stringify(withFar))
  runningApp = await launch()
  const page3 = await runningApp.firstWindow()
  await page3.waitForSelector('.pane')
  if (!(await page3.locator('.right-side').isVisible())) await page3.locator('.side-toggle').click()
  const side3 = page3.locator('.right-side')
  await side3.getByRole('tab', { name: 'History' }).click()
  await side3.getByRole('radio', { name: 'All' }).click()
  const farRow = side3.locator('.history-row').filter({ hasText: FAR })
  check('one on another machine is listed, with the machine', await until(page3, async () => (await farRow.count()) === 1 && (await farRow.locator('.history-meta').innerText()).startsWith('dev-box · boats')), await side3.innerText())
  await farRow.locator('.history-head').click()
  check('opened, it says where it is', await until(page3, async () => (await farRow.innerText()).includes('This conversation is on dev-box.')), await farRow.innerText())
  await side3.getByRole('searchbox').fill('boat list')
  check('a search finds it by its title', await until(page3, async () => (await side3.locator('.history-row').count()) === 1 && (await farRow.count()) === 1))

  // The diagnostic bundle says nothing of it, not even where the log does.
  await runningApp.evaluate((_, title) => console.error('Failed on', title, 'in ssh://dev-box/work/boats'), FAR)
  await page3.locator('.app-menu-button').click()
  await page3.getByRole('menuitem', { name: 'Help' }).click()
  await page3.locator('.app-menu-sub').getByRole('menuitem', { name: 'Save diagnostic bundle…' }).click()
  let bundle = ''
  await until(page3, async () => (bundle = JSON.stringify(await runningApp.evaluate(() => globalThis.oyakataTestDiagnostics ?? ''))).includes('Version:'), 30_000)
  check('its title and folder are not in the diagnostic bundle', bundle.includes('Failed on') && !bundle.includes(FAR) && !bundle.includes('boats'), bundle.split('Failed on')[1]?.slice(0, 200))

  await farRow.locator('.history-head').click({ button: 'right' })
  const farMenu = page3.getByRole('menu', { name: 'Conversation actions' })
  check('its menu has nothing that needs its record here', !/transcript|Trash|permanently/.test(await farMenu.innerText()), await farMenu.innerText())
  await farMenu.getByRole('menuitem', { name: 'Remove from history' }).click()
  check('removed from the history, it is gone from the list', await until(page3, async () => (await farRow.count()) === 0))
  check('and its title from the saved state', await until(page3, async () => !readFileSync(join(userData, 'state.json'), 'utf8').includes(FAR) && !('farConversations' in saved())))
  // The copy of the state before the last change goes on with the next one.
  await page3.getByRole('button', { name: 'New session', exact: true }).click()
  check('and from the copy kept beside it', await until(page3, async () => !existsSync(join(userData, 'state.json.bak')) || !readFileSync(join(userData, 'state.json.bak'), 'utf8').includes(FAR)))
} finally {
  await runningApp?.close().catch(() => {})
}
if (failed) {
  console.log(`${failed} failed`)
  process.exitCode = 1
} else console.log('all passed')

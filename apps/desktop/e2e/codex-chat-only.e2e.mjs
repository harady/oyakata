// End-to-end check of chat-only Codex sessions: Codex run through `codex app-server` (JSON-RPC
// over its standard input and output), with no terminal. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
// No real agent is started: the Codex command is set to a small stand-in (written below) that
// answers the app-server's requests the way Codex does and writes its conversation file (in a
// temporary CODEX_HOME). It answers a message with a reply written in pieces; asks to run a
// command for "run"; asks a question for "ask"; and holds its reply for "slow" until stopped.
//
//   pnpm build && pnpm e2e codex-chat-only

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const argsLog = join(userData, 'args.log')
const sentLog = join(userData, 'sent.log')
const THREAD = '0a0b0c0d-1111-7222-8333-944455566677'
const permissionMethod = 'item/permissions/requestApproval'
const requestedAccess = {
  network: { enabled: true },
  fileSystem: {
    read: [join(work, 'reference')],
    write: null,
    entries: [{ access: 'write', path: { type: 'path', path: join(work, 'output') } }],
  },
}

const fake = join(userData, 'fake-codex.mjs')
writeFileSync(
  fake,
  `import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n')
// Started in a terminal (Continue in terminal): it only says how it was started.
if (!args.includes('app-server')) {
  console.log('terminal codex ' + args.join(' '))
  setInterval(() => {}, 1000)
}
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '11', '30')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-11-30T09-00-00-${THREAD}.jsonl')
const record = (payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let turn = null
let held = null
const asked = new Map()
const reply = async (text) => {
  const item = 'msg_' + ++n
  for (const w of text.split(/(?<= )/)) {
    out({ method: 'item/agentMessage/delta', params: { threadId: '${THREAD}', turnId: turn, itemId: item, delta: w } })
    await new Promise((r) => setTimeout(r, 250))
  }
  record({ type: 'message', role: 'assistant', id: item, content: [{ type: 'output_text', text }] })
  out({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 35, windowDurationMins: 10080, resetsAt: 1796313623 }, secondary: null } } })
  const done = turn
  turn = null
  out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id: done, status: 'completed', error: null } } })
}
let rest = ''
if (args.includes('app-server')) process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in' } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') out({ id: m.id, result: { thread: { id: '${THREAD}', cwd: m.params.cwd }, model: 'stand-in' } })
    else if (m.method === 'turn/interrupt') {
      out({ id: m.id, result: {} })
      if (held) {
        clearTimeout(held)
        held = null
        out({ method: 'turn/completed', params: { threadId: '${THREAD}', turn: { id: turn, status: 'interrupted', error: null } } })
        turn = null
      }
    } else if (m.method === 'turn/start') {
      turn = 'turn-' + ++n
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId: '${THREAD}', turn: { id: turn, status: 'inProgress' } } })
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const images = m.params.input.filter((x) => x.type === 'localImage').length
      record({ type: 'message', role: 'user', id: 'u' + n, content: [{ type: 'input_text', text }] })
      if (text === 'run') {
        asked.set(100 + n, 'run')
        out({ method: 'item/commandExecution/requestApproval', id: 100 + n, params: { kind: 'command', threadId: '${THREAD}', turnId: turn, itemId: 'exec-1', startedAtMs: 1, command: 'echo hi > c.txt', cwd: m.params.cwd ?? '', reason: null } })
      } else if (text === 'ask') {
        asked.set('q' + n, 'ask')
        out({ method: 'item/tool/requestUserInput', id: 'q' + n, params: { threadId: '${THREAD}', turnId: turn, itemId: 'ask-1', isBlocking: true, questions: [{ id: 'color', header: 'Color', question: 'Which color?', isOther: true, isSecret: false, options: [{ label: 'Red', description: 'r' }, { label: 'Blue', description: 'b' }] }] } })
      } else if (text === 'allow access' || text === 'deny access' || text === 'stale access') {
        asked.set(text, text)
        out({ id: text, method: '${permissionMethod}', params: {
          threadId: '${THREAD}', turnId: text === 'stale access' ? 'old-turn' : turn, itemId: 'permissions-1',
          environmentId: null, startedAtMs: 1, cwd: ${JSON.stringify(work)},
          reason: 'Read the reference and save the result', permissions: ${JSON.stringify(requestedAccess)},
        } })
      } else if (text === 'slow') {
        out({ method: 'item/agentMessage/delta', params: { threadId: '${THREAD}', turnId: turn, itemId: 'msg_slow', delta: 'Thinking for a long while' } })
        held = setTimeout(() => {}, 600_000)
      } else await reply('Got it: ' + text + (images ? ' (with ' + images + ' image)' : '') + '. This reply came in pieces.')
    } else if (m.id !== undefined && asked.has(m.id)) {
      const was = asked.get(m.id)
      asked.delete(m.id)
      if (was === 'run') await reply('Ran it: ' + m.result?.decision + '.')
      if (was === 'ask') await reply('You chose ' + (m.result?.answers?.color?.answers ?? []).join(', ') + '.')
      if (was.endsWith(' access')) await reply('Received the decision.')
    }
  }
})
`,
)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex chat only', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node '${fake}'` } },
  }),
)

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
const settled = (page) => until(async () => (await page.locator('.chat-streaming').count()) === 0 && (await page.locator('.composer .stop').count()) === 0)

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  check('it starts codex app-server, with no shell', await until(() => existsSync(argsLog) && readFileSync(argsLog, 'utf8').includes('"app-server"')))
  check('and opens a conversation in the session’s folder', await until(() => sent().some((m) => m.method === 'thread/start' && m.params.cwd === work)), JSON.stringify(sent()).slice(0, 300))
  check('it shows as a chat, with no terminal', (await page.locator('.pane .xterm:visible').count()) === 0)
  check('the conversation’s ID is kept', await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].vendorSessionId === THREAD))

  const box = page.locator('.composer textarea')
  await box.fill('hello')
  await box.press('Enter')
  check('a message starts a turn', await until(() => sent().some((m) => m.method === 'turn/start' && m.params.threadId === THREAD)))
  check('the reply shows while it is being written', await until(async () => (await page.locator('.chat-streaming').innerText()).includes('Got it')))
  check('then from the conversation file, once', await until(async () => (await page.locator('.chat-list').innerText()).includes('This reply came in pieces.') && (await page.locator('.chat-streaming').count()) === 0))
  await page.waitForTimeout(500)
  const text = await page.locator('.chat-list').innerText()
  check('the reply is not shown twice', text.split('This reply came in pieces.').length === 2, text.slice(-300))
  const codexUsage = page.locator('footer.usage-bar .usage-vendor[data-vendor="codex"]')
  check('the usage bar shows its limits', await until(async () => /Week\s*35%/.test(await codexUsage.innerText())), await codexUsage.innerText().catch(() => 'none'))
  await settled(page)

  await box.fill('run')
  await box.press('Enter')
  const allow = page.locator('.composer .approval').filter({ hasText: 'wants to use' })
  check('a command to allow shows as an approval', await until(async () => (await allow.count()) === 1))
  check('with Codex’s own choice to stop asking', (await allow.getByRole('button', { name: /don.t ask again this session/ }).count()) === 1)
  check('and no terminal to show', (await allow.getByText('Show terminal').count()) === 0)
  await allow.getByRole('button', { name: 'Yes', exact: true }).click()
  check('allowing it goes back by its ID', await until(async () => (await page.locator('.chat-list').innerText()).includes('Ran it: accept.')))
  await settled(page)

  await box.fill('ask')
  await box.press('Enter')
  const card = page.locator('.question-card')
  check('a question shows as a card', await until(async () => (await card.count()) === 1))
  await card.getByRole('button', { name: /Blue/ }).click()
  check('its answer goes back by question', await until(async () => (await page.locator('.chat-list').innerText()).includes('You chose Blue.')))
  await settled(page)

  const permissionCard = page.getByRole('alertdialog', { name: 'Codex requests additional permissions' })
  const permissionReply = (id) => sent().find((m) => m.id === id && m.result)
  for (const [message, choice, permissions] of [
    ['allow access', 'Allow for this turn', requestedAccess],
    ['deny access', 'No', {}],
  ]) {
    await box.fill(message)
    await box.press('Enter')
    await permissionCard.waitFor()
    if (message === 'allow access') {
      const detail = await permissionCard.locator('.approval-detail').innerText()
      check('the permissions card shows the reason, network and exact read/write paths',
        ['Network access', 'Read access to ' + join(work, 'reference'), 'Write access to ' + join(work, 'output'),
          'Reason: Read the reference and save the result'].every((line) => detail.includes(line)), detail)
      const b64 = await app.evaluate(async ({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents
        wc.invalidate()
        await new Promise((r) => setTimeout(r, 400))
        return (await wc.capturePage()).toPNG().toString('base64')
      })
      writeFileSync(join(shotsDir, 'codex-additional-permissions.png'), Buffer.from(b64, 'base64'))
    }
    await permissionCard.getByRole('button', { name: choice, exact: true }).click()
    check(`${choice} sends only the selected grant for this turn`, await until(() =>
      JSON.stringify(permissionReply(message)?.result) === JSON.stringify({ permissions, scope: 'turn' })))
    await settled(page)
  }
  await box.fill('stale access')
  await box.press('Enter')
  check('a request for a previous turn is declined without a card', await until(() =>
    JSON.stringify(permissionReply('stale access')?.result) === JSON.stringify({ permissions: {}, scope: 'turn' })) &&
    (await permissionCard.count()) === 0)
  await settled(page)

  await box.fill('slow')
  await box.press('Enter')
  check('a long reply shows as it comes', await until(async () => (await page.locator('.chat-streaming').innerText()).includes('Thinking for a long while')))
  // A permission mode chosen in the middle of the turn: the turn goes on (the session is not
  // started again, which would end it with nothing to say so); the next turn takes it.
  const appServers = () => readFileSync(argsLog, 'utf8').trim().split('\n').filter((l) => l.includes('"app-server"')).length
  const serversBefore = appServers()
  await page.locator('.pane .permission-chip').click()
  await page.locator('.options-menu').getByRole('menuitemradio', { name: /Full access/ }).click()
  await page.waitForTimeout(1500)
  check('a permission chosen mid-turn does not start it again', appServers() === serversBefore, String(appServers()))
  check('nor stop the turn', !sent().some((m) => m.method === 'turn/interrupt') && (await page.locator('.composer .stop').count()) === 1)
  check('the chip shows it', (await page.locator('.pane .permission-chip').innerText()) === 'Full access', await page.locator('.pane .permission-chip').innerText())
  await page.locator('.composer .stop').click()
  check('Stop interrupts the turn', await until(() => sent().some((m) => m.method === 'turn/interrupt' && m.params.threadId === THREAD)))
  check('and what it had written goes', await until(async () => (await page.locator('.chat-streaming').count()) === 0))
  check('its status is done again', await until(async () => (await page.locator('.composer .stop').count()) === 0))
  await box.fill('after')
  await box.press('Enter')
  const afterTurn = () => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'after'))
  check(
    'the next turn takes the permission chosen',
    await until(() => afterTurn()?.params.approvalPolicy === 'never' && afterTurn()?.params.sandboxPolicy?.type === 'dangerFullAccess'),
    JSON.stringify(afterTurn()?.params),
  )
  await settled(page)
  await box.fill('later')
  await box.press('Enter')
  const laterTurn = () => sent().find((m) => m.method === 'turn/start' && m.params.input.some((x) => x.text === 'later'))
  check('and only that one carries it (Codex keeps it for the turns after)', await until(() => laterTurn() && !('approvalPolicy' in laterTurn().params)), JSON.stringify(laterTurn()?.params))
  await settled(page)
  await page.screenshot({ path: join(shotsDir, 'codex-chat-only.png') })

  // Continue in terminal: a copy of the conversation (codex fork), in a new tab; the chat stays.
  await page.locator('.pane .tab, .pane .pane-title').first().click({ button: 'right' })
  const menu = page.locator('.tab-menu')
  await menu.waitFor({ timeout: 5000 })
  check('its tab offers Continue in terminal, not Show as', (await menu.getByText('Continue in terminal').count()) === 1 && (await menu.getByText('Show as').count()) === 0, await menu.innerText())
  await menu.getByText('Continue in terminal').click()
  const launches = () => readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  check('Continue in terminal starts codex fork with this conversation', await until(() => launches().some((a) => a[0] === 'fork' && a[1] === THREAD)), JSON.stringify(launches()))
  check('in a new tab beside the chat', await until(async () => (await page.locator('.pane .tab').count()) === 2))
  check('the chat stays chat-only', JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === 's_codex')?.chatOnly === true)

  // Continue in chat, from that terminal tab: its codex stops, and it goes on through app-server.
  const servers = () => launches().filter((a) => a.includes('app-server')).length
  const before = servers()
  await page.locator('.pane .tab.on').click({ button: 'right' })
  await menu.waitFor({ timeout: 5000 })
  check('a terminal tab offers Continue in chat', (await menu.getByText('Continue in chat').count()) === 1, await menu.innerText())
  await menu.getByText('Continue in chat').click()
  check('Continue in chat starts it through app-server', await until(() => servers() === before + 1), JSON.stringify(launches()))
  const moved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id !== 's_codex')
  check('and it is chat-only now, shown as a chat', await until(() => moved()?.chatOnly === true && moved()?.view === 'chat'), JSON.stringify(moved()))
  check('with no terminal shown', await until(async () => (await page.locator('.pane .xterm:visible').count()) === 0))
} finally {
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

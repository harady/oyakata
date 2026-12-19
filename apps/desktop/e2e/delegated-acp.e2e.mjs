// End-to-end check that a turn another session's message starts in an ACP chat (Antigravity, Grok
// and the others run over the Agent Client Protocol) is the agent's, not the person's: its end is
// unread but stays out of "Your turn" and notifies no one, as it does for Claude Code and Codex. Also
// after the app starts again, before and after the chats are opened. Drives a build of the app with
// Playwright, hidden like layout.e2e.mjs.
//
//   pnpm build && pnpm e2e delegated-acp
//
// No real agent is started: a stand-in speaks ACP and answers each message at once; a stand-in for
// Claude Code writes down the address its `oyakata` command uses, so the check sends as that session.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder('delegated-acp-')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const urlFile = join(userData, 'sender-url.txt')
const sentLog = join(userData, 'sent.log')

const sender = join(userData, 'sender.mjs')
writeFileSync(
  sender,
  `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(urlFile)}, process.env.OYAKATA_CLI_URL)
process.stdout.write('sender ready\\r\\n')
setInterval(() => {}, 1000)
`,
)
const fake = join(userData, 'fake-acp.mjs')
writeFileSync(
  fake,
  `import { appendFileSync } from 'node:fs'
const vendor = process.argv[2]
const sessionId = '0a0b0c0d-2222-7222-8333-94445556667' + (vendor === 'grok' ? '8' : '7')
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync(${JSON.stringify(sentLog)}, vendor + ' ' + JSON.stringify(m) + '\\n')
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId } })
    else if (m.method === 'session/load') out({ id: m.id, result: null })
    else if (m.method === 'session/set_mode' || m.method === 'session/set_config_option') out({ id: m.id, result: {} })
    else if (m.method === 'session/prompt') {
      // A short answer, at once: the turn may end before the app hears the message went in.
      out({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Noted.' } } } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    }
  }
})
`,
)

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const CHATS = [
  { id: 's_agy', vendor: 'antigravity', title: 'Agy chat', label: 'Antigravity' },
  { id: 's_grok', vendor: 'grok', title: 'Grok chat', label: 'Grok' },
]
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_lead', vendor: 'claude', cwd: userData, title: 'Lead', createdAt: 3 },
      ...CHATS.map((c, i) => ({ id: c.id, vendor: c.vendor, cwd: userData, title: c.title, createdAt: 1 + i, view: 'chat', chatOnly: true })),
    ],
    workbenches: [
      { id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1], children: [pane('p_1', 's_lead'), pane('p_2', null)] } },
      { id: 'wb_chats', name: 'Chats', layout: { kind: 'split', id: 'sp2', direction: 'row', sizes: [1, 1], children: CHATS.map((c, i) => pane(`p_c${i}`, c.id)) } },
    ],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${sender}'`, antigravity: `node '${fake}' antigravity`, grok: `node '${fake}' grok` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const sent = () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8') : '')
const launch = () =>
  electron.launch({
    executablePath: electronPath,
    args: [appDir],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
  })
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions

/** One round: each chat gets a message from the Lead session, answers it, and is checked. */
async function round(app, page, word) {
  check(`${word}: the sending session runs`, await until(() => existsSync(urlFile), 40_000))
  const show = async (name) => page.locator('.workbench', { hasText: name }).first().click()
  await show('Chats')
  if (word === 'again') check('opening the chats reads both', await until(async () => (await page.locator('.sidebar .session.unread').count()) === 0))
  // The sender can start before either chat. Wait for the ACP handshake on this launch.
  for (const c of CHATS) {
    check(`${word}: ${c.label} is ready`, await until(() => sent().split('\n').some((line) => line.startsWith(c.vendor + ' ') && /session\/(new|load)/.test(line)), 40_000))
  }
  await show('Main')
  const url = readFileSync(urlFile, 'utf8')
  const send = (to, text) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', cwd: userData, args: ['session', 'send', '--to', to, text] }) }).then((r) => r.json())
  const notes = (c) => app.evaluate((title) => (globalThis.oyakataTestNotifications ?? []).filter((n) => n.title.startsWith(title)).length, c.title)
  for (const c of CHATS) {
    const before = (sent().match(new RegExp(`^${c.vendor} .*session/prompt`, 'gm')) ?? []).length
    const r = await send(c.title, `${word} for ${c.vendor}`)
    check(`${word}: the message reaches ${c.label}`, r.ok && (await until(() => (sent().match(new RegExp(`^${c.vendor} .*session/prompt`, 'gm')) ?? []).length > before)), JSON.stringify(r))
    check(`${word}: ${c.label} is unread once its turn ends`, await until(async () => (await page.locator('.sidebar .session.unread', { hasText: c.title }).count()) === 1))
  }
  await page.waitForTimeout(2000)
  for (const c of CHATS) {
    check(`${word}: the end of ${c.label}'s turn notifies no one`, (await notes(c)) === 0, String(await notes(c)))
    const s = saved().find((x) => x.id === c.id)
    check(`${word}: ${c.label}'s unread mark is the agent's`, await until(() => saved().find((x) => x.id === c.id)?.unreadForAgent === true, 5000), JSON.stringify(s))
  }
  check(`${word}: nothing is in "Your turn"`, (await page.locator('.sidebar .side-turn').count()) === 0)
}

let app = await launch()
try {
  let page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40_000 })
  await round(app, page, 'first')
  await app.close()
  rmSync(urlFile, { force: true })
  rmSync(sentLog, { force: true })
  // On restart, check the stored marks before opening the chats.
  app = await launch()
  page = await app.firstWindow()
  await page.waitForSelector('.sidebar', { timeout: 40_000 })
  check('both restored chats are still unread', await until(async () => (await page.locator('.sidebar .session.unread').count()) === CHATS.length))
  check('neither restored chat calls for the person', (await page.locator('.sidebar .side-turn').count()) === 0)
  await round(app, page, 'again')
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

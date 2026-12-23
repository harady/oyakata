// Takes the README's picture of a workbench (docs/images/workbench.png) from a build of the app,
// with made-up sample data: one workbench per job, the sessions of a job side by side across
// projects and vendors, one working, one asking for approval and one done.
//
// No real agent is started: Claude Code, Codex and Grok Build are small stand-ins (written below)
// that speak their protocols and keep their records in temporary folders. The app runs hidden, in
// a temporary data folder, like the screen tests.
//
//   pnpm build && node e2e/readme-shots.mjs [folder for the pictures] [en|ja] [file name] [light|dark]
//
// The theme is light unless the fourth argument says dark (the home page shows the app in the dark theme).
//
// `pnpm shots` takes this one and the guides' pictures (doc-shots.mjs).

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const out = resolve(process.argv[2] ?? join(repo, 'docs', 'images'))
mkdirSync(out, { recursive: true })
const lang = process.argv[3] ?? 'en'
const fileName = process.argv[4] ?? 'workbench.png'
const theme = process.argv[5] === 'dark' ? 'dark' : 'light'
// What is typed, answered and named in the picture, in its language.
const words = {
  en: {
    apiAsk: 'Add paging to the orders list API.',
    apiDone: 'The orders list now reads with `cursor` and `limit`.\n\n- 50 by default, 200 at most\n- It returns the `cursor` of the next page\n- All 12 tests pass',
    passed: 'All 12 tests pass',
    apiMore: 'Return the total count as well.',
    apiWorking: 'Adding the total to the response. ',
    runTests: 'Run the order tests',
    webAsk: 'Add a "Show more" button to the orders page, using the new paging.',
    webDone: '"Show more" loads the next 50 orders. On the last page the button is hidden. I will run the page tests now.',
    webReason: 'Run the tests of the orders page',
    docsAsk: 'Document the paging of the orders API.',
    docsDone: 'I added a "Paging" section to api/orders.md, with an example of reading the next page.',
    sessions: ['API: paging', 'Web: show more', 'Docs: paging', 'Checkout: new endpoint', 'Checkout: new form', 'Release notes 2.3', 'Release 2.3: checks', 'Login timeout'],
    workbenches: ['Order paging', 'Checkout redesign', 'Release 2.3', 'Fix: login timeout'],
  },
  ja: {
    apiAsk: '注文の一覧 API にページ送りを足してください。',
    apiDone: '注文の一覧を `cursor` と `limit` で読めるようにしました。\n\n- 既定は 50 件、最大 200 件\n- 次のページの `cursor` を返します\n- 試験 12 本が通りました',
    passed: '試験 12 本が通りました',
    apiMore: '合計の件数も返してください。',
    apiWorking: '返す中身に合計の件数を足します。',
    runTests: '注文の試験を回す',
    webAsk: '注文の画面に「もっと見る」を付けて、新しいページ送りを使ってください。',
    webDone: '「もっと見る」で次の 50 件を読みます。最後のページではボタンを出しません。続けて画面の試験を回します。',
    webReason: '注文の画面の試験を回す',
    docsAsk: '注文 API のページ送りを説明に書いてください。',
    docsDone: 'api/orders.md に「ページ送り」の節を足しました。次のページを読む例も入れています。',
    sessions: ['API：ページ送り', '画面：もっと見る', '説明：ページ送り', '会計：新しい API', '会計：新しい入力欄', '2.3 の変更点', '2.3 の確認', 'ログインの時間切れ'],
    workbenches: ['注文のページ送り', '会計の作り直し', '2.3 を出す', '直し：ログイン'],
  },
}[lang]
if (!words) throw new Error(`No words for the language: ${lang}`)
const userData = tempFolder()
const claudeConfig = join(userData, 'claude-config')
const codexHome = join(userData, 'codex-home')
// Every agent's own folder is a temporary one: nothing of the computer's real sign-ins or usage
// can reach the picture.
const grokHome = join(userData, 'grok-home')
const antigravityHome = join(userData, 'antigravity-home')
const projects = join(userData, 'projects')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim()

// Three projects, each a repository; the API's job runs in a worktree of its own.
const folder = (name) => {
  const dir = join(projects, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', 'README.md')
  git(dir, 'commit', '-q', '-m', 'Start')
  return dir
}
const api = folder('shop-api')
const web = folder('shop-web')
const docs = folder('docs')
const apiWorktree = join(projects, 'shop-api-order-paging')
git(api, 'worktree', 'add', '-q', '-b', 'order-paging', apiWorktree)

const command = (file) => (process.platform === 'win32' ? `node "${file}"` : `node '${file}'`)

// The paging change, about as large as it would be: the list read a page at a time, and its tests.
const listPatch = [
  { oldStart: 1, oldLines: 4, newStart: 1, newLines: 9, lines: [
    " import { db } from '../db'",
    '-import type { Order } from "./types"',
    "+import type { Order } from './types'",
    '+',
    '+export const PAGE_SIZE = 50',
    '+export const PAGE_MAX = 200',
    '+',
    '+export interface OrderPage { orders: Order[]; next: string | null }',
    ' ',
    '-// Every order, newest first.',
    "+// The orders a page at a time, newest first; `next` is the cursor of the page after.",
  ] },
  { oldStart: 10, oldLines: 9, newStart: 15, newLines: 27, lines: [
    '-export async function listOrders(): Promise<Order[]> {',
    '-  const orders = await db.orders.all()',
    '-  orders.sort((a, b) => b.createdAt - a.createdAt)',
    '-  return orders',
    '+export async function listOrders({ cursor, limit = PAGE_SIZE }: { cursor?: string; limit?: number } = {}): Promise<OrderPage> {',
    '+  const size = Math.min(Math.max(1, Math.floor(limit)), PAGE_MAX)',
    '+  const after = cursor ? decodeCursor(cursor) : null',
    '+  const orders = await db.orders.page({',
    "+    orderBy: [['createdAt', 'desc'], ['id', 'desc']],",
    '+    after,',
    '+    take: size + 1,',
    '+  })',
    '+  const more = orders.length > size',
    '+  const page = more ? orders.slice(0, size) : orders',
    '+  return { orders: page, next: more ? encodeCursor(page[page.length - 1]!) : null }',
    ' }',
    ' ',
    '-export function countOrders() {',
    '-  return db.orders.count()',
    '+function encodeCursor(order: Order): string {',
    "+  return Buffer.from(JSON.stringify([order.createdAt, order.id])).toString('base64url')",
    '+}',
    '+',
    '+function decodeCursor(cursor: string): [number, string] | null {',
    '+  try {',
    "+    const [createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString())",
    "+    return typeof createdAt === 'number' && typeof id === 'string' ? [createdAt, id] : null",
    '+  } catch {',
    '+    return null',
    '+  }',
    ' }',
  ] },
]
const listTest = `import { describe, expect, it } from 'vitest'
import { listOrders, PAGE_MAX } from './list'
import { seedOrders } from '../test/seed'

describe('listOrders', () => {
  it('reads a page at a time, newest first', async () => {
    await seedOrders(120)
    const first = await listOrders({ limit: 50 })
    expect(first.orders).toHaveLength(50)
    const second = await listOrders({ cursor: first.next!, limit: 50 })
    expect(second.orders[0]!.createdAt).toBeLessThan(first.orders[49]!.createdAt)
  })

  it('keeps the page within its limit', async () => {
    expect((await listOrders({ limit: 1000 })).orders.length).toBeLessThanOrEqual(PAGE_MAX)
  })
})
`

// Claude Code in its stream mode: the first message is answered after reading, editing and
// testing; the next is left working.
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(fakeClaude, `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0) }
if (args.length === 1 && args[0] === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'sample')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
const uuidOf = (name) => { const h = createHash('md5').update(String(name)).digest('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32) }
let last = null
const record = (o) => {
  const line = { sessionId: id, timestamp: new Date().toISOString(), cwd: process.cwd(), ...o, uuid: uuidOf(id + o.uuid), parentUuid: last }
  last = line.uuid
  appendFileSync(file, JSON.stringify(line) + '\\n')
}
const hooks = (() => { try { return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} } catch { return {} } })()
const hook = (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file }) }).catch(() => {}) : Promise.resolve()
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'claude-opus-5-6', permissionMode: 'default', slash_commands: [] })
const listPatch = ${JSON.stringify(listPatch)}
const listTest = ${JSON.stringify(listTest)}
const words = ${JSON.stringify(words)}
let n = 0
const tool = (name, input, result, extra = {}) => {
  const t = 't' + ++n
  record({ type: 'assistant', uuid: 'a' + n, message: { id: 'm' + n, role: 'assistant', content: [{ type: 'tool_use', id: t, name, input }] } })
  record({ type: 'user', uuid: 'r' + n, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: t, content: result }] }, toolUseResult: extra })
}
const say = (text) => {
  const m = 'm' + ++n
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: m } } })
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
  record({ type: 'assistant', uuid: 'a' + n, message: { id: m, role: 'assistant', content: [{ type: 'text', text }] } })
  out({ type: 'assistant', parent_tool_use_id: null, message: { id: m, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, cache_read_input_tokens: 41000, output_tokens: 90 } } })
}
let turns = 0
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user') continue
    const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    record({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } })
    await hook('UserPromptSubmit')
    if (++turns === 1) {
      tool('Read', { file_path: 'src/orders/list.ts' }, 'export function listOrders() { … }')
      tool('Edit', { file_path: 'src/orders/list.ts', old_string: 'return db.orders.all()', new_string: 'return db.orders.page({ cursor, limit })' }, 'updated',
        { structuredPatch: listPatch })
      tool('Write', { file_path: 'src/orders/list.test.ts', content: listTest }, 'written')
      tool('Bash', { command: 'pnpm test orders', description: words.runTests }, '12 passed')
      say(words.apiDone)
      const now = Math.floor(Date.now() / 1000)
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: now + 4 * 86400, unifiedWindows: { five_hour: { utilization: 0.18, resetsAt: now + 3 * 3600 }, seven_day: { utilization: 0.42, resetsAt: now + 4 * 86400 } } } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', modelUsage: { 'claude-opus-5-6': { contextWindow: 200000 } } })
      await hook('Stop')
    } else {
      tool('Read', { file_path: 'src/orders/count.ts' }, 'export function countOrders() { … }')
      const m2 = 'm' + ++n
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: m2 } } })
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: words.apiWorking } } })
      setInterval(() => {}, 60_000)
    }
  }
})
`)

// Codex through its app-server: it changes the page, then asks to run the tests.
const THREAD = '0a0b0c0d-5555-7222-8333-944455566677'
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(fakeCodex, `import { appendFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (!args.includes('app-server')) setInterval(() => {}, 1000)
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '08')
mkdirSync(dir, { recursive: true })
let threadId = '${THREAD}'
const file = () => join(dir, 'rollout-2026-12-08T09-00-00-' + threadId + '.jsonl')
const record = (payload, type = 'response_item') => appendFileSync(file(), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let rest = ''
let turn = null
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') send({ id: m.id, result: { userAgent: 'sample/0.173.0' } })
    else if (m.method === 'account/read') send({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'account/rateLimits/read') send({ id: m.id, result: { rateLimits: { limitId: 'codex', primary: { usedPercent: 27, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 5 * 86400 }, secondary: null } } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      record({ id: threadId, cwd: m.params.cwd, originator: 'codex_cli_rs', cli_version: '0.173.0' }, 'session_meta')
      send({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'gpt-6.2-sol', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' } })
    } else if (m.method === 'turn/start') {
      turn = randomUUID()
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      send({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      send({ method: 'turn/started', params: { threadId, turn: { id: turn, rootTurnId: turn, status: 'inProgress' } } })
      record({ type: 'turn_context', turn_id: turn, model: 'gpt-6.2-sol' }, 'turn_context')
      record({ type: 'task_started', turn_id: turn }, 'event_msg')
      record({ type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text }] })
      record({ type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['rg', '-n', 'loadOrders', 'src'] }) })
      record({ type: 'function_call_output', call_id: 'c1', output: 'src/pages/orders.tsx:14' })
      record({ type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\\n*** Update File: src/pages/orders.tsx\\n@@\\n-      <OrderList orders={orders} />\\n+      <OrderList orders={orders} />\\n+      {next && <button onClick={showMore}>Show more</button>}\\n*** End Patch' })
      record({ type: 'custom_tool_call_output', call_id: 'c2', output: 'Success.' })
      const said = ${JSON.stringify(words.webDone)}
      record({ type: 'message', role: 'assistant', id: 'a-' + turn, content: [{ type: 'output_text', text: said }] })
      send({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: 'a-' + turn, delta: said } })
      send({ method: 'item/commandExecution/requestApproval', id: 900, params: { kind: 'command', threadId, turnId: turn, itemId: 'exec-1', startedAtMs: Date.now(), command: 'pnpm test pages/orders', cwd: m.params.cwd ?? '', reason: ${JSON.stringify(words.webReason)} } })
    }
  }
})
`)

// Grok Build over ACP: it answers in full.
const GROK = '0a0b0c0d-6666-7222-8333-944455566677'
const fakeGrok = join(userData, 'fake-grok.mjs')
writeFileSync(fakeGrok, `const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId: '${GROK}', update: u } })
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: '${GROK}' } })
    else if (m.method === 'session/load' || m.method === 'session/set_mode' || m.method === 'session/set_config_option' || m.method === 'session/set_model') out({ id: m.id, result: null })
    else if (m.method === 'session/prompt') {
      update({ sessionUpdate: 'tool_call', toolCallId: 'r1', status: 'completed', kind: 'read', title: 'Read api/orders.md' })
      update({ sessionUpdate: 'tool_call', toolCallId: 'e1', status: 'completed', kind: 'edit', title: 'Edit api/orders.md' })
      for (const w of ${JSON.stringify(words.docsDone)}.match(/[^ ]{1,12} ?| /g)) {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w } })
        await new Promise((r) => setTimeout(r, 20))
      }
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined && m.method) out({ id: m.id, result: null })
  }
})
`)

// The sessions: the job shown, and those of the other jobs in the same projects.
const at = Date.now() - 3 * 3600_000
const session = (id, vendor, cwd, title, minutes, extra = {}) => ({ id, vendor, cwd, title, createdAt: at + minutes * 60_000, view: 'chat', chatOnly: true, ...extra })
const sessions = [
  session('s_api', 'claude', apiWorktree, words.sessions[0], 0, { worktree: { root: api, path: apiWorktree, branch: 'order-paging', existing: true } }),
  session('s_web', 'codex', web, words.sessions[1], 2),
  session('s_docs', 'grok', docs, words.sessions[2], 4),
  session('s_checkout_api', 'claude', api, words.sessions[3], -60),
  session('s_checkout_web', 'codex', web, words.sessions[4], -58),
  session('s_release', 'claude', docs, words.sessions[5], -40),
  session('s_release_check', 'codex', api, words.sessions[6], -38),
  session('s_login', 'claude', api, words.sessions[7], -20),
]
const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const workbench = (id, name, layout) => ({ id, name, layout })
const state = {
  version: 2,
  chosenPermissions: true,
  sessions,
  workbenches: [
    workbench('wb_paging', words.workbenches[0], {
      kind: 'split', id: 'sp_main', direction: 'row', sizes: [1, 1],
      children: [pane('p_api', 's_api'), { kind: 'split', id: 'sp_right', direction: 'column', sizes: [1.3, 1], children: [pane('p_web', 's_web'), pane('p_docs', 's_docs')] }],
    }),
    workbench('wb_checkout', words.workbenches[1], { kind: 'split', id: 'sp_c', direction: 'row', sizes: [1, 1], children: [pane('p_c1', 's_checkout_api'), pane('p_c2', 's_checkout_web')] }),
    workbench('wb_release', words.workbenches[2], { kind: 'split', id: 'sp_r', direction: 'row', sizes: [1, 1], children: [pane('p_r1', 's_release'), pane('p_r2', 's_release_check')] }),
    workbench('wb_login', words.workbenches[3], pane('p_l1', 's_login')),
  ],
  activeWorkbenchId: 'wb_paging',
  settings: { ...(theme === 'dark' ? { theme: 'dark' } : {}), commands: { claude: command(fakeClaude), codex: command(fakeCodex), grok: command(fakeGrok) } },
}
writeFileSync(join(userData, 'state.json'), JSON.stringify(state))
// The lists the two agents keep of their models, so that a chat names its model as it does for a person.
const catalogs = join(claudeConfig, 'cache', 'model-catalog')
mkdirSync(catalogs, { recursive: true })
mkdirSync(codexHome, { recursive: true })
writeFileSync(join(catalogs, 'sample-cc.json'), JSON.stringify({ catalog: { config: { models: [{ id: 'claude-opus-5-6', name: 'Opus 5.6', section: 'main' }], provider_alias_targets: { opus: { default: 'claude-opus-5-6' } } } } }))
writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list', priority: 1 }] }))

const until = async (fn, ms = 20_000) => {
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

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: lang, OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: codexHome, GROK_HOME: grokHome, OYAKATA_ANTIGRAVITY_HOME: antigravityHome },
})
let failed = false
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1416, 908))
  // A sidebar wide enough for the names, and no mark of a build from source (the installed app has none).
  await page.evaluate(() => localStorage.setItem('oyakata.sidebarWidth', '290'))
  await page.reload()
  if (theme === 'dark' && !(await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark'))) throw new Error('The app did not paint in the dark theme')
  await page.addStyleTag({ content: '.dev-mark { display: none !important; }' })
  const box = (n) => page.locator('.composer textarea').nth(n)
  if (!(await until(async () => (await page.locator('.composer textarea').count()) === 3))) throw new Error('The three chats did not open')
  const send = async (n, text) => {
    await box(n).fill(text)
    await box(n).press('Enter')
  }
  await send(2, words.docsAsk)
  await send(1, words.webAsk)
  await send(0, words.apiAsk)
  if (!(await until(async () => (await page.getByText(words.passed).count()) > 0))) throw new Error('The first answer did not show')
  await send(0, words.apiMore)
  if (!(await until(async () => (await page.locator('.composer .approval').count()) === 1))) throw new Error('The approval did not show')
  await new Promise((r) => setTimeout(r, 1500))
  // Nothing focused, so no pane shows a caret or a focus ring that would not be there at rest.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  await captureWindow(app, join(out, fileName))
  console.log(`Wrote ${join(out, fileName)}`)
} catch (err) {
  failed = true
  console.error(err)
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)

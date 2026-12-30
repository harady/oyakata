// `oyakata session send --clear` to a Codex chat: it begins a new conversation, as its own New
// conversation does, and the message goes into that one only when the chat may do no more there than
// before. Codex is a stand-in app server: a new conversation opens with what `next.<session>` says.
//
//   pnpm build && node e2e/session-clear-codex.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('session-clear-codex-')
const work = join(userData, 'work')
for (const dir of ['work', 'codex-home']) mkdirSync(join(userData, dir))
const read = (name) => (existsSync(join(userData, name)) ? readFileSync(join(userData, name), 'utf8') : '')
const sent = (id) => read(`sent.${id}`).split('\n').filter(Boolean).map((l) => JSON.parse(l))

const script = join(userData, 'codex-stand-in.mjs')
writeFileSync(script, `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args.join(' ') === 'login status') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args.join(' ') === 'debug models') { console.log(JSON.stringify({ models: [] })); process.exit(0) }
if (!args.includes('app-server')) { console.log('stand-in 1.2.3'); process.exit(0) }
const who = process.env.OYAKATA_SESSION_ID
const data = ${JSON.stringify(userData)}
if (who) writeFileSync(join(data, 'url.' + who), process.env.OYAKATA_CLI_URL ?? '')
const dir = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '24')
mkdirSync(dir, { recursive: true })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let threadId = null
let turn = 0
const record = (type, payload) => appendFileSync(join(dir, 'rollout-2026-12-24T09-00-00-' + threadId + '.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    const m = JSON.parse(rest.slice(0, i))
    if (who) appendFileSync(join(data, 'sent.' + who), JSON.stringify(m) + '\\n')
    const answer = (result) => out({ id: m.id, result })
    if (m.method === 'initialize') answer({ userAgent: 'stand-in/0.173.0 (fixtures)' })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      const next = join(data, 'next.' + who)
      const sandbox = m.method === 'thread/start' && existsSync(next) ? readFileSync(next, 'utf8') : 'workspaceWrite'
      threadId = m.params.threadId ?? randomUUID()
      record('session_meta', { id: threadId, cwd: m.params.cwd })
      answer({ thread: { id: threadId, cwd: m.params.cwd }, model: 'plain-model', reasoningEffort: 'medium', sandbox: { type: sandbox }, approvalPolicy: sandbox === 'dangerFullAccess' ? 'never' : 'on-request', approvalsReviewer: 'user' })
    } else if (m.method === 'thread/read') answer({ thread: { id: m.params.threadId, cwd: process.cwd(), status: { type: 'idle' } } })
    else if (m.method === 'turn/start') {
      const text = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const id = 'turn-' + ++turn
      answer({ turn: { id, status: 'inProgress' } })
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } })
      record('event_msg', { type: 'task_started', turn_id: id })
      record('response_item', { type: 'message', role: 'user', id: 'u-' + id, content: [{ type: 'input_text', text }] })
      setTimeout(() => {
        out({ method: 'item/completed', params: { threadId, turnId: id, item: { type: 'agentMessage', id: 'm-' + id, text: 'Got it', phase: 'final_answer' } } })
        record('response_item', { type: 'message', role: 'assistant', id: 'm-' + id, content: [{ type: 'output_text', text: 'Got it' }] })
        record('event_msg', { type: 'task_complete', turn_id: id })
        out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed', error: null } } })
      }, 50)
    } else if (m.method === 'thread/backgroundTerminals/list' || m.method === 'thread/loaded/list') answer({ data: [] })
    else if (m.method === 'thread/goal/get') answer({ goal: null })
    else if (m.method === 'config/read') answer({ config: {}, layers: [] })
    else if (m.method === 'configRequirements/read') answer({ requirements: null })
    else if (m.id !== undefined && m.method) answer({})
  }
})
`)

const uuid = (n) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`
const rollouts = join(userData, 'codex-home', 'sessions', '2026', '12', '24')
mkdirSync(rollouts, { recursive: true })
const session = (id, title, n) => {
  writeFileSync(join(rollouts, `rollout-2026-12-24T09-00-00-${uuid(n)}.jsonl`), [
    { type: 'session_meta', payload: { id: uuid(n), cwd: work } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Old work of ${title}` }] } },
  ].map((l) => JSON.stringify({ timestamp: '2026-12-24T09:00:00Z', ...l }) + '\n').join(''))
  return { id, vendor: 'codex', cwd: work, title, createdAt: 1, view: 'chat', chatOnly: true, personAt: 0, launch: { permission: 'workspace-write' }, chosenPermission: 'workspace-write', vendorSessionId: uuid(n) }
}
const sessions = [session('s_lead', 'Lead', 1), session('s_same', 'Same', 2), session('s_wider', 'Wider', 3)]
writeFileSync(join(userData, 'next.s_wider'), 'dangerFullAccess')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: [1, 1, 1], children: sessions.map((s) => ({ kind: 'pane', id: `p_${s.id}`, sessionId: s.id })) } }],
  sessions,
  settings: { trustedFolders: [work], commands: { codex: process.platform === 'win32' ? `node "${script}"` : `node '${script}'` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const send = (to, message) =>
  fetch(read('url.s_lead').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', cwd: work, args: ['session', 'send', '--to', to, '--clear', '--message', message] }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const saved = (id) => JSON.parse(read('state.json')).sessions.find((s) => s.id === id)
const turns = (id) => sent(id).filter((m) => m.method === 'turn/start').map((m) => m.params.input.map((x) => x.text ?? '').join(''))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CODEX_HOME: join(userData, 'codex-home'),
} })
try {
  let page = null
  await until(() => (page = app.windows().find((w) => !w.url().endsWith('previous.html')) ?? null))
  const chat = (title) => page.locator('.pane', { hasText: title }).first().locator('.chat')
  check('the stand-ins open their conversations', await until(() => sessions.every((s) => sent(s.id).some((m) => m.method === 'thread/resume')) && read('url.s_lead'), 60_000))
  await sleep(2500)

  const done = await send('Same', 'the next work')
  check('a Codex chat at rest is begun anew and sent to', done.ok && await until(() => turns('s_same').some((t) => t.includes('the next work'))), `${JSON.stringify(done)} ${read('sent.s_same').slice(-1500)}`)
  check('into a new conversation', sent('s_same').some((m) => m.method === 'thread/start') && await until(() => saved('s_same').vendorSessionId && saved('s_same').vendorSessionId !== uuid(2)), JSON.stringify(saved('s_same')))
  check('who it was cleared for, and the one it left, are saved', await until(() => saved('s_same').clearedBy?.title === 'Lead' && saved('s_same').clearedBy.previous === uuid(2)), JSON.stringify(saved('s_same')))
  check('the chat says who it was cleared for', await until(async () => (await chat('Same').getByText('Conversation cleared to start on a message from “Lead”').count()) === 1), await chat('Same').innerText())

  const wider = await send('Wider', 'work not to run there')
  check('one that would then do more: its sender is told', await until(() => turns('s_lead').some((t) => t.includes('no more permission than before')), 60_000), JSON.stringify(wider))
  check('and the message is not typed in', !turns('s_wider').some((t) => t.includes('work not to run there')), JSON.stringify(turns('s_wider')))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

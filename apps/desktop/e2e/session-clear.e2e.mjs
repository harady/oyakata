// `oyakata session send --clear`: the other session's conversation is cleared once it is at rest, and
// the message typed into the new one, saying who it was cleared for, with the way back. Refused while
// something there would be lost; where the app cannot see that it was cleared, or the message cannot
// follow, the sender is told. Claude Code is a stand-in, as a chat and in a terminal.
//
//   pnpm build && node e2e/session-clear.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { advanceMainTime } from './testClock.mjs'
import { closeApp, giveCue, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder('session-clear-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
mkdirSync(work)
mkdirSync(join(config, 'projects', 'e2e'), { recursive: true })
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8') : '')
const heard = (who) => read(who, 'heard').split('\n').filter(Boolean).map((l) => JSON.parse(l))

// Claude Code, a stand-in: takes messages as stream-json or as typed into its input box, tells its
// turns through the hooks, and writes down what it took. `silent` never says it cleared; `gone` ends
// once it has.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.348 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const stream = args.includes('--input-format')
if (args.includes('-p') && !stream) process.exit(0)
const who = process.env.OYAKATA_SESSION_ID
const out = (what) => join(${JSON.stringify(userData)}, who + '.' + what + '.txt')
writeFileSync(out('url'), process.env.OYAKATA_CLI_URL ?? '')
let id = value('--resume') ?? value('--session-id') ?? randomUUID()
const hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
const post = async (name, extra = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, ...extra }) }).catch(() => {})
}
const record = (type, content) => appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e', id + '.jsonl'), JSON.stringify({ type, uuid: randomUUID(), message: { role: type, content } }) + '\\n')
const tell = (o) => stream && process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const rule = () => '\\u2500'.repeat(process.stdout.columns || 80)
const box = () => stream || process.stdout.write('\\r\\n' + rule() + '\\u276f \\x1b[2mTry "fix typecheck errors"\\x1b[22m\\r\\n' + rule() + '\\r\\n')
const take = async (text) => {
  appendFileSync(out('heard'), JSON.stringify(text) + '\\n')
  if (text === '/clear') {
    if (who === 's_silent') return box()
    await post('SessionEnd', { reason: 'clear' })
    if (who === 's_gone') process.exit(0)
    id = randomUUID()
    // Claude Code heads the new conversation's record with the command that began it.
    record('user', '<command-name>/clear</command-name>\\n<command-message>clear</command-message>\\n<command-args></command-args>')
    tell({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    return box()
  }
  await post('UserPromptSubmit', { prompt: text })
  record('user', text)
  record('assistant', [{ type: 'text', text: 'Got it' }])
  // A turn takes a moment: the app has the new conversation's ID by the time it ends.
  if (text.includes('waited for')) await new Promise((r) => setTimeout(r, 3000))
  tell({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
  await post('Stop', { session_crons: [] })
  box()
}
tell({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: ['clear'] })
if (!stream) { process.stdin.setRawMode?.(true); process.stdout.write('\\x1b[?2004h'); box() }
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  // A paste is taken whole: the line breaks inside it send nothing.
  if (!stream && rest.includes('\\x1b[200~') && !rest.includes('\\x1b[201~')) return
  for (;;) {
    const pasted = stream ? -1 : rest.indexOf('\\x1b[201~')
    const found = rest.slice(pasted + 1).search(stream ? /\\n/ : /\\r(?!\\n)/)
    if (found < 0) return
    const i = found + pasted + 1
    const line = rest.slice(0, i)
    rest = rest.slice(i + 1)
    if (!stream) {
      const text = line.replace(/\\x1b\\[[0-9;?]*[~a-zA-Z]/g, '').replace(/\\r\\n?/g, '\\n').trim()
      if (text) void take(text)
      continue
    }
    const m = JSON.parse(line)
    if (m.type === 'control_request') tell({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [] } } })
    else if (m.type === 'user') void take(typeof m.message.content === 'string' ? m.message.content : m.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\\n'))
  }
})
// The test has it go through a turn of an agent: "rest" ends it with nothing left to do, "plan"
// having planned to wake up later, "ask" after a person answered what it asked.
setInterval(async () => {
  if (!existsSync(out('cue'))) return
  const cue = readFileSync(out('cue'), 'utf8').trim()
  if (!cue) return
  rmSync(out('cue'))
  await post('UserPromptSubmit', { prompt: '[Oyakata: go on]' })
  if (cue === 'ask') {
    await post('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: {} })
    await new Promise((r) => setTimeout(r, 500))
    await post('PostToolUse', { tool_name: 'AskUserQuestion', tool_input: {} })
  }
  await post('Stop', { session_crons: cue === 'plan' ? [{ id: 'c1' }] : [] })
}, 100)
`)

const uuid = (n) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`
const session = (id, title, n, extra = {}) => {
  const old = n ? uuid(n) : undefined
  if (old) {
    writeFileSync(join(config, 'projects', 'e2e', `${old}.jsonl`), [
      { type: 'user', uuid: 'u1', message: { role: 'user', content: `Old work of ${title}` } },
      { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }] } },
    ].map((l) => JSON.stringify(l) + '\n').join(''))
  }
  return { id, vendor: 'claude', cwd: work, title, createdAt: 1, view: 'chat', chatOnly: true, personAt: 0, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions', ...(old ? { vendorSessionId: old } : {}), ...extra }
}
const terminal = { view: undefined, chatOnly: undefined }
const sessions = [
  session('s_lead', 'Lead', 0, terminal),
  // A person wrote there, more than a day ago.
  session('s_chat', 'Worker', 1, { note: 'Writing the old thing', personAt: Date.now() - 25 * 3_600_000 }),
  session('s_term', 'Terminal worker', 2, terminal),
  session('s_person', 'Talking', 3),
  // Nothing kept of when a person spoke, as in a conversation from before this was.
  session('s_unknown', 'Earlier', 8, { personAt: undefined }),
  session('s_asked', 'Asker', 10),
  session('s_draft', 'Drafting', 4),
  session('s_fresh', 'Fresh', 0),
  session('s_plan', 'Planner', 5),
  session('s_silent', 'Silent', 6),
  session('s_gone', 'Gone', 7, terminal),
]
const pane = (s) => ({ kind: 'pane', id: `p_${s.id}`, sessionId: s.id })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: sessions.map(() => 1), children: sessions.map(pane) } }],
  sessions,
  settings: { trustedFolders: [work], commands: { claude: `node '${script}'` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  ${detail}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(fn).catch(() => false)) return true
  return false
}
const as = (id, ...args) =>
  fetch(read(id, 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const send = (to, message, ...flags) => as('s_lead', 'session', 'send', '--to', to, ...flags, '--message', message)
const saved = (id) => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === id)
const got = (id, words) => heard(id).filter((t) => t.includes(words)).length

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })
try {
  let page = null
  await until(() => (page = app.windows().find((w) => !w.url().endsWith('previous.html')) ?? null), 30_000)
  const chat = (title) => page.locator('.pane', { hasText: title }).first().locator('.chat')
  check('the stand-ins start', await until(() => read('s_lead', 'url') && read('s_term', 'url'), 40_000))
  await sleep(2500)
  // Each has ended a turn since the app started, so what it planned is known.
  for (const id of ['s_chat', 's_term', 's_person', 's_unknown', 's_draft', 's_silent', 's_gone']) giveCue(out(id, 'cue'), 'rest')
  giveCue(out('s_asked', 'cue'), 'ask')
  await sleep(2500)

  const both = await send('Worker', 'x', '--clear', '--compact')
  check('--clear and --compact together are refused', !both.ok && /not both/.test(both.message), JSON.stringify(both))

  const done = await send('Worker', 'the next work', '--clear')
  check('a session at rest is cleared and sent to', done.ok, JSON.stringify(done))
  check('/clear first, then the message', await until(() => heard('s_chat').length === 2) && heard('s_chat')[0] === '/clear' && heard('s_chat')[1].includes('the next work'), read('s_chat', 'heard'))
  check('who it was cleared for, and the conversation it left, are saved', await until(() => saved('s_chat').clearedBy?.title === 'Lead' && saved('s_chat').clearedBy.previous === uuid(1)), JSON.stringify(saved('s_chat')))
  check('the note of the old work is gone', await until(() => !saved('s_chat').note), saved('s_chat').note)
  check('the chat says who it was cleared for', await until(async () => (await chat('Worker').getByText('Conversation cleared to start on a message from “Lead”').count()) === 1), await chat('Worker').innerText())
  await captureWindow(app, join(shots, 'session-clear.png'))

  const term = await send('Terminal worker', 'work for the terminal', '--clear')
  check('so is one in a terminal', term.ok && await until(() => heard('s_term').length === 2) && heard('s_term')[0] === '/clear' && heard('s_term')[1].includes('work for the terminal'), `${JSON.stringify(term)} ${read('s_term', 'heard')}`)

  const box = chat('Talking').locator('.composer textarea')
  await box.fill('My own request')
  await box.press('End')
  await box.press('Enter')
  check('a person’s request goes in', await until(() => got('s_person', 'My own request') === 1), read('s_person', 'heard'))
  await sleep(1000)
  const report = await as('s_term', 'session', 'send', '--to', 'Talking', '--message', 'a report from elsewhere')
  check('then another agent’s report', report.ok && await until(() => got('s_person', 'a report from elsewhere') === 1), JSON.stringify(report))
  await sleep(1500)
  const person = await send('Talking', 'not this', '--clear')
  check('and it is still not cleared for a third', !person.ok && /last 24 hours/.test(person.message), JSON.stringify(person))
  const earlier = await send('Earlier', 'not this', '--clear')
  check('nor one from before this was kept', !earlier.ok && /last 24 hours/.test(earlier.message), JSON.stringify(earlier))
  const asked = await send('Asker', 'not this', '--clear')
  check('nor one where a person has just answered', !asked.ok && /last 24 hours/.test(asked.message), JSON.stringify(asked))

  await chat('Drafting').locator('.composer textarea').fill('half a thought')
  await sleep(500)
  const draft = await send('Drafting', 'not this', '--clear')
  check('nor one with words not sent', !draft.ok && /not sent/.test(draft.message), JSON.stringify(draft))

  giveCue(out('s_plan', 'cue'), 'plan')
  await sleep(1500)
  const planned = await send('Planner', 'not this', '--clear')
  check('nor one that planned to wake up', !planned.ok && /wake up later/.test(planned.message), JSON.stringify(planned))
  check('nothing was typed into any of those', !heard('s_person').some((t) => t === '/clear' || t.includes('not this')) && !heard('s_unknown').length && !heard('s_asked').length && !heard('s_draft').length && !heard('s_plan').some((t) => t === '/clear' || t.includes('not this')))

  // The command itself, which gives --clear beside its arguments when it waits (see CLI_SCRIPT).
  const env = { ...process.env, OYAKATA_CLI_URL: read('s_lead', 'url').trim(), OYAKATA_SESSION_ID: 's_lead', OYAKATA_CLI_PORT_FILE: '' }
  const command = [join(userData, 'cli', 'oyakata-cli.js'), 'session', 'send', '--to', 'Terminal worker', '--clear', '--wait', '--timeout', '60', '--message', 'work waited for']
  const waited = await new Promise((done) => execFile(process.execPath, command, { cwd: work, env, windowsHide: true }, (e, out, err) => done({ code: e?.code ?? 0, out, err })))
  check('a send that waits clears too, and prints the answer', waited.code === 0 && /Got it/.test(waited.out) && heard('s_term').filter((t) => t === '/clear').length === 2, JSON.stringify(waited))

  await advanceMainTime(app, 61_000)
  const fresh = await send('Fresh', 'a first task', '--clear')
  check('an empty conversation takes it as it is', fresh.ok && await until(() => got('s_fresh', 'a first task') === 1) && !heard('s_fresh').includes('/clear'), `${JSON.stringify(fresh)} ${read('s_fresh', 'heard')}`)

  // Past the number of messages a session may send in a minute.
  await advanceMainTime(app, 61_000)
  const gone = await send('Gone', 'work never taken', '--clear')
  check('one that ends once cleared: its sender is told it was cleared and not delivered', await until(() => got('s_lead', 'was cleared, but your message was not delivered') === 1, 40_000), `${JSON.stringify(gone)} ${read('s_lead', 'heard')}`)

  const silent = await send('Silent', 'work held back', '--clear')
  check('one that never says it cleared: the message is not typed in', await until(() => got('s_lead', 'it could not be seen whether') === 1, 40_000) && !got('s_silent', 'work held back'), `${JSON.stringify(silent)} ${read('s_silent', 'heard')}`)

  await chat('Worker').getByRole('button', { name: 'Open the previous conversation' }).click()
  check('the previous conversation opens beside it', await until(async () => (await page.getByText('Old work of Worker', { exact: true }).count()) === 1), await page.locator('body').innerText().then((t) => t.slice(0, 500)))
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

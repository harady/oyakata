// What is written on a question or a plan of a chat on another machine is still there when the
// connection to it goes and is made again and the agent asks the same again. The other machine is
// this one with another home folder behind a stand-in for `ssh`, as in far-reconnect.e2e.mjs;
// `claude` is a stand-in too, which names what it still waits for when a hello is said to it, as
// Claude Code does.
//
//   pnpm build && node e2e/far-card-draft.e2e.mjs        (Linux and macOS)

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

if (process.platform === 'win32') {
  console.log('skipped: needs the stand-in for ssh')
  process.exit(0)
}
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const root = realpathSync(tempFolder('far-card-draft-'))
const [home, bin, down, own, ours, chatDir] = ['home', 'bin', 'down', 'own', 'ours', 'chat'].map((name) => join(root, name))
for (const dir of [join(home, '.ssh'), join(own, '.ssh'), bin, ours, chatDir]) mkdirSync(dir, { recursive: true })

const agent = `const { appendFileSync, mkdirSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.351 (Claude Code)'); process.exit(0) }
appendFileSync('started.log', process.pid + ' ' + args.join(' ') + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-card-draft')
mkdirSync(dir, { recursive: true })
let n = 0
let last = null
const record = (o) => {
  const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
  appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
const open = new Map()
const reply = (text) => {
  const message = { id: 'msg_' + randomUUID(), model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 3 } }
  record({ type: 'assistant', message })
  out({ type: 'assistant', parent_tool_use_id: null, message })
  out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
}
let rest = ''
process.stdin.on('end', () => process.exit(0))
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      const first = m.request.subtype === 'initialize'
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: first ? { commands: [], models: [] } : {}, ...(first ? { pending_permission_requests: [...open.values()], pending_user_dialog_requests: [] } : {}) } })
      continue
    }
    if (m.type === 'control_response') {
      const r = m.response
      appendFileSync('answers.log', r.request_id + ' ' + JSON.stringify(r.response ?? null) + '\\n')
      if (open.delete(r.request_id)) reply('Done with ' + r.request_id + '.')
      continue
    }
    if (m.type !== 'user') continue
    const content = m.message.content
    const said = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    appendFileSync('received.log', said + '\\n')
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
    const word = said.split(' ')[1]
    const ask = said.startsWith('question ')
      ? { tool_name: 'AskUserQuestion', input: { questions: [{ question: 'Which color for ' + word + '?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: 'One' }, { label: 'Green', description: 'Two' }] }] }, requires_user_interaction: true }
      : said.startsWith('plan ')
        ? { tool_name: 'ExitPlanMode', input: { plan: '# Plan ' + word }, requires_user_interaction: true }
        : null
    if (ask) {
      const request = { type: 'control_request', request_id: word, request: { subtype: 'can_use_tool', tool_use_id: 'toolu_' + word, ...ask } }
      open.set(word, request)
      out(request)
    } else setTimeout(() => reply('Answer to ' + said + '.'), 1000)
  }
})
`
writeFileSync(join(bin, 'claude.js'), agent)
writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(bin, 'claude.js')}' "$@"\n`, { mode: 0o755 })
for (const name of ['.profile', '.bash_profile', '.zprofile', '.bashrc', '.zshrc']) {
  writeFileSync(join(home, name), `PATH='${bin}':$PATH\n`)
  writeFileSync(join(own, name), `PATH='${ours}':$PATH\n`)
}
writeFileSync(join(ours, 'ssh'), `#!/bin/sh
if [ "$1" = -G ]; then printf 'user me\\nhostname dev-box\\nidentityfile ~/.ssh/id_ed25519\\n'; exit 0; fi
if [ -e '${down}' ]; then echo 'ssh: connect to host dev-box port 22: Network is unreachable' >&2; exit 255; fi
for last; do :; done
export HOME='${home}'
cd && exec /bin/sh -c "$last"
`, { mode: 0o755 })

writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: `ssh://dev-box${chatDir}`, title: 'The chat', createdAt: 3, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_chat', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [`ssh://dev-box${chatDir}`] },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const lines = (name) => {
  try {
    return readFileSync(join(chatDir, name), 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env: { ...process.env, HOME: own, PATH: `${ours}${delimiter}${process.env.PATH}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0' } })
const cut = () => {
  const open = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`${home}/.oyakata/`) && /(connect|far)\.js/.test(line)).map((line) => Number(line.trim().split(/\s+/)[0]))
  for (const pid of open) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // It ended with another.
    }
  }
  return open.length
}

try {
  const page = await app.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(15_000)
  const chat = page.locator('.pane').first()
  const box = chat.locator('.composer textarea')
  const card = chat.locator('.question-card')
  const plan = chat.locator('.plan-card')
  const reconnecting = () => page.locator('.sidebar .status', { hasText: 'Reconnecting…' }).count()
  /** The connection goes, its card with it, and is made again. */
  const cutAndBack = async (what, shown) => {
    writeFileSync(down, '')
    check(`${what}: the connection is cut`, cut() > 0)
    check(`${what}: the card goes while it is away`, await until(async () => (await reconnecting()) > 0 && (await shown.count()) === 0, 10_000))
    rmSync(down, { force: true })
    let back = false
    for (let i = 0; i < 12 && !back; i++) {
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      back = await until(async () => (await reconnecting()) === 0 && (await shown.isVisible()), 5_000)
    }
    check(`${what}: it is asked again`, back)
  }
  const send = async (words) => {
    await box.fill(words)
    await box.press('Enter')
  }
  const answers = (start) => lines('answers.log').filter((line) => line.startsWith(start))

  if (!(await until(async () => lines('started.log').length === 1 && (await box.isEnabled()), 240_000))) throw new Error('the chat does not start')
  await send('hello 0')
  if (!(await until(async () => (await chat.innerText()).includes('Answer to hello 0.')))) throw new Error('no answer')
  await wait(2000)

  await send('question one')
  await card.waitFor()
  const other = card.getByRole('textbox', { name: 'Something else…' })
  await other.fill('Written by hand')
  await cutAndBack('a question', card)
  check('what was written on a question is still there', (await other.inputValue()) === 'Written by hand', await other.inputValue())
  await other.press('Enter')
  check('and is what is answered', await until(() => answers('one ').some((line) => line.includes('Written by hand')), 10_000), JSON.stringify(answers('one ')))

  await send('plan two')
  await plan.waitFor()
  await plan.getByRole('button', { name: 'No, keep planning' }).click()
  const change = plan.getByRole('textbox', { name: 'What should change?' })
  await change.fill('Change this part')
  await cutAndBack('a plan', plan)
  check('what was written on a plan is still there', (await change.count()) === 1 && (await change.inputValue()) === 'Change this part', String(await change.count()))
  await plan.getByRole('button', { name: 'Send', exact: true }).click()
  check('and is what is sent', await until(() => answers('two ').some((line) => line.includes('Change this part')), 10_000), JSON.stringify(answers('two ')))
} catch (error) {
  check('the check runs to its end', false, error instanceof Error ? error.stack : String(error))
} finally {
  rmSync(down, { force: true })
  await closeApp(app, 'far-card-draft').catch((error) => console.log(String(error)))
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

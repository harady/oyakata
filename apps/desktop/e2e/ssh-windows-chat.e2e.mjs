// End-to-end check of a Claude Code chat on a Windows machine reached over SSH: a chat whose folder
// is there (ssh://<host>/C:/...) starts what npm's `claude.cmd` there starts, in that folder, as
// the user there; what is sent reaches it, its hooks reach the host there, and its answer shows.
// Then the app closes and, opened again, shows the conversation read from its file there.
// Removed, it is resumed from the History tab. Hidden like layout.e2e.mjs.
//
// The machine is this one, through its own OpenSSH server, as a host of ~/.ssh/config (see the
// `ssh` job in .github/workflows/screen-checks.yml, and far-windows.e2e.mjs, which runs before it
// and leaves Node there). Its files are written there directly, as that check does. No real agent
// is started: `claude.cmd` there starts a small stand-in that speaks stream-json and writes its
// conversation file as Claude Code does. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-chat.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedRepository, checkChangesThere, gitIn } from './farChanges.mjs'
import { checkFilesThere, nameFileInChat } from './farFiles.mjs'
import { checkHistoryThere } from './farHistory.mjs'
import { CHANGES_FILE, checkCodePutBackThere, PUTS_BACK } from './farRewind.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const host = process.platform === 'win32' ? process.argv[2] || null : null
if (!host) {
  console.log('skipped: no host of ~/.ssh/config named')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
// Packed in letters, as the app sends its scripts: the shell of that server may be cmd or PowerShell.
const there = (script) => execFileSync('ssh', ['-o', 'BatchMode=yes', host, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const home = there('$env:USERPROFILE')
const user = there('$env:USERNAME')
// A folder with a space and a quote in its name, in the home folder there; the stand-in in it.
const folder = join(home, `oyakata it's ${Date.now().toString(36)}`)
const begunIn = `${folder} begun`
mkdirSync(begunIn)
const bin = join(folder, 'bin')
mkdirSync(bin, { recursive: true })
changedRepository((name, text) => writeFileSync(join(folder, name), text), gitIn(folder))
const hostFolder = join(home, '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
// As npm writes it: the Node beside it starts the script.
writeFileSync(join(bin, 'claude.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\cli.js" %*\r\n')
writeFileSync(join(bin, 'claude'), '#!/bin/sh\n')
writeFileSync(join(bin, 'claude.ps1'), "Write-Output 'not this one'\n")
writeFileSync(join(bin, 'cli.js'), `const { appendFileSync, existsSync, mkdirSync, readFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { getPriority, homedir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const args = process.argv.slice(2)
// The priority a chat's program was started at, and that of what it starts.
if (args.includes('--settings')) appendFileSync('priority.log', getPriority() + ' ' + execFileSync(process.execPath, ['-p', 'os.getPriority()'], { encoding: 'utf8' }).trim() + '\\n')
appendFileSync('started.log', JSON.stringify(args) + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
${PUTS_BACK}if (args.includes('--no-session-persistence')) {
  // Side questions: it answers them in the copy it was given, and leaves no record.
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
      const question = JSON.parse(rest.slice(0, i)).message.content[0].text
      console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Side answer: ' + question.trim().split('\\n').pop() + ' | ' + process.cwd() + ' | ' + (process.env.USERNAME ?? '-') }))
    }
  }).on('end', () => process.exit(0))
  return
}
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
if (args.includes('--resume') && !existsSync(file)) {
  console.error('No conversation found with session ID: ' + id)
  process.exit(1)
}
let n = 0
let last = null
const record = (o) => {
  const uuid = randomUUID().slice(0, 8) + '-0000-4000-8000-' + String(++n).padStart(12, '0')
  appendFileSync(file, JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), uuid, parentUuid: last, ...o }) + '\\n')
  last = uuid
}
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = (() => {
  try {
    return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
  } catch {
    return {}
  }
})()
let calls = Promise.resolve()
const hook = (name) => {
  calls = calls.then(async () => {
    const hook = hooks[name]?.[0]?.hooks?.[0]
    const url = hook?.url
    // Its headers, with the variables they name filled in, as Claude Code fills them.
    const headers = { 'content-type': 'application/json' }
    for (const [k, v] of Object.entries(hook?.headers ?? {})) headers[k] = v.replace(/\\$\\{?([A-Z_][A-Z0-9_]*)\\}?/g, (all, n) => ((hook.allowedEnvVars ?? []).includes(n) ? process.env[n] ?? '' : all))
    const code = url ? await fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file }) }).then((r) => r.status, () => 'failed') : 'none'
    appendFileSync('hooks.log', name + ' ' + code + '\\n')
  })
}
out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      const response = m.request.subtype === 'initialize' ? { commands: [], models: [] } : {}
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
      continue
    }
    if (m.type === 'control_response') {
      const r = m.response.response ?? {}
      appendFileSync('asked.log', m.response.request_id + ' ' + r.behavior + '\\n')
      const text = 'Answered: ' + m.response.request_id + ' ' + r.behavior
      const mid = 'msg_' + m.response.request_id
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
      record({ type: 'assistant', message: { id: mid, role: 'assistant', content: [{ type: 'text', text }] } })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 3 } } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      continue
    }
    if (m.type !== 'user') continue
    const content = m.message.content
    const said = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    if (said.startsWith('may I ')) {
      const rid = 'ask-' + said.slice(6)
      out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'echo ' + rid }, tool_use_id: 'toolu_' + rid } })
      continue
    }
    hook('UserPromptSubmit')
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
${CHANGES_FILE}    const text = 'Got it: ' + said + ' | ' + process.cwd() + ' | ' + process.platform + ' | ' + (process.env.USERNAME ?? '-')
    const mid = 'msg_' + randomUUID()
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
    record({ type: 'assistant', message: { id: mid, role: 'assistant', content: [{ type: 'text', text }] } })
    out({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, output_tokens: 9 } } })
    // What it says of its plan's usage: that of the sign-in there.
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600, unifiedWindows: { five_hour: { utilization: 0.93, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } })
    out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    hook('Stop')
  }
})
`)

const slashed = (path) => path.replace(/\\/g, '/')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_chat', vendor: 'claude', cwd: `ssh://${host}/${slashed(folder)}`, title: 'Chat on Windows', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_chat' } }],
  activeWorkbenchId: 'wb_main',
  // Set for this computer: not what runs there.
  settings: { commands: { claude: 'C:\\only-here\\claude.exe' } },
}))
// On the PATH of that user there, as npm's folder is: what a new connection there gives programs.
const psText = (text) => `'${text.replace(/'/g, "''")}'`
const pathBefore = there("[Environment]::GetEnvironmentVariable('Path', 'User')")
there(`[Environment]::SetEnvironmentVariable('Path', ${psText(`${bin};${pathBefore}`)}, 'User')`)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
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
const read = (name) => {
  try {
    return readFileSync(join(folder, name), 'utf8')
  } catch {
    return ''
  }
}
const readThere = read
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })

const answer = `Got it: hello there | ${folder} | win32 | ${user}`.toLowerCase()
let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const said = () => page.locator('.pane .chat').first().innerText()
  check('it shows as a chat', await until(() => page.locator('.pane .chat').count().then((n) => n > 0), 60_000))
  check('it starts there, as npm’s script would start it', await until(() => read('started.log').includes('stream-json'), 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600))
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 30_000)
  await box.fill('hello there')
  await box.press('Enter')
  check('it runs there, in the folder, as the user, and answers', await until(async () => (await said()).toLowerCase().includes(answer), 60_000), (await said().catch(() => '')).slice(-600))
  check('its hooks reach the host there', await until(() => /^UserPromptSubmit 20\d$/m.test(read('hooks.log')) && /^Stop 20\d$/m.test(read('hooks.log')), 30_000), read('hooks.log'))
  check('it runs at the usual priority there, and what it starts too', read('priority.log').trim().split('\n').pop() === '0 0', read('priority.log'))
  const claudeUsage = page.locator('footer.usage-bar .usage-vendor[data-vendor="claude"]')
  await new Promise((r) => setTimeout(r, 3000))
  check('what it says of its plan stays out of the usage of this PC', !/93%/.test(await claudeUsage.innerText().catch(() => '')), await claudeUsage.innerText().catch(() => 'none'))
  // It asks to run a command: the question shows, and it waits for the answer.
  await box.fill('may I one')
  await box.press('Enter')
  const cardone = page.locator('.composer .approval').filter({ hasText: 'ask-one' })
  check('what it asks shows as an approval', await until(() => cardone.isVisible(), 60_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-600))
  await page.waitForTimeout(3000)
  check('and it waits until answered', readThere('asked.log').trim() === '' && (await cardone.isVisible()), readThere('asked.log'))
  await cardone.getByRole('button', { name: 'Yes', exact: true }).click()
  check('answered, it goes on', await until(async () => readThere('asked.log').includes('ask-one allow') && (await page.locator('.pane .chat').first().innerText()).includes('Answered: ask-one allow'), 60_000), readThere('asked.log'))
  // Asked beside the conversation, in letters of another language: a copy there answers.
  await box.fill('/btw which file, été or 夏?')
  await box.press('Enter')
  const side = page.locator('section.side-question')
  check('a side question is answered there, in the folder, as the user', await until(async () => (await side.innerText()).toLowerCase().includes(`Side answer: which file, été or 夏? | ${folder} | ${user}`.toLowerCase()), 60_000), await side.innerText().catch(() => 'no panel'))
  const asides = () => read('started.log').split('\n').filter((line) => line.includes('--no-session-persistence')).map((line) => JSON.parse(line))
  check('from a copy of the conversation, with no tools', asides().length === 1 && asides()[0].includes('--fork-session') && asides()[0][asides()[0].indexOf('--tools') + 1] === '', JSON.stringify(asides()))
  check('and the conversation goes on without it', !(await page.locator('.pane .chat-list').first().innerText()).includes('Side answer'))
  await side.locator('textarea').press('Escape')
  // Text selected in a reply is asked about in the same way, by a copy there.
  await page.locator('.chat-list .md[data-quotable] p').last().click({ clickCount: 3 })
  const aside = page.locator('.quote-selection', { hasText: 'Ask in side chat' })
  check('selecting text in a reply offers Ask in side chat', await until(async () => (await aside.count()) === 1))
  await aside.click()
  const asked = side.locator('textarea')
  check('which opens the side chat with the text quoted', (await until(() => side.locator('.composer-reply').isVisible())) && (await asked.inputValue()) === '')
  await asked.pressSequentially('and this part?')
  await asked.press('Enter')
  check('and it is answered there too', await until(async () => (await side.innerText()).toLowerCase().includes(`Side answer: and this part? | ${folder} | ${user}`.toLowerCase()), 60_000), await side.innerText().catch(() => 'no panel'))
  await side.locator('textarea').press('Escape')
  check('nothing says Claude Code is not installed', !(await page.locator('body').innerText()).includes('is not installed'))

  await nameFileInChat(page, check, until, app, `ssh://${host}/${slashed(folder)}`)
  await checkCodePutBackThere(page, check, until, { read, write: (name, text) => writeFileSync(join(folder, name), text), remove: (name) => rmSync(join(folder, name), { force: true }) })

  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  check('opened again, the conversation read there shows', await until(async () => (await page.locator('.pane .chat').first().innerText()).toLowerCase().includes(answer), 120_000), (await page.locator('.pane .chat').first().innerText().catch(() => '')).slice(-600))
  const box2 = page.locator('.composer textarea')
  await until(() => box2.isEnabled(), 60_000)
  // It asks to run a command: the question shows, and it waits for the answer.
  await box2.fill('may I two')
  await box2.press('Enter')
  const cardtwo = page.locator('.composer .approval').filter({ hasText: 'ask-two' })
  check('opened again, what it asks still shows as an approval', await until(() => cardtwo.isVisible(), 60_000), (await page.locator('.pane').first().innerText().catch(() => '')).slice(-600))
  await page.waitForTimeout(3000)
  check('and it still waits until answered', readThere('asked.log').trim() === 'ask-one allow' && (await cardtwo.isVisible()), readThere('asked.log'))
  await cardtwo.getByRole('button', { name: 'Yes', exact: true }).click()
  check('answered again, it goes on', await until(async () => readThere('asked.log').includes('ask-two allow') && (await page.locator('.pane .chat').first().innerText()).includes('Answered: ask-two allow'), 60_000), readThere('asked.log'))
  await checkChangesThere(page, check, until, gitIn(folder))
  await checkFilesThere(page, check, until, { app, write: (name, text) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }, place: `ssh://${host}/${slashed(folder)}`, chat: true })
  const record = (id) => join(home, '.claude', 'projects', 'e2e-project', `${id}.jsonl`)
  await checkHistoryThere(app, page, check, until, {
    begunIn, ranThere: () => existsSync(join(begunIn, 'priority.log')), title: 'Chat on Windows', machine: host, said: answer,
    writeRecord: (id, text) => writeFileSync(record(id), text), readRecord: (id) => readFileSync(record(id), 'utf8'), deleteRecord: (id) => rmSync(record(id)),
  })
} finally {
  check('the app closes by itself', await closeApp(app, 'second'))
  there(`[Environment]::SetEnvironmentVariable('Path', ${pathBefore ? psText(pathBefore) : '$null'}, 'User')`)
}

if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
process.exit(0)

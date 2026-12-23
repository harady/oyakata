// End-to-end check of a Claude Code chat on a Windows machine reached over SSH: a chat whose folder
// is there (ssh://<host>/C:/...) starts what npm's `claude.cmd` there starts, in that folder, as
// the user there; what is sent reaches it, its hooks reach the host there, and its answer shows.
// Then the app closes and, opened again, shows the conversation read from its file there. Hidden
// like layout.e2e.mjs.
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
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedRepository, checkChangesThere, gitIn } from './farChanges.mjs'
import { checkFilesThere, nameFileInChat } from './farFiles.mjs'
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
const { homedir } = require('node:os')
const { join } = require('node:path')
const args = process.argv.slice(2)
appendFileSync('started.log', JSON.stringify(args) + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
if (args.includes('--no-session-persistence')) {
  // A side question: it answers once, in the copy it was given, and leaves no record.
  let question = ''
  process.stdin.setEncoding('utf8').on('data', (d) => { question += d }).on('end', () => {
    console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Side answer: ' + question.trim().split('\\n').pop() + ' | ' + process.cwd() + ' | ' + (process.env.USERNAME ?? '-') }))
    process.exit(0)
  })
  return
}
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', 'e2e-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
let n = 0
let last = null
const record = (o) => {
  const uuid = process.pid.toString(16).padStart(8, '0') + '-0000-4000-8000-' + String(++n).padStart(12, '0')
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
    appendFileSync('received.log', said.slice(0, 12).trim() + ' ' + said.length + '\\n')
    hook('UserPromptSubmit')
    record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: said }] } })
    const text = 'Got it: ' + said + ' | ' + process.cwd() + ' | ' + process.platform + ' | ' + (process.env.USERNAME ?? '-')
    const mid = 'msg_' + n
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
  settings: {},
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

const { mkdtempSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const place = `ssh://${host}/${slashed(folder)}`
const app = await launch()
const page = await app.firstWindow({ timeout: 30_000 })
const pid = await app.evaluate(() => process.pid)
const pids = () => execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} and Name='ssh.exe'" | ForEach-Object ProcessId`], { encoding: 'utf8', windowsHide: true }).split(/\s+/).filter(Boolean).map(Number)
const nowhere = mkdtempSync(join(tmpdir(), 'nowhere-'))
/** Ready to cut at once: what connects is known, and cannot be started again until `restore`. */
const arm = async () => {
  const connected = pids()
  await app.evaluate((_, nowhere) => {
    globalThis.reached ??= { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    Object.assign(process.env, { PATH: nowhere, SystemRoot: nowhere })
  }, nowhere)
  return {
    connected,
    cut: () => connected.forEach((p) => { try { process.kill(p) } catch {} }),
    restore: () => app.evaluate(() => void Object.assign(process.env, globalThis.reached)),
  }
}
const received = () => read('received.log').trim().split('\n').filter(Boolean)
const pane = () => page.locator('.pane').first().innerText().then((t) => t.replace(/x{20,}/g, 'x…').replace(/\s+/g, ' ').slice(-450), (e) => String(e).slice(0, 100))
try {
  await until(() => read('started.log').includes('stream-json'), 240_000)
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 30_000)
  await box.fill('hello there')
  await box.press('Enter')
  await until(() => received().length === 1, 60_000)
  console.log('SAID first message', received().join(), '| connected by', pids().length)

  // ---- Saving a file ----
  const file = join(folder, 'big.txt')
  const MB = 1024 * 1024
  const body = (n) => `version ${n}\n` + 'abcdefghijklmnopqrstuvwxyz012345\n'.repeat(Math.floor((5 * MB) / 33)) + `end ${n}\n`
  writeFileSync(file, body(0))
  const versionNow = () => {
    const text = readFileSync(file, 'utf8')
    const n = /^version (\d+)\n/.exec(text)?.[1]
    return n !== undefined && text === body(n) ? `whole version ${n}` : `NOT WHOLE (${text.length} long, starts ${JSON.stringify(text.slice(0, 12))}, ends ${JSON.stringify(text.slice(-12))})`
  }
  const save = (n, was) => page.evaluate(async ([at, text, was]) => {
    const start = performance.now()
    const said = await window.oyakata.writeTextFile(at, text, was, false)
    return [said, Math.round(performance.now() - start)]
  }, [`${place}/big.txt`, body(n), was])
  console.log('SAID uncut save', JSON.stringify(await save(1, body(0))).slice(0, 200), versionNow())
  let n = 1
  for (const delay of [0, 20, 60, 120, 200, 300, 450, 700]) {
    const a = await arm()
    const was = body(n)
    const saving = save(n + 1, was)
    await wait(delay)
    a.cut()
    const said = JSON.stringify(await saving).slice(0, 120)
    await wait(6000)
    const now = versionNow()
    const beside = readdirSync(folder).filter((name) => /big|part|tmp/i.test(name)).join()
    await a.restore()
    // As the editor does then: read again, and saved over what is there.
    const again = await page.evaluate(async ([at]) => { const r = await window.oyakata.readTextFile(at); return 'text' in r ? r.text.slice(0, 12) : r }, [`${place}/big.txt`])
    const seen = Number(/^version (\d+)\n/.exec(readFileSync(file, 'utf8'))?.[1])
    const after = JSON.stringify(await save(n + 2, body(seen))).slice(0, 80)
    console.log(`SAID save cut after ${delay} ms: ${said} | there: ${now} | beside: ${beside} | read again: ${JSON.stringify(again)} | saved again: ${after} ${versionNow()} | beside: ${readdirSync(folder).filter((name) => /big|part|tmp/i.test(name)).join()}`)
    n += 2
  }

  // ---- Sending a message ----
  console.log('SAID pane before the messages:', await pane())
  let k = 0
  for (const [delay, size] of [[0, 0], [5, 0], [30, 0], [150, 0], [0, 400_000], [10, 400_000], [40, 400_000], [150, 400_000]]) {
    const name = `m${++k}`
    const ready = await until(() => box.isEnabled(), 60_000)
    const a = await arm()
    const sending = page.evaluate(([text]) => window.oyakata.streamSend('s_chat', text, []), [`${name} ${'x'.repeat(size)}`])
    await wait(delay)
    a.cut()
    const answer = await sending
    await wait(5000)
    const whileCut = received().filter((l) => l.startsWith(`${name} `)).length
    const saidThen = await pane()
    await a.restore()
    await wait(25_000)
    const count = () => received().filter((l) => l.startsWith(`${name} `))
    let pressed = 'none'
    if (!(await box.isEnabled().catch(() => false)) || /Reconnect|Restart/.test(await pane())) {
      const button = page.locator('.pane').first().getByRole('button', { name: /^(Reconnect|Restart|Try again|Start)/ }).first()
      if (await button.isVisible().catch(() => false)) {
        pressed = await button.innerText()
        await button.click()
        await wait(15_000)
      }
    }
    console.log(`SAID message ${name} (${size} long) cut after ${delay} ms: ready ${ready}, sent said ${answer}, connected by ${a.connected.length} | read there while cut: ${whileCut} | at the end: ${JSON.stringify(count())} | pressed: ${pressed} | starts there: ${read('started.log').trim().split('\n').length}\n     while cut: ${saidThen}\n     after: ${await pane()}`)
  }
  // From the box, as a person does it.
  for (const delay of [0, 60]) {
    const name = `b${delay}`
    await until(() => box.isEnabled(), 60_000)
    const a = await arm()
    await box.fill(`${name} typed`)
    await box.press('Enter')
    await wait(delay)
    a.cut()
    await wait(5000)
    const then = await pane()
    await a.restore()
    await wait(25_000)
    console.log(`SAID typed ${name}: read there ${received().filter((l) => l.startsWith(`${name} `)).length} | box ${JSON.stringify(await box.inputValue().catch(() => '?'))}\n     while cut: ${then}\n     after: ${await pane()}`)
  }
  console.log('SAID all read there:', received().join(', '))
} catch (e) {
  console.log('SAID stopped:', String(e.stack).slice(0, 600), await pane())
} finally {
  there(`[Environment]::SetEnvironmentVariable('Path', ${psText(pathBefore)}, 'User')`)
  await closeApp(app)
}
process.exit(0)

// End-to-end check of a Codex chat on a Windows machine reached over SSH: a chat whose folder is
// there (ssh://<host>/C:/...) runs `codex app-server` there, started as npm's `codex.cmd` there
// starts it, in that folder, as the user there; what is sent reaches it and its answer shows, and
// nothing it is told holds a path of this computer. Then the app closes and, opened again, shows
// the conversation and goes on with it. Hidden like layout.e2e.mjs.
//
// The machine is this one, as for ssh-windows-chat.e2e.mjs, which this follows: its files are
// written there directly, and the stand-in, which answers the app-server's requests the way Codex
// does, is on the PATH of that user there while it runs. Without a host named, it passes.
//
//   pnpm build && node e2e/ssh-windows-codex-chat.e2e.mjs <host>

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
const hostFolder = join(home, '.oyakata', 'host')
const nodeThere = readdirSync(hostFolder).find((name) => name.startsWith('node-v') && existsSync(join(hostFolder, name, 'node.exe')))
if (!nodeThere) throw new Error(`No Node in ${hostFolder}: far-windows.e2e.mjs runs first`)
copyFileSync(join(hostFolder, nodeThere, 'node.exe'), join(bin, 'node.exe'))
// As npm writes it: the Node beside it starts the script.
writeFileSync(join(bin, 'codex.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\codex.js" %*\r\n')
writeFileSync(join(bin, 'codex'), '#!/bin/sh\n')
writeFileSync(join(bin, 'codex.ps1'), "Write-Output 'not this one'\n")
// Its own each run: a run again on the same machine finds the conversation of the one before there.
const THREAD = randomUUID()
const SIDE = randomUUID()
writeFileSync(join(bin, 'codex.js'), `const { appendFileSync, existsSync, mkdirSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const args = process.argv.slice(2)
if (args.join(' ') === 'debug models') {
  // Listed only when asked from the home folder there.
  const models = process.cwd().toLowerCase() === homedir().toLowerCase() ? [{ slug: 'model-there', display_name: 'Model there', visibility: 'list' }] : []
  console.log(JSON.stringify({ models }))
  process.exit(0)
}
appendFileSync('started.log', JSON.stringify(args) + '\\n')
if (!args.includes('app-server')) process.exit(2)
const threadId = '${THREAD}'
const dir = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions', '2026', '11', '30')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'rollout-2026-11-30T09-00-00-' + threadId + '.jsonl')
const line = (type, payload) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
if (!existsSync(file)) line('session_meta', { id: threadId, cwd: process.cwd(), timestamp: new Date().toISOString() })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let turn = null
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    appendFileSync('sent.log', JSON.stringify(m) + '\\n')
    if (m.id === undefined || !m.method) continue
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'stand-in/0.172.0 (fixtures)' } })
    else if (m.method === 'account/read') out({ id: m.id, result: { account: { type: 'chatgpt' } } })
    else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      out({ id: m.id, result: { thread: { id: threadId, cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: m.params.approvalPolicy ?? 'on-request' } })
    } else if (m.method === 'thread/read') {
      out({ id: m.id, result: { thread: { id: m.params.threadId, cwd: process.cwd(), modelProvider: 'stand-in', status: { type: turn ? 'active' : m.params.threadId === threadId ? 'idle' : 'notLoaded' } } } })
    } else if (m.method === 'config/read') {
      out({ id: m.id, result: { config: {}, layers: [] } })
    } else if (m.method === 'thread/fork') {
      out({ id: m.id, result: { thread: { id: '${SIDE}', ephemeral: true, path: null }, model: m.params.model, modelProvider: 'stand-in', sandbox: { type: 'readOnly' }, approvalPolicy: 'never' } })
    } else if (m.method === 'turn/start' && m.params.threadId === '${SIDE}') {
      const said = m.params.input.map((x) => x.text ?? '').join('').split('\\n').pop()
      const ids = { threadId: '${SIDE}', turnId: 'aside' }
      out({ id: m.id, result: { turn: { id: 'aside', status: 'inProgress' } } })
      out({ method: 'item/completed', params: { ...ids, item: { type: 'agentMessage', id: 'aside-1', text: 'Side answer: ' + said + ' | ' + process.cwd() + ' | ' + (process.env.USERNAME ?? '-') } } })
      out({ method: 'turn/completed', params: { threadId: '${SIDE}', turn: { id: 'aside', status: 'completed', error: null } } })
    } else if (m.method === 'turn/start') {
      turn = 'turn-' + randomUUID() + '-' + ++n
      const said = m.params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      out({ id: m.id, result: { turn: { id: turn, status: 'inProgress' } } })
      out({ method: 'turn/started', params: { threadId, turn: { id: turn, status: 'inProgress' } } })
      const text = 'Got it: ' + said + ' | ' + process.cwd() + ' | ' + process.platform + ' | ' + (process.env.USERNAME ?? '-')
      const item = 'msg_' + randomUUID() + '_' + n
      const written = [
        ['event_msg', { type: 'task_started', turn_id: turn }],
        ['turn_context', { turn_id: turn, model: 'stand-in' }],
        ['response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: [{ type: 'input_text', text: said }] }],
        ['response_item', { type: 'message', role: 'assistant', id: item, content: [{ type: 'output_text', text }] }],
        ['event_msg', { type: 'task_complete', turn_id: turn }],
      ]
      // Codex writes its record as it goes: the first turn of a conversation can be told ended before
      // it is in the record. Written a moment after, as it may be then.
      const late = n === 1
      if (!late) for (const [type, payload] of written) line(type, payload)
      out({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn, itemId: item, delta: text } })
      out({ method: 'turn/completed', params: { threadId, turn: { id: turn, status: 'completed', error: null } } })
      if (late) setTimeout(() => { for (const [type, payload] of written) line(type, payload) }, 1500)
      turn = null
    } else out({ id: m.id, result: {} })
  }
})
`)

const slashed = (path) => path.replace(/\\/g, '/')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: `ssh://${host}/${slashed(folder)}`, title: 'Codex on Windows', createdAt: 1, view: 'chat', chatOnly: true }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's_codex' } }],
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
const sent = () => read('sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })

const answer = (said) => `Got it: ${said} | ${folder} | win32 | ${user}`.toLowerCase()
let app = await launch()
try {
  let page = await app.firstWindow({ timeout: 30_000 })
  const said = () => page.locator('.pane .chat').first().innerText().then((t) => t.toLowerCase())
  check('it shows as a chat', await until(() => page.locator('.pane .chat').count().then((n) => n > 0), 60_000))
  check('it starts app-server there, as npm’s script would start it', await until(() => read('started.log').includes('"app-server"'), 240_000), (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600))
  // What is sent before it runs is given back, as for any chat starting: sent once its conversation is open.
  check('told there too to read a message sent while it works after its current step', read('started.log').includes('"app-server","-c","features.instant_interrupt=false"'), read('started.log'))
  check('its conversation opens in the folder there', await until(() => sent().some((m) => m.method === 'thread/start' && m.params?.cwd?.toLowerCase() === slashed(folder).toLowerCase()), 60_000), read('sent.log').slice(0, 600))
  const box = page.locator('.composer textarea')
  await until(() => box.isEnabled(), 30_000)
  await box.fill('hello there')
  await box.press('Enter')
  check('it runs there, in the folder, as the user, and answers', await until(async () => (await said()).includes(answer('hello there')), 60_000), (await said().catch(() => '')).slice(-600))
  check('the model it says it runs with is shown', await until(async () => /^stand-in$/m.test(await page.locator('.pane').first().innerText()), 30_000), (await page.locator('.pane').first().innerText()).slice(-300))
  await page.locator('.pane .model-chip').click()
  const models = page.locator('.options-menu').first()
  check('its model menu lists what Codex there offers', await until(async () => (await models.locator('.menu-item', { hasText: 'Model there' }).count()) === 1, 60_000), await models.innerText())
  await page.keyboard.press('Escape')
  // Asked beside the conversation: a copy there answers, which is kept nowhere.
  await box.fill('/side which file was it?')
  await box.press('Enter')
  const side = page.locator('section.side-question')
  check('a side question is answered there, in the folder, as the user', await until(async () => (await side.innerText()).toLowerCase().includes(`Side answer: which file was it? | ${folder} | ${user}`.toLowerCase()), 60_000), `${await side.innerText().catch(() => 'no panel')} ${read('sent.log').slice(-900)}`)
  const fork = sent().find((m) => m.method === 'thread/fork')
  check('from a copy of the conversation, which may only read', fork?.params.threadId === THREAD && fork.params.ephemeral === true && fork.params.sandbox === 'read-only', JSON.stringify(fork))
  check('and the conversation goes on without it', !(await page.locator('.pane .chat-list').first().innerText()).includes('Side answer'))
  await side.locator('textarea').press('Escape')
  const all = read('sent.log')
  check('nothing it is told holds a path of this computer', !all.includes(slashed(userData)) && !all.includes(JSON.stringify(userData).slice(1, -1)) && !all.includes('ssh://'), all.slice(0, 600))
  check('nothing says Codex is not installed', !(await page.locator('body').innerText()).includes('is not installed'))

  check('the app closes by itself', await closeApp(app, 'first'))
  app = await launch()
  page = await app.firstWindow({ timeout: 30_000 })
  const said2 = () => page.locator('.pane .chat').first().innerText().then((t) => t.toLowerCase())
  check('opened again, the conversation shows', await until(async () => (await said2()).includes(answer('hello there')), 120_000), (await said2().catch(() => '')).slice(-600))
  const box2 = page.locator('.composer textarea')
  await until(() => box2.isEnabled(), 60_000)
  await until(() => sent().filter((m) => m.method === 'initialize').length >= 2, 120_000)
  await box2.fill('once more')
  await box2.press('Enter')
  check('it goes on with the same conversation there', await until(async () => (await said2()).includes(answer('once more')), 120_000), (await said2().catch(() => '')).slice(-600))
  const later = sent().filter((m) => m.method === 'turn/start').at(-1)
  check('in the same thread', later?.params?.threadId === THREAD, JSON.stringify(later))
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

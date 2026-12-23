// Checks a coding agent's real CLI as the app would run it in a chat, up to where it asks for a
// sign-in: installs it the way its makers say to, starts its ACP server, says hello (`initialize`)
// and opens a session (`session/new`) in an empty folder, and writes down what it answered. Nothing
// is signed in and no key is given, so a CLI that needs one says so, as it would to a new user.
//
// Before that, the CLI is started once as the History tab starts it (in the home folder, for
// `session/list`, and ended once it has answered), and what it leaves is written down: how long it
// took, a browser it tried to open, programs still running and files it wrote.
//
// Run by the "Agent CLI check" workflow on a GitHub runner, started by hand. Not on your own
// computer: it installs the CLI where it runs.
//
// With --talk, an agent that opens a session unsigned (OpenCode, with its free models) is also sent one
// message, and its reply is written down: a whole turn of a real conversation, with no key.
//
//   node scripts/acp-cli-check.mjs <agent> [--install] [--talk] [--out report.json]

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join, relative } from 'node:path'
import { acpInitializeLine, acpListedSessions, acpListSessionsLine, acpListsSessions } from '../packages/core/src/acp.ts'
import { acpCommandLine, acpSetupWords, acpSignInWords } from '../packages/core/src/acpAgents.ts'
import { cmdShimTarget } from '../packages/core/src/pipeCommand.ts'
import { VENDORS } from '../packages/core/src/vendors.ts'

const windows = process.platform === 'win32'

/**
 * How an agent is installed here, where it is not with the installer the app offers (its file in
 * packages/core/src/agents/): one the app has none for on some system, or that asks a question or
 * needs what a runner has not. From its makers' own pages.
 */
const INSTALLS = {
  copilot: 'npm install --global @github/copilot',
  opencode: 'npm install --global opencode-ai',
  qwen: 'npm install --global @qwen-code/qwen-code@latest',
  kilo: 'npm install --global @kilocode/cli',
  auggie: 'npm install --global @augmentcode/auggie',
  droid: 'npm install --global droid',
  goose: { others: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash' },
}

/**
 * Agents the app does not run in a chat yet, with the ACP command the ACP registry
 * (github.com/agentclientprotocol/registry) gives. One the app runs needs nothing here: it is
 * installed and started as its file says.
 */
const NOT_YET = {
  gemini: { install: 'npm install --global @google/gemini-cli', acp: ['gemini', '--acp'] },
  cursor: { install: { others: 'curl https://cursor.com/install -fsS | bash' }, acp: ['cursor-agent', 'acp'] },
}

const AGENTS = {
  ...Object.fromEntries(VENDORS.filter((v) => v.chat).map((v) => [v.id, { install: INSTALLS[v.id] ?? v.install ?? {} }])),
  ...NOT_YET,
}

const [agent, ...rest] = process.argv.slice(2)
const spec = AGENTS[agent]
if (!spec) {
  console.error(`Usage: node scripts/acp-cli-check.mjs <${Object.keys(AGENTS).join('|')}> [--install] [--talk] [--out file]`)
  process.exit(2)
}
const outFile = rest.includes('--out') ? rest[rest.indexOf('--out') + 1] : null

// No sign-in reaches the CLI: no tokens or keys from the runner, as for someone who has just installed it.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL|^GH_|^GITHUB_(TOKEN|PAT)/i.test(k)))

const run = (line) => windows
  ? spawnSync('pwsh', ['-NoProfile', '-Command', line], { encoding: 'utf8', env, timeout: 600_000 })
  : spawnSync('bash', ['-c', line], { encoding: 'utf8', env, timeout: 600_000 })
// A program found on the PATH: an npm one is a .cmd on Windows, which only a shell runs.
const start = (command, args, options) => windows
  ? spawn('cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], { ...options, windowsHide: true })
  : spawn(command, args, options)

const report = { agent, platform: process.platform, checkedAt: new Date().toISOString() }
let child = null
let stderr = ''
let ended = null

if (rest.includes('--install')) {
  const line = typeof spec.install === 'string' ? spec.install : spec.install[windows ? 'windows' : 'others']
  if (!line) {
    report.install = { skipped: `no install for ${process.platform} on its makers' pages` }
    finish()
  }
  const done = run(line)
  report.install = { command: line, ok: done.status === 0, ...(done.status === 0 ? {} : { tail: tail(done.stderr || done.stdout) }) }
  if (done.status !== 0) finish()
  // An installer adds its folder to the PATH of terminals opened from then on, as the app's own
  // is: this process still has the one it started with.
  const path = newTerminalPath()
  if (path) env[Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'] = path
}

const inApp = acpCommandLine(agent, '')
const command = inApp ? inApp.command : spec.acp[0]
const args = inApp ? [...inApp.args] : spec.acp.slice(1)
report.command = [command, ...args].join(' ')
report.runByApp = !!inApp
const version = run([command, '--version'].join(' '))
report.version = (version.stdout || version.stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 120) ?? null

report.list = await listAsHistoryDoes()

const folder = mkdtempSync(join(tmpdir(), 'acp-check-'))
child = start(command, args, { cwd: folder, env: { ...env, ...(inApp?.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000) })
const waiting = new Map()
const over = (how) => {
  ended = how
  for (const answered of waiting.values()) answered({ gone: true })
  waiting.clear()
}
child.on('exit', (code, signal) => over({ code, signal }))
child.on('error', (err) => over({ error: err.message }))
// What is written to a program that has ended is lost; `over` tells of it.
child.stdin.on('error', () => {})
let updates = 0
const kinds = {}
let reply = ''
let buffer = ''
child.stdout.on('data', (d) => {
  buffer += d
  let at
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim()
    buffer = buffer.slice(at + 1)
    if (!line) continue
    let message
    try { message = JSON.parse(line) } catch { continue }
    if (message.id !== undefined && waiting.has(message.id) && !message.method) {
      waiting.get(message.id)(message)
      waiting.delete(message.id)
    } else if (message.method && message.id !== undefined) {
      // The agent asks something of the app (a permission, a file): the check offers nothing.
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Not offered by this check' } }) + '\n')
    } else if (message.method) {
      updates++
      const update = message.params?.update
      if (message.method === 'session/update' && update?.sessionUpdate) {
        kinds[update.sessionUpdate] = (kinds[update.sessionUpdate] ?? 0) + 1
        if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') reply += update.content.text
      }
    }
  }
})
let nextId = 0
const ask = (method, params, ms) => new Promise((resolve) => {
  const id = nextId++
  const timer = setTimeout(() => { waiting.delete(id); resolve({ timeout: ms }) }, ms)
  waiting.set(id, (m) => { clearTimeout(timer); resolve(m) })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
})

// What the app sends (packages/core/src/acp.ts).
const hello = await ask('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }, 120_000)
report.initialize = answer(hello, (r) => ({
  protocolVersion: r.protocolVersion,
  agentInfo: r.agentInfo,
  agentCapabilities: r.agentCapabilities,
  authMethods: (r.authMethods ?? []).map((m) => ({ id: m.id, name: m.name, ...(m.type ? { type: m.type } : {}) })),
}))
if (!hello.timeout && !hello.gone && !hello.error) {
  const opened = await ask('session/new', { cwd: folder, mcpServers: [] }, 120_000)
  report.sessionNew = answer(opened, (r) => ({
    opened: true,
    modes: r.modes ? { current: r.modes.currentModeId, available: (r.modes.availableModes ?? []).map((m) => m.id) } : undefined,
    models: r.models ? { current: r.models.currentModelId, available: (r.models.availableModels ?? []).map((m) => m.modelId).slice(0, 30) } : undefined,
    configOptions: (r.configOptions ?? []).map((o) => ({ id: o.id, type: o.type, current: o.currentValue, values: (o.options ?? []).map((v) => v.value).slice(0, 30) })),
  }))
  // A sign-in or a set-up asked for: what the app would say to the user.
  if (opened.error) report.appSays = acpSignInWords(agent) ?? acpSetupWords(agent, `${opened.error.message}: ${JSON.stringify(opened.error.data ?? '')}`) ?? null
  // One turn of a conversation, where the session opened with no sign-in.
  if (rest.includes('--talk') && opened.result?.sessionId) {
    const asked = 'Reply with exactly one word: pong'
    const t = Date.now()
    const turn = await ask('session/prompt', { sessionId: opened.result.sessionId, prompt: [{ type: 'text', text: asked }] }, 240_000)
    report.talk = { asked, ...answer(turn, (r) => ({ stopReason: r.stopReason })), seconds: Math.round((Date.now() - t) / 100) / 10, reply: reply.trim().slice(0, 500), updates: kinds }
  }
}
report.updates = updates
finish()

/**
 * Starts the CLI for its list of sessions as the app does (apps/desktop/src/main/acpHistory.ts), and
 * looks at what that leaves. Only the program itself is ended, as there: a helper of its own that
 * outlives it is what this is to find.
 */
async function listAsHistoryDoes() {
  const PAUSE_MS = 3000
  const listEnv = { ...env, ...(inApp?.env ?? {}) }
  const opened = join(mkdtempSync(join(tmpdir(), 'acp-opened-')), 'opened.txt')
  if (!windows) standInForBrowsers(listEnv, opened)
  const program = directProgram(command, listEnv)
  if (!program) return { skipped: 'the app could not start this command without a shell' }
  const filesBefore = homeFiles()
  const before = processes()
  const started = Date.now()
  const one = spawn(program.file, [...program.args, ...args], { cwd: homedir(), env: listEnv, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const seconds = () => Math.round((Date.now() - started) / 100) / 10
  const said = {}
  await new Promise((resolve) => {
    const timer = setTimeout(() => { said.timeout = 'no answer in 30 s'; resolve() }, 30_000)
    let settled = false
    const end = () => { settled = true; clearTimeout(timer); resolve() }
    one.on('error', (err) => { said.gone = err.message; end() })
    one.on('exit', () => { if (!settled) said.gone = 'it ended before it answered'; end() })
    one.stdin.on('error', () => {})
    let text = ''
    one.stdout.setEncoding('utf8').on('data', (data) => {
      text += data
      const lines = text.split('\n')
      text = lines.pop()
      for (const line of lines) {
        let m
        try { m = JSON.parse(line) } catch { continue }
        if (m.method) continue
        if (m.id === 1) {
          said.helloSeconds = seconds()
          said.offered = acpListsSessions(m.result)
          if (!said.offered) return end()
          one.stdin.write(acpListSessionsLine(2) + '\n')
        } else if (m.id === 2) {
          said.seconds = seconds()
          Object.assign(said, answer(m, (r) => ({ sessions: acpListedSessions(r).sessions.length, more: !!r.nextCursor })))
          return end()
        }
      }
    })
    one.stdin.write(acpInitializeLine(1, '0.0.0') + '\n')
  })
  // Looked at before it is ended too: a browser it opened may have gone by then.
  const during = processes()
  one.stdin.end()
  if (one.exitCode === null && one.signalCode === null) one.kill()
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
  const after = processes()
  const added = (list) => [...list].filter(([pid]) => !before.has(pid)).map(([, what]) => what)
  said.running = added(during)
  said.leftRunning = added(after)
  if (!windows) said.triedToOpen = existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n') : []
  const written = [...homeFiles()].filter(([path, stamp]) => filesBefore.get(path) !== stamp).map(([path]) => path)
  said.filesWritten = { count: written.length, first: written.slice(0, 40) }
  return said
}

/** The program a command starts, found on the PATH; an npm one's .cmd is read, as the app does (pipeCommand.ts). */
function directProgram(name, env) {
  if (!windows) return { file: name, args: [] }
  const folders = (env[Object.keys(env).find((k) => k.toUpperCase() === 'PATH')] ?? '').split(delimiter).filter(Boolean)
  const path = folders.flatMap((f) => ['.exe', '.cmd'].map((e) => join(f, name + e))).find((p) => existsSync(p))
  if (!path) return null
  if (path.endsWith('.exe')) return { file: path, args: [] }
  const target = cmdShimTarget(readFileSync(path, 'utf8'))
  if (!target) return null
  return 'program' in target ? { file: join(dirname(path), target.program), args: [] } : { file: process.execPath, args: [join(dirname(path), target.script)] }
}

/** Puts programs of our own in place of those that open a page, which write down what they were asked to open. */
function standInForBrowsers(env, file) {
  const folder = mkdtempSync(join(tmpdir(), 'acp-openers-'))
  for (const name of ['xdg-open', 'open', 'sensible-browser', 'x-www-browser', 'www-browser']) {
    writeFileSync(join(folder, name), `#!/bin/sh\necho "${name} $*" >> "${file}"\n`, { mode: 0o755 })
  }
  env.PATH = folder + delimiter + env.PATH
  env.BROWSER = join(folder, 'xdg-open')
}

/** What is running now, by process ID, without the program that lists it. */
function processes() {
  const listed = windows
    ? spawnSync('pwsh', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)" }'], { encoding: 'utf8', windowsHide: true })
    : spawnSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
  const found = new Map()
  for (const line of listed.stdout.split(/\r?\n/)) {
    const [, pid, parent, what] = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/) ?? []
    if (pid && Number(pid) !== listed.pid && Number(parent) !== listed.pid) found.set(pid, what.trim().slice(0, 200))
  }
  return found
}

/** The files under the home folder, each with when it was written and its size. */
function homeFiles() {
  const found = new Map()
  const walk = (folder, depth) => {
    let entries
    try { entries = readdirSync(folder, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        // This repository, and the runner's own files, are in the home folder on some systems.
        if (depth < 8 && entry.name !== 'node_modules' && !/^(work|runners|actions-runner|Temp)$/.test(entry.name)) walk(path, depth + 1)
      } else if (entry.isFile()) {
        try {
          const { mtimeMs, size } = statSync(path)
          found.set(relative(homedir(), path), `${mtimeMs} ${size}`)
        } catch { /* It has just gone. */ }
      }
    }
  }
  walk(homedir(), 0)
  return found
}

/** The PATH a terminal opened now would have. */
function newTerminalPath() {
  if (windows) return run("[Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path").stdout?.trim()
  // A terminal opens a login shell on macOS and not on Linux; each reads files of its own. The marks
  // keep out whatever else those print.
  const said = spawnSync(process.env.SHELL || 'bash', [process.platform === 'darwin' ? '-lic' : '-ic', 'printf "<PATH>%s</PATH>" "$PATH"'], { encoding: 'utf8', env, timeout: 30_000 })
  return said.stdout?.match(/<PATH>([^]*)<\/PATH>/)?.[1]
}

function answer(m, read) {
  if (m.timeout) return { timeout: `no answer in ${m.timeout / 1000} s` }
  if (m.gone) return { gone: 'it ended before it answered' }
  if (m.error) return { error: { code: m.error.code, message: String(m.error.message).slice(0, 300), ...(m.error.data ? { data: JSON.stringify(m.error.data).slice(0, 300) } : {}) } }
  return read(m.result ?? {})
}

function tail(text) {
  return String(text ?? '').trim().split(/\r?\n/).slice(-15).join('\n').slice(-2000)
}

function finish() {
  if (child && !ended) {
    if (windows && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
    else child.kill('SIGKILL')
  }
  if (stderr.trim()) report.stderrTail = tail(stderr)
  if (ended) report.ended = ended
  const json = JSON.stringify(report, null, 2)
  console.log(json)
  if (outFile) writeFileSync(outFile, json + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(report))
  // The run fails when the CLI could not be installed, or did not answer a hello: what it says to one is for reading.
  process.exit(report.install?.ok === false || report.initialize?.timeout || report.initialize?.gone ? 1 : 0)
}

function summary(r) {
  const row = (name, value) => `| ${name} | ${String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')} |\n`
  const said = (x) => !x ? '—' : x.error ? `error ${x.error.code}: ${x.error.message}` : x.timeout ?? x.gone ?? x.skipped ?? 'answered'
  let s = `## ${r.agent} on ${r.platform}\n\n| | |\n| --- | --- |\n`
  s += row('Install', r.install ? (r.install.skipped ?? `${r.install.command} → ${r.install.ok ? 'ok' : 'failed'}`) : 'not asked')
  s += row('Version', r.version)
  s += row('ACP command', `\`${r.command ?? '—'}\`${r.runByApp ? ' (the app\'s)' : ' (from the ACP registry; the app does not run it in a chat yet)'}`)
  s += row('initialize', said(r.initialize))
  if (r.initialize && !r.initialize.error && !r.initialize.timeout) {
    s += row('Protocol version', r.initialize.protocolVersion)
    s += row('Agent', r.initialize.agentInfo ? `${r.initialize.agentInfo.name} ${r.initialize.agentInfo.version ?? ''}` : '—')
    s += row('Can', JSON.stringify(r.initialize.agentCapabilities ?? {}))
    s += row('Sign-in methods', (r.initialize.authMethods ?? []).map((m) => `${m.id}${m.type ? ` (${m.type})` : ''}`).join(', ') || 'none listed')
  }
  if (r.list) {
    s += row('session/list', r.list.offered === false ? 'not offered' : said(r.list))
    if (r.list.seconds) s += row('Answered in', `${r.list.seconds} s (its hello in ${r.list.helloSeconds} s)`)
    if (r.list.leftRunning) s += row('Left running', r.list.leftRunning.join('\n') || 'nothing')
    if (r.list.triedToOpen) s += row('Tried to open', r.list.triedToOpen.join('\n') || 'nothing')
    if (r.list.filesWritten) s += row(`Files written (${r.list.filesWritten.count})`, r.list.filesWritten.first.join('\n') || 'none')
  }
  s += row('session/new', said(r.sessionNew))
  if (r.sessionNew?.opened) {
    s += row('Modes', JSON.stringify(r.sessionNew.modes ?? null))
    s += row('Models', JSON.stringify(r.sessionNew.models ?? null))
    s += row('Config options', JSON.stringify(r.sessionNew.configOptions ?? []))
  }
  if ('appSays' in r) s += row('The app says', r.appSays ?? 'nothing of its own for this agent')
  if (r.talk) {
    s += row('Asked', r.talk.asked)
    s += row('Turn', r.talk.error || r.talk.timeout ? said(r.talk) : `${r.talk.stopReason} in ${r.talk.seconds} s`)
    s += row('Reply', r.talk.reply || '(none)')
    s += row('Updates', JSON.stringify(r.talk.updates))
  }
  if (r.stderrTail) s += `\n<details><summary>Its error output</summary>\n\n\`\`\`\n${r.stderrTail}\n\`\`\`\n</details>\n`
  return s + '\n'
}

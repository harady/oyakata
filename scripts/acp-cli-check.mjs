// Checks a coding agent's real CLI as the app would run it in a chat, up to where it asks for a
// sign-in: installs it the way its makers say to, starts its ACP server, says hello (`initialize`)
// and opens a session (`session/new`) in an empty folder, and writes down what it answered. Nothing
// is signed in and no key is given, so a CLI that needs one says so, as it would to a new user.
//
// Run by the "Agent CLI check" workflow on a GitHub runner, started by hand. Not on your own
// computer: it installs the CLI where it runs.
//
// With --talk, an agent that opens a session unsigned (OpenCode, with its free models) is also sent one
// message, and its reply is written down: a whole turn of a real conversation, with no key.
//
//   node scripts/acp-cli-check.mjs <agent> [--install] [--talk] [--out report.json]

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acpCommandLine, acpSignInWords } from '../packages/core/src/acpAgents.ts'

const windows = process.platform === 'win32'

/**
 * How each CLI is installed, from its makers' own pages, and its ACP command as the ACP registry
 * (github.com/agentclientprotocol/registry) gives it, for an agent the app does not run in a chat yet.
 * An agent the app runs is checked with the app's own command (acpCommandLine) instead.
 */
const AGENTS = {
  copilot: { install: 'npm install --global @github/copilot', version: ['--version'], acp: ['copilot', '--acp'] },
  opencode: { install: 'npm install --global opencode-ai', version: ['--version'], acp: ['opencode', 'acp'] },
  gemini: { install: 'npm install --global @google/gemini-cli', version: ['--version'], acp: ['gemini', '--acp'] },
  cursor: { install: { unix: 'curl https://cursor.com/install -fsS | bash' }, version: ['--version'], acp: ['cursor-agent', 'acp'] },
  kimi: { install: { unix: 'curl -fsSL https://code.kimi.ai/kimi-code/install.sh | bash', windows: 'irm https://code.kimi.ai/kimi-code/install.ps1 | iex' }, version: ['--version'], acp: ['kimi', 'acp'] },
  qwen: { install: 'npm install --global @qwen-code/qwen-code@latest', version: ['--version'], acp: ['qwen', '--acp'] },
  kilo: { install: 'npm install --global @kilocode/cli', version: ['--version'], acp: ['kilo', 'acp'] },
  cline: { install: 'npm install --global cline', version: ['--version'], acp: ['cline', '--acp'] },
  muse: { install: { unix: 'curl -fsSL https://dev.meta.ai/install.sh | bash', windows: 'irm https://dev.meta.ai/install.ps1 | iex' }, version: ['--version'], acp: ['muse', 'acp'] },
  kiro: { install: { unix: 'curl -fsSL https://cli.kiro.dev/install | bash' }, version: ['--version'], acp: ['kiro-cli', 'acp'] },
  auggie: { install: 'npm install --global @augmentcode/auggie', version: ['--version'], acp: ['auggie', '--acp'] },
  droid: { install: 'npm install --global droid', version: ['--version'], acp: ['droid', 'exec', '--output-format', 'acp'] },
  goose: { install: { unix: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash' }, version: ['--version'], acp: ['goose', 'acp'] },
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
  const line = typeof spec.install === 'string' ? spec.install : spec.install[windows ? 'windows' : 'unix']
  if (!line) {
    report.install = { skipped: `no install for ${process.platform} on its makers' pages` }
    finish()
  }
  const done = run(line)
  report.install = { command: line, ok: done.status === 0, ...(done.status === 0 ? {} : { tail: tail(done.stderr || done.stdout) }) }
  if (done.status !== 0) finish()
}

const inApp = acpCommandLine(agent, '')
const command = inApp ? inApp.command : spec.acp[0]
const args = inApp ? [...inApp.args] : spec.acp.slice(1)
report.command = [command, ...args].join(' ')
report.runByApp = !!inApp
const version = run([command, ...spec.version].join(' '))
report.version = (version.stdout || version.stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 120) ?? null

const folder = mkdtempSync(join(tmpdir(), 'acp-check-'))
child = start(command, args, { cwd: folder, env: { ...env, ...(inApp?.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000) })
child.on('exit', (code, signal) => { ended = { code, signal } })
child.on('error', (err) => { ended = { error: err.message } })

const waiting = new Map()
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
if (!hello.timeout && !hello.error) {
  const opened = await ask('session/new', { cwd: folder, mcpServers: [] }, 120_000)
  report.sessionNew = answer(opened, (r) => ({
    opened: true,
    modes: r.modes ? { current: r.modes.currentModeId, available: (r.modes.availableModes ?? []).map((m) => m.id) } : undefined,
    models: r.models ? { current: r.models.currentModelId, available: (r.models.availableModels ?? []).map((m) => m.modelId).slice(0, 30) } : undefined,
    configOptions: (r.configOptions ?? []).map((o) => ({ id: o.id, type: o.type, current: o.currentValue, values: (o.options ?? []).map((v) => v.value).slice(0, 30) })),
  }))
  // A sign-in asked for: what the app would say to the user.
  if (opened.error) report.appSays = acpSignInWords(agent) ?? null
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

function answer(m, read) {
  if (m.timeout) return { timeout: `no answer in ${m.timeout / 1000} s` }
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
  process.exit(0)
}

function summary(r) {
  const row = (name, value) => `| ${name} | ${String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')} |\n`
  const said = (x) => !x ? '—' : x.error ? `error ${x.error.code}: ${x.error.message}` : x.timeout ?? x.skipped ?? 'answered'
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

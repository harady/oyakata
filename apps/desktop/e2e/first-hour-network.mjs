// Starts an installed Oyakata as a person would (no test flags, its own data folder), keeps it
// running for a while, and writes down every host it reached: from Chromium's own network log,
// which covers the app's windows and its main process, and from the operating system's list of
// connections of the app and every process it started, looked at every few seconds.
//
//   node first-hour-network.mjs --exe <app> --minutes 10 --label <name> --out <folder> [--no-track] [--allow "<hosts>"]
//
// Only the names of hosts, ports and the minute they were first seen are written; no request is kept.
// With --allow, it fails when the network log names a host not among them (see first-hour-network.yml).
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const exe = opt('--exe')
const minutes = Number(opt('--minutes') ?? '60')
const label = opt('--label') ?? 'run'
const out = opt('--out') ?? '.'
const noTrack = args.includes('--no-track')
if (!exe || !(minutes > 0)) throw new Error('Expected --exe and --minutes')
mkdirSync(out, { recursive: true })

const netLog = join(out, `${label}.netlog.json`)
const env = { ...process.env }
// The checks of a test machine that keep usage counts back: a person's computer has none of them.
for (const name of ['CI', 'GITHUB_ACTIONS', 'NODE_ENV', 'NODE_TEST_CONTEXT', 'OYAKATA_HIDDEN', 'OYAKATA_USER_DATA', 'DO_NOT_TRACK', 'OYAKATA_TELEMETRY_DISABLED']) delete env[name]
if (noTrack) env.DO_NOT_TRACK = '1'

const started = Date.now()
const app = spawn(exe, [`--log-net-log=${netLog}`, '--net-log-capture-mode=Default'], { env, stdio: 'ignore', detached: process.platform !== 'win32' })
console.log(`[${label}] started ${exe} as ${app.pid}${noTrack ? ' with DO_NOT_TRACK=1' : ''}, for ${minutes} min`)

/** Every process under the app's, by its parent. */
function tree() {
  const rows = process.platform === 'win32'
    ? execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }'], { encoding: 'utf8' })
    : execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' })
  const parent = new Map(), name = new Map()
  for (const line of rows.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) { parent.set(Number(m[1]), Number(m[2])); name.set(Number(m[1]), m[3].trim()) }
  }
  const mine = new Set([app.pid])
  for (let grew = true; grew;) {
    grew = false
    for (const [pid, ppid] of parent) if (!mine.has(pid) && mine.has(ppid)) { mine.add(pid); grew = true }
  }
  return { mine, name }
}

/** Remote ends of the connections of those processes: [pid, address, port]. */
function connections(mine) {
  const found = []
  if (process.platform === 'win32') {
    const text = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      'Get-NetTCPConnection | ForEach-Object { "$($_.OwningProcess) $($_.RemoteAddress) $($_.RemotePort)" }; Get-NetUDPEndpoint | ForEach-Object { "$($_.OwningProcess) udp:$($_.LocalAddress) $($_.LocalPort)" }'], { encoding: 'utf8' })
    for (const line of text.split(/\r?\n/)) {
      const [pid, address, port] = line.trim().split(/\s+/)
      if (mine.has(Number(pid)) && address && !address.startsWith('udp:')) found.push([Number(pid), address, port])
    }
  } else if (process.platform === 'linux') {
    const text = execFileSync('ss', ['-tunapH'], { encoding: 'utf8' })
    for (const line of text.split('\n')) {
      const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1]))
      if (!pids.some((p) => mine.has(p))) continue
      const cols = line.trim().split(/\s+/)
      const peer = cols[5] ?? ''
      const at = peer.lastIndexOf(':')
      found.push([pids.find((p) => mine.has(p)), peer.slice(0, at).replace(/^\[|\]$/g, ''), peer.slice(at + 1)])
    }
  } else {
    let text = ''
    try { text = execFileSync('lsof', ['-nP', '-i', '-a', '-p', [...mine].join(',')], { encoding: 'utf8' }) } catch (e) { text = e.stdout ?? '' }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      const m = /->(\[?[^\]]+\]?|[^:]+):(\d+)/.exec(cols[8] ?? '')
      if (m) found.push([Number(cols[1]), m[1].replace(/^\[|\]$/g, ''), m[2]])
    }
  }
  return found
}

const seen = new Map()
let ended = false
let endedEarly = false
app.on('exit', (code) => { ended = true; console.log(`[${label}] the app ended by itself (${code}) after ${Math.round((Date.now() - started) / 1000)} s`) })
while (!ended && Date.now() - started < minutes * 60_000) {
  try {
    const { mine, name } = tree()
    for (const [pid, address, port] of connections(mine)) {
      const key = `${address}:${port} ${name.get(pid) ?? pid}`
      if (!seen.has(key)) seen.set(key, Math.round((Date.now() - started) / 60_000))
    }
  } catch (e) { console.log(`[${label}] could not look: ${e.message.split('\n')[0]}`) }
  await sleep(3000)
}
endedEarly = ended

// Close it as a person would, so that its network log ends whole.
if (!ended) {
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T']) } catch { /* Forced below. */ }
  } else {
    try { process.kill(app.pid, 'SIGTERM') } catch { /* Gone. */ }
  }
  for (let i = 0; i < 30 && !ended; i++) await sleep(1000)
  if (!ended) {
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F']) } catch { /* Gone. */ } }
    else { try { process.kill(-app.pid, 'SIGKILL') } catch { /* Gone. */ } }
    await sleep(2000)
  }
}

// The hosts in the network log, with the minute each was first asked for.
const hosts = new Map()
let events = []
if (existsSync(netLog)) {
  let text = readFileSync(netLog, 'utf8')
  let log
  try { log = JSON.parse(text) } catch {
    const last = text.lastIndexOf('},')
    try { log = JSON.parse(text.slice(0, last + 1) + ']}') } catch { log = { events: [] } }
  }
  events = Array.isArray(log.events) ? log.events : []
  const first = events.length ? Number(events[0].time) : 0
  const note = (host, time) => {
    host = host.toLowerCase()
    const minute = Math.max(0, Math.round((Number(time) - first) / 60_000))
    if (!hosts.has(host) || hosts.get(host) > minute) hosts.set(host, minute)
  }
  for (const event of events) {
    const p = event.params
    if (!p) continue
    for (const value of [p.url, p.original_url, p.host, p.host_and_port, p.server, p.proxy_server].filter((v) => typeof v === 'string')) {
      const m = /^(?:[a-z]+:\/\/)?([^/:\s]+|\[[^\]]+\])/i.exec(value)
      if (m && /[a-z]/i.test(m[1]) && !/^(chrome|devtools|data|blob|file|about|oyakata[a-z-]*)$/i.test(m[1])) note(m[1], event.time)
    }
  }
  console.log(`[${label}] ${events.length} events in the network log`)
}

const lines = [`# ${label}: ${process.platform}, ${minutes} min${noTrack ? ', DO_NOT_TRACK=1' : ''}`, '', '## Hosts in the network log (first minute)', '']
for (const [host, minute] of [...hosts].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))) lines.push(`- ${host} (${minute})`)
lines.push('', '## Connections of the app and its processes (first minute)', '')
for (const [key, minute] of [...seen].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))) lines.push(`- ${key} (${minute})`)
// Hosts docs/privacy.md does not list for this run: a name, or `*.` and the domain under which any name goes.
const allowed = (opt('--allow') ?? '').split(/\s+/).filter(Boolean)
const listed = (host) => allowed.some((a) => (a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a))
const unlisted = allowed.length ? [...hosts.keys()].filter((host) => !listed(host)).sort() : []
if (unlisted.length) lines.push('', '## Not in the list of what the app sends', '', ...unlisted.map((host) => `- ${host}`))
writeFileSync(join(out, `${label}.md`), lines.join('\n') + '\n')
console.log(lines.join('\n'))
if (unlisted.length) {
  console.log(`::error::${label}: reached ${unlisted.join(', ')}, which the list of what the app sends does not name`)
  process.exitCode = 1
}
// A run that did not watch the app for its whole time, or read nothing of it, says nothing of what it reaches.
const unwatched = endedEarly ? `the app ended after ${Math.round((Date.now() - started) / 1000)} s, before the ${minutes} min`
  : !events.length ? 'the network log is missing, empty or could not be read'
    : !hosts.size ? 'the network log names no host, not even the one updates come from'
      : null
if (unwatched) {
  console.log(`::error::${label}: ${unwatched}, so nothing was checked`)
  process.exitCode = 1
}

// What the main process does while an app with many sessions opens and its agents start again, as
// after an update that replaces the session host: every session with a conversation of its own, a
// few of them very long, the agents of the open workbenches started in turn. The main process is
// profiled from its first line, so that what keeps it busy can be named, not guessed.
//
// It says how busy it was in each second, how long it was held up without a break, and which
// functions took the time (their own, and with what they call). The profile itself is kept too.
//
// No real agent is started. Not part of pnpm e2e.
//
//   pnpm build && node e2e/perf-start.mjs [--sessions 129] [--started 30] [--seconds 30] [--longest-mb 60] [--out <folder>]

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const option = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? otherwise : process.argv[at + 1]
}
const SESSIONS = Number(option('sessions', '129'))
const STARTED = Number(option('started', '30'))
const SECONDS = Number(option('seconds', '30'))
const MB = Number(option('longest-mb', '60'))
const PER_BENCH = 5
const begun = Date.now()
const step = (what) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s: ${what}`)
const out = resolve(option('out', join(appDir, '../..', '.scratch', 'start')))
if (![SESSIONS, STARTED, SECONDS].every((n) => Number.isInteger(n) && n > 0) || STARTED > SESSIONS) throw new Error('Whole numbers above zero, and no more started than there are.')
mkdirSync(out, { recursive: true })

const userData = mkdtempSync(join(tmpdir(), 'oyakata-start-'))
const work = join(userData, 'work')
const claudeConfig = join(userData, 'claude-config')
const projects = join(claudeConfig, 'projects')
const startsLog = join(userData, 'starts.log')
mkdirSync(work)

// The stand-in: a chat with no terminal (stream-json), telling the app's hooks that it started.
const standIn = join(userData, 'agent.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
appendFileSync(${JSON.stringify(startsLog)}, Date.now() + '\\n')
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--resume') ?? value('--session-id')
let hooks = {}
try { hooks = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} } catch {}
const url = hooks.SessionStart?.[0]?.hooks?.[0]?.url
if (url) fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'SessionStart', session_id: id, source: 'resume' }) }).catch(() => {})
const send = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
if (args.includes('-p')) send({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: ['compact'] })
let rest = ''
process.stdin.setEncoding('utf8')
process.stdin.on('end', () => process.exit(0))
process.stdin.on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; rest = rest.slice(i + 1)) {
    try {
      const m = JSON.parse(rest.slice(0, i))
      if (m.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
    } catch {}
  }
})
`,
)

// Conversations as months of work leave them: a few very long, many short, and those of sessions long gone.
const conversation = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const sizeMB = (i) => (i < 3 || i === 21 ? MB : i % 5 === 0 ? 20 : i % 2 === 0 ? 3 : 0.7)
const turn = (t, tag) =>
  [
    { type: 'user', uuid: `${tag}u${t}`, timestamp: '2026-12-01T00:00:00.000Z', message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } },
    { type: 'assistant', uuid: `${tag}c${t}`, timestamp: '2026-12-01T00:00:01.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: `${tag}tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } },
    { type: 'user', uuid: `${tag}r${t}`, timestamp: '2026-12-01T00:00:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${tag}tool_${t}`, content: 'export const value = 1 // a line of the file as it was read\n'.repeat(60) }] } },
    { type: 'assistant', uuid: `${tag}a${t}`, timestamp: '2026-12-01T00:00:03.000Z', message: { role: 'assistant', model: 'stand-in', usage: { input_tokens: 2, cache_read_input_tokens: 90000, output_tokens: 90 }, content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file**.` }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n'
// Where Claude Code keeps the conversations of a folder: its path with all but letters and digits as dashes.
const project = join(projects, work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(project, { recursive: true })
for (let i = 0; i < SESSIONS; i++) {
  const fd = openSync(join(project, `${conversation(i)}.jsonl`), 'w')
  for (let size = 0, t = 0; size < sizeMB(i) * 2 ** 20; ) {
    let part = ''
    while (part.length < 2 ** 20 && size + part.length < sizeMB(i) * 2 ** 20) part += turn(t++, `s${i}`)
    writeSync(fd, part)
    size += part.length
  }
  closeSync(fd)
}
for (let p = 0; p < 200; p++) {
  const dir = join(projects, `C--work-old-project-${p}`)
  mkdirSync(dir)
  for (let f = 0; f < 10; f++) writeFileSync(join(dir, `11111111-0000-4000-8000-${String(p * 10 + f).padStart(12, '0')}.jsonl`), turn(0, `o${p}_${f}`))
}

step('the conversations are written')
const sessions = Array.from({ length: SESSIONS }, (_, i) => ({ id: `s_${i}`, vendor: 'claude', cwd: work, title: `Agent ${i + 1}`, createdAt: i + 1, lastActiveAt: Date.now() - i * 60_000, vendorSessionId: conversation(i), view: 'chat', chatOnly: true }))
const workbenches = Array.from({ length: Math.ceil(STARTED / PER_BENCH) }, (_, b) => {
  const ids = sessions.slice(b * PER_BENCH, Math.min((b + 1) * PER_BENCH, STARTED)).map((s) => s.id)
  const children = ids.map((id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id }))
  return { id: `wb_${b}`, name: `Bench ${b + 1}`, layout: children.length === 1 ? children[0] : { kind: 'split', id: `sp_${b}`, direction: 'row', sizes: children.map(() => 1 / children.length), children } }
})
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb_0', settings: { commands: { claude: `node '${standIn}'` } } }))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const got = await test()
    if (got) return got
  }
  return null
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
// Read before the app's own code: the profile starts at its first line, and is written by the process itself.
const profileFile = join(out, 'main.cpuprofile')
rmSync(profileFile, { force: true })
const watcher = join(userData, 'watcher.cjs')
writeFileSync(
  watcher,
  `const { Session } = require('node:inspector')
const { renameSync, writeFileSync } = require('node:fs')
const s = new Session()
s.connect()
s.post('Profiler.enable')
s.post('Profiler.setSamplingInterval', { interval: 1000 })
s.post('Profiler.start')
// Each quarter of a second: how late it came, and the CPU of this thread and of the whole process (its workers too).
const looks = []
let due = performance.now() + 250
let own = process.threadCpuUsage?.()
let all = process.cpuUsage()
setInterval(() => {
  const now = performance.now()
  const nowOwn = process.threadCpuUsage?.()
  const nowAll = process.cpuUsage()
  const ms = (a, b) => (a && b ? Math.round((a.user + a.system - b.user - b.system) / 1000) : null)
  looks.push({ at: Math.round(now), late: Math.round(now - due), own: ms(nowOwn, own), all: ms(nowAll, all) })
  due = now + 250
  own = nowOwn
  all = nowAll
}, 250)
setTimeout(() => s.post('Profiler.stop', (error, r) => {
  const file = ${JSON.stringify(profileFile)}
  writeFileSync(file + '.part', JSON.stringify(error ? { error: error.message } : { ...r.profile, looks }))
  renameSync(file + '.part', file)
}), ${SECONDS * 1000})
`,
)
const app = spawn(createRequire(join(appDir, 'package.json'))('electron'), ['-r', watcher, appDir], {
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
  stdio: 'ignore',
})
const startedAt = Date.now()
let ended = false
app.once('exit', (code, signal) => {
  ended = true
  step(`the app ended (${code ?? signal})`)
})
step('the app starts')
let failed = false
try {
  await until(() => ended || existsSync(profileFile), (SECONDS + 40) * 1000)
  if (!existsSync(profileFile)) throw new Error('The main process wrote no profile')
  const profile = JSON.parse(readFileSync(profileFile, 'utf8'))
  if (profile.error) throw new Error(profile.error)
  const starts = existsSync(startsLog) ? readFileSync(startsLog, 'utf8').trim().split('\n').map((l) => ((Number(l) - startedAt) / 1000).toFixed(1)) : []
  const text = report(profile, starts)
  writeFileSync(join(out, 'report.txt'), text)
  console.log(text)
  failed = starts.length === 0
} finally {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { windowsHide: true })
  else app.kill('SIGKILL')
  // The session host runs on by itself, with the agents it started.
  try {
    const host = JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
    if (host && process.platform === 'win32') spawnSync('taskkill', ['/pid', String(host), '/t', '/f'], { windowsHide: true })
    else if (host) process.kill(host, 'SIGTERM')
  } catch {
    // None was started.
  }
  await wait(1500)
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    console.log(`could not remove ${userData}`)
  }
}
process.exit(failed ? 1 : 0)

function bySecond(looks, key, join) {
  const seconds = []
  for (const l of looks) {
    const s = Math.floor((l.at - looks[0].at) / 1000)
    seconds[s] = join(seconds[s] ?? 0, l[key] ?? 0)
  }
  return Array.from(seconds, (v) => v ?? 0).join(' ')
}

function report(profile, starts) {
  const node = new Map(profile.nodes.map((x) => [x.id, x]))
  const parent = new Map()
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id)
  const name = (x) => `${x.callFrame.functionName || '(anonymous)'} ${x.callFrame.url.split('/').at(-1)}:${x.callFrame.lineNumber + 1}`
  const own = new Map()
  const whole = new Map()
  const perSecond = []
  const add = (map, key, us) => map.set(key, (map.get(key) ?? 0) + us)
  let at = 0
  let held = 0
  let longest = { ms: 0, at: 0 }
  profile.samples.forEach((id, i) => {
    const us = Math.max(0, profile.timeDeltas[i] ?? 0)
    at += us
    const x = node.get(id)
    const second = Math.floor(at / 1e6)
    perSecond[second] ??= 0
    if (['(idle)', '(program)', '(root)'].includes(x.callFrame.functionName)) {
      held = 0
      return
    }
    held += us
    if (held / 1000 > longest.ms) longest = { ms: held / 1000, at: at / 1e6 }
    perSecond[second] += us
    add(own, name(x), us)
    const seen = new Set()
    for (let p = id; p !== undefined; p = parent.get(p)) seen.add(name(node.get(p)))
    for (const key of seen) add(whole, key, us)
  })
  const top = (map, most) => [...map].sort((a, b) => b[1] - a[1]).slice(0, most).map(([k, us]) => `  ${String(Math.round(us / 1000)).padStart(7)} ms  ${k}`).join('\n')
  const busy = perSecond.reduce((a, b) => a + (b ?? 0), 0) / 1e6
  return [
    `The main process as ${SESSIONS} sessions open, ${STARTED} of them started (${starts.length} did, at ${starts.join(' ')} s)`,
    `Busy ${busy.toFixed(1)} s of ${SECONDS} s; the longest without a break ${Math.round(longest.ms)} ms, ending at ${longest.at.toFixed(1)} s`,
    `Busy in each second, %: ${Array.from(perSecond, (us) => Math.round((us ?? 0) / 1e4)).join(' ')}`,
    'Each second: CPU of the main thread, of the whole process with its workers (ms), and the latest it answered (ms):',
    `  main    ${bySecond(profile.looks, 'own', (a, b) => a + b)}`,
    `  process ${bySecond(profile.looks, 'all', (a, b) => a + b)}`,
    `  late    ${bySecond(profile.looks, 'late', Math.max)}`,
    'Own time:',
    top(own, 40),
    'With what they call:',
    top(whole, 90),
    '',
  ].join('\n')
}

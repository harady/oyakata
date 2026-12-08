// What hours of work do to the app: twenty sessions (half chats with no terminal, half in
// terminals) of a stand-in agent, kept busy with messages for hours, the workbenches switched now
// and then. Every few minutes it writes down the memory, handles and CPU of each kind of process,
// what the main process has waiting (timers and the like) and how long it was held up, and the
// page's elements and event listeners. At the end it says what kept growing. Windows only.
//
// No real agent is started. It runs for hours, so it takes no turn among the checks (turn.mjs):
// run it on a computer that has the time. A file named `stop` in the output folder ends it early.
//
//   pnpm build && node e2e/perf-soak.mjs [--hours 6] [--sample-seconds 300] [--message-seconds 5] [--out <folder>]
//   node e2e/perf-soak.mjs --report <output folder>     (the table again, from what was written)

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const option = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? otherwise : process.argv[at + 1]
}

if (option('report')) {
  console.log(report(resolve(option('report'))))
  process.exit(0)
}
if (process.platform !== 'win32') throw new Error('The soak measure reads Windows processes.')

const HOURS = Number(option('hours', '6'))
const SAMPLE_MS = Number(option('sample-seconds', '300')) * 1000
const MESSAGE_MS = Number(option('message-seconds', '5')) * 1000
// Between sessions, under the app's limit of five a minute.
const MAIL_MS = 15_000
const SWITCH_MS = 120_000
const BENCHES = 5
const out = resolve(option('out', join(appDir, '../..', '.scratch', 'soak')))
if (!(HOURS > 0 && SAMPLE_MS > 0 && MESSAGE_MS > 0)) throw new Error('Hours and intervals must be above zero.')
mkdirSync(out, { recursive: true })
for (const name of ['samples.jsonl', 'stop']) rmSync(join(out, name), { force: true })

// A prefix of its own: the checks end what they find left over under theirs.
const userData = mkdtempSync(join(tmpdir(), 'oyakata-soak-'))
const claudeConfig = join(userData, 'claude-config')
const work = join(userData, 'work')
const turnsLog = join(userData, 'turns.log')
mkdirSync(work)

// The stand-in. With -p it speaks stream-json (a chat with no terminal); without, it draws an
// input box as Claude Code does and takes what is pasted into it. Either way a message is a turn:
// told through the app's hooks, written to a conversation file, answered with a few lines.
const standIn = join(userData, 'soak-agent.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.length === 1 && args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? randomUUID()
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'soak-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
const hooks = (() => {
  try {
    return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {}
  } catch {
    return {}
  }
})()
const hook = (name, more = {}) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (!url) return Promise.resolve()
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: file, ...more }) }).catch(() => {})
}
let last = null
const record = (type, content) => {
  const uuid = randomUUID()
  appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: last, sessionId: id, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\\n')
  last = uuid
}
const answerTo = (n) => 'Step ' + n + ' done. I moved the helper into **its own file** and kept the names.\\n\\n\`\`\`ts\\nexport function helper' + n + '(a: number, b: number) {\\n  return a + b\\n}\\n\`\`\`'
let n = 0
const toolUse = () => {
  const call = 'toolu_' + randomUUID()
  record('assistant', [{ type: 'tool_use', id: call, name: 'Read', input: { file_path: 'src/module' + (n % 37) + '.ts' } }])
  record('user', [{ type: 'tool_result', tool_use_id: call, content: 'export const value = 1 // a line of the file as it was read\\n'.repeat(20) }])
}
const turnDone = () => appendFileSync(${JSON.stringify(turnsLog)}, '.\\n')
process.stdin.setEncoding('utf8')
process.stdin.on('end', () => process.exit(0))
if (args.includes('-p')) {
  const send = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  send({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: ['compact'] })
  let rest = ''
  process.stdin.on('data', async (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type !== 'user') continue
      n++
      record('user', m.message.content)
      await hook('UserPromptSubmit', { prompt: m.message.content.map((c) => c.text ?? '').join('') })
      toolUse()
      const text = answerTo(n)
      const mid = 'msg_' + randomUUID()
      send({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
      for (const word of text.split(/(?<= )/)) {
        send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } } })
        await new Promise((r) => setTimeout(r, 100))
      }
      record('assistant', [{ type: 'text', text }])
      send({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model: 'claude-stand-in', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 2, cache_creation_input_tokens: 3000, cache_read_input_tokens: 2000, output_tokens: 90 } } })
      send({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', modelUsage: { 'claude-stand-in': { contextWindow: 200000 } } })
      await hook('Stop')
      turnDone()
    }
  })
} else {
  // Where the test asks the oyakata command as this session.
  writeFileSync(join(${JSON.stringify(userData)}, 'url.' + process.env.OYAKATA_SESSION_ID + '.txt'), process.env.OYAKATA_CLI_URL ?? '')
  const box = () => {
    const rule = '\\u2500'.repeat(process.stdout.columns || 80)
    process.stdout.write('\\r\\n' + rule + '\\u276f \\x1b[2mTry "fix typecheck errors"\\x1b[22m\\r\\n' + rule + '  [model]\\r\\n')
  }
  process.stdout.write('\\x1b[?2004hstand-in ready\\r\\n')
  box()
  process.stdout.on('resize', box)
  process.stdin.setRawMode?.(true)
  let buf = ''
  let pasted = ''
  process.stdin.on('data', async (d) => {
    buf += d
    if (buf.includes('\\x1b[200~') && !buf.includes('\\x1b[201~')) return
    const end = buf.indexOf('\\x1b[201~')
    if (end >= 0) {
      pasted = buf.slice(0, end).replace(/^[\\s\\S]*\\x1b\\[200~/, '')
      buf = buf.slice(end + 6)
      const rule = '\\u2500'.repeat(process.stdout.columns || 80)
      process.stdout.write('\\r\\n' + rule + '\\u276f ' + pasted.split(/[\\r\\n]/)[0].slice(0, 40) + '\\r\\n' + rule + '  [model]\\r\\n')
    }
    if (!buf.includes('\\r')) return
    buf = ''
    if (!pasted) return
    const prompt = pasted
    pasted = ''
    n++
    record('user', [{ type: 'text', text: prompt }])
    await hook('UserPromptSubmit', { prompt })
    toolUse()
    for (let line = 0; line < 40; line++) {
      process.stdout.write('\\x1b[32m  ok\\x1b[0m src/module' + line + '.ts checked, step ' + n + '\\r\\n')
      await new Promise((r) => setTimeout(r, 50))
    }
    record('assistant', [{ type: 'text', text: answerTo(n) }])
    process.stdout.write('\\r\\nStep ' + n + ' done.\\r\\n')
    await hook('Stop')
    box()
    turnDone()
  })
}
`,
)

// Each workbench holds two chats and two terminals side by side.
const sessions = []
const workbenches = Array.from({ length: BENCHES }, (_, b) => {
  const panes = [0, 1, 2, 3].map((p) => {
    const chat = p < 2
    const id = `s_${b}_${p}`
    sessions.push({ id, vendor: 'claude', cwd: work, title: `${chat ? 'Chat' : 'Term'} ${b + 1}${p % 2 ? 'b' : 'a'}`, createdAt: sessions.length + 1, ...(chat ? { view: 'chat', chatOnly: true } : {}) })
    return { kind: 'pane', id: `p_${b}_${p}`, sessionId: id }
  })
  return { id: `wb_${b}`, name: `Bench ${b + 1}`, layout: { kind: 'split', id: `sp_${b}`, direction: 'row', sizes: [0.25, 0.25, 0.25, 0.25], children: panes } }
})
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb_0', settings: { commands: { claude: `node '${standIn}'` } } }),
)

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const turns = () => (existsSync(turnsLog) ? statSync(turnsLog).size / 2 : 0)

const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_KEEP_SESSIONS: '0',
    OYAKATA_TRUST_ALL_FOLDERS: '1',
    CLAUDE_CONFIG_DIR: claudeConfig,
    CODEX_HOME: join(userData, 'codex-home'),
    GROK_HOME: join(userData, 'grok-home'),
    OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home'),
  },
})
const appProcess = app.process()
const appPid = appProcess.pid
let ended = null
appProcess.once('exit', (code) => (ended = code))
let pageErrors = 0
let typed = 0
let sent = 0
let refused = 0
let lastRefusal = ''

try {
  const page = await app.firstWindow()
  page.on('pageerror', () => pageErrors++)
  page.on('crash', () => (ended = 'the page crashed'))
  await page.waitForSelector('.chat', { timeout: 120_000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  // How long the main process was held up, since the last sample.
  await app.evaluate(() => {
    const delay = process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({ resolution: 20 })
    delay.enable()
    globalThis.soakDelay = delay
  })

  let bench = 0
  const show = async (b) => {
    await page.locator('.workbench', { hasText: `Bench ${b + 1}` }).first().click()
    bench = b
  }
  // Every session is shown once, so that each agent has started.
  for (let b = 0; b < BENCHES; b++) {
    await show(b)
    await wait(5000)
  }
  await show(0)
  const terminals = sessions.filter((s) => !s.chatOnly)
  const urlOf = (s) => join(userData, `url.${s.id}.txt`)
  for (const end = Date.now() + 120_000; !terminals.every((s) => existsSync(urlOf(s))); await wait(500)) {
    if (Date.now() > end) throw new Error(`Only ${terminals.filter((s) => existsSync(urlOf(s))).length} of ${terminals.length} terminal agents started.`)
  }
  // What the person at the computer types: to each session in turn, as the page sends it.
  const typeNext = async () => {
    const to = sessions[typed++ % sessions.length]
    const text = `Message ${typed}: look at the next module and tidy it.`
    if (to.chatOnly) await page.evaluate(([id, text]) => window.oyakata.streamSend(id, text, []), [to.id, text])
    else {
      await page.evaluate(([id, text]) => window.oyakata.write(id, `\x1b[200~${text}\x1b[201~`), [to.id, text])
      await wait(200)
      await page.evaluate((id) => window.oyakata.write(id, '\r'), to.id)
    }
  }
  // Messages between sessions, to each in turn. The app lets only a few through a minute, so
  // they come seldom; the terminals take turns sending, never to itself.
  const sendNext = async () => {
    const count = sent + refused
    // Half a round away from what is being typed.
    const to = sessions[(count + sessions.length / 2) % sessions.length]
    const next = terminals[count % terminals.length]
    const from = next.id === to.id ? terminals[(count + 1) % terminals.length] : next
    const args = ['session', 'send', '--to', to.title, `Message ${count + 1}: look at the next module and tidy it.`]
    // Each session has an address of its own to ask the command at.
    const answer = await fetch(readFileSync(urlOf(from), 'utf8'),{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: from.id, cwd: work, args }), signal: AbortSignal.timeout(30_000) })
      .then((r) => r.json())
      .catch((e) => ({ ok: false, error: String(e) }))
    if (answer.ok) sent++
    else {
      refused++
      lastRefusal = JSON.stringify(answer).slice(0, 300)
    }
  }

  let before = null
  const sample = async () => {
    await show(0)
    await wait(3000)
    await cdp.send('HeapProfiler.collectGarbage')
    const page_ = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const main = await app.evaluate(({ app }) => {
      const delay = globalThis.soakDelay
      const waiting = {}
      for (const kind of process.getActiveResourcesInfo()) waiting[kind] = (waiting[kind] ?? 0) + 1
      const result = {
        heapMb: process.memoryUsage().heapUsed / 1048576,
        waiting,
        delayP99Ms: delay.percentile(99) / 1e6,
        delayMaxMs: delay.max / 1e6,
        metrics: app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type })),
      }
      delay.reset()
      return result
    })
    const processes = processesOf(appPid, userData)
    const at = Date.now()
    const groups = {}
    for (const p of processes) {
      const type = main.metrics.find((m) => m.pid === p.pid)?.type
      const kind = type ? ({ Browser: 'main', Tab: 'page', GPU: 'gpu' }[type] ?? 'utility') : kindOf(p, userData)
      const g = (groups[kind] ??= { count: 0, memoryMb: 0, privateMb: 0, handles: 0, threads: 0, cpu: 0 })
      g.count++
      g.memoryMb += p.workingSet / 1048576
      g.privateMb += p.private / 1048576
      g.handles += p.handles
      g.threads += p.threads
      const was = before?.processes.get(`${p.pid}:${p.started}`)
      if (before) g.cpu += (Math.max(0, p.cpuSeconds - (was ?? 0)) / ((at - before.at) / 1000)) * 100
    }
    before = { at, processes: new Map(processes.map((p) => [`${p.pid}:${p.started}`, p.cpuSeconds])) }
    const conversations = join(claudeConfig, 'projects', 'soak-project')
    const line = {
      minutes: (at - started) / 60_000,
      typed,
      sent,
      refused,
      lastRefusal,
      turns: turns(),
      conversationMb: existsSync(conversations) ? readdirSync(conversations).reduce((n, f) => n + statSync(join(conversations, f)).size, 0) / 1048576 : 0,
      pageErrors,
      main: { heapMb: main.heapMb, waiting: main.waiting, delayP99Ms: main.delayP99Ms, delayMaxMs: main.delayMaxMs },
      page: { heapMb: page_.JSHeapUsedSize / 1048576, elements: page_.Nodes, listeners: page_.JSEventListeners, documents: page_.Documents },
      groups,
    }
    appendFileSync(join(out, 'samples.jsonl'), JSON.stringify(line) + '\n')
    const total = Object.entries(groups).filter(([k]) => k !== 'agent').reduce((n, [, g]) => n + g.privateMb, 0)
    console.log(`${new Date(at).toISOString()} ${line.minutes.toFixed(0)} min: ${Math.round(total)} MB private without the agents, ${typed} typed, ${sent} sent, ${line.turns} turns, ${refused} refused`)
  }

  const started = Date.now()
  const end = started + HOURS * 3_600_000
  let nextSample = started
  let nextMessage = started
  let nextMail = started
  let nextSwitch = started + SWITCH_MS
  while (Date.now() < end && ended === null && !existsSync(join(out, 'stop'))) {
    if (Date.now() >= nextSample) {
      await sample()
      nextSample += SAMPLE_MS
    }
    if (Date.now() >= nextSwitch) {
      await show((bench + 1) % BENCHES)
      nextSwitch = Date.now() + SWITCH_MS
    }
    if (Date.now() >= nextMessage) {
      await typeNext()
      nextMessage = Date.now() + MESSAGE_MS
    }
    if (Date.now() >= nextMail) {
      await sendNext()
      nextMail = Date.now() + MAIL_MS
    }
    await wait(Math.max(100, Math.min(nextSample, nextMessage, nextMail, nextSwitch, end) - Date.now()))
  }
  if (ended !== null) throw new Error(`The app ended during the measure: ${ended}`)
  await sample()
} catch (error) {
  appendFileSync(join(out, 'errors.log'), `${new Date().toISOString()} ${error?.stack ?? error}\n`)
  process.exitCode = 1
  console.error(error)
} finally {
  await Promise.race([app.close().catch(() => {}), wait(30_000)])
  await wait(3000)
  // What is left of this run alone, by its process IDs. The app's own ID counts only while it is
  // still running: once it has ended, the ID may be another program's.
  const left = processesOf(appProcess.exitCode === null && appProcess.signalCode === null ? appPid : -1, userData)
  if (left.length) console.log(`left running, ended now: ${left.map((p) => `${p.name} ${p.pid}`).join(', ')}`)
  for (const p of left) {
    try {
      process.kill(p.pid)
    } catch {
      // Gone already.
    }
  }
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch {
    console.log(`could not remove ${userData}`)
  }
}
if (existsSync(join(out, 'samples.jsonl'))) {
  const text = report(out)
  writeFileSync(join(out, 'report.md'), text)
  console.log(text)
}

/** The app, what it started, and what runs from or for its data folder (the session host is on its own). */
function processesOf(root, folder) {
  const query =
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath,WorkingSetSize,PrivatePageCount,HandleCount,ThreadCount,KernelModeTime,UserModeTime,@{n="Started";e={$_.CreationDate.ToFileTimeUtc()}} | ConvertTo-Json -Compress'
  const all = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, maxBuffer: 64 * 1048576 }).toString('utf8'))
  const needle = folder.split(/[\\/]/).pop().toLowerCase()
  const ours = new Set(all.filter((p) => p.ProcessId === root || `${p.CommandLine} ${p.ExecutablePath}`.toLowerCase().includes(needle)).map((p) => p.ProcessId))
  for (let grew = true; grew; ) {
    grew = false
    for (const p of all) {
      if (ours.has(p.ProcessId) || !ours.has(p.ParentProcessId)) continue
      // A process ID is used again: a child is not older than its parent.
      const parent = all.find((q) => q.ProcessId === p.ParentProcessId)
      if (parent && p.Started < parent.Started) continue
      ours.add(p.ProcessId)
      grew = true
    }
  }
  ours.delete(process.pid)
  return all
    .filter((p) => ours.has(p.ProcessId))
    .map((p) => ({ pid: p.ProcessId, name: p.Name, command: p.CommandLine ?? '', path: p.ExecutablePath ?? '', workingSet: p.WorkingSetSize, private: p.PrivatePageCount, handles: p.HandleCount, threads: p.ThreadCount, cpuSeconds: (p.KernelModeTime + p.UserModeTime) / 1e7, started: p.Started }))
}

/** What a process that is not one of the app's own is. */
function kindOf(p, folder) {
  const name = p.name.toLowerCase()
  if (name === 'conhost.exe' || name === 'openconsole.exe') return 'console'
  if (name === 'node.exe' && p.command.includes('soak-agent')) return 'agent'
  if (p.path.toLowerCase().includes(folder.split(/[\\/]/).pop().toLowerCase())) return 'host'
  return name === 'powershell.exe' || name === 'pwsh.exe' || name === 'cmd.exe' ? 'shell' : 'other'
}

/**
 * Each number's start and end (the middle of the first and last fifth of the samples after the
 * first half hour, or after a tenth of a shorter run) and its slope, marked when it rose by more
 * than a tenth and was still rising in the second half.
 */
function report(folder) {
  const all = readFileSync(join(folder, 'samples.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const length = all.at(-1).minutes
  const warm = Math.min(30, length / 10)
  const samples = all.filter((s) => s.minutes >= warm)
  const metrics = new Map()
  const add = (name, read) => metrics.set(name, read)
  for (const kind of [...new Set(all.flatMap((s) => Object.keys(s.groups)))]) {
    for (const [key, label] of [['count', 'processes'], ['privateMb', 'private MB'], ['memoryMb', 'working set MB'], ['handles', 'handles'], ['threads', 'threads'], ['cpu', 'CPU % of one core']]) {
      add(`${kind}: ${label}`, (s) => s.groups[kind]?.[key] ?? 0)
    }
  }
  add('main: JS heap MB', (s) => s.main.heapMb)
  for (const kind of [...new Set(all.flatMap((s) => Object.keys(s.main.waiting)))]) add(`main: waiting ${kind}`, (s) => s.main.waiting[kind] ?? 0)
  add('main: held up, 99th percentile ms', (s) => s.main.delayP99Ms)
  add('main: held up, longest ms', (s) => s.main.delayMaxMs)
  add('page: JS heap MB', (s) => s.page.heapMb)
  add('page: elements', (s) => s.page.elements)
  add('page: event listeners', (s) => s.page.listeners)
  add('conversations MB (written by the stand-ins)', (s) => s.conversationMb)

  const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const slope = (points) => {
    if (points.length < 2) return 0
    const x = points.reduce((n, p) => n + p[0], 0) / points.length
    const y = points.reduce((n, p) => n + p[1], 0) / points.length
    const spread = points.reduce((n, p) => n + (p[0] - x) ** 2, 0)
    return spread ? points.reduce((n, p) => n + (p[0] - x) * (p[1] - y), 0) / spread : 0
  }
  const show = (n) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1))
  const fifth = Math.max(1, Math.floor(samples.length / 5))
  const rows = []
  for (const [name, read] of metrics) {
    const start = middle(samples.slice(0, fifth).map(read))
    const finish = middle(samples.slice(-fifth).map(read))
    const points = samples.map((s) => [s.minutes / 60, read(s)])
    const perHour = slope(points)
    const later = slope(points.slice(Math.floor(points.length / 2)))
    const rising = samples.length >= 6 && finish - start > Math.max(Math.abs(start) * 0.1, 2) && later > 0
    rows.push(`| ${name} | ${show(start)} | ${show(finish)} | ${show(perHour)} | ${show(later)} | ${rising ? 'rising' : ''} |`)
  }
  const last = all.at(-1)
  return [
    `Soak: ${(length / 60).toFixed(1)} h, ${all.length} samples (the first ${warm.toFixed(0)} min left out), ${last.typed} messages typed, ${last.sent} sent between sessions, ${last.refused} refused, ${last.turns} turns finished, ${last.pageErrors} page errors.`,
    '',
    '| What | Start | End | Per hour | Per hour, second half | |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
    ...rows,
    '',
  ].join('\n')
}

// Touches the app in an order nobody planned, for as long as it is given, and says what broke.
//
// The checks look at orders someone thought of. People touch things in others: they close a tab
// while its agent answers, reload the window as a message goes, open the app again mid-turn. This
// starts the built app with stand-in agents (chats of a stand-in Claude Code, in temporary
// folders), then picks one thing after another to do, by a random number from a seed: send a
// message, stop a turn, close a tab and open it again, split a pane and close it, go to another
// workbench or tab, jump to a session, reload the window, have the computer sleep and wake, quit
// and open the app again, or wait. Some steps are orders that broke before: choosing a model or
// permission mode on a chat's chip mid-answer and then opening the app again, sending just as a
// choice starts the chat again, and closing a tab while its answer is still coming.
//
// After each step it looks at what should always hold:
//   - no error was left uncaught on the page, and no page or app crashed;
//   - each message sent reached its own session's agent, once, and none reached another;
//   - every session is still in the saved state and in the sidebar;
//   - no session has two of its agent running at once;
//   - opened again, a chat shows the model and permission mode it had, and a session whose answer
//     was not seen yet still says so.
//
// When something does not hold, it writes the seed and the steps to the output folder, then uses
// the time left to find fewer steps that break it the same way (each try is a fresh app), and
// writes those too. `--replay <steps.json>` runs given steps again.
//
// It takes no turn among the checks: its name does not end in .e2e.mjs. Run it on GitHub
// (random-walk.yml) or on a computer that has the time:
//
//   pnpm build && node e2e/random-walk.mjs [--minutes 30] [--seed <n>] [--out <folder>] [--replay <steps.json>]

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './commandKey.mjs'
import { advanceMainTime, advancePageTime } from './testClock.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const option = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? otherwise : process.argv[at + 1]
}
const MINUTES = Number(option('minutes', '30'))
const SEED = Number(option('seed', String(Date.now() % 1_000_000_007)))
const out = resolve(option('out', join(appDir, '../..', '.scratch', 'random-walk')))
const replayFile = option('replay')
mkdirSync(out, { recursive: true })
const log = (line) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`)

/** A small random number maker that gives the same numbers from the same seed (mulberry32). */
function randomFrom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SESSIONS = 6
const BENCHES = 3

// On Windows the last handles can be released shortly after Electron exits.
const removeWorld = (world) => rmSync(world.userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })

// A separate, temporary checkout without a remote. Both kinds of GitHub
// writes go to fixture logs. Only a local suggestion may change the file.
function makeReview(userData, sessions) {
  const root = join(userData, 'project')
  const cwd = join(userData, 'changes')
  const branch = 'feature/notes'
  const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    '-c', 'core.autocrlf=false', ...args], { cwd: dir, windowsHide: true, encoding: 'utf8' }).trim()
  mkdirSync(root)
  git(root, 'init', '--template=', '-q', '-b', 'main')
  writeFileSync(join(root, 'notes.txt'), 'Notes\nold\nend\n')
  git(root, 'add', 'notes.txt')
  git(root, 'commit', '-q', '-m', 'Start')
  git(root, 'worktree', 'add', '-q', '-b', branch, cwd)
  const head = git(cwd, 'rev-parse', 'HEAD')
  sessions.push({ ...sessions[0], id: 's_review', cwd, title: 'Review notes', createdAt: 8,
    existingWorktree: { root, path: cwd, branch } })
  const file = join(cwd, 'notes.txt')
  const puts = (name, data) => {
    const path = join(userData, name + '.json')
    writeFileSync(path, JSON.stringify(data))
    return path
  }
  const pr = { number: 7, url: 'https://github.com/example/app/pull/7', state: 'OPEN', title: 'Read notes',
    headRefName: branch, isDraft: false, isCrossRepository: false, updatedAt: '2026-12-01T00:00:00Z' }
  const view = puts('view', { 7: { ...pr, login: 'maple', id: 'pr7', viewerCanUpdate: true,
    description: 'Initial notes', comments: [], reviews: [] } })
  const comments = puts('comments', { login: 'maple', resolved: [], comments: [] })
  const env = { OYAKATA_E2E_PULL_REQUESTS: puts('pulls', [pr]), OYAKATA_E2E_PULL_REQUEST_VIEW: view,
    OYAKATA_E2E_REVIEW_COMMENTS: comments, OYAKATA_E2E_PULL_REQUEST_CHECKS: puts('checks', { 7: [] }) }
  const offer = (n, lose) => {
    const data = JSON.parse(readFileSync(view, 'utf8'))
    data[7].lose = lose
    puts('view', data)
    const next = 'new ' + n
    const before = 'Notes\r\nold\r\nend'
    writeFileSync(file, before)
    puts('comments', { login: 'maple', resolved: [], comments: [{
      id: 81, path: 'notes.txt', line: 2, side: 'RIGHT', user: { login: 'reviewer' },
      created_at: '2026-12-01T00:00:00Z', pull_request_url: 'https://api.github.com/repos/example/app/pulls/7',
      diff_hunk: '@@ -1 +1,3 @@\n Notes\n+old\n+end', body: '```suggestion\n' + next + '\n```',
    }] })
    return { before, after: before.replace('old', next) }
  }
  const cleanIndex = () => head === git(cwd, 'rev-parse', 'HEAD') && !git(cwd, 'diff', '--cached', '--name-only')
  return { env, offer, file, view, comments, cleanIndex }
}

/** A world of its own for one try: a data folder, the stand-in, and the sessions it starts with. */
function makeWorld(holdSecond) {
  const userData = mkdtempSync(join(tmpdir(), 'oyakata-walk-'))
  const work = join(userData, 'work')
  const pids = join(userData, 'pids')
  const received = join(userData, 'received.jsonl')
  const input = join(userData, 'input.jsonl')
  mkdirSync(work)
  mkdirSync(pids)
  const standIn = join(userData, 'walk-agent.mjs')
  // A chat of a stand-in Claude Code (stream-json): each message is a turn that takes a moment, so
  // that steps fall in the middle of one. It writes down each message it is given, with the session
  // that started it, and keeps a file for as long as it runs.
  writeFileSync(standIn, `import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.length === 1 && args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? randomUUID()
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'walk-project')
mkdirSync(dir, { recursive: true })
const file = join(dir, id + '.jsonl')
// A forced exit leaves this file behind. A new stand-in with the same process
// number must replace its old owner's marker, even when the session changed.
const alive = join(${JSON.stringify(pids)}, String(process.pid))
if (process.env.OYAKATA_CLI_URL) writeFileSync(join(${JSON.stringify(userData)}, process.env.OYAKATA_SESSION_ID + '.address'), process.env.OYAKATA_CLI_URL, { mode: 0o600 })
// What started it, said where two run at once for one session.
writeFileSync(alive, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, ppid: process.ppid, resumed: args.includes('--resume'), started: Date.now() }))
process.on('exit', () => rmSync(alive, { force: true }))
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => process.exit(0))
let last = null
const record = (type, content) => {
  const uuid = randomUUID()
  appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: last, sessionId: id, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\\n')
  last = uuid
}
const send = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
// It says it runs the model and mode it was started with, or changed to, as Claude Code does: one
// it made up would read as a chat that lost what was chosen for it.
let model = value('--model') ?? 'stand-in'
let mode = value('--permission-mode') ?? 'default'
send({ type: 'system', subtype: 'init', model, permissionMode: mode, slash_commands: [] })
// One read can contain several complete messages. Count them before the
// reply loop below starts waiting, even if the process ends during a reply.
process.stdin.setEncoding('utf8')
let wire = ''
process.stdin.on('data', (d) => {
  wire += d
  const lines = wire.split('\\n')
  wire = lines.pop()
  for (const line of lines) {
    const m = JSON.parse(line)
    if (m.type !== 'user') continue
    const text = (m.message.content ?? []).map((c) => c.text ?? '').join('')
    appendFileSync(${JSON.stringify(input)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, text, at: Date.now() }) + '\\n')
  }
})
process.stdin.on('end', () => process.exit(0))
let rest = ''
let n = 0
let stopped = false
process.stdin.on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') {
      if (m.request?.subtype === 'interrupt') stopped = true
      // With no model named, the default one, as Claude Code does.
      if (m.request?.subtype === 'set_model') model = typeof m.request.model === 'string' ? m.request.model : 'stand-in'
      if (m.request?.subtype === 'set_permission_mode' && typeof m.request.mode === 'string') mode = m.request.mode
      // The answer to a change of model names the one it runs now, as Claude Code's does.
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request?.subtype === 'set_model' ? { model } : {} } })
    }
    if (m.type !== 'user') continue
    const text = (m.message.content ?? []).map((c) => c.text ?? '').join('')
    // In the fixed check only, leave the second message waiting inside the
    // agent long enough to close the tab and restart, however stdin was split.
    if (text === ${JSON.stringify(holdSecond)}) await new Promise((r) => setTimeout(r, 60_000))
    record('user', m.message.content)
    appendFileSync(${JSON.stringify(received)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, text, at: Date.now() }) + '\\n')
    n++
    stopped = false
    const answer = 'Answer ' + n + ': done.'
    const mid = 'msg_' + randomUUID()
    send({ type: 'stream_event', event: { type: 'message_start', message: { id: mid } } })
    for (const word of answer.split(/(?<= )/)) {
      if (stopped) break
      send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } } })
      await new Promise((r) => setTimeout(r, 400))
    }
    record('assistant', [{ type: 'text', text: answer }])
    send({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, model, role: 'assistant', content: [{ type: 'text', text: answer }], usage: { input_tokens: 2, output_tokens: 9 } } })
    send({ type: 'result', subtype: stopped ? 'error_during_execution' : 'success', is_error: false, terminal_reason: 'completed' })
  }
})
`)
  const sessions = Array.from({ length: SESSIONS }, (_, i) => ({
    id: `s_walk_${i}`, vendor: 'claude', cwd: work, title: `Walk ${i + 1}`, createdAt: i + 1, view: 'chat', chatOnly: true,
  }))
  const perBench = Math.ceil(SESSIONS / BENCHES)
  const workbenches = Array.from({ length: BENCHES }, (_, b) => {
    const own = sessions.slice(b * perBench, (b + 1) * perBench)
    const panes = own.map((s) => ({ kind: 'pane', id: `p_${s.id}`, sessionId: s.id }))
    const layout = panes.length === 1 ? panes[0] : { kind: 'split', id: `sp_${b}`, direction: 'row', sizes: panes.map(() => 1 / panes.length), children: panes }
    return { id: `wb_${b}`, name: `Bench ${b + 1}`, layout }
  })
  if (!holdSecond) {
    sessions.push({ ...sessions[0], id: 's_extra', title: 'Extra chat', createdAt: 7 })
    workbenches[0].layout.children[0].tabs = [sessions[0].id, 's_extra']
  }
  const review = holdSecond ? null : makeReview(userData, sessions)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb_0',
    settings: { commands: { claude: process.platform === 'win32' ? `node "${standIn}"` : `node '${standIn}'` } },
  }))
  return { userData, work, pids, input, received, sessions, review }
}

const ACTIONS = ['send', 'send', 'send', 'stop', 'closeTab', 'reopenTab', 'split', 'closePane', 'nextTab', 'recentTab',
  'workbench', 'jump', 'sidebar', 'reload', 'sleep', 'restart', 'wait', 'choose', 'chooseSend', 'sendChooseRestart', 'sendClose']

/** One try: the steps (given, or picked as it goes), until one breaks something or the time is up. */
async function walk({ steps: given, seed, until, recovery = false }) {
  const second = 'walk message 2 for Walk 1'
  const world = makeWorld(recovery ? second : null)
  const random = randomFrom(seed)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const steps = []
  const sent = []
  const problems = []
  let app = null
  let page = null
  let counter = 0

  const launch = async () => {
    app = await electron.launch({
      executablePath: electronPath, args: [appDir],
      // Its folders are made up: trusted, as the checks have them, so that a chat takes a message.
      env: { ...process.env, ...world.review?.env, OYAKATA_CLI_URL: '', OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', OYAKATA_USER_DATA: world.userData, CLAUDE_CONFIG_DIR: join(world.userData, 'claude-config') },
    })
    app.process().once('exit', (code, signal) => {
      if (app && !app.closing) problems.push(`the app ended by itself (${signal ?? code})`)
    })
    page = await app.firstWindow()
    watch(page)
    await page.locator('.sidebar').waitFor({ timeout: 60_000 })
  }
  const watch = (p) => {
    p.on('pageerror', (error) => problems.push(`an error was left uncaught on the page: ${String(error.message ?? error).slice(0, 300)}`))
    p.on('crash', () => problems.push('a page of the app crashed'))
  }
  const quit = async () => {
    if (!app) return
    app.closing = true
    await app.close().catch(() => {})
    app = null
  }

  const received = (file = world.received) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const warned = new Set()
  const discarded = new Map()
  const running = () => readdirSync(world.pids).map((name) => {
    const pid = Number(name)
    if (!Number.isSafeInteger(pid) || pid <= 0) return null
    try {
      process.kill(pid, 0)
      const about = JSON.parse(readFileSync(join(world.pids, name), 'utf8'))
      if (!about.session || discarded.get(pid) === about.started) return null
      return { pid, ...about }
    } catch {
      // Gone or still writing the marker.
      return null
    }
  }).filter(Boolean)
  /**
   * What the system says of these processes: when each began, what it runs, and what started it.
   * A stand-in ended by force leaves its file behind, and Windows soon gives its number to another
   * program, so a number alone does not say the stand-in still runs.
   */
  const lookUp = (ids) => {
    const found = new Map()
    try {
      if (process.platform === 'win32') {
        const script = `Get-CimInstance Win32_Process | Where-Object { @(${ids.join(',')}) -contains $_.ProcessId } | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId; began = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); line = $_.CommandLine } } | ConvertTo-Json -Compress`
        const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }).trim()
        for (const p of out ? [JSON.parse(out)].flat() : []) found.set(p.pid, { ppid: p.ppid, began: p.began, line: p.line ?? '' })
      } else {
        const out = execFileSync('ps', ['-o', 'pid=,ppid=,etimes=,args=', '-p', ids.join(',')], { encoding: 'utf8', timeout: 30_000 })
        for (const row of out.trim().split('\n').filter(Boolean)) {
          const [pid, ppid, age, ...line] = row.trim().split(/\s+/)
          found.set(Number(pid), { ppid: Number(ppid), began: Date.now() - Number(age) * 1000, line: line.join(' ') })
        }
      }
    } catch (error) {
      problems.push(`the processes could not be looked up: ${String(error.message ?? error).slice(0, 200)}`)
      return null
    }
    return found
  }
  /** Those of the agents still a stand-in that began when its file says, with what started each. */
  const stillRunning = (agents) => {
    const found = lookUp([...new Set(agents.flatMap((a) => [a.pid, a.ppid]).filter(Boolean))])
    if (!found) return agents
    return agents.filter((a) => {
      const p = found.get(a.pid)
      const same = p && p.line.includes('walk-agent') && Math.abs(p.began - a.started) < 5000 &&
        (process.platform !== 'win32' || p.ppid === a.ppid)
      // Never unlink a marker that another process may just have taken over.
      if (!same) discarded.set(a.pid, a.started)
      return same
    }).map((a) => ({ ...a, parentLine: (found.get(a.ppid)?.line ?? 'gone').slice(0, 160) }))
  }
  /** Since when each session has had two agents (one ending as the next starts is not two). */
  const twoSince = new Map()
  const titleOf = async (pane) => {
    const tab = pane.locator('[role="tab"][aria-selected="true"]').first()
    // An empty pane has neither: not waited for, as an element that is not there would be (30 seconds).
    const named = pane.locator('.tab-title').first()
    const title = (await tab.count()) ? await tab.getAttribute('title', { timeout: 1000 }).catch(() => '') : (await named.count()) ? await named.innerText({ timeout: 1000 }).catch(() => '') : ''
    return (title ?? '').split('\n')[0].trim()
  }
  const sessionTitled = (title) => world.sessions.find((s) => s.title === title)
  const chatPanes = async () => {
    const panes = page.locator('.pane')
    const found = []
    for (let i = 0; i < await panes.count(); i++) {
      const pane = panes.nth(i)
      const session = sessionTitled(await titleOf(pane).catch(() => ''))
      if (session && await pane.locator('.composer textarea').count()) found.push({ pane, session })
    }
    return found
  }

  /** Sends a message in a chat pane; whether its box took it. */
  const sendIn = async (pane, session, n) => {
    const box = pane.locator('.composer textarea')
    const text = `walk message ${n} for ${session.title}`
    await box.fill(text, { timeout: 5000 })
    await box.press('Enter')
    // Taken by the box: sent, queued or put into the turn. Each is to reach the agent.
    const taken = await waitFor(async () => (await box.inputValue()) === '', 5000)
    if (taken) sent.push({ session: session.id, text, at: Date.now() })
    return taken
  }
  /**
   * Chooses another model or permission mode on a chat pane's chip (which one, by `at`); what was
   * chosen, or why nothing was. A mode that asks first (bypassing permissions) is left alone.
   */
  const chooseIn = async (pane, session, at) => {
    const chip = pane.locator(at % 2 ? '.permission-chip' : '.model-chip').first()
    if (!(await chip.count())) return 'no chip'
    await chip.click({ timeout: 3000 })
    const menu = page.locator('.options-menu').first()
    await menu.waitFor({ timeout: 3000 })
    const free = menu.locator('[role="menuitemradio"][aria-checked="false"]').filter({ hasNotText: /bypass/i })
    const n = await free.count()
    if (!n) {
      await page.keyboard.press('Escape')
      return 'nothing else to choose'
    }
    const item = free.nth(Math.floor(at / 2) % n)
    const label = (await item.innerText()).split('\n')[0].trim()
    await item.click({ timeout: 3000 })
    return `chose ${label} for ${session.title}`
  }
  /** What should come back when the app is opened again: each shown chat's chips, and the sessions not seen yet. */
  const snapshot = async () => {
    const chips = new Map()
    for (const { pane, session } of await chatPanes()) {
      const text = async (name) => (await pane.locator(name).count()) ? (await pane.locator(name).first().innerText()).trim() : ''
      chips.set(session.id, `${await text('.model-chip')} / ${await text('.permission-chip')}`)
    }
    const unread = await page.locator('.sidebar .session.unread .s-title').allInnerTexts().catch(() => [])
    return { chips, unread: unread.map((t) => t.trim()) }
  }
  /**
   * Whether a chat's chips say what it runs with: until its agent has said, they say they are
   * checking. A chat not started shows what was chosen, with no "…", so its agent must run too.
   */
  // Until it has named its model, one with none chosen shows "Default model".
  const settled = (chip) => !chip.endsWith('…') && !chip.startsWith('Default model')
  const agentsRunning = () => new Set(running().filter(Boolean).map((agent) => agent.session))
  /** Quits and opens again, then says what did not come back as it was, and how many chats it compared. */
  const restartAndCompare = async () => {
    // What a chat just started or reloaded shows is read once its agent has said what it runs with.
    let before = await snapshot()
    await waitFor(async () => [...(before = await snapshot()).chips.values()].every(settled), 20_000)
    const ran = agentsRunning()
    for (const [id, chip] of before.chips) {
      // One whose agent is not running says nothing more, or only what was chosen: it is not compared.
      if (!ran.has(id)) before.chips.delete(id)
      else if (!settled(chip)) {
        console.log(`  ${id} still showed "${chip}" after 20 seconds, so it is not compared`)
        before.chips.delete(id)
      }
    }
    await quit()
    await launch()
    // Each chat shown before is waited for till it is shown again and its agent has said what it
    // runs with, as a person would see it: one not there yet is not taken for one that came back right.
    let after = await snapshot()
    // Its agent running again, the page is given a moment to hear of it: till then its chips show what
    // was chosen, which is not what it says.
    const back = (a) => { const now = agentsRunning(); return [...before.chips.keys()].every((id) => now.has(id) && a.chips.has(id) && settled(a.chips.get(id))) }
    const same = (a) => back(a) && [...before.chips].every(([id, chip]) => a.chips.get(id) === chip)
    if (await waitFor(async () => back(after = await snapshot()), 30_000)) {
      await page.waitForTimeout(2000)
      await waitFor(async () => same(after = await snapshot()), 10_000)
    }
    let compared = 0
    for (const [id, chip] of before.chips) {
      const now = after.chips.get(id)
      if (now === undefined) problems.push(`opened again, ${id} was not shown again within 30 seconds`)
      else if (!agentsRunning().has(id)) problems.push(`opened again, the agent of ${id} was not running again within 30 seconds`)
      else if (!settled(now)) problems.push(`opened again, ${id} still showed "${now}" after 30 seconds`)
      else if (now !== chip) problems.push(`opened again, ${id} showed "${now}", not "${chip}" as before`)
      else compared++
    }
    const shown = new Set([...after.chips.keys()].map((id) => world.sessions.find((x) => x.id === id)?.title))
    for (const title of before.unread) {
      if (!shown.has(title) && !after.unread.includes(title)) problems.push(`opened again, ${title} no longer said its answer was not seen`)
    }
    return `${compared} of ${before.chips.size} chats came back as they were`
  }

  // The tab strip carries this pane as a whole. Locate panes by ID after the drop,
  // since both their order and their size can change.
  const movePane = async (at) => {
    const all = page.locator('.pane[data-pane-id]')
    const read = () => all.evaluateAll((panes) => panes.map((p) => ({
      id: p.dataset.paneId,
      grip: !!p.querySelector('.pane-grip'),
      tabs: [...p.querySelectorAll('[role="tab"]')].map((tab) =>
        [tab.querySelector('.tab-title')?.textContent, tab.getAttribute('aria-selected')]),
    })))
    const before = await read()
    const movable = before.filter((p) => p.grip && p.tabs.length > 1)
    if (before.length < 2 || !movable.length) return 'no pane of tabs to move'
    const from = movable[at % movable.length]
    const others = before.filter((p) => p.id !== from.id)
    const target = others[Math.floor(at / 2) % others.length]
    await all.nth(before.indexOf(from)).locator('.pane-grip').dragTo(all.nth(before.indexOf(target)), { timeout: 3000 })
    const swapped = await waitFor(async () => {
      const after = await read()
      return after[before.indexOf(from)]?.id === target.id && after[before.indexOf(target)]?.id === from.id
    }, 1200)
    const after = await read()
    for (const p of [from, target]) {
      if (JSON.stringify(after.find((q) => p.id === q.id)?.tabs) !== JSON.stringify(p.tabs))
        problems.push('moving a pane changed its tabs or selection')
    }
    return swapped ? 'moved ' + from.tabs.length + ' tabs together' : 'could not: panes stayed in place'
  }

  // Use just the stand-ins of this run. A fourth message waits for the next minute.
  // As in the session send check, advance the test app's clock and send a fifth to wake delivery.
  const batches = []
  const checkBatches = (got) => {
    for (const batch of batches) {
      const deliveries = got.flatMap(({ session, text }) =>
        [...text.matchAll(/walk-letter-(\d+)-([1-5])\b/g)]
          .filter((m) => Number(m[1]) === batch.n).map((m) => ({ session, i: Number(m[2]) })))
      if (deliveries.some((d) => d.session !== batch.to)) problems.push('a queued letter went to another session')
      const order = deliveries.map((d) => d.i).join('')
      if (order !== '12345') problems.push('queued letters arrived in the order "' + order + '"')
    }
  }
  const sendBatch = async (step) => {
    await waitFor(async () => agentsRunning().size >= 2, 15_000)
    // A restart with no visible chats may leave only stale process numbers.
    // Verify both stand-ins before using their test addresses.
    const candidates = running()
    const live = new Set(candidates.length < 2 ? [] : stillRunning(candidates).map((a) => a.session))
    if (candidates.length >= 2 && live.size < 2)
      console.log('No live pair at step', step.n, 'markers', candidates.length, 'confirmed sessions', live.size)
    const active = world.sessions.filter((s) => live.has(s.id) && existsSync(join(world.userData, s.id + '.address')))
    if (active.length < 2) return 'no pair of agents running'
    const from = active[step.at % active.length]
    const to = active[(step.at + 1) % active.length]
    const address = new URL(readFileSync(join(world.userData, from.id + '.address'), 'utf8'))
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1') throw Error('expected a local stand-in')
    // A stand-in can outlive the listener it started with. Use the current port from
    // this test's data directory before sending, so no request needs to be repeated.
    const file = join(world.userData, 'cli-port')
    const port = existsSync(file) && readFileSync(file, 'utf8').trim()
    if (port && /^\d{1,5}$/.test(port) && port !== address.port) {
      address.port = port
      console.log('Using the new port after a restart at step', step.n)
    }
    const letter = (i) => 'walk-letter-' + step.n + '-' + i
    const ask = (i) => fetch(address, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: from.id, cwd: world.work, args: ['session', 'send', '--to', to.title, letter(i)] }),
    }).then((r) => r.json()).catch((error) => {
      const issue = 'send ' + i + ' between verified stand-ins failed: ' + (error.cause?.code ?? error.name)
      problems.push(issue)
      throw Error(issue)
    })
    for (const i of [1, 2, 3, 4]) {
      const r = await ask(i)
      if (!r.ok) return 'could not: send ' + i + ': ' + r.message
      if (i === 4 && !r.message.includes('no need to send it again')) problems.push('the fourth letter was not held')
    }
    if (received(world.input).some((m) => m.text.includes(letter(4)))) problems.push('the fourth letter arrived early')
    await advancePageTime(page, 61_000)
    await advanceMainTime(app, 61_000)
    const fifth = await ask(5)
    if (!fifth.ok) problems.push('a fifth letter was refused')
    // Two batches from the same sender can share a minute. The second
    // batch's letters 2-4 take the next three slots, leaving 5 waiting
    // for another minute. Wait for the original send, never repeat it.
    const queued = fifth.ok && fifth.message.includes('no need to send it again')
    const started = Date.now()
    await waitFor(async () => received().some((m) => m.text.includes(letter(5))), queued ? 90_000 : 30_000)
    if (queued) console.log('Fifth letter at step', step.n, 'waited', Date.now() - started, 'ms')
    batches.push({ n: step.n, to: to.id })
    checkBatches(received())
    return 'sent five letters from ' + from.title + ' to ' + to.title + ', fourth held'
  }

  // A file in the temporary checkout with two separate edits and one staged change.
  const discardHunk = async (step) => {
    const { work } = world
    if (!(await page.evaluate(() => typeof window.oyakata.discardDiffHunk === 'function'))) return 'no hunk action'
    const file = 'walk-changes.txt'
    const path = join(work, file)
    const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.fsmonitor=false', ...args],
      { cwd: work, encoding: 'utf8', windowsHide: true })
    const content = (first, last, middle) => [first, ...Array(12).fill('a'), middle, ...Array(12).fill('b'), last, ''].join('\n')
    if (!existsSync(join(work, '.git'))) {
      git('init', '--template=', '-q', '-b', 'main')
      git('config', 'core.autocrlf', 'false')
      writeFileSync(path, content('first', 'last', 'middle'))
      git('add', '--', file)
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'Start the check')
    }
    const index = content('first', 'last', 'staged ' + step.n)
    writeFileSync(path, index)
    git('add', '--', file)
    const a = 'changed first ' + step.n
    const b = 'changed last ' + step.n
    writeFileSync(path, content(a, b, 'staged ' + step.n))
    const revision = await page.evaluate(async ([cwd, name]) =>
      (await window.oyakata.changeDiff(cwd, 'uncommitted', name, undefined, 'unstaged'))?.hunkRevision, [work, file])
    if (!revision) return 'could not: no hunk revision'
    const which = step.at % 2
    const stale = step.at % 3 === 0
    const newer = content(a, b + ' updated', 'staged ' + step.n)
    if (stale) writeFileSync(path, newer)
    const result = await page.evaluate(([cwd, name, rev, n]) =>
      window.oyakata.discardDiffHunk(cwd, name, rev, n), [work, file, revision, which])
    const expected = stale ? newer : content(which ? a : 'first', which ? 'last' : b, 'staged ' + step.n)
    if (result !== (stale ? 'stale' : 'ok') || readFileSync(path, 'utf8') !== expected || git('show', ':' + file) !== index)
      problems.push('discarding a hunk did not preserve the other changes: ' + result)
    return stale ? 'checked a stale hunk' : 'discarded hunk ' + which
  }

  /** Does one step. A step that finds nothing to do it on does nothing: that is not a problem. */
  const reviewChanges = async ({ n, at }) => {
    const { file, view, comments, offer, cleanIndex } = world.review
    const writes = (path) => existsSync(path + '.writes') ? readFileSync(path + '.writes', 'utf8').trim().split('\n').map(JSON.parse) : []
    const edits = writes(view).length
    const marks = writes(comments).length
    const retry = (n + at) % 3 === 0
    const { before, after } = offer(n, retry)
    const title = 'Review ' + n
    const body = 'Notes for step ' + n
    const row = page.locator('.sidebar .session[data-session-id="s_review"]').first()
    const dialog = page.locator('dialog.pr-activity')
    const button = (name) => dialog.getByRole('button', { name, exact: true })
    const click = (item) => item.click({ timeout: 4000 })
    const see = (item) => item.waitFor({ timeout: 4000 })
    const ensure = (ok, why) => { if (!ok) throw Error(why) }
    let expected = before
    const check = () => ensure(readFileSync(file, 'utf8') === expected, 'unexpected change to the suggested file')
    const edit = async () => {
      await click(button('Edit'))
      await dialog.getByLabel('Pull request title').fill(title, { timeout: 3000 })
      await dialog.getByLabel('Pull request description').fill(body, { timeout: 3000 })
      ensure(await dialog.locator('[inert] .pr-thread').count() === 1, 'thread actions remained active during editing')
      await click(button('Save'))
      if (retry) {
        await see(dialog.getByText(/Could not confirm the save/))
        ensure(await dialog.getByLabel('Pull request description').inputValue() === body, 'lost the draft on retry')
        await click(button('Save'))
      }
      await see(dialog.getByText('Saved to GitHub.', { exact: true }))
      await see(dialog.locator('.pr-view-title', { hasText: title }))
      const changes = writes(view).slice(edits)
      ensure(changes.length === 1 && changes[0].pullRequestId === 'pr7' && changes[0].title === title &&
        changes[0].body === body, 'wrong edit or duplicate write')
    }
    const resolveThread = async () => {
      await click(button('Resolve conversation'))
      const summary = dialog.locator('.pr-thread summary')
      await click(summary)
      await click(button('Unresolve conversation'))
      await summary.waitFor({ state: 'detached', timeout: 4000 })
      const changes = writes(comments).slice(marks)
      ensure(changes.length === 2 && changes.every((m, i) => m.thread === 81 && m.resolved === (i === 0)), 'wrong resolution order')
    }
    const apply = async () => {
      await click(button('Apply suggestion'))
      await see(button('Open Changes'))
      expected = after
      ensure(cleanIndex(), 'applying a suggestion staged or committed a change')
    }
    const order = ['era', 'ear', 'rae', 'rea', 'aer', 'are'][at % 6]
    try {
      await see(row.locator('.s-pr'))
      await row.click({ button: 'right', timeout: 3000 })
      await click(page.getByText('Show pull request', { exact: true }))
      await see(button('Apply suggestion'))
      for (const action of order) {
        await ({ e: edit, r: resolveThread, a: apply })[action]()
        check()
      }
      await click(button('Close'))
      await dialog.waitFor({ state: 'hidden', timeout: 4000 })
      ensure(writes(view).length === edits + 1 && writes(comments).length === marks + 2, 'extra review write')
      return 'reviewed ' + order + (retry ? ' with retry' : '')
    } catch (error) {
      problems.push('review ' + order + ': ' + error.message.slice(0, 350))
      return 'could not: review ' + order
    }
  }

  const act = async (step) => {
    switch (step.action) {
      case 'review': return reviewChanges(step)
      case 'movePane': return movePane(step.at)
      case 'sendBatch': return sendBatch(step)
      case 'discardHunk': return discardHunk(step)
      case 'send': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        return (await sendIn(pane, session, step.n)) ? `sent to ${session.title}` : `${session.title} kept it in its box`
      }
      case 'stop': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        await pane.locator('.composer textarea').focus({ timeout: 5000 })
        await page.keyboard.press('Escape')
        return `Esc in ${session.title}`
      }
      case 'closeTab': await page.keyboard.press(command('Control+W')); return 'Ctrl+W'
      case 'reopenTab': await page.keyboard.press(command('Control+Shift+T')); return 'Ctrl+Shift+T'
      case 'split': await page.keyboard.press(command('Control+Backslash')); return 'Ctrl+\\'
      case 'closePane': await page.keyboard.press(command('Control+Shift+W')); return 'Ctrl+Shift+W'
      case 'nextTab': await page.keyboard.press(command('Control+Shift+BracketRight')); return 'Ctrl+Shift+]'
      case 'recentTab': await page.keyboard.press(command('Control+Tab')); return 'Ctrl+Tab'
      case 'workbench': {
        const slot = (step.at % BENCHES) + 1
        await page.keyboard.press(command(`Control+Alt+${slot}`))
        return `workbench ${slot}`
      }
      case 'jump': {
        const session = world.sessions[step.at % SESSIONS]
        const palette = page.locator('.jump-palette')
        const input = palette.locator('input')
        await page.keyboard.press(command('Control+J'))
        // The previous jump can still be focusing a chat. Send Enter to the
        // search field itself, and leave no overlay in front of the next step.
        try {
          await input.fill(session.title, { timeout: 1500 })
          await palette.getByRole('option', { selected: true }).getByText(session.title, { exact: true }).waitFor({ timeout: 1500 })
          await input.press('Enter', { timeout: 1500 })
          await palette.waitFor({ state: 'hidden', timeout: 1500 })
        } finally {
          if (await palette.isVisible()) await input.press('Escape', { timeout: 1500 })
        }
        return `jump to ${session.title}`
      }
      case 'sidebar': {
        const session = world.sessions[step.at % SESSIONS]
        const row = page.locator('.sidebar .session', { hasText: session.title }).first()
        if (!(await row.count())) return `${session.title} not in the sidebar to click`
        await row.click({ timeout: 3000 })
        return `sidebar ${session.title}`
      }
      case 'reload': {
        await page.reload()
        await page.locator('.sidebar').waitFor({ timeout: 60_000 })
        return 'reload'
      }
      case 'sleep': {
        await app.evaluate(async ({ powerMonitor }) => {
          powerMonitor.emit('suspend')
          await new Promise((r) => setTimeout(r, 1500))
          powerMonitor.emit('resume')
        })
        return 'sleep and wake'
      }
      case 'restart': {
        return `quit and open again: ${await restartAndCompare()}`
      }
      case 'choose': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        return chooseIn(pane, session, step.at)
      }
      // A choice that starts the chat again, and a message sent at once, into the moment it restarts.
      case 'chooseSend': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        const chose = await chooseIn(pane, session, step.at)
        return `${chose}, then ${(await sendIn(pane, session, step.n)) ? 'sent' : 'kept in its box'}`
      }
      // Chosen while the answer comes, and the app opened again before that turn ends.
      case 'sendChooseRestart': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        await sendIn(pane, session, step.n)
        await page.waitForTimeout(600)
        const chose = await chooseIn(pane, session, step.at)
        return `${chose} mid-answer, then quit and open again: ${await restartAndCompare()}`
      }
      // Its tab closed while the answer is still coming.
      case 'sendClose': {
        const panes = await chatPanes()
        if (!panes.length) return 'no chat shown'
        const { pane, session } = panes[step.at % panes.length]
        await sendIn(pane, session, step.n)
        await pane.locator('.composer textarea').focus({ timeout: 3000 })
        await page.keyboard.press(command('Control+W'))
        return `sent to ${session.title}, and closed its tab`
      }
      case 'wait': {
        await page.waitForTimeout(500 + (step.at % 5) * 700)
        return 'wait'
      }
    }
    return 'unknown step'
  }

  const checkCard = async (message) => {
    const session = world.sessions.find((s) => s.id === message.session)
    const processed = () => received().some((m) => m.session === message.session && m.text === message.text)
    if (processed()) return
    const card = page.locator('.chat-sent-card.lost').filter({ hasText: message.text })
    const shows = async () => {
      if ((await card.count()) !== 1 || !(await card.isVisible())) return false
      const pane = page.locator('.pane', { has: card })
      if (await titleOf(pane) !== session.title) return false
      return (await card.locator('.chat-sent-state').textContent({ timeout: 500 }))?.trim() === 'Not delivered?' &&
        await card.getByRole('button', { name: 'Put back in the box' }).isEnabled({ timeout: 500 })
    }
    if (!(await chatPanes()).some((p) => p.session.id === session.id)) {
      await page.locator('.sidebar .session', { hasText: session.title }).first().click({ timeout: 3000 })
    }
    // An empty conversation has a longer settling time (30 seconds).
    const settled = await waitFor(async () => processed() || await shows(), 36_000)
    if (processed()) return
    if (settled && await shows()) {
      warned.add(message.text)
      console.log('Restorable', message.text)
    } else problems.push('no recovery action for "' + message.text + '"')
  }

  /** What should always hold. Messages are given time to arrive: a turn under way takes a moment. */
  const look = async (settle) => {
    const got = received()
    const onWire = received(world.input)
    checkBatches(onWire)
    checkBatches(got)
    const intended = new Map(sent.map((m) => [m.text, m.session]))
    const arrivals = new Set()
    for (const m of onWire) {
      if (!intended.has(m.text)) continue
      if (intended.get(m.text) !== m.session || arrivals.has(m.text)) problems.push('unexpected input for "' + m.text + '"')
      arrivals.add(m.text)
    }
    for (const message of got) {
      const meant = intended.get(message.text)
      if (meant && meant !== message.session) problems.push(`"${message.text}" reached ${message.session}, not ${meant}`)
    }
    const counts = new Map()
    for (const message of got) counts.set(message.text, (counts.get(message.text) ?? 0) + 1)
    for (const [text, n] of counts) if (n > 1 && text.startsWith('walk message')) problems.push(`"${text}" reached its agent ${n} times`)
    const late = Date.now() - settle
    for (const message of sent) {
      if (message.at >= late) continue
      if (!arrivals.has(message.text)) problems.push(`"${message.text}" was taken by the box and never reached its agent`)
      else if (counts.has(message.text)) {
        if (warned.has(message.text)) problems.push('already offered for recovery: "' + message.text + '"')
      } else if (!warned.has(message.text)) await checkCard(message)
    }
    const alive = new Map()
    for (const agent of running()) alive.set(agent.session, [...(alive.get(agent.session) ?? []), agent])
    for (const session of world.sessions.map((x) => x.id)) {
      const agents = alive.get(session) ?? []
      if (agents.length < 2) {
        twoSince.delete(session)
        continue
      }
      if (!twoSince.has(session)) twoSince.set(session, Date.now())
      else if (Date.now() - twoSince.get(session) >= 5000) {
        const real = stillRunning(agents)
        if (real.length < 2) {
          twoSince.delete(session)
          continue
        }
        const said = real.map((a) => `pid ${a.pid}, parent ${a.ppid} (${a.parentLine}), ${a.resumed ? 'resumed' : 'new'}, ${Math.round((Date.now() - a.started) / 1000)}s old`).join('; ')
        problems.push(`${real.length} agents ran at once for ${session}, for 5 seconds or more (${said})`)
      }
    }
    if (!app) return
    let saved = null
    try {
      saved = JSON.parse(readFileSync(join(world.userData, 'state.json'), 'utf8'))
    } catch {
      // Being written: looked at next time.
    }
    if (saved) {
      for (const s of world.sessions) if (!saved.sessions?.some((x) => x.id === s.id)) problems.push(`${s.title} is no longer in the saved state`)
    }
    const sidebar = await page.locator('.sidebar').innerText().catch(() => null)
    if (sidebar !== null) for (const s of world.sessions) if (!sidebar.includes(s.title)) problems.push(`${s.title} is not in the sidebar`)
  }

  const results = { steps, problems, seed, userData: world.userData }
  try {
    await launch()
    if (recovery) {
      const { pane, session } = (await chatPanes()).find((p) => p.session.id === world.sessions[0].id)
      if (!(await sendIn(pane, session, 1)) || !(await waitFor(async () => received().some((m) => m.text === sent[0].text), 8000)))
        throw Error('the first turn did not start')
      if (!(await sendIn(pane, session, 2)) || !(await waitFor(async () => received(world.input).some((m) => m.text === second), 8000)))
        throw Error('the second message did not reach the agent')
      await pane.locator('.composer textarea').focus({ timeout: 3000 })
      await page.keyboard.press(command('Control+W'))
      if (!(await waitFor(async () => !(await chatPanes()).some((p) => p.session === session), 3000)))
        throw Error('the tab did not close')
      await quit()
      await launch()
      const unread = page.locator(`.project .session.unread[data-session-id="${session.id}"]`).first()
      if (!(await waitFor(() => unread.isVisible(), 8000)))
        problems.push('the closed conversation has no unread mark after the restart')
      await look(0)
      if (!warned.has(second)) problems.push('the second message was not marked for recovery')
    }
    for (let i = 0; given ? i < given.length : Date.now() < until; i++) {
      const step = given ? given[i] : { action: pick(ACTIONS), at: Math.floor(random() * 1000), n: ++counter }
      if (!given) {
        // Start with a pane of two tabs and vary the subsequent actions by seed.
        if (i === 0 || step.at < 32) step.action = 'movePane'
        else if (i === 1 || step.at < 48) step.action = 'discardHunk'
        else if (i === 10 || step.at < 53) step.action = 'sendBatch'
        else if (i === 24 || step.at < 61) step.action = 'review'
      }
      if (given) counter = Math.max(counter, step.n ?? 0)
      steps.push(step)
      let said
      const began = Date.now()
      try {
        said = await act(step)
      } catch (error) {
        said = `could not: ${String(error.message ?? error).split('\n')[0].slice(0, 160)}`
      }
      step.said = said
      // How long it took, and the look after it: a walk that makes few steps says where it waited.
      step.took = Date.now() - began
      // A message is given eight seconds to reach its agent (a turn of the stand-in takes about two).
      const looked = Date.now()
      await look(8000)
      step.looked = Date.now() - looked
      if (problems.length) break
    }
    if (!problems.length && !recovery) {
      // At the end, every message is given time to arrive.
      await page?.waitForTimeout(10_000)
      await look(0)
    }
  } catch (error) {
    problems.push(`the walk itself failed: ${String(error.message ?? error).split('\n')[0].slice(0, 300)}`)
  } finally {
    await quit()
  }
  results.sent = sent.length
  results.input = received(world.input).filter((m) => sent.some((s) => s.text === m.text)).length
  results.warned = warned.size
  results.reached = received().filter((m) => sent.some((s) => s.text === m.text)).length
  results.couldNot = steps.filter((s) => String(s.said ?? '').startsWith('could not')).length
  return results
}

/** Whether a try broke the same way: the same kind of problem, its quoted words and names aside. */
const kind = (problem) => problem
  // Parent command lines include a different temporary directory on every replay.
  .replace(/(agents ran at once for s_walk_\d+, for \d+ seconds or more) \(pid .*/, '$1')
  .replace(/"[^"]*"/g, '"…"').replace(/s_walk_\d+|Walk \d+/g, '#').replace(/\d+/g, 'n')

async function shrink(found) {
  const wanted = kind(found.problems[0])
  let steps = found.steps.map(({ said: _said, ...s }) => s)
  log(`Looking for fewer steps than ${steps.length} that break it the same way (${wanted})`)
  const breaks = async (candidate) => {
    if (Date.now() > ends + 10 * 60_000) return false
    const tried = await walk({ steps: candidate, seed: found.seed })
    removeWorld(tried)
    return tried.problems.some((p) => kind(p) === wanted)
  }
  // Leave out a part at a time, the parts halving (as delta debugging does), while time is left.
  for (let size = Math.ceil(steps.length / 2); size >= 1 && Date.now() < ends + 10 * 60_000; size = Math.floor(size / 2)) {
    for (let from = 0; from < steps.length && Date.now() < ends + 10 * 60_000;) {
      const candidate = [...steps.slice(0, from), ...steps.slice(from + size)]
      if (candidate.length && await breaks(candidate)) {
        steps = candidate
        log(`  ${steps.length} steps still break it`)
        writeFileSync(join(out, 'fewer-steps.json'), JSON.stringify({ seed: found.seed, problem: found.problems[0], steps }, null, 2))
      } else from += size
    }
  }
  return steps
}

/** How much a walk did: a walk that sent nothing found nothing either. */
const messages = (r) => `Sent ${r.sent} messages, ${r.input} received, ${r.reached} processed, ${r.warned} marked for recovery`
const did = (r) => `${messages(r)}; ${r.couldNot} of ${r.steps.length} steps could not be done.`

const seconds = (ms) => (ms === undefined ? '' : `${(ms / 1000).toFixed(1)}s`)
const say = (result) => result.steps.map((s, i) => `${String(i + 1).padStart(4)} ${s.action.padEnd(10)} ${seconds(s.took).padStart(6)} ${seconds(s.looked).padStart(6)} ${s.said ?? ''}`).join('\n')

if (replayFile) {
  const { steps, seed } = JSON.parse(readFileSync(resolve(replayFile), 'utf8'))
  const result = await walk({ steps, seed: seed ?? SEED })
  console.log(say(result))
  console.log(did(result))
  console.log(result.problems.length ? `FAIL ${result.problems.join('\nFAIL ')}` : 'Nothing broke.')
  process.exit(result.problems.length ? 1 : 0)
}

// A fresh world keeps this check independent of the seed and out of replays.
if (SEED >= 819312 && SEED <= 819315) {
  const result = await walk({ seed: SEED, steps: [2324, 2331].map((n) => ({ action: 'sendBatch', at: 0, n })) })
  console.log(say(result))
  console.log('Problems', JSON.stringify(result.problems))
  removeWorld(result)
  process.exit(result.problems.length || !result.steps.every((s) => s.said === result.steps[0].said && s.said?.startsWith('sent five')) ||
    !(result.steps[1]?.took >= 59_000) ? 1 : 0)
}
await editorWalk(SEED)
const recovery = await walk({ seed: SEED, steps: [], recovery: true })
console.log('Recovery check:', messages(recovery))
if (recovery.problems.length || recovery.input !== 2 || recovery.reached !== 1 || recovery.warned !== 1) {
  console.log('FAIL', recovery.problems.join('; ') || 'unexpected recovery counts')
  process.exit(1)
}
removeWorld(recovery)
const ends = Date.now() + MINUTES * 60_000
log(`Seed ${SEED}, for ${MINUTES} minutes`)
let tries = 0
let seed = SEED
let found = null
const total = { sent: 0, input: 0, reached: 0, warned: 0, couldNot: 0, steps: [] }
while (Date.now() < ends && !found) {
  tries++
  const result = await walk({ seed, until: ends })
  log(`Try ${tries} (seed ${seed}): ${result.steps.length} steps, ${result.problems.length ? 'broke' : 'nothing broke'}`)
  writeFileSync(join(out, `steps-${seed}.txt`), say(result))
  total.sent += result.sent
  total.input += result.input
  total.warned += result.warned
  total.reached += result.reached
  total.couldNot += result.couldNot
  total.steps.push(...result.steps)
  if (result.problems.length) found = result
  else removeWorld(result)
  seed = (seed * 48271) % 2147483647
}
console.log(did(total))
if (!found && total.sent === 0) {
  console.log('FAIL the walk sent no message at all, so it looked at nothing')
  process.exit(1)
}
if (!found) {
  console.log(`Nothing broke in ${tries} tries, ${MINUTES} minutes (seed ${SEED}).`)
  process.exit(0)
}
writeFileSync(join(out, 'steps.json'), JSON.stringify({ seed: found.seed, problem: found.problems[0], steps: found.steps }, null, 2))
for (const problem of found.problems) console.log(`FAIL ${problem}`)
console.log(`Seed ${found.seed}, after ${found.steps.length} steps:`)
console.log(say(found).split('\n').slice(-25).join('\n'))
const fewer = await shrink(found)
console.log(`Fewest steps found that break it the same way (${fewer.length}), in fewer-steps.json:`)
console.log(fewer.map((s, i) => `${String(i + 1).padStart(4)} ${s.action}`).join('\n'))
process.exit(1)

/** Waits for what is asked, up to a time. */
// The editor uses real git grep. Observe only the searches in this temporary
// repository, including the Git process behind the Windows launcher.
async function editorWalk(seed) {
  const ext = seed % 2 ? 'ts' : 'js'
  const world = makeWorld('editor')
  const { userData, work } = world
  const trace = join(userData, 'editor-events.jsonl')
  const start = join(work, 'source.' + ext)
  const other = join(work, 'notes.md')
  const names = ['walkTarget', 'walkSwitch', 'walkClose', 'walkQuit', 'walkRestart', 'walkRemove']
  const source = names.map((s) => s + '()').join('\n') + '\n'
  const marker = 'draft' + seed
  execFileSync('git', ['init', '-q', '--template='], { cwd: work, windowsHide: true })
  writeFileSync(start, source)
  writeFileSync(other, '# Notes\n\nFirst line.\n')
  writeFileSync(join(work, 'target.' + ext), names.map((s) => 'export function ' + s + '() {}').join('\n') + '\n')
  // Leave time to change tabs while the search is still in flight.
  const copies = join(work, 'calls')
  mkdirSync(copies)
  // Keep the search busy without triggering the separate hit-limit notice.
  const filler = '// a line of text\n'.repeat(300)
  const content = source.slice(source.indexOf('\n') + 1) + filler
  for (let i = 0; i < 2400; i++) writeFileSync(join(copies, 'caller' + i + '.' + ext), i < 8 ? content : filler)
  const file = join(userData, 'state.json')
  const state = JSON.parse(readFileSync(file, 'utf8'))
  state.sessions = [state.sessions[0]]
  state.workbenches = [{ id: 'wb_0', name: 'Editor', layout: { kind: 'pane', id: 'editor',
    sessionId: 'file:' + start, tabs: ['file:' + start, 'file:' + other] } }]
  writeFileSync(file, JSON.stringify(state))
  const started = (name) => {
    if (!existsSync(trace)) return []
    const ids = []
    for (const line of readFileSync(trace, 'utf8').split('\n')) {
      if (!line.includes(name)) continue
      let event
      try { event = JSON.parse(line) } catch { continue }
      if (event.event !== 'start' || !event.argv.includes('grep') || !event.argv.includes(name)) continue
      const pid = parseInt(event.sid.split('-P').at(-1), 16)
      if (pid > 0) ids.push(pid)
    }
    return ids
  }
  const live = (pid) => {
    try { process.kill(pid, 0); return true } catch { return false }
  }
  const check = (ok, why) => { if (!ok) throw Error(why) }
  let editorApp, page
  const launch = async () => {
    editorApp = await electron.launch({ executablePath: electronPath, args: [appDir],
      env: { ...process.env, OYAKATA_CLI_URL: '', OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
        OYAKATA_USER_DATA: userData, OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'),
        GIT_TRACE2_EVENT: trace.replaceAll('\\', '/') } })
    page = await editorApp.firstWindow()
    await page.locator('.file-editor .view-lines').first().waitFor({ timeout: 30_000 })
  }
  const tab = (base) => page.locator('.pane .tab', { hasText: base === 'other' ? 'notes.md' : base + '.' + ext })
  const selected = async (base) => (await tab(base).getAttribute('aria-selected', { timeout: 800 })) === 'true'
  const lines = () => page.locator('.file-editor .view-lines').first()
  const disk = () => readFileSync(start, 'utf8').replaceAll('\r\n', '\n')
  const shown = async () => await selected('source') && (await lines().innerText({ timeout: 1000 })).includes(marker)
  const draft = async () => {
    check(await waitFor(() => selected('source'), 5000), 'the source tab was not selected')
    check(await waitFor(shown, 5000), 'the visible draft disappeared')
    check(disk() === source, 'the draft was written before Save')
  }
  const at = async (name) => {
    // A completed search can open its peek after a close was declined. Its
    // divider sits across the middle of the editor. Focus the top line.
    await lines().click({ position: { x: 12, y: 8 }, timeout: 5000 })
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+Home')
    for (let i = 0; i <= names.indexOf(name); i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
  }
  const during = async (name, action) => {
    await at(name)
    await page.keyboard.press('Shift+F12')
    const until = Date.now() + 6000
    while (!started(name).length && Date.now() < until) await page.waitForTimeout(5)
    const ids = started(name)
    check(ids.length, 'no Git search recorded for ' + name)
    const active = ids.some(live)
    await action()
    check(await waitFor(async () => !started(name).some(live), 6500), 'search process remained after ' + name)
    console.log('Search', ext, name, active ? 'in progress' : 'already complete', 'ended')
  }
  try {
    await launch()
    await page.getByRole('button', { name: 'File editor options' }).click({ timeout: 6000 })
    const automatic = page.getByRole('menuitemcheckbox', { name: 'Auto save' })
    if (await automatic.isChecked()) await automatic.click()
    else await page.keyboard.press('Escape')
    await lines().click()
    await page.keyboard.press('Control+Home')
    await page.keyboard.insertText('//' + marker + '\n')
    await draft()
    await at('walkTarget')
    await page.keyboard.press('F12')
    check(await waitFor(async () => await selected('target') && (await lines().innerText({ timeout: 500 })).includes('function'), 12_000), 'F12 did not reach the definition')
    await lines().click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft')
    await draft()
    await page.evaluate(() => {
      globalThis.oyakataTestDialogs = []
      globalThis.oyakataTestSayNoTo = 'Discard unsaved changes'
    })
    await editorApp.evaluate(() => {
      globalThis.oyakataTestMainQuestions = []
      globalThis.oyakataTestMainSayNo = true
    })
    const actions = {
      walkSwitch: async () => {
        await tab('other').click({ timeout: 3000 })
        check(await selected('other'), 'did not switch files')
        await tab('source').click({ timeout: 3000 })
      },
      walkClose: async () => {
        await tab('source').locator('.tab-x').click({ force: true, timeout: 3000 })
        check(await waitFor(() => page.evaluate(() => globalThis.oyakataTestDialogs.some((s) => s.includes('Discard unsaved changes'))), 3000), 'no question before closing an edit')
      },
      walkQuit: async () => {
        await editorApp.evaluate(({ app }) => app.quit())
        check(await waitFor(() => editorApp.evaluate(() => globalThis.oyakataTestMainQuestions.includes('Discard unsaved file edits?')), 3000), 'no question before quitting with an edit')
      },
    }
    const order = Object.keys(actions)
    const random = randomFrom(seed)
    while (order.length) {
      const [name] = order.splice(Math.floor(random() * order.length), 1)
      await during(name, actions[name])
      await draft()
      await page.keyboard.press('Escape')
      const peek = page.locator('.file-editor .peekview-widget')
      if (await peek.isVisible()) {
        await lines().click({ position: { x: 12, y: 8 }, timeout: 4000 })
        await page.keyboard.press('Escape')
        await peek.waitFor({ state: 'hidden', timeout: 4000 })
      }
    }
    await lines().click({ position: { x: 12, y: 8 }, timeout: 4000 })
    await page.keyboard.press(command('Control+S'))
    const saved = '//' + marker + '\n' + source
    check(await waitFor(async () => disk() === saved, 4000), 'the saved text changed')
    await during('walkRestart', async () => {
      await editorApp.close()
      editorApp = null
    })
    await launch()
    check(await waitFor(shown, 6000) && disk() === saved, 'the saved edit did not return after restart')
    await during('walkRemove', async () => {
      await tab('source').locator('.tab-x').click({ force: true, timeout: 3000 })
      await tab('source').waitFor({ state: 'detached', timeout: 4000 })
    })
    check(disk() === saved, 'closing changed the file')
    console.log('Editor check passed', ext, seed)
    await tab('other').click({ timeout: 5000 })
    await page.getByRole('button', { name: 'File editor options' }).click({ timeout: 5000 })
    const toggle = page.getByRole('menuitemcheckbox', { name: 'Auto save' })
    if (!await toggle.isChecked()) await toggle.click()
    else await page.keyboard.press('Escape')
    await externalEdits(editorApp, page, other, seed)
  } finally {
    if (editorApp) {
      await editorApp.evaluate(() => { globalThis.oyakataTestMainSayNo = false }).catch(() => {})
      await editorApp.close().catch(() => {})
    }
    removeWorld(world)
  }
}

// Once a save is on disk another writer can replace it, even before the
// editor gets its answer. A second Save must not silently undo that write.
async function externalEdits(app, page, file, seed) {
  const text = () => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const lines = page.locator('.file-editor .view-lines').first()
  const shown = async (part) => (await lines.innerText({ timeout: 500 })).replaceAll('\u00a0', ' ').includes(part)
  const take = page.getByRole('button', { name: 'Use the file on disk', exact: true })
  const counts = { refreshed: 0, conflicts: 0, updated: 0, missed: 0, askedEarly: 0 }
  for (let n = 1; n <= 48; n++) {
    await advanceMainTime(app, 2000)
    const mine = ' Mine ' + n + '.'
    const part = 'The agent, round ' + n + '.'
    const outside = '# Notes\n\n' + part + '\n'
    const draft = 'More' + n + '.'
    const require = (ok, why) => {
      if (!ok) throw Error(why + ' at round ' + n + ', disk ' + JSON.stringify(text().slice(0, 120)))
    }
    await lines.click({ position: { x: 12, y: 8 }, timeout: 3000 })
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.type(mine)
    await page.keyboard.press(command('Control+S'))
    const until = Date.now() + 3000
    while (!text().includes(mine) && Date.now() < until) {}
    require(text().includes(mine), 'initial save was not seen')
    // Replace it as soon as the new text is on disk, without waiting for the save reply.
    writeFileSync(file, outside)
    if (n % 4 === 1) {
      await waitFor(async () => await shown(part) || await take.isVisible(), 8000)
      if (await shown(part)) {
        require(text() === outside, 'outside text reverted after refresh')
        counts.refreshed++
        continue
      } else if (await take.isVisible() && await shown(mine.trim())) counts.askedEarly++
      else {
        counts.missed++
        console.log('Missed refresh', seed, n)
      }
    }
    if (n % 4 === 3) await page.waitForTimeout(30)
    if (n % 4 === 0) await page.waitForTimeout(180)
    await page.keyboard.press(command('Control+End'))
    await page.keyboard.insertText(draft)
    await page.keyboard.press(command('Control+S'))
    const settled = await waitFor(async () => await take.isVisible() || text() !== outside, 5000)
    const current = text()
    require(current.replace(draft, '') === outside, 'outside edit disappeared on Save')
    require(settled, 'Save neither updated the file nor offered a choice')
    if (current === outside) {
      require(await waitFor(() => shown(draft), 1500), 'draft disappeared on conflict')
      await take.click({ timeout: 3000 })
      require(await waitFor(async () => !await take.isVisible() && await shown(part) && !await shown(draft), 3000),
        'taking the outside text did not finish')
      require(text() === outside, 'taking the outside text changed the file')
      counts.conflicts++
    } else {
      require(current.includes(draft), 'Save did not preserve the new edit')
      counts.updated++
    }
  }
  console.log('External edits', seed, JSON.stringify(counts))
  if (counts.missed) throw Error('the editor did not show an outside write within eight seconds')
}

async function waitFor(fn, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    if (await fn().catch(() => false)) return true
  }
  return false
}

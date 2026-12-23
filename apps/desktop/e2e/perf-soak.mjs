// What hours of work do to the app: twenty sessions (half chats with no terminal, half in
// terminals) of a stand-in agent, kept busy with messages for hours, the workbenches switched now
// and then. Every few minutes it writes down the memory, handles and CPU of each kind of process,
// what the main process has waiting (timers and the like) and how long it was held up, and the
// page's elements and event listeners. At the end it says what kept growing. Windows only.
//
// Each time it also measures what the person feels: how soon a key shows in a chat's box, and in
// a terminal (the agent echoes it: the whole way through the session host and back), and how soon
// another workbench, a session picked in the sidebar, or another tab in a pane is shown. Run with
// fewer sessions (`--sessions 2 --per-bench 1`) to compare: what grows faster than the number of
// sessions is what to look at. `--profile-seconds` records where the page's time goes, after each
// sample, while the work goes on (page-<minutes>.cpuprofile, for the browser's profiler).
// `--heap-snapshots` writes what the main process holds at each sample (main-<minutes>.heapsnapshot):
// two of them side by side say what piles up. For a short run: each is tens of MB and holds it up.
//
// No real agent is started. It runs for hours, so it takes no turn among the checks (turn.mjs):
// run it on a computer that has the time. A file named `stop` in the output folder ends it early.
//
//   pnpm build && node e2e/perf-soak.mjs [--hours 6] [--sample-seconds 300] [--message-seconds 5] [--out <folder>]
//     [--sessions 20] [--per-bench 4] [--tabs] [--profile-seconds 0] [--heap-snapshots]
//   node e2e/perf-soak.mjs --report <output folder>     (the table again, from what was written)
//
// Sessions fill the workbenches `--per-bench` at a time, half chats then half terminals (as before
// these could be set, so that runs compare); with one to a workbench, chats and terminals take
// turns. With `--tabs`, the last two of each workbench share a pane, as tabs.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
const SESSIONS = Number(option('sessions', '20'))
const PER_BENCH = Number(option('per-bench', '4'))
const BENCHES = Math.ceil(SESSIONS / PER_BENCH)
const TABS = process.argv.includes('--tabs')
const HEAP_SNAPSHOTS = process.argv.includes('--heap-snapshots')
const PROFILE_MS = Number(option('profile-seconds', '0')) * 1000
const out = resolve(option('out', join(appDir, '../..', '.scratch', 'soak')))
if (!(HOURS > 0 && SAMPLE_MS > 0 && MESSAGE_MS > 0)) throw new Error('Hours and intervals must be above zero.')
if (!(Number.isInteger(SESSIONS) && SESSIONS >= 1 && Number.isInteger(PER_BENCH) && PER_BENCH >= 1 && PROFILE_MS >= 0)) throw new Error('Sessions and sessions to a workbench must be whole numbers above zero.')
mkdirSync(out, { recursive: true })
for (const name of ['samples.jsonl', 'stop']) rmSync(join(out, name), { force: true })
writeFileSync(join(out, 'setup.json'), JSON.stringify({ sessions: SESSIONS, perBench: PER_BENCH, benches: BENCHES, tabs: TABS, hours: HOURS, sampleSeconds: SAMPLE_MS / 1000, messageSeconds: MESSAGE_MS / 1000, profileSeconds: PROFILE_MS / 1000 }))
// The page's code is minified: a profile names its places by line and column in these files.
const pageCode = join(appDir, 'out', 'renderer', 'assets')
if (PROFILE_MS > 0 && existsSync(pageCode)) {
  mkdirSync(join(out, 'page-code'), { recursive: true })
  for (const file of readdirSync(pageCode).filter((f) => f.endsWith('.js'))) copyFileSync(join(pageCode, file), join(out, 'page-code', file))
}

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
    // A key typed (not pasted) shows, as in a shell: the measure of how soon it does.
    if (!buf.includes('\\x1b[200~') && /^[\\x20-\\x7e]+$/.test(d)) {
      process.stdout.write(d)
      return
    }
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

// Each workbench holds chats, then terminals, side by side: two of each, unless set otherwise
// (with one to a workbench, they take turns). With --tabs, the last two of one share a pane.
const sessions = []
const benchOf = new Map()
/** The sessions each workbench shows at first (a pane's first tab), and the pairs of tabs. */
const shownAt = Array.from({ length: BENCHES }, () => [])
const tabPairs = []
const workbenches = Array.from({ length: BENCHES }, (_, b) => {
  const ids = []
  const chats = PER_BENCH === 1 ? (b % 2 === 0 ? 1 : 0) : Math.ceil(PER_BENCH / 2)
  for (let p = 0; p < PER_BENCH && sessions.length < SESSIONS; p++) {
    const chat = p < chats
    const id = `s_${b}_${p}`
    const letter = 'abcdefghijklmnopqrstuvwxyz'[chat ? p : p - chats] ?? p
    sessions.push({ id, vendor: 'claude', cwd: work, title: `${chat ? 'Chat' : 'Term'} ${b + 1}${letter}`, createdAt: sessions.length + 1, ...(chat ? { view: 'chat', chatOnly: true } : {}) })
    benchOf.set(id, b)
    ids.push(id)
  }
  const paneId = (id) => id.replace(/^s_/, 'p_')
  const shared = TABS && ids.length >= 3 ? ids.slice(-2) : null
  const own = shared ? ids.slice(0, -2) : ids
  const panes = own.map((id) => ({ kind: 'pane', id: paneId(id), sessionId: id }))
  if (shared) {
    panes.push({ kind: 'pane', id: paneId(shared[0]), sessionId: shared[0], tabs: shared })
    tabPairs.push(shared.map((id) => sessions.find((s) => s.id === id)))
  }
  shownAt[b] = panes.map((pane) => sessions.find((s) => s.id === pane.sessionId))
  const layout = panes.length === 1 ? panes[0] : { kind: 'split', id: `sp_${b}`, direction: 'row', sizes: panes.map(() => 1 / panes.length), children: panes }
  return { id: `wb_${b}`, name: `Bench ${b + 1}`, layout }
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
  // Sessions are found by their rows in the sidebar, which carry their IDs: a session's name, as
  // its tab shows it, may change as it works. The rows under each workbench, which show a session
  // where its workbench holds it (those in the list of folders show it in the focused pane).
  const ROW = '.workbench-list .wb-sessions .session'
  const rowOf = (s) => page.locator(`${ROW}[data-session-id="${s.id}"]`)
  /** Shows a session from its row in the sidebar: its workbench, its tab, its pane focused. */
  const focusOn = async (s) => {
    await rowOf(s).click()
    bench = benchOf.get(s.id)
    const pane = page.locator('.pane.focused')
    await pane.waitFor({ timeout: 10_000 })
    await wait(1000)
    return pane
  }
  /**
   * Clicks, in the page, another workbench (`{ workbench, panes }`), a session's row in the sidebar
   * (`{ session, workbench }`) or the tab not shown of a pane with two (`{ tab: true }`), and waits
   * for what it shows to be drawn (a chat, or a terminal with something on it): the milliseconds
   * from the click to the frame that shows it, measured in the page, so that driving it adds
   * nothing. Null if it is not drawn within 30 seconds, or there is nothing to click.
   */
  const switchBy = (to) =>
    page.evaluate(async (to) => {
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      const drawn = (pane) => {
        if (!pane?.checkVisibility()) return false
        if (pane.querySelector('.chat')?.checkVisibility()) return true
        const rows = [...pane.querySelectorAll('.xterm-rows')].find((r) => r.checkVisibility())
        return !!rows && rows.textContent.trim().length > 0
      }
      const panes = () => [...document.querySelectorAll('.pane')].filter((p) => p.checkVisibility())
      const onBench = (name) => !!document.querySelector('.workbench[aria-current="true"]')?.textContent.includes(name)
      let target
      let done
      if (to.tab) {
        const pane = panes().find((p) => p.querySelectorAll('.tab[data-vendor]').length === 2)
        target = pane && [...pane.querySelectorAll('.tab[data-vendor]')].find((t) => !t.classList.contains('on'))
        done = () => target.classList.contains('on') && drawn(pane)
      } else if (to.session) {
        target = document.querySelector(`${to.row}[data-session-id="${to.session}"]`)
        done = () => onBench(to.workbench) && drawn(document.querySelector('.pane.focused'))
      } else {
        target = [...document.querySelectorAll('.workbench')].find((el) => el.textContent.includes(to.workbench))
        done = () => onBench(to.workbench) && panes().length === to.panes && panes().every(drawn)
      }
      if (!target) return null
      const at = performance.now()
      target.click()
      while (!done()) {
        if (performance.now() - at > 30_000) return null
        await frame()
      }
      await frame()
      return performance.now() - at
    }, to)
  /** What is on show, for a measure that could not be taken. */
  const onShow = () =>
    page
      .evaluate(() => {
        const bench = document.querySelector('.workbench[aria-current="true"]')?.textContent.trim().slice(0, 30)
        const panes = [...document.querySelectorAll('.pane')]
          .filter((p) => p.checkVisibility())
          .map((p) => [...p.querySelectorAll('.tab')].map((t) => `${t.classList.contains('on') ? '*' : ''}${t.textContent.trim().slice(0, 40)}`).join(' | '))
        return `on show: ${bench}; panes: ${panes.join(' / ')}`
      })
      .catch(() => '')
  const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

  /** Keys typed into a chat's box: from each key going down to the frame that shows it. Left empty. */
  const chatKeys = async (s) => {
    const box = (await focusOn(s)).locator('.chat').getByRole('textbox')
    await box.click()
    await box.evaluate((el) => {
      const state = (window.__keys = { times: [], downAt: 0 })
      state.down = () => (state.downAt = performance.now())
      state.input = () => {
        const from = state.downAt
        requestAnimationFrame(() => state.times.push(performance.now() - from))
      }
      el.addEventListener('keydown', state.down, true)
      el.addEventListener('input', state.input)
      state.stop = () => {
        el.removeEventListener('keydown', state.down, true)
        el.removeEventListener('input', state.input)
      }
    })
    await page.keyboard.type('the quick brown fox jumps over the lazy dog', { delay: 40 })
    await wait(300)
    const times = await page.evaluate(() => {
      window.__keys.stop()
      return window.__keys.times
    })
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Backspace')
    return times.length ? { middle: middle(times), slowest: Math.max(...times) } : null
  }

  /**
   * Keys typed into a terminal, one at a time: from the key going down to the frame that shows the
   * agent's echo of it. A mark of this sample's own comes first, so that what an earlier one left
   * on the screen is not taken for it.
   */
  let marks = 0
  const terminalKeys = async (s) => {
    const pane = await focusOn(s)
    // The terminal of the tab on show (a pane with two holds both).
    await pane.locator('.xterm-screen:visible').click()
    const mark = `K${++marks}x`
    await page.keyboard.type(mark, { delay: 30 })
    await pane.locator('.xterm-rows:visible').getByText(mark).first().waitFor({ timeout: 10_000 })
    await pane.evaluate((el) => {
      const rows = [...el.querySelectorAll('.xterm-rows')].find((r) => r.checkVisibility())
      const keys = rows.closest('.xterm').querySelector('.xterm-helper-textarea')
      const state = (window.__echo = { expected: '', downAt: 0, times: [] })
      const look = () => {
        if (!state.downAt || !rows.textContent.includes(state.expected)) return
        const from = state.downAt
        state.downAt = 0
        requestAnimationFrame(() => state.times.push(performance.now() - from))
      }
      const observer = new MutationObserver(look)
      observer.observe(rows, { childList: true, subtree: true, characterData: true })
      state.down = () => (state.downAt = performance.now())
      keys.addEventListener('keydown', state.down, true)
      state.stop = () => {
        observer.disconnect()
        keys.removeEventListener('keydown', state.down, true)
      }
    })
    let typed = mark
    let failed = 0
    for (const key of 'abcdefghijkl') {
      typed += key
      await page.evaluate((expected) => (window.__echo.expected = expected), typed)
      await page.keyboard.press(key)
      const shown = await page.waitForFunction((n) => window.__echo.times.length >= n, typed.length - mark.length - failed, { timeout: 10_000 }).catch(() => null)
      if (!shown) failed++
    }
    const times = await page.evaluate(() => {
      window.__echo.stop()
      return window.__echo.times
    })
    return { middle: times.length ? middle(times) : null, slowest: times.length ? Math.max(...times) : null, notShown: failed }
  }

  /**
   * Each measure of what the person feels, from the workbench shown (it ends on another). One that
   * fails is written down, with what was on show, and the others are still taken.
   */
  const feel = async (minutes) => {
    const result = {}
    const errors = []
    const take = async (name, measure) => {
      try {
        await measure()
      } catch (error) {
        errors.push(`${name}: ${String(error?.message ?? error).split('\n')[0].slice(0, 200)} (${await onShow()})`)
      }
    }
    const drawnIn30s = (ms) => {
      if (ms === null) throw new Error('not drawn within 30 seconds')
    }
    // The first chat and terminal on show (not one behind another tab).
    const chat = shownAt.flat().find((s) => s.chatOnly)
    const terminal = shownAt.flat().find((s) => !s.chatOnly)
    if (chat) await take('chat key', async () => (result.chatKey = await chatKeys(chat)))
    if (terminal) await take('terminal key', async () => (result.terminalKey = await terminalKeys(terminal)))
    // Another workbench, from its entry in the sidebar.
    if (BENCHES > 1) {
      await take('workbench', async () => {
        const to = (bench + 1) % BENCHES
        result.switchBenchMs = await switchBy({ workbench: `Bench ${to + 1}`, panes: shownAt[to].length })
        bench = to
        drawnIn30s(result.switchBenchMs)
        await wait(500)
      })
    }
    // A session on another workbench, picked in the sidebar: its workbench is shown.
    if (BENCHES > 1) {
      await take('session', async () => {
        const target = shownAt[(bench + 1) % BENCHES][0]
        result.switchSessionMs = await switchBy({ session: target.id, row: ROW, workbench: `Bench ${benchOf.get(target.id) + 1}` })
        bench = benchOf.get(target.id)
        drawnIn30s(result.switchSessionMs)
        await wait(500)
      })
    }
    // The other tab of a pane with two, and back.
    const pair = tabPairs.find(([s]) => benchOf.get(s.id) === bench) ?? tabPairs[0]
    if (pair) {
      await take('tab', async () => {
        if (benchOf.get(pair[0].id) !== bench) await show(benchOf.get(pair[0].id))
        await wait(500)
        result.switchTabMs = await switchBy({ tab: true })
        drawnIn30s(result.switchTabMs)
        await wait(500)
        result.switchTabBackMs = await switchBy({ tab: true })
        drawnIn30s(result.switchTabBackMs)
      })
    }
    // Where a switch of workbench spends its time: one more switch, under the profiler (which slows
    // it a little, so its time is kept apart from the one above).
    if (PROFILE_MS > 0 && BENCHES > 1) {
      await take('profiled workbench', async () => {
        const to = (bench + 1) % BENCHES
        await wait(500)
        await cdp.send('Profiler.enable')
        await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
        await cdp.send('Profiler.start')
        result.switchBenchProfiledMs = await switchBy({ workbench: `Bench ${to + 1}`, panes: shownAt[to].length })
        const { profile } = await cdp.send('Profiler.stop')
        writeFileSync(join(out, `switch-${Math.round(minutes)}.cpuprofile`), JSON.stringify(profile))
        bench = to
        drawnIn30s(result.switchBenchProfiledMs)
      })
    }
    if (errors.length) result.errors = errors
    return result
  }
  // Each workbench's sessions listed under it in the sidebar (folded at first).
  const folded = page.locator('.workbench-list .wb-twisty[aria-expanded="false"]')
  for (let n = 0; n < BENCHES && (await folded.count()); n++) await folded.first().click()
  await page.locator(ROW).nth(sessions.length - 1).waitFor({ timeout: 10_000 })
  // Every session is shown once, so that each agent has started (one behind another tab too).
  for (let b = 0; b < BENCHES; b++) {
    await show(b)
    await wait(5000)
    for (const [first, second] of tabPairs.filter(([s]) => benchOf.get(s.id) === b)) {
      await rowOf(second).click()
      await wait(3000)
      await rowOf(first).click()
    }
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
  let skipped = 0
  const sendNext = async () => {
    const count = sent + refused + skipped
    // Half a round away from what is being typed.
    const to = sessions[(count + Math.floor(sessions.length / 2)) % sessions.length]
    const next = terminals[count % terminals.length]
    const from = next?.id === to.id ? terminals[(count + 1) % terminals.length] : next
    // With one terminal or none, none can send to it.
    if (!from || from.id === to.id) {
      skipped++
      return
    }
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
    // After the numbers above, so that they stay as they were measured before this was added.
    const felt = await feel((at - started) / 60_000).catch((error) => ({ error: String(error?.message ?? error).slice(0, 300) }))
    // The main process once its garbage is collected, as the page's is before it is measured. Both
    // are kept: before, garbage waiting for a collection shows as a jump (one long run had every
    // other sample 50 MB up, and back); after, only what it holds, so that a slow pile-up shows.
    const collected = await app
      .evaluate(() => {
        process.getBuiltinModule('node:v8').setFlagsFromString('--expose-gc')
        process.getBuiltinModule('node:vm').runInNewContext('gc')()
        return { heapMb: process.memoryUsage().heapUsed / 1048576, pid: process.pid }
      })
      // Its own process: the one started may be another that starts it (a shell, in one run).
      .then(({ heapMb, pid }) => ({ heapMb, privateMb: privateOf(pid) / 1048576 }))
      .catch(() => undefined)
    if (HEAP_SNAPSHOTS) {
      const file = join(out, `main-${Math.round((at - started) / 60_000)}.heapsnapshot`)
      await app.evaluate((_, path) => void process.getBuiltinModule('node:v8').writeHeapSnapshot(path), file)
      // Being held up by it is no part of the next sample.
      await app.evaluate(() => globalThis.soakDelay.reset())
    }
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
      main: { heapMb: main.heapMb, waiting: main.waiting, delayP99Ms: main.delayP99Ms, delayMaxMs: main.delayMaxMs, collected },
      page: { heapMb: page_.JSHeapUsedSize / 1048576, elements: page_.Nodes, listeners: page_.JSEventListeners, documents: page_.Documents },
      groups,
      feel: felt,
    }
    appendFileSync(join(out, 'samples.jsonl'), JSON.stringify(line) + '\n')
    const total = Object.entries(groups).filter(([k]) => k !== 'agent').reduce((n, [, g]) => n + g.privateMb, 0)
    const ms = (n) => (typeof n === 'number' ? `${Math.round(n)} ms` : '-')
    console.log(`${new Date(at).toISOString()} ${line.minutes.toFixed(0)} min: ${Math.round(total)} MB private without the agents, ${typed} typed, ${sent} sent, ${line.turns} turns, ${refused} refused`)
    console.log(
      felt.error
        ? `  could not measure what is felt: ${felt.error}`
        : `  keys: chat ${ms(felt.chatKey?.middle)} (slowest ${ms(felt.chatKey?.slowest)}), terminal ${ms(felt.terminalKey?.middle)} (slowest ${ms(felt.terminalKey?.slowest)}); switch: workbench ${ms(felt.switchBenchMs)}, session ${ms(felt.switchSessionMs)}, tab ${ms(felt.switchTabMs)}`,
    )
    for (const error of felt.errors ?? []) console.log(`  could not measure ${error}`)
  }

  /** Where the page's time goes for a while, as the work goes on: for the browser's profiler. */
  let profiling = null
  const startProfile = async (minutes) => {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
    await cdp.send('Profiler.start')
    profiling = { until: Date.now() + PROFILE_MS, minutes }
  }
  const stopProfile = async () => {
    const { profile } = await cdp.send('Profiler.stop')
    writeFileSync(join(out, `page-${Math.round(profiling.minutes)}.cpuprofile`), JSON.stringify(profile))
    profiling = null
  }

  const started = Date.now()
  const end = started + HOURS * 3_600_000
  let nextSample = started
  let nextMessage = started
  let nextMail = started
  let nextSwitch = started + SWITCH_MS
  while (Date.now() < end && ended === null && !existsSync(join(out, 'stop'))) {
    if (profiling && Date.now() >= profiling.until) await stopProfile()
    if (Date.now() >= nextSample) {
      if (profiling) await stopProfile()
      await sample()
      nextSample += SAMPLE_MS
      if (PROFILE_MS > 0) await startProfile((Date.now() - started) / 60_000)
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
    await wait(Math.max(100, Math.min(nextSample, nextMessage, nextMail, nextSwitch, end, profiling?.until ?? Infinity) - Date.now()))
  }
  if (ended !== null) throw new Error(`The app ended during the measure: ${ended}`)
  if (profiling) await stopProfile()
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

/** A process's private memory (bytes), counted as processesOf counts it. */
function privateOf(pid) {
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').PrivatePageCount`
  return Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true }).toString('utf8').trim())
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
  // Once its garbage is collected (runs from before it was measured have none).
  add('main: JS heap, collected MB', (s) => s.main.collected?.heapMb)
  add('main: private, collected MB', (s) => s.main.collected?.privateMb)
  for (const kind of [...new Set(all.flatMap((s) => Object.keys(s.main.waiting)))]) add(`main: waiting ${kind}`, (s) => s.main.waiting[kind] ?? 0)
  add('main: held up, 99th percentile ms', (s) => s.main.delayP99Ms)
  add('main: held up, longest ms', (s) => s.main.delayMaxMs)
  add('page: JS heap MB', (s) => s.page.heapMb)
  add('page: elements', (s) => s.page.elements)
  add('page: event listeners', (s) => s.page.listeners)
  add('conversations MB (written by the stand-ins)', (s) => s.conversationMb)
  // What the person feels (runs from before it was measured have none).
  for (const [name, read] of [
    ['feel: key in a chat, middle ms', (s) => s.feel?.chatKey?.middle],
    ['feel: key in a chat, slowest ms', (s) => s.feel?.chatKey?.slowest],
    ['feel: key in a terminal, middle ms', (s) => s.feel?.terminalKey?.middle],
    ['feel: key in a terminal, slowest ms', (s) => s.feel?.terminalKey?.slowest],
    ['feel: keys in a terminal not shown', (s) => s.feel?.terminalKey?.notShown],
    ['feel: another workbench ms', (s) => s.feel?.switchBenchMs],
    ['feel: a session from the sidebar ms', (s) => s.feel?.switchSessionMs],
    ['feel: another tab ms', (s) => s.feel?.switchTabMs],
    ['feel: back to the first tab ms', (s) => s.feel?.switchTabBackMs],
  ]) {
    if (all.some((s) => typeof read(s) === 'number')) add(name, read)
  }

  const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const slope = (points) => {
    if (points.length < 2) return 0
    const x = points.reduce((n, p) => n + p[0], 0) / points.length
    const y = points.reduce((n, p) => n + p[1], 0) / points.length
    const spread = points.reduce((n, p) => n + (p[0] - x) ** 2, 0)
    return spread ? points.reduce((n, p) => n + (p[0] - x) * (p[1] - y), 0) / spread : 0
  }
  const show = (n) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1))
  const rows = []
  for (const [name, read] of metrics) {
    // Only the samples that have it (one that could not be measured has none).
    const these = samples.filter((s) => typeof read(s) === 'number')
    if (!these.length) continue
    const fifth = Math.max(1, Math.floor(these.length / 5))
    const start = middle(these.slice(0, fifth).map(read))
    const finish = middle(these.slice(-fifth).map(read))
    const points = these.map((s) => [s.minutes / 60, read(s)])
    const perHour = slope(points)
    const later = slope(points.slice(Math.floor(points.length / 2)))
    const rising = these.length >= 6 && finish - start > Math.max(Math.abs(start) * 0.1, 2) && later > 0
    rows.push(`| ${name} | ${show(start)} | ${show(finish)} | ${show(perHour)} | ${show(later)} | ${rising ? 'rising' : ''} |`)
  }
  const last = all.at(-1)
  const setupFile = join(folder, 'setup.json')
  const setup = existsSync(setupFile) ? JSON.parse(readFileSync(setupFile, 'utf8')) : null
  const worst = [...metrics]
    .filter(([name]) => name.startsWith('feel: ') && name.endsWith(' ms'))
    .map(([name, read]) => {
      const values = all.map(read).filter((v) => typeof v === 'number')
      return values.length ? `${name.slice(6, -3)} ${show(Math.max(...values))}` : null
    })
    .filter(Boolean)
  const notMeasured = all.filter((s) => s.feel?.error || s.feel?.errors).length
  return [
    `Soak: ${(length / 60).toFixed(1)} h, ${all.length} samples (the first ${warm.toFixed(0)} min left out), ${last.typed} messages typed, ${last.sent} sent between sessions, ${last.refused} refused, ${last.turns} turns finished, ${last.pageErrors} page errors.`,
    ...(setup ? [`${setup.sessions} sessions, ${setup.perBench} to a workbench (${setup.benches} workbenches)${setup.tabs ? ', the last two of each in tabs' : ''}.`] : []),
    ...(worst.length ? [`Slowest of every sample, in ms: ${worst.join(', ')}.`] : []),
    ...(notMeasured ? [`What is felt could not be measured in ${notMeasured} samples (see samples.jsonl).`] : []),
    '',
    '| What | Start | End | Per hour | Per hour, second half | |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
    ...rows,
    '',
  ].join('\n')
}

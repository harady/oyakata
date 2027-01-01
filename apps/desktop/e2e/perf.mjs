// How heavy the app is, in a set situation, checked against fixed limits and against the last
// version's numbers, so it never grows heavier unnoticed. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm perf            measure; fail past a limit, or memory or CPU 20% over the baseline
//   pnpm build && pnpm perf -- --save  measure and keep the numbers as the new baseline (at a release)
//
// The situation: 20 stand-in agent sessions in one pane, one of them a very long conversation shown
// as a chat. Measured: the time to start, the memory of all the app's processes (its session host
// among them), the CPU while nothing happens, the time to open the long conversation, how soon
// a key typed in the chat's box shows, and the frames while the wheel scrolls back through it. Also measures opening 3,000 conversations' history,
// main-process responsiveness during that load, starting a session and switching to a loaded tab.
// Regular times take the fastest run, responsiveness the worst stall, and memory and CPU the
// middle. A time fails only past its limit, as times swing with other work (see METRICS); run it alone. Runs
// hidden like layout.e2e.mjs. The numbers depend on the computer, so the baseline is of the one the
// checks run on.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appLogEnd, tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'
import { HungStart, MADE_ANEW_SAID, onceMoreIfHung, sayHowItWent, whatItShows } from './perf-starts.mjs'
import { TRIES, WINDOW_MADE_ANEW_CODE } from './perf-growing-report.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const baselineFile = join(appDir, 'e2e', 'perf-baseline.json')
const save = process.argv.includes('--save')
const sample = process.argv.includes('--sample')
// A comparison of starts alone (perf:compare --starts) measures nothing else.
const startsAlone = sample && process.argv.includes('--starts')
if (sample && save) throw new Error('A comparison sample cannot save a baseline.')
const RUNS = 3
const SESSIONS = 20
const HISTORY_FILES = 3_000
// An agent's own program is looked at once more 30 seconds after it starts (AGAIN_MS in main/agentPace.ts).
const AGENT_SETTLES_MS = 35_000
// A comparison starts the app in this many new data folders more: a single start swings by a quarter or more.
const START_FOLDERS = 4
// Of starts alone, in this many: nothing else is measured in the meantime.
const START_FOLDERS_ALONE = 6
// The long conversation's turns (OYAKATA_PERF_TURNS sets another number, to compare).
const TURNS = Number(process.env.OYAKATA_PERF_TURNS) || 1500
const conversationId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`

/**
 * What is measured: its unit, its fixed limit, the least change that counts as heavier (below it is
 * noise), and whether being heavier than the baseline fails. Times swing by half or more with
 * other work on the computer (other checks, the person's own apps), more than any change worth
 * catching, so for them only the limit fails and the comparison is said as a warning. Memory and
 * CPU hold steady, so they are compared too.
 */
const METRICS = {
  startMs: { label: 'Time to start', unit: 'ms', limit: 6_000, noise: 300, compared: false },
  memoryMb: { label: 'Memory of all its processes', unit: 'MB', limit: 1_500, noise: 40, compared: true },
  idleCpu: { label: 'CPU while nothing happens (whole computer)', unit: '%', limit: 2, noise: 0.3, compared: true },
  openLongMs: { label: 'Time to open the long conversation', unit: 'ms', limit: 6_000, noise: 150, compared: false },
  keyMs: { label: 'Time for a typed key to show (the middle of the keys)', unit: 'ms', limit: 150, noise: 8, compared: false },
  resizeFrameMs: { label: 'A frame while dragging the border of the pane of the long conversation (90th percentile)', unit: 'ms', limit: 100, noise: 8, compared: false },
  historyOpenMs: { label: 'Time to open History with 3,000 conversation files', unit: 'ms', limit: 2_500, noise: 150, compared: false },
  historyStallMs: { label: 'Longest main-process stall while opening History', unit: 'ms', limit: 150, noise: 16, compared: false },
  newSessionMs: { label: 'Time from opening New session to its terminal starting', unit: 'ms', limit: 4_000, noise: 150, compared: false },
  switchTabMs: { label: 'Time to switch to a loaded conversation tab', unit: 'ms', limit: 500, noise: 32, compared: false },
  scrollFrameMs: { label: 'A frame while scrolling back through the long conversation (90th percentile)', unit: 'ms', limit: 100, noise: 8, compared: false },
}
/** Heavier than the baseline by more than this share fails (or, for a time, is warned of). */
const WORSE = 0.2

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

/**
 * The session host's memory and CPU time so far, as the app's own metrics give them for its
 * other processes: it is one of the app's processes, though Electron does not list it.
 */
function hostUse(userData) {
  let pid
  try {
    pid = JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return []
  }
  if (!Number.isInteger(pid)) return []
  if (process.platform === 'win32') {
    const out = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { "$($p.WorkingSet64) $($p.TotalProcessorTime.TotalSeconds)" }`], { encoding: 'utf8' }).stdout.trim()
    const [bytes, seconds] = out.split(/\s+/).map(Number)
    return Number.isFinite(bytes) ? [{ pid, memoryKb: bytes / 1024, cpuSeconds: seconds || 0 }] : []
  }
  const out = spawnSync('ps', ['-o', 'rss=,cputime=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()
  const [rss, time] = out.split(/\s+/)
  if (!rss) return []
  const seconds = (time ?? '').split(/[-:]/).map(Number).reduce((n, part) => n * 60 + (part || 0), 0)
  return [{ pid, memoryKb: Number(rss), cpuSeconds: seconds }]
}
const round = (x, digits = 0) => Number(x.toFixed(digits))

/** Seed both history formats. Every tenth file has about 300 KiB of tool output. */
function seedHistory(project, codexHome, work) {
  // The long conversation already exists under the same Claude project.
  const claudeCount = HISTORY_FILES / 2 - 1
  const codexCount = HISTORY_FILES / 2
  const toolOutput = 'A line of tool output from reading a source file.\n'.repeat(6_400)
  const timestamp = new Date().toISOString()
  for (let i = 0; i < codexCount; i++) {
    const id = conversationId(i + SESSIONS)
    const line = (value) => JSON.stringify(value) + '\n'
    const large = i % 10 === 0
    if (i < claudeCount) {
      const prompt = { type: 'user', uuid: `u${i}`, sessionId: id, cwd: work, timestamp, message: { role: 'user', content: `Review change ${i}` } }
      const output = { type: 'user', uuid: `r${i}`, sessionId: id, cwd: work, timestamp, message: { role: 'user', content: [{ type: 'tool_result', content: toolOutput }] } }
      const answer = { type: 'assistant', uuid: `a${i}`, sessionId: id, cwd: work, timestamp, message: { role: 'assistant', content: [{ type: 'text', text: 'Review finished.' }] } }
      writeFileSync(join(project, `${id}.jsonl`), line(prompt) + (large ? line(output) : '') + line(answer))
    }
    const day = String(1 + Math.floor(i / 100)).padStart(2, '0')
    const dir = join(codexHome, 'sessions', '2026', '01', day)
    if (i % 100 === 0) mkdirSync(dir, { recursive: true })
    const record = (type, payload) => line({ timestamp, type, payload })
    const meta = record('session_meta', { id, cwd: work, timestamp, source: 'cli', originator: 'codex-tui' })
    const prompt = record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Check change ${i}` }] })
    const output = record('response_item', { type: 'function_call_output', call_id: `call_${i}`, output: toolOutput })
    const answer = record('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Check finished.' }] })
    writeFileSync(join(dir, `rollout-2026-01-${day}T12-00-00-${id}.jsonl`), meta + prompt + (large ? output : '') + answer)
  }
}

/** The same read-only conversations for all runs, each with a fresh app and history cache. */
function setUpHistory(fixture) {
  const claudeConfig = join(fixture, 'claude-config')
  const codexHome = join(fixture, 'codex-home')
  const project = join(claudeConfig, 'projects', 'perf-project')
  mkdirSync(project, { recursive: true })
  const work = join(fixture, 'work')
  mkdirSync(work)
  // The long conversation: many turns, each a question, a tool call and its result, and an answer
  // with a paragraph and some code, as a long working session leaves.
  const lines = []
  for (let t = 0; t < TURNS; t++) {
    lines.push({ type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } })
    lines.push({ type: 'assistant', uuid: `c${t}`, message: { content: [{ type: 'tool_use', id: `tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } })
    lines.push({ type: 'user', uuid: `r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `tool_${t}`, content: 'export const value = 1\n'.repeat(20) }] } })
    const end = t === TURNS - 1 ? '\n\nEND-OF-LONG' : ''
    lines.push({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file** and kept the names.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`${end}` }] } })
  }
  writeFileSync(join(project, `${conversationId(0)}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  seedHistory(project, codexHome, work)
  return { work, claudeConfig, codexHome }
}

function setUp(userData, work) {
  const fake = join(userData, 'fake-agent.mjs')
  // A stand-in agent: it shows a box and waits, and draws its whole screen again when the
  // terminal is resized, as Claude Code does.
  writeFileSync(
    fake,
    "const draw = () => { let s = '\\x1b[2J\\x1b[H'; for (let i = 0; i < (process.stdout.rows || 40); i++) s += 'stand-in agent screen line ' + i + ' ' + '='.repeat(Math.max(0, (process.stdout.columns || 80) - 40)) + '\\r\\n'; process.stdout.write(s + '> ') }\ndraw()\nprocess.stdout.on('resize', draw)\nprocess.stdin.resume()\n",
  )
  const sessions = Array.from({ length: SESSIONS }, (_, i) => ({
    id: `s${i}`,
    vendor: 'claude',
    cwd: work,
    title: i === 0 ? 'Long conversation' : `Session ${i}`,
    createdAt: i + 1,
    lastActiveAt: RECENT + i + 1,
    vendorSessionId: conversationId(i),
    ...(i === 0 ? { view: 'chat' } : {}),
  }))
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions,
      // The long conversation's pane, and beside it a terminal, with a border to drag between them.
      workbenches: [
        {
          id: 'wb_main',
          name: 'Main',
          layout: {
            kind: 'split',
            id: 'n_main',
            direction: 'row',
            sizes: [0.6, 0.4],
            children: [
              { kind: 'pane', id: 'p_main', sessionId: 's1', tabs: sessions.filter((s) => s.id !== 's2').map((s) => s.id) },
              { kind: 'pane', id: 'p_side', sessionId: 's2' },
            ],
          },
        },
      ],
      activeWorkbenchId: 'wb_main',
      settings: { commands: { claude: `node '${fake}'` } },
    }),
  )
}

/**
 * How long from the next click in the page until all of `wanted` is shown, each a selector and a text it holds.
 * Timed in the page, with a look at each frame. Waiting for a locator looks after 20, 50, 100 and 100 ms and then
 * every 500 ms: a time taken from it is one of a few steps, and a few ms more can read as twice as long.
 */
async function clickToShown(page, wanted, act, timeout = 30_000) {
  await page.evaluate(([wanted, timeout]) => {
    window.__clickToShown = new Promise((done) => {
      addEventListener('click', () => {
        const clicked = performance.now()
        const look = () => {
          const ms = performance.now() - clicked
          const shown = wanted.every(([selector, text]) => [...document.querySelectorAll(selector)].some((el) => el.checkVisibility() && el.textContent.includes(text)))
          if (shown || ms > timeout) done(shown ? ms : null)
          else requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      }, { capture: true, once: true })
    })
  }, [wanted, timeout])
  await act()
  const ms = await page.evaluate(() => window.__clickToShown)
  if (ms === null) throw new Error(`Not shown within ${timeout} ms of the click: ${JSON.stringify(wanted)}`)
  return ms
}

async function measureHistory(app, page) {
  await page.locator('.topbar .side-toggle').click()
  const side = page.locator('.right-side')
  const tab = side.getByRole('tab', { name: 'History' })
  await tab.waitFor()
  await app.evaluate(() => {
    // Sample the main loop, not the page's frames. Take out the interval itself.
    const interval = 10
    let last = performance.now()
    let longest = 0
    const sample = () => {
      const now = performance.now()
      longest = Math.max(longest, now - last - interval)
      last = now
    }
    const timer = setInterval(sample, interval)
    globalThis.__stopHistoryPerf = () => {
      clearInterval(timer)
      sample()
      return longest
    }
  })
  let historyOpenMs
  let historyStallMs
  try {
    historyOpenMs = await clickToShown(page, [['.right-side .history-list[aria-busy="false"] .history-row', '']], () => tab.click({ force: true }))
  } finally {
    historyStallMs = await app.evaluate(() => {
      const result = globalThis.__stopHistoryPerf()
      delete globalThis.__stopHistoryPerf
      return result
    })
  }
  await page.locator('.topbar .side-toggle').click()
  return { historyOpenMs, historyStallMs }
}

async function measureNewSession(page, pane) {
  // The comparison drives the previous release with this file too: in 0.1.3 the plus is called
  // "New tab" and opens a menu, so the menu is opened before the clock starts and both builds are
  // timed from the click that asks for the page.
  const plus = pane.getByRole('button', { name: 'New session in this pane' })
  const menuPlus = pane.getByRole('button', { name: 'New tab', exact: true })
  const start = pane.getByRole('button', { name: 'Start in the terminal' })
  await plus.or(menuPlus).waitFor()
  let add = plus
  if (await menuPlus.count()) {
    await menuPlus.click({ force: true })
    add = page.getByRole('menuitem', { name: 'New session' })
    await add.waitFor()
  }
  // Marked here, as earlier releases give a pane nothing to be told by.
  await pane.evaluate((el) => el.setAttribute('data-perf-pane', ''))
  return clickToShown(page, [['[data-perf-pane] .tab.on', 'Claude · work'], ['[data-perf-pane] .xterm-rows', 'stand-in agent screen line']], async () => {
    await add.click({ force: true })
    await start.click()
  })
}

async function measureTabSwitch(page, pane) {
  const long = pane.getByRole('tab', { name: /Long conversation/ })
  await pane.getByRole('tab', { name: /^Session 1(?:\s|$)/ }).click()
  // With many tabs a title can be squeezed to no width, so wait for it to be there, not visible.
  await pane.locator('.tab.on .tab-title').filter({ hasText: /^Session 1$/ }).waitFor({ state: 'attached' })
  const started = performance.now()
  await long.click({ force: true })
  await page.waitForFunction(() => {
    const tab = [...document.querySelectorAll('.pane .tab.on')].find((el) => el.querySelector('.tab-title')?.textContent === 'Long conversation')
    const chat = tab?.closest('.pane')?.querySelector('.chat')
    return chat?.textContent.includes('END-OF-LONG')
  }, null, { timeout: 30_000 })
  return performance.now() - started
}

/** Starts the app (`which` start of its data folder it is), and says how long until its sessions and a terminal are there. */
async function startApp(userData, { claudeConfig, codexHome }, which = 'first') {
  const started = Date.now()
  const target = perfTarget(appDir, userData)
  const app = await electron.launch({
    ...target,
    env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: codexHome, GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
  })
  let ended = null
  let printed = ''
  const child = app.process()
  child.once('exit', (code, signal) => (ended = { code, signal }))
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk) => (printed = (printed + chunk).slice(-8000)))
  let page
  const there = () => page.waitForFunction((n) => document.querySelectorAll('.sidebar .session').length >= n && document.querySelector('.pane .xterm'), SESSIONS, { timeout: 60_000 })
  try {
    page = await app.firstWindow()
    await there().catch(async (error) => {
      if (error.name !== 'TimeoutError') throw error
      throw new HungStart({ start: which, ...(await whatItShows(app, page)) })
    })
    return { app, page, startMs: Date.now() - started }
  } catch (err) {
    let seen = err
    if (!(err instanceof HungStart)) {
      // The page can be told of as gone a moment before the app itself is.
      await new Promise((told) => setTimeout(told, 1000))
      const log = appLogEnd(userData, 1000)
      // Its window was never drawn, and the app opened another in its place: a start that hung as well, as an
      // app that does not do so waits on with the empty one. The new window is to have everything.
      page = log?.includes(MADE_ANEW_SAID) ? app.windows().at(-1) : undefined
      if (page) {
        const came = await there().then(() => true, () => false)
        seen = new HungStart({ start: which, windowMadeAnew: true, came, ms: Date.now() - started, ...(await whatItShows(app, page)) })
      } else sayHowItWent({ start: which, ended, windows: app.windows().length, printed, log })
    }
    await app.close().catch(() => {})
    throw seen
  }
}

/** Tells the comparison of a start that hung (see perf-compare.mjs), whose folder is then measured again. */
const noteHung = (seen) => console.log(`PERF-HUNG-START\t${JSON.stringify(seen)}`)

/** Starts alone, in new data folders: the first start of each, and the two after it. */
async function measureStarts(history, count = START_FOLDERS) {
  const inNewFolder = async () => {
    const times = []
    const userData = tempFolder('perf-')
    try {
      setUp(userData, history.work)
      for (const which of ['first', 'later', 'later']) {
        const { app, page, startMs } = await startApp(userData, history, which)
        times.push(startMs)
        await page.waitForTimeout(3000)
        await app.close()
        await new Promise((ended) => setTimeout(ended, 1500))
      }
    } finally {
      rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
    return times
  }
  const folders = []
  for (let i = 0; i < count; i++) folders.push(await onceMoreIfHung(inNewFolder, noteHung))
  return { first: folders.map(([first]) => first), later: folders.flatMap(([, ...later]) => later) }
}

async function measureOnce(history) {
  const userData = tempFolder('perf-')
  let app
  try {
    setUp(userData, history.work)
    const started = await startApp(userData, history)
    app = started.app
    const { page, startMs } = started
    // Every agent started, and things settled. Agents not shown start one at a time, about 2 s apart
    // (see START_GAP_MS), so the wait grows with them: otherwise the idle measure catches them starting.
    await page.waitForTimeout(8000 + 2000 * SESSIONS + AGENT_SETTLES_MS)
    // Each process's memory, and the CPU time it has used so far (seconds; by process ID, as
    // processes come and go).
    const metrics = async () => [
      ...(await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, memoryKb: m.memory.workingSetSize, cpuSeconds: m.cpu.cumulativeCPUUsage ?? 0 })))),
      ...hostUse(userData),
    ]
    const before = await metrics()
    const memoryMb = before.reduce((n, m) => n + m.memoryKb, 0) / 1024
    const idleFor = 10_000
    await page.waitForTimeout(idleFor)
    const after = await metrics()
    const used = after.reduce((n, m) => n + Math.max(0, m.cpuSeconds - (before.find((b) => b.pid === m.pid)?.cpuSeconds ?? m.cpuSeconds)), 0)
    const idleCpu = (used / (idleFor / 1000) / cpus().length) * 100

    const openLongMs = await clickToShown(page, [['.chat', 'END-OF-LONG']], () => page.locator('.pane .tab', { hasText: 'Long conversation' }).click(), 60_000)

    // A key in the chat's box: from the key going down to the frame that shows it.
    const box = page.locator('.chat').getByRole('textbox')
    await box.click()
    await page.evaluate(() => {
      const box = document.querySelector('.chat textarea, .chat [contenteditable="true"]')
      window.__keyTimes = []
      let downAt = 0
      box.addEventListener('keydown', () => (downAt = performance.now()), true)
      box.addEventListener('input', () => requestAnimationFrame(() => window.__keyTimes.push(performance.now() - downAt)))
    })
    await page.keyboard.type('the quick brown fox jumps over the lazy dog, twice over', { delay: 40 })
    await page.waitForTimeout(300)
    const times = await page.evaluate(() => window.__keyTimes)
    // The middle one: a single slow key (a garbage collection) says little, the usual wait says how it feels.
    const keyMs = times.length ? median(times) : Infinity

    // The wheel turned back through the long conversation: the time of each frame.
    const list = page.locator('.chat .chat-list')
    const listBox = await list.boundingBox()
    await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2)
    await page.evaluate(() => {
      window.__scrollFrames = []
      let last = performance.now()
      const tick = (now) => {
        window.__scrollFrames.push(now - last)
        last = now
        if (!window.__stopScroll) requestAnimationFrame(tick)
      }
      window.__stopScroll = false
      requestAnimationFrame(tick)
    })
    for (let i = 0; i < 80; i++) {
      await page.mouse.wheel(0, -240)
      await page.waitForTimeout(16)
    }
    const scrollFrames = await page.evaluate(() => {
      window.__stopScroll = true
      return window.__scrollFrames.slice(1).sort((a, b) => a - b)
    })
    const scrollFrameMs = scrollFrames.length ? scrollFrames[Math.floor(scrollFrames.length * 0.9)] : Infinity
    // Back to the end, as it is measured from there on.
    await page.mouse.wheel(0, 10_000_000)
    await page.locator('.chat').getByText('END-OF-LONG').waitFor({ timeout: 30_000 })

    // Dragging the border between the long conversation and the terminal: the time of each frame.
    const border = page.locator('.divider-row').first()
    const box2 = await border.boundingBox()
    await page.evaluate(() => {
      window.__frames = []
      let last = performance.now()
      const tick = (now) => {
        window.__frames.push(now - last)
        last = now
        if (!window.__stopFrames) requestAnimationFrame(tick)
      }
      window.__stopFrames = false
      requestAnimationFrame(tick)
    })
    const x = box2.x + box2.width / 2
    const y = box2.y + box2.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let i = 1; i <= 30; i++) await page.mouse.move(x - i * 10, y)
    for (let i = 29; i >= 0; i--) await page.mouse.move(x - i * 10, y)
    await page.mouse.up()
    await page.waitForTimeout(300)
    const frames = await page.evaluate(() => {
      window.__stopFrames = true
      return window.__frames.slice(1)
    })
    const sortedFrames = [...frames].sort((a, b) => a - b)
    const resizeFrameMs = sortedFrames.length ? sortedFrames[Math.floor(sortedFrames.length * 0.9)] : Infinity
    const pane = page.locator('.pane').filter({ has: page.getByRole('tab', { name: /Long conversation/ }) })
    const switchTabMs = await measureTabSwitch(page, pane)
    const opened3000 = await measureHistory(app, page)
    const newSessionMs = await measureNewSession(page, pane)
    return { startMs, memoryMb, idleCpu, openLongMs, keyMs, scrollFrameMs, resizeFrameMs, ...opened3000, newSessionMs, switchTabMs }
  } finally {
    await app?.close()
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : null
// Times take the fastest run: other work on the computer only ever makes them slower. Memory and
// CPU take the middle one.
const TIMES = new Set(['startMs', 'openLongMs', 'keyMs', 'scrollFrameMs', 'resizeFrameMs', 'historyOpenMs', 'newSessionMs', 'switchTabMs'])
const summarize = (runs) => Object.fromEntries(Object.keys(METRICS).map((key) => {
  const values = runs.map((r) => r[key])
  const value = key === 'historyStallMs' ? Math.max(...values) : TIMES.has(key) ? Math.min(...values) : median(values)
  return [key, round(value, key === 'idleCpu' ? 2 : 0)]
}))
/** Each measure's verdict: over its limit, or heavier than the baseline beyond the noise. */
const judge = (result) =>
  Object.entries(METRICS).map(([key, m]) => {
    const now = result[key]
    const before = baseline?.numbers?.[key]
    const overLimit = !Number.isFinite(now) || now > m.limit
    const heavier = typeof before === 'number' && now > before * (1 + WORSE) && now - before > m.noise
    const worse = heavier && m.compared
    return { key, m, now, before, overLimit, worse, warn: heavier && !m.compared, ok: !overLimit && !worse }
  })

// Measured in rounds of three runs. A failing measure is measured again (up to two rounds more),
// as a busy moment on the computer can slow one round down; it fails only if it stays heavy.
const ROUNDS = 3
const runs = []
let verdicts = []
// On Windows tempFolder points TEMP and TMP at the history fixture, which is gone when load starts.
const tempEnv = { TEMP: process.env.TEMP, TMP: process.env.TMP }
const fixture = tempFolder('perf-history-')
try {
  const history = setUpHistory(fixture)
  if (startsAlone) console.log(`PERF-SAMPLE\t${JSON.stringify(await measureStarts(history, START_FOLDERS_ALONE))}`)
  for (let round_ = 1; !startsAlone && round_ <= (sample ? 1 : ROUNDS); round_++) {
    for (let i = 0; i < (sample ? 1 : RUNS); i++) {
      const r = sample ? await onceMoreIfHung(() => measureOnce(history), noteHung) : await measureOnce(history)
      runs.push(r)
      console.log(`run ${runs.length}: ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v, k === 'idleCpu' ? 2 : 0)])))}`)
    }
    if (sample) {
      const { first, later } = await measureStarts(history)
      runs[0].startMs = median([runs[0].startMs, ...first])
      runs[0].laterStartMs = median(later)
      break
    }
    verdicts = judge(summarize(runs))
    // A longest stall already over the limit cannot be reduced by more samples.
    const stalled = verdicts.some(({ key, overLimit }) => key === 'historyStallMs' && overLimit)
    if (save || stalled || verdicts.every((v) => v.ok)) break
    if (round_ < ROUNDS) console.log(`heavier than expected (${verdicts.filter((v) => !v.ok).map((v) => v.key).join(', ')}): measuring again`)
  }
} finally {
  rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
if (startsAlone) {
  // Written out before the exit, which does not wait for it on every system.
  await new Promise((written) => process.stdout.write('', written))
  process.exit(0)
}
const runLoad = () => spawnSync(process.execPath, [join(appDir, 'e2e', 'perf-load.mjs'), ...process.argv.slice(2)], {
  stdio: 'inherit', windowsHide: true, env: { ...process.env, ...tempEnv },
})
if (sample) {
  console.log(`PERF-SAMPLE\t${JSON.stringify(runs[0])}`)
  // Its window made anew is no reading, as in a start (see perf-load.mjs).
  let load = runLoad()
  for (let tries = 1; load.status === WINDOW_MADE_ANEW_CODE && tries < TRIES; tries++) {
    noteHung({ start: 'growing conversations', windowMadeAnew: true })
    load = runLoad()
  }
  process.exit(load.status ?? 1)
}
const result = summarize(runs)
let failed = 0
for (const { m, now, before, overLimit, worse, warn, ok } of verdicts) {
  if (!ok) failed++
  const versus = typeof before === 'number' ? ` (baseline ${before}${m.unit}, ${before ? `${now >= before ? '+' : ''}${round(((now - before) / before) * 100)}%` : ''})` : ''
  const why = overLimit ? ` over the limit of ${m.limit}${m.unit}` : worse || warn ? ` more than ${WORSE * 100}% heavier than the baseline` : ''
  console.log(`${ok ? (warn ? 'WARN' : 'PASS') : 'FAIL'} ${m.label}: ${now}${m.unit}${versus}${why}`)
}
// A line for the record of each version's weight, tab-separated.
console.log(`TSV\t${Object.keys(METRICS).map((k) => result[k]).join('\t')}`)
const hardFailure = verdicts.some((v) => v.overLimit)
if (save && !hardFailure) {
  const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
  writeFileSync(baselineFile, JSON.stringify({ version, measuredAt: new Date().toISOString().slice(0, 10), numbers: result }, null, 2) + '\n')
  console.log(`saved as the baseline (${version})`)
}
console.log(failed ? `${failed} failed` : 'all passed')
if (save && hardFailure) process.exit(1)
// Then the weight of long working sessions shown as chats (see perf-load.mjs), with the same options.
console.log('\nLong working sessions shown as chats:')
const load = runLoad()
process.exit(hardFailure || ((failed || load.status !== 0) && !save) ? 1 : 0)

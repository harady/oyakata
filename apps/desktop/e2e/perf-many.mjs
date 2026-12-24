// Many workbenches and many sessions: 25 workbenches holding 60 sessions (6 of them running, the
// workbenches that hold the rest put to sleep, as a person who makes one workbench for each product
// ends up with), against 5 workbenches holding 10. Both are measured here, one after the other, in
// turns, on the same computer, so what is compared is the same machine's. Measured: the time to
// start, the memory and the CPU while nothing happens, the time to switch from one workbench to
// another, to wake one put to sleep, to open the sidebar's "Show more", a frame of the sidebar's
// scroll with it open, and the time Jump to a session takes to answer.
//
// It fails when a switch between workbenches that run takes more than 200 ms, or when the many
// are much slower than the few (SLOWER times, for what should not depend on how many there are).
// Every number is printed, to be kept where the next change can be compared with it.
//
//   pnpm build && pnpm perf:many
//
// Another size, in the place of the many, with past conversations too (a tenth as many beside the
// few); each workbench then works in a folder of its own, as one for each product does:
//
//   OYAKATA_MANY_RUNS=5 pnpm perf:many --workbenches 20 --sessions 150 --history 3000
//
// Then also measured: a filter of the sidebar's sessions put on and taken off, History opened, a
// search of it for words said in one conversation, and the same once all of it is loaded.
//
// Not part of pnpm e2e (it takes minutes). Runs hidden. The sessions are a stand-in agent that draws its screen and waits.

import { _electron as electron } from 'playwright-core'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RUNS = Number(process.env.OYAKATA_MANY_RUNS) || 2
const RUNNING = 6
// The sessions here were used a moment ago.
const RECENT = Date.now() - 3_600_000
const SWITCH_LIMIT_MS = 200
// What does not depend on the number of workbenches may not take more than this many times as long with many.
const SLOWER = 3
// Under this, a difference is noise, whatever the share.
const NOISE_MS = 60

const { values: size } = parseArgs({ options: { workbenches: { type: 'string', default: '25' }, sessions: { type: 'string', default: '60' }, history: { type: 'string', default: '0' } } })
const SHAPES = {
  few: { workbenches: 5, sessions: 10, history: Math.round(Number(size.history) / 10) },
  many: { workbenches: Number(size.workbenches), sessions: Number(size.sessions), history: Number(size.history) },
}
if (Object.values(SHAPES.many).some((n) => !Number.isInteger(n) || n < 0) || SHAPES.many.workbenches < 5 || SHAPES.many.sessions < RUNNING + SHAPES.many.workbenches) throw new Error('Whole numbers: at least 5 workbenches, and sessions for each of them.')
const HISTORY = SHAPES.many.history > 0
if (HISTORY && SHAPES.few.history < 2) throw new Error('--history: at least 15, a tenth of which the few have')
/** Said in one past conversation, not in its title: near the newest, and the oldest of all. */
const SAID = 'the heron stood in the shallows'
const SAID_LONG_AGO = 'the lighthouse keeper counted ships'

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const round = (x) => Math.round(x)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

/**
 * Past conversations, the newest first in number: half of them Claude Code's, half Codex's, in the
 * folders of the workbenches in turn. Every tenth has about 300 KB of a tool's output, as in perf.mjs.
 */
function seedHistory(userData, shape, folderOf) {
  const output = 'A line of tool output from reading a source file.\n'.repeat(6_400)
  const codexDay = join(userData, 'codex-home', 'sessions', '2026', '01', '01')
  mkdirSync(codexDay, { recursive: true })
  for (let i = 0; i < shape.history; i++) {
    const id = `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`
    const cwd = folderOf(i % shape.workbenches)
    const at = new Date(RECENT - i * 600_000)
    const timestamp = at.toISOString()
    const answer = i === Math.min(20, shape.history - 2) ? SAID : i === shape.history - 1 ? SAID_LONG_AGO : 'Finished.'
    let file
    let lines
    if (i % 2 === 0) {
      const project = join(userData, 'claude-config', 'projects', `product-${i % shape.workbenches}`)
      mkdirSync(project, { recursive: true })
      file = join(project, `${id}.jsonl`)
      const said = (type, uuid, content) => ({ type, uuid, sessionId: id, cwd, timestamp, message: { role: type, content } })
      lines = [said('user', `u${i}`, `Review change ${i}`), ...(i % 20 === 0 ? [said('user', `r${i}`, [{ type: 'tool_result', content: output }])] : []), said('assistant', `a${i}`, [{ type: 'text', text: answer }])]
    } else {
      file = join(codexDay, `rollout-2026-01-01T12-00-00-${id}.jsonl`)
      const item = (payload) => ({ timestamp, type: 'response_item', payload })
      lines = [
        { timestamp, type: 'session_meta', payload: { id, cwd, timestamp, source: 'cli', originator: 'codex-tui' } },
        item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: `Check change ${i}` }] }),
        ...(i % 20 === 1 ? [item({ type: 'function_call_output', call_id: `call_${i}`, output })] : []),
        item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] }),
      ]
    }
    writeFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join(''))
    utimesSync(file, at, at)
  }
}

function setUp(userData, shape) {
  const work = join(userData, 'work')
  // The folder of a workbench: its own when past conversations are measured too, else one for all.
  const folderOf = (w) => HISTORY ? join(userData, `product-${w}`) : work
  for (let w = 0; w < shape.workbenches; w++) mkdirSync(folderOf(w), { recursive: true })
  if (HISTORY) seedHistory(userData, shape, folderOf)
  const fake = join(userData, 'fake-agent.mjs')
  writeFileSync(
    fake,
    "const draw = () => { let s = '\\x1b[2J\\x1b[H'; for (let i = 0; i < (process.stdout.rows || 40); i++) s += 'stand-in agent screen line ' + i + ' ' + '='.repeat(Math.max(0, (process.stdout.columns || 80) - 40)) + '\\r\\n'; process.stdout.write(s + '> ') }\ndraw()\nprocess.stdout.on('resize', draw)\nprocess.stdin.resume()\n",
  )
  const awake = RUNNING / 2
  // The first workbenches hold two sessions each and are awake; the rest share the other sessions
  // and sleep (their sessions do not start when the app opens).
  const sleeping = shape.workbenches - awake
  const rest = shape.sessions - RUNNING
  const sessions = Array.from({ length: shape.sessions }, (_, i) => ({
    id: `s${i}`,
    vendor: 'claude',
    cwd: folderOf(i < RUNNING ? Math.floor(i / 2) : awake + ((i - RUNNING) % sleeping)),
    title: `Session ${i}`,
    createdAt: i + 1,
    lastActiveAt: RECENT + i + 1,
    vendorSessionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  }))
  const workbenches = Array.from({ length: shape.workbenches }, (_, w) => {
    const ids = w < awake ? [2 * w, 2 * w + 1] : sessions.slice(RUNNING).filter((_, i) => i % sleeping === w - awake).map((s) => Number(s.id.slice(1)))
    const tabs = ids.map((i) => `s${i}`)
    return {
      id: `wb_${w}`,
      name: `Product ${w}`,
      ...(w < awake ? {} : { asleep: true }),
      layout: { kind: 'pane', id: `p_${w}`, sessionId: tabs[0], tabs },
    }
  })
  void rest
  writeFileSync(
    join(userData, 'state.json'),
    JSON.stringify({
      version: 2,
      chosenPermissions: true,
      sessions,
      workbenches,
      activeWorkbenchId: 'wb_0',
      settings: { commands: { claude: `node '${fake}'` } },
    }),
  )
}

async function nextFrame(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
}

/** The sidebar's filter, and History: opened, searched, and searched once all of it is loaded. */
async function measureLists(page, metrics) {
  const since = async (from) => {
    await nextFrame(page)
    return performance.now() - from
  }
  const section = page.locator('section.side-section[aria-label="Sessions"]')
  await section.getByRole('button', { name: 'Filter and sort' }).click()
  const menu = page.getByRole('menu', { name: 'Filter and sort' })
  const choice = menu.getByRole('menuitemradio', { name: 'Needs attention', exact: true })
  await choice.waitFor()
  let from = performance.now()
  await choice.click({ force: true })
  await section.getByText('No sessions match this status.').waitFor({ timeout: 30_000 })
  const filterMs = await since(from)
  await page.keyboard.press('Escape')
  const clear = section.getByRole('button', { name: /^Clear status filter/ })
  await clear.waitFor()
  from = performance.now()
  await clear.click({ force: true })
  await section.locator('.s-title').first().waitFor({ timeout: 30_000 })
  const clearFilterMs = await since(from)

  await page.locator('.topbar .side-toggle').click()
  const side = page.locator('.right-side')
  const tab = side.getByRole('tab', { name: 'History' })
  await tab.waitFor()
  from = performance.now()
  await tab.click({ force: true })
  await side.locator('.history-list[aria-busy="false"]').first().waitFor({ timeout: 60_000 })
  const historyOpenMs = await since(from)
  await side.getByRole('radio', { name: 'All' }).click()
  await side.locator('.history-row').first().waitFor({ timeout: 30_000 })
  // From here on the page itself presses and looks: Playwright finds a control by its name by going
  // through every row, which with thousands of them takes longer than what is measured.
  // The box waits 0.4 s after the last key before it searches what was said: that is in both.
  const find = (words) => page.evaluate(async (words) => {
    const box = document.querySelector('.right-side .history-search')
    const from = performance.now()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, words)
    box.dispatchEvent(new Event('input', { bubbles: true }))
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    while (![...document.querySelectorAll('.right-side .history-snippet')].some((s) => s.textContent.includes(words))) {
      if (performance.now() - from > 60_000) throw new Error(`not found in a minute: ${words}`)
      await frame()
    }
    await frame()
    return performance.now() - from
  }, words)
  const clearSearch = (rows) => page.evaluate(async (rows) => {
    const box = document.querySelector('.right-side .history-search')
    const from = performance.now()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, '')
    box.dispatchEvent(new Event('input', { bubbles: true }))
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    while (document.querySelectorAll('.right-side .history-row').length < rows) {
      if (performance.now() - from > 60_000) throw new Error('the rows did not come back in a minute')
      await frame()
    }
    await frame()
    return performance.now() - from
  }, rows)
  const searchMs = await find(SAID)
  await clearSearch(2)
  const { historyAllMs, historyStepMs, historyRows } = await page.evaluate(async () => {
    const side = document.querySelector('.right-side')
    const count = () => side.querySelectorAll('.history-row').length
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const from = performance.now()
    let historyStepMs = 0
    for (let more; (more = side.querySelector('.history-more')); ) {
      const rows = count()
      const step = performance.now()
      more.click()
      while (count() <= rows && side.querySelector('.history-more')) {
        if (performance.now() - step > 60_000) throw new Error('Show more showed no more in a minute')
        await frame()
      }
      await frame()
      historyStepMs = performance.now() - step
    }
    return { historyAllMs: performance.now() - from, historyStepMs, historyRows: count() }
  })
  const searchAllMs = await find(SAID_LONG_AGO)
  const clearSearchMs = await clearSearch(historyRows)
  const memoryAfterMb = (await metrics()).reduce((n, m) => n + m.memoryKb, 0) / 1024
  return { filterMs, clearFilterMs, historyOpenMs, searchMs, historyAllMs, historyStepMs, historyRows, searchAllMs, clearSearchMs, memoryAfterMb }
}

async function measureOnce(shape) {
  const userData = tempFolder('many-')
  let app
  try {
    setUp(userData, shape)
    const started = Date.now()
    const target = perfTarget(appDir, userData)
    app = await electron.launch({
      ...target,
      env: { ...target.env, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
    })
    const page = await app.firstWindow()
    await page.waitForFunction(() => document.querySelectorAll('.sidebar button.workbench').length >= 1 && document.querySelector('.pane .xterm'), null, { timeout: 60_000 })
    const startMs = Date.now() - started
    // The agents that run start one at a time, about 2 s apart, and things settle.
    await page.waitForTimeout(8000 + 2000 * RUNNING)

    const metrics = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, memoryKb: m.memory.workingSetSize, cpuSeconds: m.cpu.cumulativeCPUUsage ?? 0 })))
    const before = await metrics()
    const memoryMb = before.reduce((n, m) => n + m.memoryKb, 0) / 1024
    const idleFor = 10_000
    await page.waitForTimeout(idleFor)
    const after = await metrics()
    const used = after.reduce((n, m) => n + Math.max(0, m.cpuSeconds - (before.find((b) => b.pid === m.pid)?.cpuSeconds ?? m.cpuSeconds)), 0)
    const idleCpu = (used / (idleFor / 1000) / cpus().length) * 100

    const shown = (name) => page.waitForFunction((n) => document.querySelector('.window-workbench-name')?.textContent === n, name, { timeout: 30_000 })
    const row = (name) => page.locator('.sidebar button.workbench').filter({ has: page.locator('.wb-name', { hasText: new RegExp(`^${name}\\s*$`) }) }).first()

    // Switching between the workbenches that run: the click to the frame that shows the other.
    const switches = []
    for (let i = 0; i < 12; i++) {
      const name = `Product ${(i % 3 === 0 ? 1 : i % 3 === 1 ? 2 : 0)}`
      const started = performance.now()
      await row(name).click({ force: true })
      await shown(name)
      await nextFrame(page)
      switches.push(performance.now() - started)
    }
    // The first of them also builds the terminals it shows for the first time.
    const switchMs = median(switches.slice(3))
    const switchWorstMs = Math.max(...switches.slice(3))

    // "Show more": the click to the last workbench in the list.
    const more = page.locator('.workbench-list .more-sessions button')
    const lastName = `Product ${shape.workbenches - 1}`
    let showMoreMs = 0
    if (await more.count()) {
      const t0 = performance.now()
      await more.click({ force: true })
      await row(lastName).waitFor({ timeout: 30_000 })
      await nextFrame(page)
      showMoreMs = performance.now() - t0
    }

    // The sidebar's scroll with it open: the time of each frame.
    await page.evaluate(() => {
      window.__frames = []
      window.__stopFrames = false
      let last = performance.now()
      const tick = (now) => {
        window.__frames.push(now - last)
        last = now
        if (!window.__stopFrames) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const sidebar = await page.locator('.sidebar').boundingBox()
    await page.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height / 2)
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, i < 20 ? 200 : -200)
      await page.waitForTimeout(16)
    }
    const frames = await page.evaluate(() => {
      window.__stopFrames = true
      return window.__frames.slice(1).sort((a, b) => a - b)
    })
    const scrollFrameMs = frames.length ? frames[Math.floor(frames.length * 0.9)] : Infinity

    // Waking a workbench that sleeps: the click to the frame that shows it (its sessions start in turn, after).
    const wake = `Product ${shape.workbenches - 1}`
    await row(wake).scrollIntoViewIfNeeded()
    const w0 = performance.now()
    await row(wake).click({ force: true })
    await shown(wake)
    await nextFrame(page)
    const wakeMs = performance.now() - w0

    // Jump to a session: the keys to the list that has it.
    await page.keyboard.press('Control+Shift+J')
    const box = page.getByRole('textbox', { name: 'Jump to a session' })
    await box.waitFor({ timeout: 10_000 })
    const j0 = performance.now()
    await box.fill(`Session ${shape.sessions - 1}`)
    await page.getByRole('option', { name: new RegExp(`Session ${shape.sessions - 1}\\b`) }).first().waitFor({ timeout: 10_000 })
    const jumpMs = performance.now() - j0
    await page.keyboard.press('Escape')

    return { startMs, memoryMb, idleCpu, switchMs, switchWorstMs, showMoreMs, scrollFrameMs, wakeMs, jumpMs, ...(HISTORY ? await measureLists(page, metrics) : {}) }
  } finally {
    await app?.close().catch(() => {})
  }
}

const results = { few: [], many: [] }
for (let run = 0; run < RUNS; run++) {
  for (const name of ['few', 'many']) {
    const r = await measureOnce(SHAPES[name])
    results[name].push(r)
    console.log(`run ${run + 1} ${name}: ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v * 10) / 10])))}`)
  }
}

const keys = ['startMs', 'memoryMb', 'idleCpu', 'switchMs', 'switchWorstMs', 'showMoreMs', 'scrollFrameMs', 'wakeMs', 'jumpMs', ...(HISTORY ? ['filterMs', 'clearFilterMs', 'historyOpenMs', 'searchMs', 'historyAllMs', 'historyStepMs', 'historyRows', 'searchAllMs', 'clearSearchMs', 'memoryAfterMb'] : [])]
const label = {
  startMs: 'start (ms)',
  memoryMb: 'memory, all processes (MB)',
  idleCpu: 'CPU while nothing happens (% of the computer)',
  switchMs: 'switch between workbenches that run, middle (ms)',
  switchWorstMs: 'switch between workbenches that run, worst (ms)',
  showMoreMs: 'open Show more (ms)',
  scrollFrameMs: 'a frame of the sidebar scroll, 90th percentile (ms)',
  wakeMs: 'wake a workbench put to sleep (ms)',
  jumpMs: 'Jump to a session answers (ms)',
  filterMs: 'filter the sessions by status (ms)',
  clearFilterMs: 'take the filter off (ms)',
  historyOpenMs: 'open History (ms)',
  searchMs: 'find words said in a recent conversation (ms)',
  historyAllMs: 'Show more until all of History is there (ms)',
  historyStepMs: 'the last of those, on its own (ms)',
  historyRows: 'conversations listed then',
  searchAllMs: 'then find words said in the oldest (ms)',
  clearSearchMs: 'take that search off again (ms)',
  memoryAfterMb: 'memory after that, all processes (MB)',
}
const pick = (name, k) => median(results[name].map((r) => r[k]))
console.log(`\nnumbers (middle of the runs): few = ${Object.values(SHAPES.few).join(' / ')}, many = ${Object.values(SHAPES.many).join(' / ')} (workbenches / sessions / past conversations)`)
/** The middle, and from the least to the most. */
const shown = (k, name) => {
  const all = results[name].map((r) => Math.round(r[k] * 10) / 10)
  return `${String(Math.round(pick(name, k) * 10) / 10).padStart(8)} (${Math.min(...all)}–${Math.max(...all)})`.padEnd(28)
}
const table = {}
for (const k of keys) {
  table[k] = { few: pick('few', k), many: pick('many', k) }
  console.log(`${label[k].padEnd(58)} few ${shown(k, 'few')}   many ${shown(k, 'many')}`)
}

// The worst of the runs, as a person feels the slowest switch.
const worstMany = Math.max(...results.many.map((r) => r.switchWorstMs))
check(`a switch between workbenches that run takes at most ${SWITCH_LIMIT_MS} ms with ${SHAPES.many.workbenches} workbenches`, table.switchMs.many <= SWITCH_LIMIT_MS, `middle ${round(table.switchMs.many)} ms, worst ${round(worstMany)} ms`)
for (const k of ['switchMs', 'showMoreMs', 'scrollFrameMs', 'wakeMs', 'jumpMs']) {
  const { few, many } = table[k]
  const ok = many <= Math.max(few * SLOWER, few + NOISE_MS)
  check(`${label[k]} does not grow with the number of workbenches`, ok, `few ${round(few)}, many ${round(many)}`)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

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
// Not part of pnpm e2e (it takes minutes). Runs hidden. The sessions are a stand-in agent that draws its screen and waits.

import { _electron as electron } from 'playwright-core'
import { writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

const SHAPES = {
  few: { workbenches: 5, sessions: 10 },
  many: { workbenches: 25, sessions: 60 },
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const round = (x) => Math.round(x)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

function setUp(userData, shape) {
  const work = join(userData, 'work')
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
    cwd: work,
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

    return { startMs, memoryMb, idleCpu, switchMs, switchWorstMs, showMoreMs, scrollFrameMs, wakeMs, jumpMs }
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

const keys = ['startMs', 'memoryMb', 'idleCpu', 'switchMs', 'switchWorstMs', 'showMoreMs', 'scrollFrameMs', 'wakeMs', 'jumpMs']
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
}
const pick = (name, k) => median(results[name].map((r) => r[k]))
console.log('\nnumbers (middle of the runs): few = 5 workbenches / 10 sessions, many = 25 / 60')
const table = {}
for (const k of keys) {
  table[k] = { few: pick('few', k), many: pick('many', k) }
  console.log(`${label[k].padEnd(58)} few ${String(Math.round(table[k].few * 10) / 10).padStart(8)}   many ${String(Math.round(table[k].many * 10) / 10).padStart(8)}`)
}

// The worst of the runs, as a person feels the slowest switch.
const worstMany = Math.max(...results.many.map((r) => r.switchWorstMs))
check(`a switch between workbenches that run takes at most ${SWITCH_LIMIT_MS} ms with 25 workbenches`, table.switchMs.many <= SWITCH_LIMIT_MS, `middle ${round(table.switchMs.many)} ms, worst ${round(worstMany)} ms`)
for (const k of ['switchMs', 'showMoreMs', 'scrollFrameMs', 'wakeMs', 'jumpMs']) {
  const { few, many } = table[k]
  const ok = many <= Math.max(few * SLOWER, few + NOISE_MS)
  check(`${label[k]} does not grow with the number of workbenches`, ok, `few ${round(few)}, many ${round(many)}`)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)

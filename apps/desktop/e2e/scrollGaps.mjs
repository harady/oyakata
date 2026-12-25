// Where the time goes when a long conversation, scrolled while the computer is busy, shows no frame
// for a long while: rounds of scrolling with and without made-up load, each recorded, and for each
// long gap what every thread of the app did in it. Prints; nothing is judged.
import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { constants, cpus, setPriority } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LONG = Number(process.env.GAP_MS ?? 60)
// Kept with the run's pictures too.
const kept = join(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(kept, { recursive: true })
const log = (text) => { console.log(text); appendFileSync(join(kept, `scroll-gaps-${process.pid}.txt`), text + '\n') }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** `traced`: with a recording (which itself costs a little), or only the clocks. */
export async function scrollGaps({ minutes = 4.2, traced = true, builds = 24, agents = 8, typing = true, after = 1200, quietEvery = 8 } = {}) {
  const began = Date.now()
  const userData = tempFolder('scroll-gaps-')
  const claudeConfig = join(userData, 'claude-config')
  const project = join(claudeConfig, 'projects', 'p')
  const work = join(userData, 'work')
  mkdirSync(project, { recursive: true })
  mkdirSync(work)
  const id = '00000000-0000-4000-8000-000000000000'
  const lines = []
  for (let t = 0; t < 1500; t++) lines.push(
    { type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37}.` } },
    { type: 'assistant', uuid: `c${t}`, message: { content: [{ type: 'tool_use', id: `t${t}`, name: 'Read', input: { file_path: `src/m${t % 37}.ts` } }] } },
    { type: 'user', uuid: `r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `t${t}`, content: 'export const value = 1\n'.repeat(20) }] } },
    { type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. Moved into **its own file**.\n\n\`\`\`ts\nexport const f${t} = 1\n\`\`\`${t === 1499 ? '\n\nEND-OF-LONG' : ''}` }] } })
  writeFileSync(join(project, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const fake = join(userData, 'fake.mjs')
  writeFileSync(fake, "process.stdout.write('stand-in agent\\r\\n> ')\nprocess.stdin.resume()\n")
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    sessions: [{ id: 's0', vendor: 'claude', cwd: work, title: 'Long conversation', createdAt: 1, lastActiveAt: Date.now(), vendorSessionId: id, view: 'chat' }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's0', tabs: ['s0'] } }],
    activeWorkbenchId: 'wb_main', settings: { commands: { claude: `node '${fake}'` } },
  }))
  const target = perfTarget(appDir, userData)
  const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home') } })
  const load = []
  const stopLoad = () => { for (const p of load.splice(0)) p.kill() }
  const seen = { quiet: [], busy: [] }
  try {
    const page = await app.firstWindow()
    await page.locator('.chat').getByText('END-OF-LONG').waitFor({ timeout: 90_000 })
    const pids = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name })))
    // As on a person's screen: at the usual priority, whatever the machine runs its jobs at.
    for (const { pid } of pids) try { setPriority(pid, constants.priority.PRIORITY_NORMAL) } catch {}
    const cdp = await page.context().newCDPSession(page)
    log(`${cpus().length} processors; ${pids.map((p) => p.type).join(', ')}`)
    // The main process's own clock: how late a timer of 20 ms comes.
    await app.evaluate(() => {
      globalThis.__late = []
      let last = performance.now()
      setInterval(() => { const n = performance.now(); if (n - last > 150) globalThis.__late.push({ end: performance.timeOrigin + n, ms: n - last }); last = n }, 20)
    })
    // The page's clocks: a timer of the page, one of a worker of it (no page work there), and its frames.
    await page.evaluate(() => {
      window.__late = []
      window.__frames = []
      let last = performance.now()
      setInterval(() => { const n = performance.now(); if (n - last > 150) window.__late.push({ end: performance.timeOrigin + n, ms: n - last }); last = n }, 20)
    })
    await wait(3000)
    for (let round = 0; Date.now() - began < minutes * 60_000; round++) {
      const way = round % quietEvery === 0 ? 'quiet' : 'busy'
      if (way === 'busy') {
        setPriority(process.pid, constants.priority.PRIORITY_BELOW_NORMAL) // passed on, as the app does it
        const spin = 'const end=Date.now()+40000;let x=0;while(Date.now()<end)x+=Math.sqrt(x+1)'
        const burst = 'const end=Date.now()+40000;const go=()=>{const t=Date.now();while(Date.now()-t<6);if(t<end)setTimeout(go,50)};go()'
        for (let i = 0; i < builds; i++) load.push(spawn(process.execPath, ['-e', spin], { stdio: 'ignore', windowsHide: true }))
        for (let i = 0; i < agents; i++) load.push(spawn(process.execPath, ['-e', burst], { stdio: 'ignore', windowsHide: true }))
        setPriority(process.pid, constants.priority.PRIORITY_NORMAL)
        await wait(after)
      } else await wait(500)
      if (traced) await cdp.send('Tracing.start', { transferMode: 'ReturnAsStream', streamFormat: 'json', traceConfig: { recordMode: 'recordAsMuchAsPossible', traceBufferSizeInKb: 200_000, includedCategories: ['toplevel', 'cc', 'viz', 'gpu', 'blink', 'blink.user_timing', 'v8', 'input', 'latencyInfo', 'ipc', 'scheduler', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-system_stats'], excludedCategories: [] } })
      if (typing) {
        const t = performance.now()
        await page.locator('.chat').getByRole('textbox').click()
        await page.keyboard.type('the quick brown fox jumps over the lazy dog, twice over', { delay: 40 })
        await wait(250)
        log(`  typed in ${(performance.now() - t).toFixed(0)} ms`)
      }
      const area = await page.locator('.chat .chat-list').boundingBox()
      await page.evaluate(() => {
        window.__late.length = 0
        window.__frames = []
        performance.mark('gap-zero')
        window.__zero = performance.now()
        window.__on = true
        let last = performance.now()
        const step = () => { const n = performance.now(); window.__frames.push({ end: n - window.__zero, ms: n - last }); last = n; if (window.__on) requestAnimationFrame(step) }
        requestAnimationFrame(step)
      })
      await app.evaluate(() => { globalThis.__late.length = 0 })
      const acks = []
      const before = busyTime()
      for (let i = 0; i < 50; i++) {
        const t = performance.now()
        await page.mouse.move(area.x + area.width / 2 + (i % 10) * 8, area.y + area.height / 2 + (i % 7) * 6)
        await page.mouse.wheel(0, i < 25 ? -240 : 240)
        acks.push(Math.round(performance.now() - t))
        await wait(30)
      }
      const used = share(before, busyTime())
      const got = await page.evaluate(() => { window.__on = false; return { frames: window.__frames.slice(2), late: window.__late.map((l) => ({ end: l.end - performance.timeOrigin - window.__zero, ms: l.ms })), zero: performance.timeOrigin + window.__zero } })
      const mainLate = await app.evaluate((_, zero) => globalThis.__late.map((l) => ({ end: l.end - zero, ms: l.ms })), got.zero)
      stopLoad()
      const recording = traced ? await stopped(cdp) : null
      const gaps = got.frames.filter((f) => f.ms >= LONG)
      const max = Math.max(...got.frames.map((f) => f.ms))
      seen[way].push(Math.round(max))
      const sorted = got.frames.map((f) => f.ms).sort((a, b) => a - b)
      log(`ROUND ${round} ${way}: processors ${used}% busy; frames ${sorted.length}, half within ${sorted[sorted.length >> 1]?.toFixed(0)} ms, longest ${max.toFixed(0)}; slowest wheel answer ${Math.max(...acks)}; page timer late ${say(got.late)}; main timer late ${say(mainLate)}`)
      if (recording && gaps.length) report(recording, gaps)
      if (typing) { await page.keyboard.press('Control+A'); await page.keyboard.press('Delete') }
      await wait(1500)
    }
  } finally {
    stopLoad()
    log(`LONGEST quiet ${seen.quiet.join(' ')} | busy ${seen.busy.join(' ')}`)
    await app.close().catch(() => {})
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

const busyTime = () => cpus().reduce((t, { times }) => ({ idle: t.idle + times.idle, all: t.all + times.user + times.nice + times.sys + times.irq + times.idle }), { idle: 0, all: 0 })
const share = (a, b) => Math.round(100 * (1 - (b.idle - a.idle) / (b.all - a.all)))

/** Ends the recording and reads it. */
async function stopped(cdp) {
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve))
  await cdp.send('Tracing.end')
  const { stream } = await done
  const parts = []
  for (let eof = false; !eof;) {
    const part = await cdp.send('IO.read', { handle: stream, size: 8 << 20 })
    parts.push(part.base64Encoded ? Buffer.from(part.data, 'base64').toString() : part.data)
    eof = part.eof
  }
  await cdp.send('IO.close', { handle: stream })
  return parts.join('')
}

const say = (late) => (late.length ? late.map((l) => `${l.ms.toFixed(0)}@${(l.end - l.ms).toFixed(0)}`).join(' ') : 'none')

/** For each gap, what each thread of the app did in it: time its tasks took, and time they had a processor. */
function report(recording, gaps) {
  const { traceEvents } = JSON.parse(recording)
  const processes = new Map()
  const threads = new Map()
  for (const e of traceEvents) if (e.ph === 'M') {
    if (e.name === 'process_name') processes.set(e.pid, e.args.name)
    if (e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name)
  }
  const zero = traceEvents.find((e) => e.name === 'gap-zero')?.ts
  if (zero === undefined) return void log('  the recording has no start mark')
  const name = (e) => `${processes.get(e.pid) ?? e.pid}/${threads.get(`${e.pid}:${e.tid}`) ?? e.tid}`
  // Begin and end events made into whole ones.
  const whole = []
  const open = new Map()
  for (const e of [...traceEvents].sort((a, b) => a.ts - b.ts)) {
    if (e.ph === 'X' && e.dur) whole.push(e)
    else if (e.ph === 'B') { const k = `${e.pid}:${e.tid}`; if (!open.has(k)) open.set(k, []); open.get(k).push(e) }
    else if (e.ph === 'E') { const b = open.get(`${e.pid}:${e.tid}`)?.pop(); if (b) whole.push({ ...b, dur: e.ts - b.ts, tdur: e.tts !== undefined && b.tts !== undefined ? e.tts - b.tts : undefined }) }
  }
  for (const gap of gaps) {
    const from = zero + (gap.end - gap.ms) * 1000
    const to = zero + gap.end * 1000
    log(`  GAP ${gap.ms.toFixed(0)} ms from ${(gap.end - gap.ms).toFixed(0)}`)
    const of = new Map()
    for (const e of whole) {
      const inside = Math.min(e.ts + e.dur, to) - Math.max(e.ts, from)
      if (inside <= 0) continue
      const k = name(e)
      const t = of.get(k) ?? { events: [], count: 0 }
      t.count++
      t.events.push({ e, inside })
      of.set(k, t)
    }
    for (const [k, t] of [...of].sort()) {
      // The outermost ones only, for the sum.
      t.events.sort((a, b) => a.e.ts - b.e.ts || b.e.dur - a.e.dur)
      let until = -1, wall = 0, cpu = 0
      for (const { e, inside } of t.events) if (e.ts >= until) { until = e.ts + e.dur; wall += inside; cpu += (e.tdur ?? 0) * (inside / e.dur) }
      const long = [...t.events].sort((a, b) => b.inside - a.inside).slice(0, 7).filter((x) => x.inside > 15_000)
      if (wall < 5_000 && t.count < 20) continue
      log(`    ${k}: ${t.count} events, tasks ${(wall / 1000).toFixed(0)} ms, on a processor ${(cpu / 1000).toFixed(0)} ms${long.map(({ e, inside }) => `\n        ${e.name} ${(inside / 1000).toFixed(0)} ms (cpu ${e.tdur === undefined ? '?' : (e.tdur / 1000).toFixed(0)}) at ${((e.ts - zero) / 1000).toFixed(0)}${e.args?.src_func ? ` ${e.args.src_file ?? ''}:${e.args.src_func}` : e.args?.data ? ' ' + JSON.stringify(e.args.data).slice(0, 120) : ''}`).join('')}`)
    }
  }
}

// The weight of long working sessions shown as chats: four conversations of real size (40 MB
// each, as a day's work leaves), side by side, each growing by a turn a second as a working
// agent's does. Measures the page's CPU while they grow and the app's memory. Run by `pnpm perf`
// after its own measures (see perf.mjs); `--save` keeps the numbers as the new baseline.
//
// The page must not redo all of a conversation for each line added to it: with thousands of
// items, that is a pass over all of them several times a second, for each chat shown.
//
// With `--one-chat`, a single conversation has the whole width: what a chat shows only where there is
// room for it is in the work of that one (for a comparison: see perf-growing.mjs).
//
//   pnpm build && node e2e/perf-load.mjs [--save] [--seconds <number>] [--sample --one-chat]

import { _electron as electron } from 'playwright-core'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const baselineFile = join(appDir, 'e2e', 'perf-load-baseline.json')
const save = process.argv.includes('--save')
const sample = process.argv.includes('--sample')
if (sample && save) throw new Error('A comparison sample cannot save a baseline.')
/** How long the conversations are watched as they grow: longer readings differ less (see perf-growing.mjs). */
const SECONDS = process.argv.includes('--seconds') ? Number(process.argv[process.argv.indexOf('--seconds') + 1]) : 15
if (!(SECONDS > 0)) throw new Error('--seconds must be a number above zero.')
if (save && SECONDS !== 15) throw new Error('A baseline is measured over 15 seconds.')
const MB = 40
const CHATS = process.argv.includes('--one-chat') ? 1 : 4
if (CHATS === 1 && !sample) throw new Error('One chat is measured for a comparison only: the baseline is of four.')

/**
 * What is measured: the limit fails; `compared` fails at more than 20% over the baseline, else
 * only warns (CPU swings with what else the computer does).
 */
const METRICS = {
  growingCpu: { label: 'CPU of the page while four 40 MB conversations grow (% of one core)', unit: '%', limit: 60, compared: false },
  memoryMb: { label: 'Memory of all its processes with them open', unit: 'MB', limit: 2000, compared: true },
}
const WORSE = 0.2

const userData = tempFolder('perf-load-')
const claudeConfig = join(userData, 'claude-config')
const project = join(claudeConfig, 'projects', 'load-project')
mkdirSync(project, { recursive: true })
const work = join(userData, 'work')
mkdirSync(work)
const fake = join(userData, 'fake-agent.mjs')
writeFileSync(fake, "process.stdout.write('stand-in agent\\r\\n> ')\nprocess.stdin.resume()\n")
const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
// A turn as a working session leaves it: a question, a call, its result, an answer with code.
const turn = (t, tag) => [
  { type: 'user', uuid: `${tag}u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } },
  { type: 'assistant', uuid: `${tag}c${t}`, message: { content: [{ type: 'tool_use', id: `${tag}tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } },
  { type: 'user', uuid: `${tag}r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `${tag}tool_${t}`, content: 'export const value = 1 // a line of the file as it was read\n'.repeat(30) }] } },
  { type: 'assistant', uuid: `${tag}a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file** and kept the names.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`` }] } },
]
const lines = (t, tag) => turn(t, tag).map((l) => JSON.stringify(l)).join('\n') + '\n'
const files = []
for (let i = 0; i < CHATS; i++) {
  const file = join(project, `${id(i)}.jsonl`)
  files.push(file)
  const chunks = []
  let size = 0
  for (let t = 0; size < MB * 1024 * 1024; t++) {
    const text = lines(t, `s${i}`)
    chunks.push(text)
    size += text.length
  }
  chunks.push(JSON.stringify({ type: 'assistant', uuid: `s${i}end`, message: { content: [{ type: 'text', text: `END-OF-LOAD-${i}` }] } }) + '\n')
  writeFileSync(file, chunks.join(''))
}
const sessions = Array.from({ length: CHATS }, (_, i) => ({ id: `s${i}`, vendor: 'claude', cwd: work, title: `Chat ${i}`, createdAt: i + 1, vendorSessionId: id(i), view: 'chat' }))
const panes = sessions.map((s, i) => ({ kind: 'pane', id: `p${i}`, sessionId: s.id }))
const layout = CHATS === 1 ? panes[0] : { kind: 'split', id: 'n', direction: 'row', sizes: panes.map(() => 1 / CHATS), children: panes }
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, sessions, workbenches: [{ id: 'wb', name: 'Main', layout }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fake}'` } } }))

const target = perfTarget(appDir, userData)
const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') } })
const metrics = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: m.cpu.cumulativeCPUUsage ?? 0, memoryKb: m.memory.workingSetSize })))
let writer = null
const result = {}
try {
  const page = await app.firstWindow()
  for (let i = 0; i < CHATS; i++) await page.locator('.chat').getByText(`END-OF-LOAD-${i}`).waitFor({ timeout: 180_000 })
  await page.waitForTimeout(4000)
  result.memoryMb = Math.round((await metrics()).reduce((n, m) => n + m.memoryKb, 0) / 1024)
  let t = 1_000_000
  writer = setInterval(() => {
    t++
    for (let i = 0; i < CHATS; i++) appendFileSync(files[i], lines(t, `s${i}g`))
  }, 1000)
  await page.waitForTimeout(3000)
  const browser = await page.context().newCDPSession(page)
  await browser.send('Performance.enable')
  /** What the page has spent on each part of its work so far, in seconds. */
  const partsNow = async () => {
    const { metrics: all } = await browser.send('Performance.getMetrics')
    const of = (name) => all.find((m) => m.name === name)?.value
    return { script: of('ScriptDuration'), style: of('RecalcStyleDuration'), layout: of('LayoutDuration') }
  }
  const profiling = !!process.env.OYAKATA_PERF_PROFILE
  const events = []
  if (profiling) {
    await browser.send('Profiler.enable')
    await browser.send('Profiler.setSamplingInterval', { interval: 500 })
    browser.on('Tracing.dataCollected', ({ value }) => events.push(...value))
    await browser.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.stack', transferMode: 'ReportEvents' })
    await browser.send('Profiler.start')
  }
  const partsBefore = await partsNow()
  const before = await metrics()
  const started = Date.now()
  await page.waitForTimeout(SECONDS * 1000)
  const after = await metrics()
  if (profiling) {
    const { profile } = await browser.send('Profiler.stop')
    const ended = new Promise((resolve) => browser.once('Tracing.tracingComplete', resolve))
    await browser.send('Tracing.end')
    await ended
    result.profile = reportProfile(profile, events, (Date.now() - started) / 1000)
  }
  const secs = (Date.now() - started) / 1000
  const partsAfter = await partsNow()
  if (sample) result.parts = Object.fromEntries(Object.entries(partsAfter).map(([part, spent]) => [part, ((spent - partsBefore[part]) / secs) * 1000]))
  result.growingCpu =
    after.filter((m) => m.type === 'Tab').reduce((n, m) => n + Math.max(0, m.cpu - (before.find((b) => b.pid === m.pid)?.cpu ?? m.cpu)), 0) / secs * 100
} finally {
  if (writer) clearInterval(writer)
  await app.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
if (sample) {
  console.log(`PERF-LOAD-SAMPLE\t${JSON.stringify(result)}`)
  process.exit(0)
}
result.growingCpu = Math.round(result.growingCpu)

const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : null
let failed = 0
for (const [key, m] of Object.entries(METRICS)) {
  const now = result[key]
  const before = baseline?.numbers?.[key]
  const overLimit = now > m.limit
  const heavier = typeof before === 'number' && before > 0 && now > before * (1 + WORSE)
  const ok = !overLimit && !(heavier && m.compared)
  if (!ok) failed++
  const versus = typeof before === 'number' ? ` (baseline ${before}${m.unit})` : ''
  console.log(`${ok ? (heavier ? 'WARN' : 'PASS') : 'FAIL'} ${m.label}: ${now}${m.unit}${versus}${overLimit ? ` over the limit of ${m.limit}${m.unit}` : heavier ? ` more than ${WORSE * 100}% heavier than the baseline` : ''}`)
}
console.log(`TSV-LOAD\t${Object.keys(METRICS).map((k) => result[k]).join('\t')}`)
if (save) {
  const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
  writeFileSync(baselineFile, JSON.stringify({ version, measuredAt: new Date().toISOString().slice(0, 10), numbers: result }, null, 2) + '\n')
  console.log(`saved as the baseline (${version})`)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed && !save ? 1 : 0)

/** The functions the page spent its time in, and its style and layout work by what asked for it. */
function reportProfile(profile, events, secs) {
  const total = profile.endTime - profile.startTime
  const per = total / profile.samples.length / 1000
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  // By name and file, not place: the same function is elsewhere in another build.
  const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop().replace(/-[\w-]{8}\.js$/, '.js')}`
  const self = new Map()
  const inclusive = new Map()
  const parent = new Map()
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const hits = new Map()
  for (const id of profile.samples) hits.set(id, (hits.get(id) ?? 0) + 1)
  for (const [id, count] of hits) {
    const n = byId.get(id)
    self.set(name(n), (self.get(name(n)) ?? 0) + count * per)
    const seen = new Set()
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const key = name(byId.get(at))
      if (seen.has(key)) continue
      seen.add(key)
      inclusive.set(key, (inclusive.get(key) ?? 0) + count * per)
    }
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / secs).toFixed(2)} ms/s  ${k}`)
  console.log('PERF-PROFILE self'); for (const l of top(self, 40)) console.log('  ' + l)
  console.log('PERF-PROFILE inclusive'); for (const l of top(inclusive, 60)) console.log('  ' + l)
  const parts = new Map()
  for (const e of events) {
    if (e.ph !== 'X' || !['Layout', 'UpdateLayoutTree', 'Paint', 'PrePaint', 'Layerize', 'UpdateLayer', 'CompositeLayers', 'ParseHTML', 'HitTest', 'ScrollLayer'].includes(e.name)) continue
    const stack = e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace
    const from = stack?.length ? stack.slice(0, 3).map((f) => `${f.functionName || '(anon)'}:${f.lineNumber}`).join(' < ') : '(none)'
    const key = `${e.name}  ${from}`
    const was = parts.get(key) ?? [0, 0]
    parts.set(key, [was[0] + (e.dur ?? 0) / 1000, was[1] + 1])
  }
  console.log('PERF-PROFILE rendering')
  for (const [k, [ms, n]] of [...parts].sort((a, b) => b[1][0] - a[1][0]).slice(0, 40)) console.log(`  ${(ms / secs).toFixed(2)} ms/s  ${(n / secs).toFixed(1)}/s  ${k}`)
  const kept = (m) => Object.fromEntries([...m].filter(([, v]) => v / secs >= 0.01).map(([k, v]) => [k, v / secs]))
  return { self: kept(self), inclusive: kept(inclusive), rendering: Object.fromEntries([...parts].map(([k, [ms, n]]) => [k, [ms / secs, n / secs]])) }
}

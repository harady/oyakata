// Starting the app with a very large conversation open, as a long working session leaves it
// (hundreds of MB, with images in it). Measures what a person feels at start-up: the time until
// the window shows its sessions, the time until the chat has the end of the conversation, the
// longest stall of the app's main loop (it is what freezes the window and its input), and the
// memory of all its processes. Run alone, after `pnpm build`:
//
//   pnpm build && pnpm perf:big [--save]
//
// OYAKATA_PERF_BIG_MB sets another size (default 400), OYAKATA_PERF_BIG_RUNS another number of
// runs (default 3). The fixture is made once for all runs, in a temporary folder that is removed
// at the end. Times take the fastest run, the stall the worst, memory the middle, as perf.mjs
// does. `--save` keeps the numbers as the new baseline (at a release).

import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'

// The sessions here were used a moment ago: one quiet for a week goes behind the sidebar's "Show more".
const RECENT = Date.now() - 3_600_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const baselineFile = join(appDir, 'e2e', 'perf-big-baseline.json')
const save = process.argv.includes('--save')
const MB = Number(process.env.OYAKATA_PERF_BIG_MB) || 400
const RUNS = Number(process.env.OYAKATA_PERF_BIG_RUNS) || 3
const id = '00000000-0000-4000-8000-000000000001'

/**
 * What is measured. The limits sit about three times above the numbers of a 400 MB conversation; they
 * fail only past the limit, as times swing with other work (see perf.mjs). Memory is compared
 * to the baseline too.
 */
const METRICS = {
  windowMs: { label: 'Time until the window shows its sessions', unit: 'ms', limit: 10_000, compared: false },
  chatMs: { label: 'Time until the open chat shows the end of the conversation', unit: 'ms', limit: 30_000, compared: false },
  mainStallMs: { label: 'Longest stall of the main loop while starting', unit: 'ms', limit: 1_000, compared: false },
  pageStallMs: { label: 'Longest stall of the page while starting', unit: 'ms', limit: 1_000, compared: false },
  memoryMb: { label: 'Memory of all its processes', unit: 'MB', limit: 2_000, compared: true },
}
const WORSE = 0.2
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const line = (value) => JSON.stringify(value) + '\n'

/** A turn as a working session leaves it; every 25th has a screenshot-sized image in it. */
function writeConversation(file, megabytes) {
  const image = Buffer.alloc(700 * 1024, 'The picture bytes of a screenshot. ').toString('base64')
  const output = 'export const value = 1 // a line of the file as it was read\n'.repeat(120)
  const fd = openSync(file, 'w')
  let size = 0
  try {
    for (let t = 0; size < megabytes * 1024 * 1024; t++) {
      const parts = [
        line({ type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37} and tidy what you find there.` } }),
        line({ type: 'assistant', uuid: `c${t}`, message: { content: [{ type: 'tool_use', id: `tool_${t}`, name: 'Read', input: { file_path: `src/module${t % 37}.ts` } }] } }),
        line({ type: 'user', uuid: `r${t}`, message: { content: [{ type: 'tool_result', tool_use_id: `tool_${t}`, content: output }] } }),
      ]
      if (t % 25 === 0) parts.push(line({ type: 'user', uuid: `i${t}`, message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: image } }] } }))
      parts.push(line({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file** and kept the names.\n\n\`\`\`ts\nexport function helper${t}(a: number, b: number) {\n  return a + b\n}\n\`\`\`` }] } }))
      const text = parts.join('')
      writeSync(fd, text)
      size += Buffer.byteLength(text)
    }
    writeSync(fd, line({ type: 'assistant', uuid: 'end', message: { content: [{ type: 'text', text: 'END-OF-BIG' }] } }))
  } finally {
    closeSync(fd)
  }
}

async function runOnce(fixture) {
  const userData = tempFolder('perf-big-run-')
  let app
  try {
    const work = join(fixture, 'work')
    const fake = join(userData, 'fake-agent.mjs')
    writeFileSync(fake, "process.stdout.write('stand-in agent\\r\\n> ')\nprocess.stdin.resume()\n")
    const sessions = [{ id: 's0', vendor: 'claude', cwd: work, title: 'Big conversation', createdAt: 1, lastActiveAt: RECENT + 1, vendorSessionId: id, view: 'chat' }]
    const layout = { kind: 'pane', id: 'p0', sessionId: 's0' }
    writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches: [{ id: 'wb', name: 'Main', layout }], activeWorkbenchId: 'wb', settings: { commands: { claude: `node '${fake}'` } } }))
    const target = perfTarget(appDir, userData)
    const started = Date.now()
    app = await electron.launch({
      ...target,
      env: { ...target.env, CLAUDE_CONFIG_DIR: join(fixture, 'claude-config'), CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
    })
    // The main loop: how late its timer is, as soon as the app lets us in.
    await app.evaluate(() => {
      const interval = 10
      let last = performance.now()
      let longest = 0
      const timer = setInterval(() => {
        const now = performance.now()
        longest = Math.max(longest, now - last - interval)
        last = now
      }, interval)
      globalThis.__stopBigPerf = () => {
        clearInterval(timer)
        longest = Math.max(longest, performance.now() - last - interval)
        return longest
      }
    })
    const page = await app.firstWindow()
    // The page's frames: the longest gap between two.
    await page.evaluate(() => {
      window.__gap = 0
      let last = performance.now()
      const tick = (now) => {
        window.__gap = Math.max(window.__gap, now - last)
        last = now
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await page.waitForFunction(() => document.querySelectorAll('.sidebar .session').length >= 1, null, { timeout: 120_000 })
    const windowMs = Date.now() - started
    await page.locator('.chat').getByText('END-OF-BIG').waitFor({ timeout: 300_000 })
    const chatMs = Date.now() - started
    await page.waitForTimeout(5000)
    const memoryMb = (await app.evaluate(({ app }) => app.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0))) / 1024
    const pageStallMs = await page.evaluate(() => window.__gap)
    const mainStallMs = await app.evaluate(() => globalThis.__stopBigPerf())
    return { windowMs, chatMs, mainStallMs, pageStallMs, memoryMb }
  } finally {
    await app?.close()
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

const fixture = tempFolder('perf-big-')
const runs = []
try {
  mkdirSync(join(fixture, 'work'))
  const project = join(fixture, 'claude-config', 'projects', 'big-project')
  mkdirSync(project, { recursive: true })
  writeConversation(join(project, `${id}.jsonl`), MB)
  console.log(`made a ${MB} MB conversation`)
  for (let i = 0; i < RUNS; i++) {
    const r = await runOnce(fixture)
    runs.push(r)
    console.log(`run ${i + 1}: ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)])))}`)
  }
} finally {
  rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

const result = Object.fromEntries(Object.keys(METRICS).map((key) => {
  const values = runs.map((r) => r[key])
  const value = key === 'mainStallMs' || key === 'pageStallMs' ? Math.max(...values) : key === 'memoryMb' ? median(values) : Math.min(...values)
  return [key, Math.round(value)]
}))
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
console.log(`TSV-BIG\t${MB}\t${Object.keys(METRICS).map((k) => result[k]).join('\t')}`)
if (save) {
  const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
  writeFileSync(baselineFile, JSON.stringify({ version, measuredAt: new Date().toISOString().slice(0, 10), megabytes: MB, numbers: result }, null, 2) + '\n')
  console.log(`saved as the baseline (${version})`)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed && !save ? 1 : 0)

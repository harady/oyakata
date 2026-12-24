// A trial, not for main: releases side by side on one of GitHub's computers, with one session and with
// ten: time to start, memory by process, CPU at rest, and what each takes on disk once installed.
// The first release is measured twice, as if it were two, to show what chance alone makes.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'
import { ORDERS } from './perf-growing-report.mjs'

const PATCH = "import { readFileSync, writeFileSync } from 'node:fs'\nconst mangle = process.argv[2] === 'mangle'\nconst f = 'apps/desktop/electron.vite.config.ts'\nconst raw = readFileSync(f, 'utf8'); const crlf = raw.includes('\\r\\n'); let s = raw.replace(/\\r\\n/g, '\\n')\nconst put = (a, b) => { if (s.split(a).length !== 2) throw new Error(s.split(a).length - 1 + a); s = s.replace(a, () => b) }\nput('export default defineConfig({\\n', `const smaller = { minify: { compress: true, mangle: ${mangle}, codegen: { removeWhitespace: true } } } as const\\n\\nexport default defineConfig({\\n`)\nput(\"        external: ['node-pty'],\\n\", \"        external: ['node-pty'],\\n        output: smaller,\\n\")\nput(\"          mobile: resolve(__dirname, 'src/renderer/mobile.html'),\\n        },\\n\", \"          mobile: resolve(__dirname, 'src/renderer/mobile.html'),\\n        },\\n        output: smaller,\\n\")\nput(\"    plugins: [react(), monacoCurrentDompurify(), notices()],\\n\", \"    worker: { rollupOptions: { output: smaller } },\\n    plugins: [react(), monacoCurrentDompurify(), notices()],\\n\")\nwriteFileSync(f, crlf ? s.replace(/\\n/g, '\\r\\n') : s)\n"
if (!process.env.GITHUB_ACTIONS) throw new Error('On a GitHub computer only.')
const VERSIONS = { previous: 'now', candidate: 'mangle', fixed: 'keep' }
const COMMIT = process.env.GITHUB_SHA
const NAMES = { previous: 'now', again: 'now again', fixed: 'names kept', candidate: 'short names' }
const SIZES = [1, 10]
const REST_S = 20

const run = (command, args, cwd) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, shell: command === 'pnpm', maxBuffer: 1e9 })
  if (r.error || r.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${r.error?.message ?? r.status}\n${(r.stdout ?? '').slice(-2000)}\n${(r.stderr ?? '').slice(-2000)}`)
  return r.stdout.trim()
}
const filesUnder = (folder) => readdirSync(folder, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => { const path = join(e.parentPath, e.name); return { path: path.slice(folder.length + 1).replaceAll('\\', '/'), bytes: statSync(path).size } })
const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1)
const sum = (files) => files.reduce((n, f) => n + f.bytes, 0)

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-versions-')))
const built = {}
for (const [name, ref] of Object.entries(VERSIONS)) {
  const folder = join(scratch, ref)
  run('git', ['init', '-q', folder], scratch)
  run('git', ['fetch', '-q', '--no-tags', '--depth', '1', 'https://github.com/harady/oyakata.git', COMMIT], folder)
  run('git', ['checkout', '-q', '--detach', 'FETCH_HEAD'], folder)
  run('pnpm', ['install', '--frozen-lockfile'], folder)
  if (ref !== 'now') {
    const patch = join(scratch, 'patch.mjs')
    writeFileSync(patch, PATCH)
    run('node', [patch, ref], folder)
  }
  run('pnpm', ['build'], folder)
  built[name] = join(folder, 'apps', 'desktop')
  run('node', ['-e', "require('electron')"], built[name])
  // What the build has, by its parts, and its largest files.
  const files = filesUnder(join(built[name], 'out'))
  const parts = Object.groupBy(files, (f) => f.path.split('/')[0])
  console.log(`BUILD ${ref}: ${mb(sum(files))} MB; ${Object.entries(parts).map(([part, of]) => `${part} ${mb(sum(of))}`).join(', ')}; largest: ${files.sort((a, b) => b.bytes - a.bytes).slice(0, 12).map((f) => `${f.path} ${mb(f.bytes)}`).join(', ')}`)
}
built.again = built.previous

function hostUse(userData) {
  let pid
  try { pid = JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid } catch { return [] }
  if (!Number.isInteger(pid)) return []
  const [ws, own, seconds] = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { "$($p.WorkingSet64) $($p.PrivateMemorySize64) $($p.TotalProcessorTime.TotalSeconds)" }`], { encoding: 'utf8' }).stdout.trim().split(/\s+/).map(Number)
  return Number.isFinite(ws) ? [{ pid, type: 'Host', mb: ws / 1048576, own: own / 1048576, cpu: seconds || 0 }] : []
}

async function measure(appDir, count) {
  const userData = tempFolder('versions-')
  const work = join(userData, 'work')
  mkdirSync(work)
  const fake = join(userData, 'fake-agent.mjs')
  writeFileSync(fake, "const draw = () => { let s = '\\x1b[2J\\x1b[H'; for (let i = 0; i < (process.stdout.rows || 40) - 1; i++) s += 'stand-in agent screen line ' + i + '\\r\\n'; process.stdout.write(s + '> ') }\ndraw()\nprocess.stdout.on('resize', draw)\nprocess.stdin.resume()\n")
  const at = Date.now() - 3_600_000
  const sessions = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, vendor: 'claude', cwd: work, title: `Session ${i}`, createdAt: at + i, lastActiveAt: at + i, vendorSessionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, sessions,
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's0', tabs: sessions.map((s) => s.id) } }],
    activeWorkbenchId: 'wb_main', settings: { commands: { claude: `node '${fake}'` } },
  }))
  process.env.OYAKATA_PERF_APP_DIR = appDir
  const target = perfTarget(appDir, userData)
  const launched = Date.now()
  const app = await electron.launch({ ...target, env: { ...target.env, CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') } })
  try {
    const page = await app.firstWindow()
    await page.waitForFunction((n) => document.querySelectorAll('.sidebar .session').length >= n && document.querySelector('.pane .xterm'), count, { timeout: 60_000 })
    const start = Date.now() - launched
    await page.waitForTimeout(8000 + 2000 * count)
    const metrics = async () => [
      ...(await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.name && m.type === 'Utility' ? `Utility ${m.name}` : m.type, mb: m.memory.workingSetSize / 1024, own: (m.memory.privateBytes ?? 0) / 1024, cpu: m.cpu.cumulativeCPUUsage ?? 0 })))),
      ...hostUse(userData),
    ]
    const before = await metrics()
    const heap = await app.evaluate(() => process.memoryUsage().heapUsed / 1048576)
    const pageHeap = await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576)
    await page.waitForTimeout(REST_S * 1000)
    const after = await metrics()
    const cpu = (after.reduce((n, m) => n + Math.max(0, m.cpu - (before.find((b) => b.pid === m.pid)?.cpu ?? m.cpu)), 0) / REST_S / cpus().length) * 100
    const out = { 'start (ms)': start, 'CPU at rest (% of the computer)': cpu, 'memory (MB)': 0, 'own memory (MB)': 0, 'heap of the main process (MB)': heap, 'heap of the page (MB)': pageHeap }
    for (const m of before) {
      out['memory (MB)'] += m.mb
      out['own memory (MB)'] += m.own
      out[`own, ${m.type} (MB)`] = (out[`own, ${m.type} (MB)`] ?? 0) + m.own
    }
    return out
  } finally {
    await app.close().catch(() => {})
  }
}

const readings = []
for (const [round, order] of ORDERS.entries()) for (const name of order) for (const count of SIZES) {
  const from = Date.now()
  try {
    const got = await measure(built[name], count)
    readings.push({ round, name, count, got })
    console.log(`READING\t${JSON.stringify({ round, name, count, got })}`)
  } catch (error) {
    console.log(`FAIL ${NAMES[name]} with ${count}, round ${round + 1}, after ${Date.now() - from} ms: ${String(error.message).split('\n')[0]}`)
  }
}
const middle = (values) => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2 : NaN }
for (const count of SIZES) {
  console.log(`\nWith ${count} session${count > 1 ? 's' : ''}: the middle (least to most)`)
  const of = (name) => readings.filter((r) => r.name === name && r.count === count).map((r) => r.got)
  for (const label of new Set(readings.filter((r) => r.count === count).flatMap((r) => Object.keys(r.got)))) {
    const cells = Object.keys(NAMES).map((name) => {
      const values = of(name).map((g) => g[label] ?? 0)
      const n = (v) => v.toFixed(label.startsWith('CPU') ? 3 : label.startsWith('start') ? 0 : 1)
      return `${NAMES[name]} ${n(middle(values))} (${n(Math.min(...values))} to ${n(Math.max(...values))})`.padEnd(36)
    })
    console.log(`${label.padEnd(44)} ${cells.join(' ')}`)
  }
}
process.exit(0)

// A trial, not for main: the time to start of several commits, side by side with ten sessions, many times.
// The first is measured twice, as if it were two, to show what chance alone makes.

import { _electron as electron } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { tempFolder } from './testData.mjs'
import { perfTarget } from './perf-target.mjs'
import { ORDERS } from './perf-growing-report.mjs'

if (!process.env.GITHUB_ACTIONS) throw new Error('On a GitHub computer only.')
const VERSIONS = { a: 'refs/tags/v0.3.2', b: 'refs/tags/v0.3.4', c: '3db77212419e8a99708096cd8e6ef36707108347^1', d: '3db77212419e8a99708096cd8e6ef36707108347' }
const NAMES = { a: '0.3.2', again: '0.3.2 again', b: '0.3.4', c: 'before the row change', d: 'after the row change' }
const ROUNDS = 25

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
  const folder = join(scratch, name)
  run('git', ['init', '-q', folder], scratch)
  const plain = ref.replace('^1', '')
  run('git', ['fetch', '-q', '--no-tags', '--depth', '2', 'https://github.com/harady/oyakata.git', plain], folder)
  run('git', ['checkout', '-q', '--detach', ref.endsWith('^1') ? 'FETCH_HEAD^1' : 'FETCH_HEAD'], folder)
  console.log(`BUILD ${NAMES[name]}: ${run('git', ['rev-parse', 'HEAD'], folder)}`)
  run('pnpm', ['install', '--frozen-lockfile'], folder)
  run('pnpm', ['build'], folder)
  built[name] = join(folder, 'apps', 'desktop')
  run('node', ['-e', "require('electron')"], built[name])
}
built.again = built.a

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
    return start
  } finally {
    await app.close().catch(() => {})
    // The session host outlives the app: end the one this start made, or they would pile up over the rounds.
    try { spawnSync('taskkill', ['/PID', String(Number(JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid)), '/T', '/F'], { windowsHide: true }) } catch { /* it made none */ }
  }
}

const names = Object.keys(NAMES)
const rounds = []
// The first round only warms the files up.
for (let round = -1; round < ROUNDS; round++) {
  const got = {}
  const turn = (round + 1) % names.length
  const order = [...names.slice(turn), ...names.slice(0, turn)]
  if (round % 2) order.reverse()
  for (const name of order) {
    try { got[name] = await measure(built[name], 10) } catch (error) { console.log(`FAIL ${NAMES[name]} round ${round}: ${String(error.message).split('\n')[0]}`) }
  }
  console.log(`READING ${round} ${JSON.stringify(got)}`)
  if (round >= 0 && names.every((n) => got[n])) rounds.push(got)
}
const middle = (values) => { const s = [...values].sort((x, y) => x - y); return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2 }
for (const n of names) { const v = rounds.map((r) => r[n]); console.log(`START ${NAMES[n]}: middle ${middle(v)} ms (${Math.min(...v)} to ${Math.max(...v)}), ${v.length} rounds`) }
for (const [x, y] of [['a', 'again'], ['a', 'b'], ['again', 'b'], ['b', 'c'], ['c', 'd'], ['b', 'd']]) {
  const d = rounds.map((r) => r[y] - r[x])
  console.log(`DIFF ${NAMES[x]} to ${NAMES[y]}: middle ${middle(d)} ms, slower in ${d.filter((v) => v > 0).length} of ${d.length}`)
}
process.exit(rounds.length ? 0 : 1)

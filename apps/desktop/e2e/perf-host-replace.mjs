// What an update does to the computer when it replaces a session host that runs many sessions:
// every session starts again on the new host. Many agents are opened on a host marked as an
// earlier version's, the app is quit leaving it running, and the app is started again, which
// replaces it. Meanwhile a probe at normal priority, as the person's own programs run, writes down
// how late its timer fires (the computer keeping ordinary work waiting), how long the screen
// composer takes to draw a frame (DwmFlush; none in a session with no desktop) and how busy the
// processors are. Each stand-in agent keeps a processor busy for a few seconds when it starts, as
// an agent loading does. Windows only.
//
// No real agent is started. It takes no turn among the checks (turn.mjs): run it on a computer
// that has the time.
//
//   pnpm build && node e2e/perf-host-replace.mjs [--sessions 30] [--load-seconds 3] [--out <folder>]

import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const option = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? otherwise : process.argv[at + 1]
}
if (process.platform !== 'win32') throw new Error('The measure reads Windows counters.')
const SESSIONS = Number(option('sessions', '30'))
const LOAD_MS = Number(option('load-seconds', '3')) * 1000
const PER_BENCH = 5
const out = resolve(option('out', join(appDir, '../..', '.scratch', 'host-replace')))
if (!(Number.isInteger(SESSIONS) && SESSIONS > 0 && LOAD_MS >= 0)) throw new Error('Sessions must be a whole number above zero.')
mkdirSync(out, { recursive: true })

// A prefix of its own: the checks end what they find left over under theirs.
const userData = mkdtempSync(join(tmpdir(), 'oyakata-replace-'))
const work = join(userData, 'work')
mkdirSync(work)
const startsLog = join(userData, 'starts.log')
const standIn = join(userData, 'agent.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync } from 'node:fs'
if (process.argv.includes('--version')) {
  console.log('2.1.334 (Claude Code)')
  process.exit(0)
}
appendFileSync(${JSON.stringify(startsLog)}, Date.now() + ' ' + process.pid + '\\n')
// Loading: one processor kept busy for a while.
const until = Date.now() + ${LOAD_MS}
while (Date.now() < until) Math.sqrt(Math.random())
process.stdout.write('stand-in ready\\r\\n')
process.stdin.resume()
`,
)
const sessions = Array.from({ length: SESSIONS }, (_, i) => ({ id: `s_${i}`, vendor: 'claude', cwd: work, title: `Agent ${i + 1}`, createdAt: i + 1 }))
const benches = Math.ceil(SESSIONS / PER_BENCH)
const workbenches = Array.from({ length: benches }, (_, b) => {
  const ids = sessions.slice(b * PER_BENCH, (b + 1) * PER_BENCH).map((s) => s.id)
  const children = ids.map((id) => ({ kind: 'pane', id: `p_${id}`, sessionId: id }))
  return { id: `wb_${b}`, name: `Bench ${b + 1}`, layout: children.length === 1 ? children[0] : { kind: 'split', id: `sp_${b}`, direction: 'row', sizes: children.map(() => 1 / children.length), children } }
})
writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions, workbenches, activeWorkbenchId: 'wb_0', settings: { commands: { claude: `node '${standIn}'` } } }))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (test, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await test()) return true
  return false
}
const starts = () => (existsSync(startsLog) ? readFileSync(startsLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => Number(l.split(' ')[0])) : [])
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const hostPid = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
let port = 9600 + Math.floor(Math.random() * 300)
// Started here and driven over its debugging port: the driver that starts an app ends the host
// with it, which an app quit from its menu leaves running.
const launch = async (extra = {}) => {
  const proc = spawn(electronPath, [appDir, `--remote-debugging-port=${++port}`], {
    env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '1', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), ...extra },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => !!(browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 30_000)
  let page = null
  await until(() => !!(page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null), 20_000)
  if (!page) throw new Error('The app did not open its window')
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const ended = await until(() => proc.exitCode !== null || proc.signalCode !== null, 30_000)
  void browser.close().catch(() => {})
  if (!ended) throw new Error(`The app ${proc.pid} did not quit`)
}

// The probe: at normal priority, every 50 ms of sleep, how late it woke; every frame asked of the
// screen composer, how long it took; each second, how busy the processors were.
const probeFile = join(out, 'probe.jsonl')
rmSync(probeFile, { force: true })
const probeScript = join(userData, 'probe.ps1')
writeFileSync(
  probeScript,
  `$ErrorActionPreference = 'Stop'
Add-Type -Namespace Probe -Name Native -MemberDefinition '[DllImport("dwmapi.dll")] public static extern int DwmFlush();'
$cpu = New-Object System.Diagnostics.PerformanceCounter('Processor', '% Processor Time', '_Total')
[void]$cpu.NextValue()
$out = [IO.File]::AppendText('${probeFile.replace(/'/g, "''")}')
$out.AutoFlush = $true
$sw = [Diagnostics.Stopwatch]::StartNew()
$lastCpu = 0
while ($true) {
  $t = $sw.Elapsed.TotalMilliseconds
  [Threading.Thread]::Sleep(50)
  $late = $sw.Elapsed.TotalMilliseconds - $t - 50
  $f = $sw.Elapsed.TotalMilliseconds
  $dwm = if ([Probe.Native]::DwmFlush() -eq 0) { [math]::Round($sw.Elapsed.TotalMilliseconds - $f, 1) } else { -1 }
  $busy = -1
  if ($sw.Elapsed.TotalMilliseconds - $lastCpu -ge 1000) { $lastCpu = $sw.Elapsed.TotalMilliseconds; $busy = [math]::Round($cpu.NextValue()) }
  $out.WriteLine('{"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',"lateMs":' + [math]::Round($late, 1) + ',"dwmMs":' + $dwm + ',"busy":' + $busy + '}')
}
`,
)

let app = null
let probe = null
const result = { sessions: SESSIONS, loadSeconds: LOAD_MS / 1000 }
try {
  // A host of an earlier version's code, running every session.
  app = await launch({ OYAKATA_HOST_FINGERPRINT: 'an-earlier-version' })
  if (!(await until(() => starts().length >= SESSIONS, SESSIONS * 30_000))) throw new Error(`Only ${starts().length} of ${SESSIONS} agents started on the first host`)
  await wait(LOAD_MS + 5000)
  const oldHost = hostPid()
  await quit(app)
  app = null
  if (!oldHost || !alive(oldHost)) throw new Error('The first host did not stay running')
  // Quiet before the replacing start, then measured from it.
  probe = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', probeScript], { stdio: 'ignore', windowsHide: true })
  await wait(10_000)
  const before = starts().length
  const startedAt = Date.now()
  app = await launch()
  const restarted = await until(() => starts().length >= before + SESSIONS, SESSIONS * 30_000)
  const last = starts().slice(before)
  result.allStartedSeconds = restarted ? (Math.max(...last) - startedAt) / 1000 : null
  result.startedAgain = last.length
  result.oldHostEnded = !alive(oldHost)
  await wait(LOAD_MS + 10_000)
  result.measuredSeconds = (Date.now() - startedAt) / 1000
  const samples = readFileSync(probeFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const quiet = samples.filter((s) => s.at < startedAt)
  const during = samples.filter((s) => s.at >= startedAt)
  const summary = (list) => {
    const late = list.map((s) => s.lateMs).sort((a, b) => a - b)
    const dwm = list.filter((s) => s.dwmMs >= 0).map((s) => s.dwmMs).sort((a, b) => a - b)
    const busy = list.filter((s) => s.busy >= 0).map((s) => s.busy)
    const at = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null)
    return {
      timerLateMs: { middle: at(late, 0.5), p99: at(late, 0.99), most: late.at(-1) ?? null, over100: late.filter((v) => v > 100).length },
      frameMs: dwm.length ? { middle: at(dwm, 0.5), p99: at(dwm, 0.99), most: dwm.at(-1), over100: dwm.filter((v) => v > 100).length } : 'no desktop',
      busyPercent: { middle: at([...busy].sort((a, b) => a - b), 0.5), most: busy.length ? Math.max(...busy) : null, secondsOver90: busy.filter((v) => v > 90).length },
    }
  }
  result.quiet = summary(quiet)
  result.replacing = summary(during)
} catch (error) {
  result.error = String(error?.stack ?? error)
  process.exitCode = 1
} finally {
  if (probe) spawnSync('taskkill', ['/pid', String(probe.pid), '/t', '/f'], { windowsHide: true })
  if (app) await quit(app).catch(() => {})
  // What is left of this run alone: the host (quit leaves it running) and its children.
  const host = hostPid()
  if (host && alive(host)) spawnSync('taskkill', ['/pid', String(host), '/t', '/f'], { windowsHide: true })
  await wait(2000)
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch {
    console.log(`could not remove ${userData}`)
  }
}
writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2))
const r = result
const lines = [
  `Host replaced with ${r.sessions} agents (each busy ${r.loadSeconds} s as it starts).`,
  r.error ? `Error: ${r.error.split('\n')[0]}` : `All started again in ${r.allStartedSeconds ?? '-'} s (${r.startedAgain} of ${r.sessions}); the old host ended: ${r.oldHostEnded}.`,
  '',
  '| | Quiet | Replacing |',
  '| --- | ---: | ---: |',
]
if (r.quiet && r.replacing) {
  const row = (label, read) => lines.push(`| ${label} | ${read(r.quiet) ?? '-'} | ${read(r.replacing) ?? '-'} |`)
  row('Timer late, middle ms', (s) => s.timerLateMs.middle)
  row('Timer late, 99th percentile ms', (s) => s.timerLateMs.p99)
  row('Timer late, most ms', (s) => s.timerLateMs.most)
  row('Timer late over 100 ms, times', (s) => s.timerLateMs.over100)
  row('Frame, 99th percentile ms', (s) => (typeof s.frameMs === 'string' ? s.frameMs : s.frameMs.p99))
  row('Frame, most ms', (s) => (typeof s.frameMs === 'string' ? s.frameMs : s.frameMs.most))
  row('Processors busy, middle %', (s) => s.busyPercent.middle)
  row('Processors busy, most %', (s) => s.busyPercent.most)
  row('Seconds over 90 % busy', (s) => s.busyPercent.secondsOver90)
}
writeFileSync(join(out, 'report.md'), lines.join('\n') + '\n')
console.log(lines.join('\n'))

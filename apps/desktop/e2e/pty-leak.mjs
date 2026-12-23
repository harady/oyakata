// node-pty alone, on Windows: what a program that ends by itself leaves, against one that is stopped.
import { spawn } from 'node-pty'
import { execFileSync } from 'node:child_process'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const N = 150
const now = () => {
  const said = execFileSync(process.env.HANDLE_EXE, ['-accepteula', '-nobanner', '-s', '-p', String(process.pid)], { encoding: 'utf8' })
  const kinds = {}
  for (const [, kind, n] of said.matchAll(/^\s*(.+?)\s*:\s*(\d+)\s*$/gm)) kinds[kind] = Number(n)
  const [nonpaged, paged, conhosts] = execFileSync('powershell', ['-NoProfile', '-Command', "$m = Get-CimInstance Win32_PerfRawData_PerfOS_Memory; $m.PoolNonpagedBytes; $m.PoolPagedBytes; @(Get-Process conhost -ErrorAction SilentlyContinue).Count"], { encoding: 'utf8' }).trim().split(/\s+/).map(Number)
  return { File: kinds.File, Process: kinds.Process, total: kinds['Total handles'], nonpagedKb: Math.round(nonpaged / 1024), pagedKb: Math.round(paged / 1024), conhosts }
}
const one = (stop) => new Promise((done) => {
  const p = spawn('cmd.exe', stop ? '/d /k' : '/d /c exit 0', { cols: 80, rows: 24 })
  p.onData(() => {})
  p.onExit(() => done())
  if (stop) setTimeout(() => p.kill(), 200)
})
const many = async (stop, n) => {
  for (let i = 0; i < n; i += 10) await Promise.all(Array.from({ length: 10 }, () => one(stop)))
  await wait(6000)
}
await many(false, 10)
await many(true, 10)
for (const [name, stop] of [['ends by itself', false], ['stopped', true], ['ends by itself (again)', false]]) {
  const a = now()
  await many(stop, N)
  const b = now()
  console.log(`ROW pty ${name}, ${N} times: ${Object.keys(a).map((k) => `${k} ${a[k]} -> ${b[k]} (${b[k] - a[k]})`).join(', ')}`)
}
process.exit(0)

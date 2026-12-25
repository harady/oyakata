// Where a computer begins to slow down as its memory runs out: one program takes memory step by
// step while others do what an app at rest does (touch what they hold now and then) and what an
// agent does (start a program). Only for a throwaway machine.
import { spawn, spawnSync } from 'node:child_process'
import { freemem, totalmem, platform } from 'node:os'
import { readFileSync } from 'node:fs'
import { randomFillSync } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const me = fileURLToPath(import.meta.url)
const MB = 2 ** 20
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const fill = (mb) => { const b = Buffer.allocUnsafe(mb * MB); for (let i = 0; i < b.length; i += 64 * MB) randomFillSync(b, i, Math.min(64 * MB, b.length - i)); return b }
if (process.argv[2] === 'hog') {
  const held = []
  process.on('message', (mb) => { try { for (let n = 0; n < mb; n += 64) held.push(fill(64)) ; process.send(held.length * 64) } catch (e) { process.send(String(e)) } })
} else if (process.argv[2] === 'app') {
  // 500 MB held, all of it looked at every 5 s, as a window coming back to the front would.
  const own = fill(500)
  let sum = 0
  setInterval(() => { const t = performance.now(); for (let i = 0; i < own.length; i += 4096) sum += own[i]; process.send(performance.now() - t) }, 5000)
} else {
  const free = () => {
    if (platform() !== 'darwin') return freemem() / MB
    const out = spawnSync('vm_stat', { encoding: 'utf8' }).stdout
    const n = (k) => Number(new RegExp(`${k}: +(\\d+)`).exec(out)?.[1] ?? 0)
    const page = Number(/page size of (\d+)/.exec(out)?.[1] ?? 16384)
    return (n('Pages free') + n('File-backed pages') + n('Pages purgeable')) * page / MB
  }
  const commit = () => {
    if (platform() === 'linux') { const m = readFileSync('/proc/meminfo', 'utf8'); return `swapfree ${Math.round(Number(/SwapFree: +(\d+)/.exec(m)[1]) / 1024)}` }
    if (platform() !== 'win32') return 'pressure, level, swap: ' + spawnSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level', 'kern.memorystatus_level', 'vm.swapusage'], { encoding: 'utf8' }).stdout.trim().replace(/\s+/g, ' ')
    const out = spawnSync('powershell', ['-NoProfile', '-Command', "$m=Get-CimInstance Win32_OperatingSystem; '{0} {1}' -f [int]($m.FreeVirtualMemory/1024),[int]($m.TotalVirtualMemorySize/1024)"], { encoding: 'utf8', timeout: 60000 }).stdout ?? ''
    return `commit left/all ${out.trim()}`
  }
  const start = (role) => spawn(process.execPath, [me, role], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  const apps = [start('app'), start('app')]
  const touch = []
  for (const a of apps) a.on('message', (ms) => touch.push(ms))
  let hogs = [start('hog')]
  const total = totalmem() / MB
  const deadline = Date.now() + 15 * 60_000
  console.log(`${platform()} total ${Math.round(total)} MB`)
  await wait(20_000)
  let step = 0
  let slow = 0
  while (Date.now() < deadline) {
    const now = free()
    const add = now > total * 0.3 ? 1024 : now > total * 0.15 ? 384 : 192
    if (step++) {
      const hog = hogs.at(-1)
      const reply = new Promise((r) => { hog.once('message', r); hog.once('exit', (c, s) => r(`hog ended ${c} ${s}`)) })
      hog.send(add, () => {})
      const got = await Promise.race([reply, wait(90_000).then(() => 'no answer in 90 s')])
      if (typeof got === 'string') { console.log('STOP', got); break }
      if (got > 1500) hogs.push(start('hog'))
    }
    touch.length = 0
    await wait(11_000)
    const t = performance.now()
    const r = spawnSync(process.execPath, ['-e', '0'], { timeout: 60000 })
    const begun = performance.now() - t
    const worst = touch.length ? Math.max(...touch) : Infinity
    console.log(`free ${String(Math.round(free())).padStart(6)} MB ${(free() / total * 100).toFixed(1).padStart(5)}% | look ${touch.map((x) => x.toFixed(0)).join(' ')} ms | start ${begun.toFixed(0)} ms ${r.status ?? r.signal ?? r.error} | ${commit()}`)
    slow = worst > 5000 || begun > 10_000 ? slow + 1 : 0
    if (slow >= 3) { console.log('STOP slow three times'); break }
  }
  for (const p of [...hogs, ...apps]) p.kill()
  process.exit(0)
}

// Throwaway: the CPU of growing conversations, several versions in one run, in turning order.
import { execFile, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { watchOtherLoad } from './other-load.mjs'
const here = dirname(fileURLToPath(import.meta.url))
const refs = (process.env.GROW_REFS || '0.2.6=refs/tags/v0.2.6 0.2.6-again=refs/tags/v0.2.6 0.3.0=dc83c8e97de33f3aeebb1fdf14f286babdde29b2').split(' ').map((r) => r.split('='))
const rounds = Number(process.env.GROW_ROUNDS || 12)
const start = Number(process.env.GROW_START || 0)
const run = (command, args, cwd, env) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true, shell: command === 'pnpm', maxBuffer: 1e9 })
  if (r.error || r.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${r.error?.message ?? r.status}\n${(r.stdout ?? '').slice(-2500)}\n${(r.stderr ?? '').slice(-2500)}`)
  return r.stdout.trim()
}
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-grow-')))
process.on('exit', () => { try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) } catch (e) { console.log('Left behind: ' + e.message) } })
const built = new Map()
const targets = []
for (const [name, ref] of refs) {
  if (!built.has(ref)) {
    const folder = join(scratch, `v${built.size}`)
    run('git', ['init', '-q', folder], scratch)
    run('git', ['fetch', '-q', '--no-tags', '--depth', '1', 'https://github.com/harady/oyakata.git', ref], folder)
    run('git', ['checkout', '-q', '--detach', 'FETCH_HEAD'], folder)
    console.log(`Preparing ${ref} ${run('git', ['rev-parse', '--short', 'HEAD'], folder)}`)
    run('pnpm', ['install', '--frozen-lockfile'], folder)
    run('pnpm', ['build'], folder)
    run('node', ['-e', "require('electron')"], join(folder, 'apps', 'desktop'))
    built.set(ref, join(folder, 'apps', 'desktop'))
  }
  targets.push({ name, app: built.get(ref), got: [] })
}
const monitor = process.env.GITHUB_REPOSITORY?.endsWith('-hq') ? watchOtherLoad() : null
const mid = (xs) => { const s = [...xs].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 }
for (let round = 0; round < rounds; round++) {
  // Each version takes each place in the order as often, and follows each other one as often.
  const order = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1], [1, 0, 2]][(round + start) % 6].filter((i) => i < targets.length)
  for (const [place, i] of order.entries()) {
    const t = targets[i]
    const quiet = await monitor?.quiet(180_000)
    const stop = monitor?.record()
    const out = await new Promise((done, fail) => execFile(process.execPath, [join(here, 'perf-load.mjs'), '--sample'], { cwd: here, env: { ...process.env, OYAKATA_PERF_APP_DIR: t.app }, windowsHide: true, timeout: 300_000, maxBuffer: 1e8 }, (e, o, x) => e ? fail(new Error(e.message + o + x)) : done(o)))
    const load = stop?.()
    const got = JSON.parse(out.split('PERF-LOAD-SAMPLE\t')[1].split('\n')[0])
    t.got.push(got.growingCpu)
    console.log(`GROW\t${round}\t${place}\t${t.name}\t${got.growingCpu.toFixed(3)}\t${got.memoryMb}\t${quiet ?? ''}\t${load ? load.other.toFixed(0) + '% ' + load.top.name + (load.busy ? ' BUSY' : '') : ''}\t${got.parts}`)
  }
}
for (const t of targets) console.log(`${t.name}: median ${mid(t.got).toFixed(3)}, ${Math.min(...t.got).toFixed(2)} to ${Math.max(...t.got).toFixed(2)}`)
monitor?.stop()
process.exit(0)

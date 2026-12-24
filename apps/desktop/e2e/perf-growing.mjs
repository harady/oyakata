// Throwaway: the CPU of growing conversations, several versions in one run, in turning order.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const project = resolve(here, '../../..')
const refs = (process.env.GROW_REFS || '0.2.6=refs/tags/v0.2.6 0.2.6-again=refs/tags/v0.2.6 0.2.7=refs/tags/v0.2.7 0.3.0=refs/heads/release/version-0.3.0').split(' ').map((r) => r.split('='))
const rounds = Number(process.env.GROW_ROUNDS || 8)
const start = Number(process.env.GROW_START || 0)
const run = (command, args, cwd, env) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true, shell: command === 'pnpm', maxBuffer: 1e9 })
  if (r.error || r.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${r.error?.message ?? r.status}\n${(r.stdout ?? '').slice(-2500)}\n${(r.stderr ?? '').slice(-2500)}`)
  return r.stdout.trim()
}
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-grow-')))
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
const mid = (xs) => { const s = [...xs].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 }
for (let round = 0; round < rounds; round++) {
  // Each version takes each place in the order as often, and follows each other one as often.
  const order = [[0, 1, 3, 2], [1, 2, 0, 3], [2, 3, 1, 0], [3, 0, 2, 1]][(round + start) % 4].filter((i) => i < targets.length)
  for (const [place, i] of order.entries()) {
    const t = targets[i]
    const out = run('node', [join(here, 'perf-load.mjs'), '--sample'], here, { OYAKATA_PERF_APP_DIR: t.app })
    const got = JSON.parse(out.split('PERF-LOAD-SAMPLE\t')[1].split('\n')[0])
    t.got.push(got.growingCpu)
    console.log(`GROW\t${round}\t${place}\t${t.name}\t${got.growingCpu.toFixed(3)}\t${got.memoryMb}`)
  }
}
for (const t of targets) console.log(`${t.name}: median ${mid(t.got).toFixed(3)}, ${Math.min(...t.got).toFixed(2)} to ${Math.max(...t.got).toFixed(2)}`)
if (!existsSync(project)) process.exit(1)

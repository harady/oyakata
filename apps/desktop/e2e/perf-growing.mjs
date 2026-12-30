// The CPU of growing conversations (see perf-load.mjs), four versions side by side on one computer:
// the previous one twice, the candidate, and one that stays the same from release to release, so
// that growth too small to show in one release is noticed as it adds up. What the numbers say is
// in perf-growing-report.mjs.
//
// Each is measured with four chats side by side, and with one that has the whole width: what a chat
// shows only where there is room for it does no work in the narrow ones.
//
// In one of two scenes (SCENES in perf-growing-report.mjs), each on computers of its own: `working`, as
// agents at work grow, judged as a release is; `busy`, a whole turn a second, which stops far heavier ones.
//
// One computer's readings differ by more than a release does, so a GitHub workflow runs this on
// several (growing-cpu.yml). It runs only in a workflow: on a computer someone uses, their work
// would be in the numbers, and it keeps the processors busy for about an hour.
//
//   node e2e/perf-growing.mjs --previous v1.2.3 --candidate <tag or commit> --fixed v1.0.0
//     --scene working|busy --out <file> [--computer <number>] [--wait-for-quiet]

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { watchOtherLoad } from './other-load.mjs'
import { LAYOUTS, MOVING, orderOf, ROUNDS, SCENES, SECONDS, TRIES } from './perf-growing-report.mjs'

if (!process.env.GITHUB_ACTIONS) throw new Error('This runs in a GitHub workflow only (growing-cpu.yml), not on a computer someone uses.')
const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({
  options: {
    previous: { type: 'string' },
    candidate: { type: 'string' },
    fixed: { type: 'string' },
    out: { type: 'string' },
    scene: { type: 'string' },
    computer: { type: 'string', default: '0' },
    'wait-for-quiet': { type: 'boolean', default: false },
  },
})
const versions = { previous: values.previous, candidate: values.candidate, fixed: values.fixed }
for (const [name, ref] of Object.entries(versions)) {
  if (!/^(v\d+\.\d+\.\d+|[0-9a-f]{40})$/.test(ref ?? '')) throw new Error(`--${name}: expected a release tag like v1.2.3, or a whole commit.`)
}
const scene = values.scene
if (!Object.hasOwn(SCENES, scene ?? '')) throw new Error(`--scene: expected one of ${Object.keys(SCENES).join(', ')}.`)
if (!values.out) throw new Error('--out: expected the file for the readings.')

const run = (command, args, cwd) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, shell: command === 'pnpm', maxBuffer: 1e9 })
  if (r.error || r.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${r.error?.message ?? r.status}\n${(r.stdout ?? '').slice(-2500)}\n${(r.stderr ?? '').slice(-2500)}`)
  return r.stdout.trim()
}
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'oyakata-growing-')))
process.on('exit', () => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch (error) {
    console.log(`Left behind: ${error.message}`)
  }
})

/** Each version is built once, though it is measured under two names. */
const built = new Map()
for (const ref of new Set(Object.values(versions))) {
  const folder = join(scratch, `v${built.size}`)
  run('git', ['init', '-q', folder], scratch)
  run('git', ['fetch', '-q', '--no-tags', '--depth', '1', 'https://github.com/harady/oyakata.git', ref.startsWith('v') ? `refs/tags/${ref}` : ref], folder)
  run('git', ['checkout', '-q', '--detach', 'FETCH_HEAD'], folder)
  console.log(`Preparing ${ref} (${run('git', ['rev-parse', '--short', 'HEAD'], folder)})`)
  run('pnpm', ['install', '--frozen-lockfile'], folder)
  run('pnpm', ['build'], folder)
  const app = join(folder, 'apps', 'desktop')
  run('node', ['-e', "require('electron')"], app)
  if (!existsSync(join(app, 'out'))) throw new Error(`${ref} was not built.`)
  built.set(ref, app)
}

const measureOnce = (app, chats) => {
  const r = spawnSync(process.execPath, [join(here, 'perf-load.mjs'), '--sample', '--seconds', String(SECONDS), '--scene', scene, ...(chats === 1 ? ['--one-chat'] : [])], {
    cwd: here, env: { ...process.env, OYAKATA_PERF_APP_DIR: app }, encoding: 'utf8', windowsHide: true, timeout: 300_000, maxBuffer: 1e8,
  })
  const sample = /^PERF-LOAD-SAMPLE\t(.*)$/m.exec(r.stdout ?? '')
  if (r.error || r.status !== 0 || !sample) throw new Error(`Measuring failed: ${r.error?.message ?? r.status}\n${(r.stdout ?? '').slice(-2500)}\n${(r.stderr ?? '').slice(-2500)}`)
  return JSON.parse(sample[1])
}
/** A reading that counts (see MOVING), with how many before it did not. */
const measure = (app, chats) => {
  for (let madeAgain = 0; madeAgain < TRIES; madeAgain++) {
    const reading = measureOnce(app, chats)
    if (scene !== 'working' || reading.moving >= MOVING) return { ...reading, madeAgain }
    console.log(`Made again: the agents' marks moved in only ${Math.round(reading.moving * 100)}% of the looks (${reading.growingCpu.toFixed(2)}% of one core)`)
  }
  throw new Error(`The agents' marks stood still in ${TRIES} readings in a row: the page was not drawn, they were out of view, or the computer asks for less motion.`)
}

const monitor = values['wait-for-quiet'] ? watchOtherLoad() : null
const readings = []
try {
  // With four chats, the first round on a computer comes out higher than those after it, most of all its
  // first reading (some 9%), and its last (some 4%). One round of them is made first, in the order of the
  // first kept, and thrown away, so that the versions are measured on a computer as it goes on. What is
  // first after it is still a little higher, so each computer starts with another version (orderOf).
  const computer = Number(values.computer)
  for (const name of orderOf(computer, 0)) measure(built.get(versions[name === 'again' ? 'previous' : name]), LAYOUTS[0])
  console.log(`${scene}, one round with four chats made and not kept, as the first is higher than those after it`)
  for (let round = 0; round < ROUNDS; round++) {
    for (const chats of LAYOUTS) {
      for (const name of orderOf(computer, round)) {
        if (monitor && !(await monitor.quiet(180_000))) console.log('Measuring without a quiet moment from other programs')
        const { growingCpu: cpu, parts, moving, madeAgain } = measure(built.get(versions[name === 'again' ? 'previous' : name]), chats)
        readings.push({ computer, scene, chats, round, name, cpu, parts, moving, madeAgain })
        console.log(`${scene}, round ${round + 1}/${ROUNDS}, chats: ${chats}, ${name}: ${cpu.toFixed(2)}% of one core`)
      }
    }
  }
} finally {
  monitor?.stop()
}
writeFileSync(values.out, JSON.stringify({ versions, scene, readings }, null, 2) + '\n')
process.exit(0)

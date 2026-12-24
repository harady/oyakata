// What sessions on another machine used (src/main/usageElsewhere.ts), with a stand-in for the worker
// there. e2e/far-acp-chat.e2e.mjs does it with the real one.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { countUsageElsewhere, forgetUsageOn, noteUsageMachines, setStartFarUsage, startFarUsage, startUsageElsewhere, stopUsageElsewhere, usageMachines, usedElsewhere } = await import('./main/usageElsewhere.ts')
const { eachLine, FAR_ANSWER } = await import('./shared/farJobs.ts')
type FarProgram = import('./main/farParts.ts').FarProgram

const wait = (ms = 30) => new Promise((done) => setTimeout(done, ms))
const until = async (is: () => boolean) => {
  for (let i = 0; i < 100 && !is(); i++) await wait()
  assert.ok(is())
}
const TOKENS = { m: [0, 0, 0, 0, 3, 0, 1] }
const daysAgo = (n: number) => Date.now() - n * 24 * 3_600_000
const USED = [{ vendor: 'claude', session: 'one', cwd: '/home/me/app', lastAt: 5, used: { [daysAgo(1)]: TOKENS } }]

function standIn() {
  const input = new PassThrough()
  const output = new PassThrough()
  const errors = new PassThrough()
  const asked: Record<string, unknown>[] = []
  let end: (e: { code: number | null }) => void = () => {}
  let stopped = false
  const program: FarProgram = { input, output, errors, ended: new Promise((done) => (end = done)), stop: () => ((stopped = true), end({ code: null })) }
  input.on('data', eachLine((line) => asked.push(JSON.parse(line))))
  return { program, asked, say: (m: unknown) => void output.write(`\n${FAR_ANSWER}${JSON.stringify(m)}\n`), fail: (text: string) => (errors.write(text), end({ code: 1 })), stopped: () => stopped }
}

test('it is counted there once an opening, only while that machine is connected, and kept until no session is there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-usage-far-'))
  const file = join(dir, 'usage-elsewhere.json')
  const started: ReturnType<typeof standIn>[] = []
  let connected = false
  let commands: string[] = []
  setStartFarUsage(() => {
    if (!connected) return null
    const s = standIn()
    started.push(s)
    return startFarUsage((c) => ((commands = c), s.program), { helper: ['node', 'far.js'], data: '/home/me/.oyakata/data/1' }, { CODEX_HOME: '/opt/codex', SECRET: 'x' })
  })
  let told = 0
  const count = () => countUsageElsewhere(() => told++)
  const box = { cwd: 'ssh://box/home/me/app' }
  const machine = { kind: 'ssh', name: 'box' }
  try {
    startUsageElsewhere(file)
    noteUsageMachines([{ cwd: '/here' }, box, box])
    count()
    assert.deepEqual(usageMachines(), [{ machine }], 'not connected: not counted, and it says so')

    connected = true
    count()
    count()
    await wait()
    assert.equal(started.length, 1)
    assert.deepEqual(commands, ['node', 'far.js', 'usage'])
    assert.deepEqual(started[0]!.asked, [
      { homes: { CODEX_HOME: '/opt/codex' }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      { type: 'read', homes: { claude: [], codex: [], conversations: {} }, file: '/home/me/.oyakata/data/1/usage-by-session.json' },
      { type: 'counted' },
    ])
    assert.deepEqual(usageMachines(), [{ machine, counting: true }])
    started[0]!.say({ type: 'counted', used: USED })
    await until(() => told === 1)
    assert.ok(started[0]!.stopped())
    assert.deepEqual(usedElsewhere(), { 'ssh:box': USED })
    count()
    assert.equal(started.length, 1, 'not again while it is open')
    await until(() => existsSync(file))
    stopUsageElsewhere()

    // The next time the helper there fails: what was counted last stays.
    const warn = console.warn
    const warned: string[] = []
    console.warn = (...words: unknown[]) => void warned.push(words.join(' '))
    try {
      count()
      started[1]!.fail('oyakata: no such job\n')
      await until(() => !usageMachines()[0]!.counting)
    } finally {
      console.warn = warn
    }
    assert.match(warned.join(), /was not counted/)
    assert.ok(usageMachines()[0]!.countedAt)
    stopUsageElsewhere()

    // Closed while it counts: it is told, and ended once it has written down how far it got.
    count()
    stopUsageElsewhere()
    await wait()
    assert.deepEqual(started[2]!.asked.at(-1), { type: 'stop' })
    assert.ok(!started[2]!.stopped())
    started[2]!.say({ type: 'stopped' })
    await until(() => started[2]!.stopped())

    // Read again by the next run of the app; and gone with the last session there.
    startUsageElsewhere(file)
    noteUsageMachines([box])
    assert.deepEqual(usedElsewhere(), { 'ssh:box': USED })
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 1)
    noteUsageMachines([{ cwd: '/here' }])
    assert.deepEqual(usedElsewhere(), {})
    await until(() => !existsSync(file))

    // Not connected for months: what is older than 90 days by now goes, from the file too.
    const old = { ...USED[0]!, session: 'old', used: { [daysAgo(95)]: TOKENS } }
    const partly = { ...USED[0]!, session: 'partly', used: { [daysAgo(95)]: TOKENS, [daysAgo(80)]: TOKENS }, copied: { old: old.used } }
    writeFileSync(file, JSON.stringify({ version: 1, machines: { 'ssh:box': { at: daysAgo(79), used: [old, partly] } } }))
    startUsageElsewhere(file)
    noteUsageMachines([box])
    const left = usedElsewhere()['ssh:box']!
    assert.deepEqual(left.map((c) => [c.session, Object.keys(c.used).length, c.copied]), [['partly', 1, undefined]])
    await until(() => !readFileSync(file, 'utf8').includes('"old"'))
    noteUsageMachines([])
    await until(() => !existsSync(file))

    // Another machine under the same name: nothing of the one before.
    noteUsageMachines([box])
    count()
    started[3]!.say({ type: 'counted', used: USED })
    await until(() => told === 2)
    forgetUsageOn('ssh:box')
    assert.deepEqual(usageMachines(), [{ machine }])
    await until(() => !existsSync(file))
  } finally {
    stopUsageElsewhere()
    rmSync(dir, { recursive: true, force: true })
  }
})

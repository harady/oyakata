// A program the app speaks to beside a session, here and on another machine (src/main/sideProgram.ts
// and src/host/farRun.ts). The helper there runs in this test, behind a stand-in for the connection.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { sideProgramHere, sideProgramThere } = await import('./main/sideProgram.ts')
const { runProgram } = await import('./host/farRun.ts')
const { FAR_ANSWER } = await import('./shared/farJobs.ts')
const { askClaudeSideQuestion, cancelClaudeSideQuestion } = await import('./main/claudeSideQuestion.ts')
type FarProgram = import('./main/farParts.ts').FarProgram
type StartPiped = import('./shared/pipedProgram.ts').StartPiped

const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata side ')))
const node = `"${process.execPath}"`
const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))

/** The connection: what it was started with, and a way to cut it. */
function connection() {
  const commands: string[][] = []
  let cut = (): void => {}
  const start = (command: string[]): FarProgram => {
    commands.push(command)
    const input = new PassThrough()
    const output = new PassThrough()
    let end: (e: { code: number | null }) => void = () => {}
    const ended = new Promise<{ code: number | null }>((done) => (end = done))
    cut = () => {
      input.end()
      end({ code: null })
    }
    // A sign-in script there says something first.
    output.write('Welcome!\n')
    void runProgram(input, (what) => void output.write(`\n${FAR_ANSWER}${JSON.stringify(what)}\n`)).then(() => end({ code: 0 }))
    return { input, output, errors: new PassThrough(), ended, stop: cut }
  }
  return { start, commands, cut: () => cut() }
}

/** What it prints and how it ends, once it has. */
function run(start: StartPiped, args: string[], input: string): Promise<{ output: string; code: number | null }> {
  return new Promise((done) => {
    let output = ''
    const program = start(args, { output: (text) => (output += text), ended: (code) => done({ output, code }) })
    program.write(input)
    program.end()
  })
}
const until = async (fn: () => boolean): Promise<boolean> => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 50))
  return fn()
}
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const echo = join(folder, 'echo.cjs')
writeFileSync(echo, `let all = ''
process.stdin.setEncoding('utf8').on('data', (d) => (all += d)).on('end', () => {
  process.stdout.write(JSON.stringify({ all, args: process.argv.slice(2), cwd: process.cwd(), word: process.env.SIDE_WORD }))
  process.exitCode = 3
})`)
const waits = join(folder, 'waits.cjs')
writeFileSync(waits, `require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000)`)

const far = connection()
const there = (cwd = folder, command = node): StartPiped => sideProgramThere(far.start, { helper: ['node', 'far.js'] }, command, cwd, { ...env, SIDE_WORD: 'été' })

for (const [where, start] of [['here', sideProgramHere(node, folder, { ...env, SIDE_WORD: 'été' })], ['on another machine', there()]] as const) {
  test(`${where}, it runs in the folder with what it is given, and all it prints comes`, async () => {
    const said = await run(start, [echo, '', 'two words', '夏'], 'one\ntwo é\n')
    assert.deepEqual(JSON.parse(said.output), { all: 'one\ntwo é\n', args: ['', 'two words', '夏'], cwd: folder, word: 'été' })
    assert.equal(said.code, 3)
  })

  test(`${where}, stopped, it ends`, async () => {
    const pidFile = join(folder, `${where}.pid`)
    const program = start([waits, pidFile], { output: () => {}, ended: () => {} })
    assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== ''))
    const pid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(alive(pid))
    program.stop()
    assert.ok(await until(() => !alive(pid)))
  })
}

test('on another machine it is run by the helper there', () => {
  assert.ok(far.commands.length > 0)
  for (const command of far.commands) assert.deepEqual(command, ['node', 'far.js', 'run'])
})

test('cut off, it ends there and is told ended here', async () => {
  const pidFile = join(folder, 'cut.pid')
  let ended: number | null | undefined
  there()([waits, pidFile], { output: () => {}, ended: (code) => (ended = code) })
  assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== ''))
  far.cut()
  assert.ok(await until(() => ended === null))
  assert.ok(await until(() => !alive(Number(readFileSync(pidFile, 'utf8')))))
})

test('a program that is not there ends at once', async () => {
  assert.deepEqual(await run(there(folder, 'no-such-agent'), [], 'x'), { output: '', code: null })
  assert.deepEqual(await run(there(join(folder, 'gone')), [echo], 'x'), { output: '', code: null })
})

test('a side question to Claude Code is answered there, and can be stopped', async () => {
  const agent = join(folder, 'agent.cjs')
  writeFileSync(agent, `let all = ''
process.stdin.setEncoding('utf8').on('data', (d) => (all += d)).on('end', () => {
  const asked = all.trim().split('\\n').pop()
  if (asked === 'wait') setInterval(() => {}, 1000)
  else console.log(JSON.stringify({ is_error: false, result: asked + ' ' + process.argv.includes('--fork-session') }))
})`)
  const start = there(folder, `${node} "${agent}"`)
  const ask = (question: string) => askClaudeSideQuestion({ id: 'q', sessionId: 's', conversationId: '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a11', question }, start)
  assert.deepEqual(await ask('which été?'), { ok: true, answer: 'which été? true' })
  const waiting = ask('wait')
  assert.deepEqual(await ask('another'), { ok: false, error: 'busy' })
  cancelClaudeSideQuestion('s', 'q')
  assert.deepEqual(await waiting, { ok: false, error: 'stopped' })
})

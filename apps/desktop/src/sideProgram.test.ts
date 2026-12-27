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
const { openClaudeSideCopy } = await import('./main/claudeSideQuestion.ts')
const { openCodexSideCopy } = await import('./main/codexSideQuestion.ts')
const { openAcpSideCopy } = await import('./main/acpSideQuestion.ts')
const { askedAnew, askInSideChat, closeSideChat, closeSideChats, sideChatAsking } = await import('./main/sideChats.ts')
type SideExchange = import('./shared/api.ts').SideExchange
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
const warns = join(folder, 'warns.cjs')
writeFileSync(warns, `process.stdout.write('done '); process.stderr.write('left ')`)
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

  test(`${where}, what it prints on its error output comes only when asked for`, async () => {
    const said = (errorsToo?: boolean): Promise<string> => new Promise((done) => {
      let output = ''
      start([warns], { ...(errorsToo ? { errorsToo } : {}), output: (text) => (output += text), ended: () => done(output) }).end()
    })
    assert.equal(await said(), 'done ')
    assert.deepEqual((await said(true)).trim().split(/\s+/).sort(), ['done', 'left'])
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

const CONVERSATION = '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a11'
/** Stand-ins that say which question of their process it is, and what they were asked. `wait` gets no answer, `fail` a failed one. */
const AGENTS = {
  'Claude Code': `
    const asked = m.message.content[0].text
    if (/fail$/.test(asked)) return out({ type: 'result', is_error: true, result: 'x' })
    if (!/wait$/.test(asked)) { out({ type: 'assistant', result: 'no' }); out({ type: 'result', is_error: false, result: ++n + ' ' + asked }) }`,
  Codex: `
    if (m.method === 'initialize') out({ id: m.id, result: {} })
    if (m.method === 'thread/read') out({ id: m.id, result: { thread: { id: m.params.threadId, modelProvider: 'p' } } })
    if (m.method === 'config/read') out({ id: m.id, result: { config: {} } })
    if (m.method === 'thread/fork') out({ id: m.id, result: { thread: { id: '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a22', ephemeral: true }, model: m.params.model, modelProvider: 'p', approvalPolicy: 'never', sandbox: { type: 'readOnly' } } })
    if (m.method !== 'turn/start') return
    const asked = m.params.input[0].text
    const turn = 't' + ++n
    out({ id: m.id, result: { turn: { id: turn } } })
    if (/wait$/.test(asked)) return
    out({ method: 'item/completed', params: { threadId: '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a22', item: { type: 'agentMessage', text: n + ' ' + asked } } })
    out({ method: 'turn/completed', params: { threadId: '0b6b4bd8-3a41-4a3c-9a5e-0d3a5f0c1a22', turn: { id: turn, status: /fail$/.test(asked) ? 'failed' : 'completed' } } })`,
  Antigravity: `
    const ok = (result) => out({ jsonrpc: '2.0', id: m.id, result })
    if (m.method === 'session/fork') return ok({ sessionId: 'copy-1' })
    if (m.method !== 'session/prompt') return m.id !== undefined && ok({ protocolVersion: 1 })
    const asked = m.params.prompt[0].text
    if (/wait$/.test(asked)) return
    if (/fail$/.test(asked)) return out({ jsonrpc: '2.0', id: m.id, error: { code: 1, message: 'x' } })
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'copy-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ++n + ' ' + asked } } } })
    ok({ stopReason: 'end_turn' })`,
}
for (const [name, answers] of Object.entries(AGENTS)) {
  const pids = join(folder, `${name}.pids`)
  const agent = join(folder, `${name}.cjs`)
  writeFileSync(pids, '')
  writeFileSync(agent, `require('node:fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let n = 0
let rest = ''
const take = (m) => {${answers}
}
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  for (let i; (i = rest.indexOf('\\n')) >= 0; ) { const line = rest.slice(0, i); rest = rest.slice(i + 1); if (line.trim()) take(JSON.parse(line)) }
})
setInterval(() => {}, 1000)`)
  const started = (): number[] => readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number)
  /** One seen to have ended is not asked about again: Windows soon gives its number to another program. */
  const over = new Set<number>()
  const left = (): number[] => started().filter((pid) => !over.has(pid) && (alive(pid) || !over.add(pid)))
  const allEnded = async (): Promise<void> => assert.ok(await until(() => left().length === 0), `${left().join()} of ${started().join()} still run`)
  const start = there(folder, `${node} "${agent}"`)
  const open = () => name === 'Codex' ? openCodexSideCopy({ threadId: CONVERSATION, model: 'm' }, { cwd: folder, start, version: '1' })
    : name === 'Antigravity' ? openAcpSideCopy(CONVERSATION, { cwd: folder, start, args: [], version: '1' })
    : openClaudeSideCopy(CONVERSATION, undefined, start)
  const ask = async (question: string, before: SideExchange[] = [], more: { of?: string; idleMs?: number; answerMs?: number } = {}) => {
    const reply = await askInSideChat({ id: question, sessionId: name, of: more.of ?? 'c', question, before }, open, more)
    // Without what the agent is told of how to answer.
    return reply.ok ? { ok: true, answer: reply.answer.replace(/ Answer only[^\n]*\n\n/, ' ') } : reply
  }
  const said = [{ question: 'which été?', answer: 'the first' }]

  test(`${name}: a side chat goes on in one process, and one started anew has another`, async () => {
    assert.deepEqual(await ask('which été?'), { ok: true, answer: '1 which été?' })
    assert.deepEqual(await ask('and then?', said), { ok: true, answer: '2 and then?' })
    assert.equal(sideChatAsking(name), false)
    assert.equal(started().length, 1)
    assert.ok(alive(started()[0]!))
    assert.deepEqual(await ask('something else'), { ok: true, answer: '1 something else' })
    assert.equal(started().length, 2)
    assert.ok(await until(() => !alive(started()[0]!)))
    // Another conversation, or model, is asked in a copy of its own, told what was said.
    assert.deepEqual(await ask('and now?', said, { of: 'd' }), { ok: true, answer: '1 Said in this side chat before:\n\nQuestion: which été?\nAnswer: the first\n\nThe side question now:\n\nand now?' })
    closeSideChat(name)
    await allEnded()
  })

  test(`${name}: a copy that answered other questions than those shown is not gone on with`, async () => {
    await ask('which été?')
    // Begun anew in another window: that copy knows nothing of what this one shows.
    await ask('something else')
    const reply = await ask('and then?', said)
    assert.ok(reply.ok && reply.answer.startsWith('1 Said in this side chat before:') && reply.answer.includes('the first'), JSON.stringify(reply))
    closeSideChats()
    await allEnded()
  })

  test(`${name}: one not asked for a while ends, and the next question is told what was said`, async () => {
    await ask('which été?', [], { idleMs: 50 })
    assert.ok(await until(() => !alive(started().at(-1)!)))
    const reply = await ask('and then?', said)
    assert.ok(reply.ok && reply.answer.startsWith('1 Said in this side chat before:') && reply.answer.endsWith('and then?'), JSON.stringify(reply))
    closeSideChats()
    await allEnded()
  })

  test(`${name}: a question can be stopped, takes only so long, and may fail; no process is left`, async () => {
    const waiting = ask('wait')
    assert.deepEqual(await ask('another'), { ok: false, error: 'busy' })
    closeSideChat(name, 'not this one')
    assert.deepEqual([sideChatAsking(name), sideChatAsking('another')], [true, false])
    closeSideChat(name, 'wait')
    assert.deepEqual(await waiting, { ok: false, error: 'stopped' })
    assert.deepEqual(await ask('wait', [], { answerMs: 1500 }), { ok: false, error: 'stopped' })
    assert.deepEqual(await ask('fail'), { ok: false, error: 'failed' })
    assert.deepEqual(await ask('again', said).then((r) => r.ok), true)
    closeSideChats()
    await allEnded()
  })
}

test('a new copy is told the latest of what was said, and how the last answer begins when that alone is too long', () => {
  const short = { question: 'first?', answer: 'one' }
  const long = { question: 'second?', answer: `It begins here. ${'x'.repeat(40_000)}` }
  const cut = askedAnew('and now?', [short, long])
  assert.ok(cut.includes('Question: second?\nAnswer: It begins here. x') && cut.includes('[The rest of this answer is left out.]') && cut.endsWith('and now?'))
  assert.ok(cut.length < 25_000 && !cut.includes('first?'))
  // An earlier one that does not fit is left out whole.
  const told = askedAnew('and now?', [long, short])
  assert.ok(told.includes('first?') && !told.includes('second?') && !told.includes('left out'))
})

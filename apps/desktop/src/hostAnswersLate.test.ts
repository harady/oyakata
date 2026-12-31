// A session host left running that is slow to answer is waited for, not taken for gone; and one that has
// stuck can be ended (src/main/sessionHost.ts). The host is a small program of its own.

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import ts from 'typescript'
import { hostPipePath } from './main/hostFiles.ts'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-late-'))
const programs: ChildProcess[] = []
after(() => {
  for (const p of programs) p.kill()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
loadAsBuilt({
  electron: "export const app = { getPath: () => '', getVersion: () => '0', isPackaged: false, on() {} }; export const BrowserWindow = {}",
  'node-pty': 'export const spawn = () => {}',
})
// Its classes take their fields as parameters, which is more than leaving the types out.
registerHooks({
  load(url, context, next) {
    if (!/\/main\/sessionHost\.ts(\?|$)/.test(url)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url.replace(/\?.*/, '')), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})
const { endFound, initSessionHost, leaveSessionHost, onFoundStatus, prepareSessionHost, restartSessionHost } = await import('./main/sessionHost.ts')
const { HOST_PROTOCOL } = await import('./shared/hostProtocol.ts')

const script = join(dir, 'host.mjs')
writeFileSync(script, `import { appendFileSync } from 'node:fs'
import { createServer } from 'node:net'
const [pipe, ms, cutOff, got] = process.argv.slice(2)
let cut = Number(cutOff)
createServer((socket) => {
  socket.on('error', () => {})
  if (cut-- > 0) return void setTimeout(() => socket.destroy(), 100)
  const session = { id: 's_1', pid: 7, status: 'working', source: 'hooks' }
  socket.on('data', (data) => {
    appendFileSync(got, data)
    if (data.toString().includes('"kill"')) socket.write(JSON.stringify({ t: 'status', ...session }) + '\\n')
  })
  if (Number(ms)) socket.once('data', () => setTimeout(() => socket.write(JSON.stringify({ t: 'hello', pid: process.pid, protocol: ${HOST_PROTOCOL}, terminals: [session], keepsStatus: true, reads: true, fingerprint: '' }) + '\\n'), Number(ms)))
}).listen(pipe, () => console.log('ready'))
`)

/** A host left running that answers after `ms`, or never (0). It closes the first `cutOff` connections unanswered. */
async function left(name: string, ms: number, cutOff = 0, init = initSessionHost): Promise<{ p: ChildProcess; note: string; got: () => { t: string }[] }> {
  const data = join(dir, name)
  mkdirSync(data)
  const pipe = hostPipePath(`oyakata-late-${process.pid}-${name}`, data)
  const told = join(data, 'told')
  const p = spawn(process.execPath, [script, pipe, String(ms), String(cutOff), told], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  programs.push(p)
  await new Promise((done) => p.stdout!.once('data', done))
  const note = join(data, 'session-host.json')
  writeFileSync(note, JSON.stringify({ pid: p.pid, pipe, protocol: HOST_PROTOCOL, token: 'a'.repeat(64) }))
  // No script to start another one with.
  init({ dataDir: data, script: join(dir, 'none.js'), runtime: null, home: '', ptyDir: dir, linkRuntime: false, installed: false })
  return { p, note, got: () => (existsSync(told) ? readFileSync(told, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { t: string }) : []) }
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Waits for something a busy computer may be slow to do, for 20 seconds at most. */
async function until(so: () => boolean): Promise<void> {
  for (const end = Date.now() + 20_000; !so() && Date.now() < end;) await wait(50)
}

/** Ends the host once the test is over, passed or not, so that the next test does not meet it. */
function endAfter(t: TestContext, p: ChildProcess): void {
  t.after(async () => {
    p.kill()
    await until(() => p.exitCode !== null || p.signalCode !== null)
    await wait(500)
  })
}

test('one that answers late is taken up', async (t) => {
  const { p } = await left('late', 5000)
  endAfter(t, p)
  assert.deepEqual(await prepareSessionHost(), ['s_1'])
})

test('one that closes the connection without an answer, and runs on, is tried again', async (t) => {
  const { p } = await left('cut', 10, 2)
  endAfter(t, p)
  assert.deepEqual(await prepareSessionHost(), ['s_1'])
})

test('a session ended before the host answers never reports working again', async (t) => {
  const heard: string[] = []
  onFoundStatus((_id, status) => heard.push(status.status))
  t.after(() => onFoundStatus(() => {}))
  const { p, got } = await left('ended', 1500)
  endAfter(t, p)
  const found = prepareSessionHost()
  await wait(500)
  endFound('s_1')
  assert.deepEqual(await found, [])
  await until(() => got().some((m) => m.t === 'kill'))
  // It answers that with working once more, which is not to be heard.
  await wait(300)
  assert.deepEqual(got().filter((m) => m.t === 'kill').map((m) => ({ ...m })), [{ t: 'kill', id: 's_1' }])
  assert.deepEqual(heard, ['exited'])
})

test('a session not taken up by a window ignores working after Stop', async (t) => {
  const heard: string[] = []
  onFoundStatus((_id, status) => heard.push(status.status))
  t.after(() => onFoundStatus(() => {}))
  const { p } = await left('untaken', 10)
  endAfter(t, p)
  assert.deepEqual(await prepareSessionHost(), ['s_1'])
  endFound('s_1')
  await wait(300)
  assert.deepEqual(heard, ['working', 'exited'])
})

test('one that never answers is waited for until it goes, or the person ends it', async () => {
  const { p, note } = await left('stuck', 0)
  let settled = false
  const found = prepareSessionHost().finally(() => (settled = true))
  await wait(4500)
  assert.equal(settled, false)
  assert.equal(p.exitCode ?? p.signalCode, null, 'it is left running')
  const ended = new Promise((done) => p.once('exit', done))
  let told: string[] | null = null
  assert.deepEqual(await restartSessionHost(1000, (ids) => (told = ids)), [])
  await ended
  assert.deepEqual([await found, told, existsSync(note)], [[], [], false])
  await leaveSessionHost(null)
})

/** The module on its own: an app that has quit uses no host after. */
const another = (name: string) => import(`./main/sessionHost.ts?${name}`) as Promise<typeof import('./main/sessionHost.ts')>

test('a stop still awaiting its exit is left out of resume all when the host goes', async (t) => {
  const app = await another('stop-in-flight')
  const { p, got } = await left('stopping', 10, 0, app.initSessionHost)
  endAfter(t, p)
  const stopped: string[][] = []
  app.onHostStopped((ids) => stopped.push([...ids]))
  assert.deepEqual(await app.prepareSessionHost(), ['s_1'])
  const taken = await app.adoptTerminal('s_1', 'hooks')
  assert.ok(taken)
  taken.terminal.kill()
  await until(() => got().some((m) => m.t === 'kill'))
  assert.ok(got().some((m) => m.t === 'kill'))
  // The host received the stop, but never sent the corresponding exit.
  p.kill()
  await until(() => stopped.length > 0)
  assert.deepEqual(stopped, [[]])
})

test('one that has not answered ends as the app quits', async () => {
  const app = await another('quits')
  const { p, note } = await left('quits', 0, 0, app.initSessionHost)
  const ended = new Promise((done) => p.once('exit', done))
  const found = app.prepareSessionHost()
  await wait(1000)
  assert.equal(app.sessionHostRunning(), true)
  await app.stopSessionHostAndWait(2000)
  assert.deepEqual([app.sessionHostRunning(), existsSync(note)], [false, false])
  await ended
  await found
})

test('one that has not answered is not ended by an app that leaves it running', async () => {
  const app = await another('leaves')
  // It closes each connection unanswered, so it is connected to again and again.
  const { p, note } = await left('leaves', 0, 1000, app.initSessionHost)
  const found = app.prepareSessionHost()
  await wait(500)
  assert.equal(app.sessionHostRunning(), true)
  await app.leaveSessionHost(null)
  await found
  assert.equal(app.sessionHostRunning(), false)
  assert.deepEqual([p.exitCode ?? p.signalCode, existsSync(note)], [null, true])
})

test('one that has not answered is told to stay by an app that leaves it, behind the hello', async () => {
  const app = await another('stays')
  const { note, got } = await left('stays', 0, 0, app.initSessionHost)
  void app.prepareSessionHost()
  await wait(1000)
  await app.leaveSessionHost(60_000)
  await until(() => got().length >= 2)
  assert.deepEqual([got().map((m) => m.t), existsSync(note)], [['hello', 'keep'], true])
})

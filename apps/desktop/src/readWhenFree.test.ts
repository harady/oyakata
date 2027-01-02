// What the app must find again as it starts is read though another program holds the file for a moment.
// Only Windows refuses the reading then, so it is checked there.

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import ts from 'typescript'
import { createInitialState, type AppState } from '@oyakata/core'
import { loadAsBuilt } from './mainImports.ts'

const dir = mkdtempSync(join(tmpdir(), 'oyakata-free-'))
const holders: ChildProcess[] = []
after(async () => {
  for (const p of holders) if (p.exitCode === null && p.kill()) await new Promise((done) => p.once('exit', done))
  // The state is written a moment after it changed: done now, or it would land in the folder as it goes.
  await (await import('./main/appState.ts')).saveState()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
loadAsBuilt({
  electron: `export const app = { getPath: () => ${JSON.stringify(dir)}, getVersion: () => '0', isPackaged: false, on() {} }; export const BrowserWindow = {}`,
  'node-pty': 'export const spawn = () => {}',
  './mobile': 'export const mobileChanged = () => {}',
  './telemetry': 'export const noteAgentsWorking = () => {}',
  './keepAwake': 'export const setWorkingForKeepAwake = () => {}',
  './farPorts': 'export const keepPortsTo = () => {}',
})
// Its classes take their fields as parameters, which is more than leaving the types out.
registerHooks({
  load(url, context, next) {
    if (!/\/main\/sessionHost\.ts(\?|$)/.test(url)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const skip = process.platform !== 'win32' && 'a file held by another program is read all the same'

/** Another program has the file open, locked and shared with none, for as long as `whileHeld` (PowerShell) takes; resolves once it has. */
async function hold(file: string, whileHeld: string): Promise<void> {
  const p = spawn('powershell.exe', ['-NoProfile', '-Command', `$s=[IO.File]::Open('${file}','Open','ReadWrite','None');$s.Lock(0,$s.Length);[Console]::Out.WriteLine('held');${whileHeld};$s.Close()`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  holders.push(p)
  await new Promise((done) => p.stdout.once('data', done))
}

const standStill = Atomics.wait

/**
 * As hold, until what it resolves with is called, which returns once the file is free. Called as the
 * reader first waits, it says that a held file is tried again, however slow the computer: how long a
 * reader goes on trying is not measured against how long another program takes.
 */
async function holdUntilLetGo(file: string): Promise<() => void> {
  const go = `${file}.let-go`
  // Not for good, should the test end before.
  await hold(file, `for($i=0;$i -lt 3000 -and !(Test-Path '${go}');$i++){Start-Sleep -Milliseconds 20}`)
  return () => {
    writeFileSync(go, '')
    for (;;) {
      try {
        readFileSync(file)
        return
      } catch {
        standStill(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
      }
    }
  }
}

test('the host left running is found, however long its note is held, with the app going on meanwhile', { skip }, async (t) => {
  const { initSessionHost, prepareSessionHost } = await import('./main/sessionHost.ts')
  const { HOST_PROTOCOL } = await import('./shared/hostProtocol.ts')
  const pipe = `\\\\.\\pipe\\oyakata-test-${process.pid}`
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('error', () => {})
    socket.once('data', () => socket.write(`${JSON.stringify({ t: 'hello', pid: process.pid, protocol: HOST_PROTOCOL, terminals: [{ id: 's_1', pid: 7 }], keepsStatus: true, reads: true, fingerprint: '' })}\n`))
  })
  await new Promise<void>((done) => server.listen(pipe, done))
  const note = join(dir, 'session-host.json')
  writeFileSync(note, JSON.stringify({ pid: process.pid, pipe, protocol: HOST_PROTOCOL, token: 'a'.repeat(64) }))
  // No script to start another one with.
  initSessionHost({ dataDir: dir, script: join(dir, 'none.js'), runtime: null, home: '', ptyDir: dir, linkRuntime: false, installed: false })
  // Longer than a file is waited for elsewhere.
  await hold(note, 'Start-Sleep -Milliseconds 6000')
  let last = performance.now()
  let stood = 0
  const beat = setInterval(() => {
    stood = Math.max(stood, performance.now() - last)
    last = performance.now()
  }, 10)
  const found = await prepareSessionHost()
  clearInterval(beat)
  // The app sees that it went and says so, after looking for a while whether its process has ended:
  // done by then, none of those looks is counted as another test's waits.
  const said = new Promise<void>((done) => {
    t.mock.method(console, 'warn', (line: unknown) => {
      if (String(line).startsWith('The session host stopped on its own')) done()
    })
  })
  for (const socket of sockets) socket.destroy()
  server.close()
  await said
  assert.deepEqual({ greeted: sockets.length, found }, { greeted: 1, found: ['s_1'] })
  assert.ok(stood < 500, `the app stood still for ${Math.round(stood)} ms`)
})

test('a note that cannot be read starts nothing and says why, while some host listens', async () => {
  // A fresh app: the previous test used this process itself as its host.
  const fresh = './main/sessionHost.ts?unreadable'
  const { initSessionHost, prepareSessionHost, restartSessionHost, spawnPipe } = await import(fresh) as typeof import('./main/sessionHost.ts')
  const { hostMayListen, hostPipePath } = await import('./main/hostFiles.ts')
  const { HOST_NOT_KNOWN } = await import('./shared/api.ts')
  const data = join(dir, 'no-right')
  const note = join(data, 'session-host.json')
  // A folder in the file's place: there, and not readable as a file, on every system.
  mkdirSync(note, { recursive: true })
  const server = createServer((socket) => socket.on('error', () => {}))
  await new Promise<void>((done) => server.listen(hostPipePath(`oyakata-host-${'0'.repeat(16)}`, data), done))
  assert.equal(await hostMayListen(data), true)
  initSessionHost({ dataDir: data, script: join(dir, 'none.js'), runtime: null, home: '', ptyDir: dir, linkRuntime: false, installed: false })
  try {
    await assert.rejects(prepareSessionHost(), { message: HOST_NOT_KNOWN })
    await assert.rejects(spawnPipe('s_1', {} as Parameters<typeof spawnPipe>[1]), { message: HOST_NOT_KNOWN })
    // Even with no session waiting for the new host, a failed restart must be answered.
    await assert.rejects(restartSessionHost(100, () => {}), { message: HOST_NOT_KNOWN })
  } finally {
    await new Promise((done) => server.close(done))
  }
})

test('whether a host listens is told by what is open, whatever a host of before left behind', async () => {
  const { hostMayListen } = await import('./main/hostFiles.ts')
  const data = join(dir, 'left')
  mkdirSync(data)
  writeFileSync(join(data, `oyakata-host-${'1'.repeat(16)}.sock`), '')
  if (process.platform !== 'win32') assert.equal(await hostMayListen(data, 'linux', data), false)
  assert.equal(await hostMayListen(data, 'win32', data, async () => ['other', 'oyakata-host-2']), true)
  assert.equal(await hostMayListen(data, 'win32', data, async () => ['other']), false)
  assert.equal(await hostMayListen(data, 'win32', data, () => Promise.reject(new Error('refused'))), true)
})

test('what a terminal printed before is there', { skip }, async (t) => {
  const { takeTerminalHistory } = await import('./main/terminalHistory.ts')
  const { keepState } = await import('./main/appState.ts')
  keepState({ ...createInitialState(), sessions: [{ id: 's_1', title: 'One', vendor: 'shell', cwd: dir, createdAt: 1 }] } as AppState)
  const file = join(dir, 'terminal-history', 's_1.json')
  mkdirSync(join(dir, 'terminal-history'))
  writeFileSync(file, JSON.stringify({ text: 'said earlier', savedAt: 1 }))
  const letGo = await holdUntilLetGo(file)
  const later = setTimeout
  const waits = t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => {
    letGo()
    return later(done, ms)
  }) as typeof setTimeout)
  assert.equal((await takeTerminalHistory('s_1', 24))?.text, 'said earlier')
  assert.equal(waits.mock.callCount(), 1)
})

test("this app's name on other machines stays", { skip }, async (t) => {
  const { farId } = await import('./main/farParts.ts')
  const id = farId(dir)
  const letGo = await holdUntilLetGo(join(dir, 'far-id'))
  const waits = t.mock.method(Atomics, 'wait', (() => {
    letGo()
    return 'timed-out'
  }) as typeof Atomics.wait)
  assert.equal(farId(dir), id)
  assert.equal(waits.mock.callCount(), 1)
})

test("this app's name is not made anew over one that cannot be read", async () => {
  const { farId } = await import('./main/farParts.ts')
  const data = join(dir, 'unread')
  // A folder in the file's place: there, and not readable as a file, on every system.
  mkdirSync(join(data, 'far-id'), { recursive: true })
  assert.throws(() => farId(data), /could not be read/)
})

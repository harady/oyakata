// What the app must find again as it starts is read though another program holds the file for a moment.
// Only Windows refuses the reading then, so it is checked there.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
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
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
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
    if (!url.endsWith('/main/sessionHost.ts')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const skip = process.platform !== 'win32' && 'a file held by another program is read all the same'

/** Another program has the file open, locked and shared with none, for `ms`; resolves once it has. */
async function hold(file: string, ms: number): Promise<void> {
  const p = spawn('powershell.exe', ['-NoProfile', '-Command', `$s=[IO.File]::Open('${file}','Open','ReadWrite','None');$s.Lock(0,$s.Length);[Console]::Out.WriteLine('held');Start-Sleep -Milliseconds ${ms};$s.Close()`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((done) => p.stdout.once('data', done))
}

test('the host left running is found, however long its note is held, with the app going on meanwhile', { skip }, async () => {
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
  await hold(note, 6000)
  let last = performance.now()
  let stood = 0
  const beat = setInterval(() => {
    stood = Math.max(stood, performance.now() - last)
    last = performance.now()
  }, 10)
  const found = await prepareSessionHost()
  clearInterval(beat)
  for (const socket of sockets) socket.destroy()
  server.close()
  // The app sees that it went, for the next test.
  await new Promise((done) => setTimeout(done, 300))
  assert.deepEqual({ greeted: sockets.length, found }, { greeted: 1, found: ['s_1'] })
  assert.ok(stood < 500, `the app stood still for ${Math.round(stood)} ms`)
})

test('a note that cannot be read starts nothing and says why, while some host listens', async () => {
  const { initSessionHost, prepareSessionHost, spawnPipe } = await import('./main/sessionHost.ts')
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
  await assert.rejects(prepareSessionHost(), { message: HOST_NOT_KNOWN })
  await assert.rejects(spawnPipe('s_1', {} as Parameters<typeof spawnPipe>[1]), { message: HOST_NOT_KNOWN })
  await new Promise((done) => server.close(done))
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

test('what a terminal printed before is there', { skip }, async () => {
  const { takeTerminalHistory } = await import('./main/terminalHistory.ts')
  const { keepState } = await import('./main/appState.ts')
  keepState({ ...createInitialState(), sessions: [{ id: 's_1', title: 'One', vendor: 'shell', cwd: dir, createdAt: 1 }] } as AppState)
  const file = join(dir, 'terminal-history', 's_1.json')
  mkdirSync(join(dir, 'terminal-history'))
  writeFileSync(file, JSON.stringify({ text: 'said earlier', savedAt: 1 }))
  await hold(file, 400)
  assert.equal((await takeTerminalHistory('s_1', 24))?.text, 'said earlier')
})

test("this app's name on other machines stays", { skip }, async () => {
  const { farId } = await import('./main/farParts.ts')
  const id = farId(dir)
  await hold(join(dir, 'far-id'), 400)
  assert.equal(farId(dir), id)
})

test("this app's name is not made anew over one that cannot be read", async () => {
  const { farId } = await import('./main/farParts.ts')
  const data = join(dir, 'unread')
  // A folder in the file's place: there, and not readable as a file, on every system.
  mkdirSync(join(data, 'far-id'), { recursive: true })
  assert.throws(() => farId(data), /could not be read/)
})

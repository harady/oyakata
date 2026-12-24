// What is sent to another machine for the session host to run there (src/main/farParts.ts), with a
// stand-in for the machine. e2e/far-host.e2e.mjs does it whole, on Linux and macOS.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { FAR_NODE, FarError, LOOK, TAKE_CODE, TAKE_NODE, farCode, farId, nodeArchive, prepareFar, readLook, runFar } = await import('./main/farParts.ts')
type FarProgram = import('./main/farParts.ts').FarProgram

function withFolder(what: (dir: string) => void | Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oyakata-far-'))
    try {
      await what(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** The built scripts and the terminal library, as the build leaves them. */
function built(dir: string): { scripts: string; ptyDir: string } {
  const scripts = join(dir, 'main')
  const ptyDir = join(scripts, 'far', 'node-pty')
  const put = (path: string, text: string): void => {
    mkdirSync(join(scripts, path, '..'), { recursive: true })
    writeFileSync(join(scripts, path), text)
  }
  put('host.js', 'require("./chunks/shared.js");"host"')
  put('connect.js', 'require("./chunks/shared.js");require("./chunks/own.js")')
  put('far.js', '"far"')
  put('chat-worker.js', '"chat"')
  put('folder-worker.js', '"folder"')
  put('usage-worker.js', '"usage"')
  put('chunks/shared.js', '"shared"')
  put('chunks/own.js', '"own"')
  put('index.js', '"the app"')
  put('far/node-pty/package.json', '{"version":"1.2.3"}')
  put('far/node-pty/LICENSE', 'MIT')
  put('far/node-pty/lib/index.js', '"lib"')
  put('far/node-pty/lib/worker/w.js', '"worker"')
  put('far/node-pty/prebuilds/linux-x64/pty.node', 'x64')
  put('far/node-pty/prebuilds/linux-arm64/pty.node', 'arm64')
  for (const processor of ['x64', 'arm64']) for (const part of ['pty.node', 'spawn-helper']) put(`far/node-pty/prebuilds/darwin-${processor}/${part}`, `${processor} ${part}`)
  put('far/node-pty-win32/package.json', '{"version":"1.1.0"}')
  put('far/node-pty-win32/LICENSE', 'MIT')
  put('far/node-pty-win32/lib/index.js', '"lib for Windows"')
  for (const part of ['conpty.node', 'conpty_console_list.node']) for (const processor of ['x64', 'arm64']) put(`far/node-pty-win32/prebuilds/win32-${processor}/${part}`, `${processor} ${part}`)
  return { scripts, ptyDir }
}

test('what the machine is told to run passes through any shell inside single quotes', () => {
  for (const text of [LOOK, TAKE_NODE, TAKE_CODE]) assert.doesNotMatch(text, /['\\!\r\n]/)
})

test('the code holds the scripts of the host and of its connection, and the part for the processor', withFolder((dir) => {
  const { scripts, ptyDir } = built(dir)
  const x64 = farCode(scripts, ptyDir, 'linux-x64')
  assert.deepEqual(Object.keys(x64.files).sort(), [
    'chat-worker.js',
    'chunks/own.js',
    'chunks/shared.js',
    'connect.js',
    'far.js',
    'folder-worker.js',
    'host.js',
    'node_modules/node-pty/LICENSE',
    'node_modules/node-pty/lib/index.js',
    'node_modules/node-pty/lib/worker/w.js',
    'node_modules/node-pty/package.json',
    'node_modules/node-pty/prebuilds/linux-x64/pty.node',
    'usage-worker.js',
  ])
  assert.match(x64.folder, /^code-[0-9a-f]{16}$/)
  const arm64 = farCode(scripts, ptyDir, 'linux-arm64')
  assert.notEqual(arm64.folder, x64.folder)
  assert.equal(arm64.fingerprint, x64.fingerprint)
  // A Mac's has the program its terminals are started through as well.
  const mac = farCode(scripts, ptyDir, 'darwin-arm64')
  assert.deepEqual(Object.keys(mac.files).filter((f) => f.includes('prebuilds')).sort(), ['node_modules/node-pty/prebuilds/darwin-arm64/pty.node', 'node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper'])
  // A change to the connection alone goes to another folder, and leaves the host's own mark.
  writeFileSync(join(scripts, 'chunks', 'own.js'), '"changed"')
  const changed = farCode(scripts, ptyDir, 'linux-x64')
  assert.notEqual(changed.folder, x64.folder)
  assert.equal(changed.fingerprint, x64.fingerprint)
}))

test('what a machine says of itself, among words of its own', () => {
  const m = readLook('Welcome!\noyakata system: Linux x86_64\noyakata home: /home/me\noyakata has: a\n')
  assert.equal(m?.target, 'linux-x64')
  assert.equal(m?.home, '/home/me')
  assert.equal(m?.has('a'), true)
  assert.equal(m?.has('b'), false)
  assert.equal(readLook('oyakata system: Linux aarch64\r\noyakata home: /root\r\n')?.target, 'linux-arm64')
  assert.deepEqual(['arm64', 'x86_64'].map((p) => readLook(`oyakata system: Darwin ${p}\noyakata home: /Users/me\n`)?.target), ['darwin-arm64', 'darwin-x64'])
  assert.equal(readLook('This account is not available.'), null)
  // A Windows machine whose shell is one of a Linux's kind: PowerShell is asked instead.
  assert.equal(readLook('oyakata system: MINGW64_NT-10.0 x86_64\noyakata home: /c/Users/me\n'), null)
  const w = readLook('oyakata system: Windows AMD64\r\noyakata home: C:\\Users\\me\r\noyakata tar: C:\\Windows\\System32\\tar.exe\r\noyakata was here\r\n')
  assert.deepEqual([w?.target, w?.home, w?.tar, w?.known], ['win-x64', 'C:\\Users\\me', 'C:\\Windows\\System32\\tar.exe', true])
  for (const other of ['FreeBSD amd64', 'Linux armv7l', 'Windows x86', 'Windows AMD64']) {
    assert.throws(() => readLook(`oyakata system: ${other}\noyakata home: /home/me\n`), (err) => err instanceof FarError && err.problem === 'system')
  }
})

const archive = Buffer.from('an archive')
const node = { version: '1.0.0', sha256: { 'linux-x64': createHash('sha256').update(archive).digest('hex'), 'linux-arm64': '', 'darwin-x64': '', 'darwin-arm64': '', 'win-x64': createHash('sha256').update(archive).digest('hex'), 'win-arm64': '' } }

test('Node is downloaded once, and never kept when it is not the file it should be', withFolder(async (dir) => {
  const asked: string[] = []
  const get = async (url: string) => (asked.push(url), new Response(archive))
  writeFileSync(join(dir, 'node-v0.9.0-linux-x64.tar.gz'), 'old')
  writeFileSync(join(dir, 'other.txt'), 'not ours')
  const file = await nodeArchive('linux-x64', dir, get, () => {}, node)
  assert.deepEqual(readFileSync(file), archive)
  assert.equal(await nodeArchive('linux-x64', dir, get, () => {}, node), file)
  assert.deepEqual(asked, ['https://nodejs.org/dist/v1.0.0/node-v1.0.0-linux-x64.tar.gz'])
  assert.deepEqual(readdirSync(dir).sort(), ['node-v1.0.0-linux-x64.tar.gz', 'other.txt'])
  // Changed on the disk since: downloaded again.
  writeFileSync(file, 'broken')
  assert.deepEqual(readFileSync(await nodeArchive('linux-x64', dir, get, () => {}, node)), archive)
  await assert.rejects(nodeArchive('linux-arm64', dir, get, () => {}, node), (err) => err instanceof FarError && err.problem === 'download')
  assert.deepEqual(readdirSync(dir).sort(), ['node-v1.0.0-linux-x64.tar.gz', 'other.txt'])
}))

test('a download that goes quiet is given up', withFolder(async (dir) => {
  const silent = (_url: string, signal: AbortSignal) => new Promise<Response>((_done, fail) => signal.addEventListener('abort', () => fail(signal.reason)))
  await assert.rejects(nodeArchive('linux-x64', dir, silent, () => {}, node, 20), /does not answer/)
  const stalls = async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(archive.subarray(0, 2))) }))
  await assert.rejects(nodeArchive('linux-x64', dir, stalls, () => {}, node, 20), /does not answer/)
  assert.deepEqual(readdirSync(dir), [])
}))

/** A machine that answers each command as told, once its input has ended. */
function machine(answer: (command: string[], input: string) => { code?: number; said?: string; wrong?: string } | null) {
  const commands: string[][] = []
  const start = (command: string[]): FarProgram => {
    commands.push(command)
    const input = new PassThrough()
    const output = new PassThrough()
    const errors = new PassThrough()
    let end: (e: { code: number | null; why?: string }) => void = () => {}
    const ended = new Promise<{ code: number | null; why?: string }>((done) => (end = done))
    let got = ''
    // A character for each byte: the code comes packed.
    input.setEncoding('latin1').on('data', (text: string) => (got += text))
    input.on('end', () => {
      const a = answer(command, got)
      if (!a) return
      output.end(a.said ?? '')
      errors.end(a.wrong ?? '')
      setImmediate(() => end({ code: a.code ?? 0 }))
    })
    return { input, output, errors, ended, stop: () => end({ code: null }) }
  }
  return { commands, start }
}

test('a machine gets only what it does not have, and the program to connect with is named whole', withFolder(async (dir) => {
  const { scripts, ptyDir } = built(dir)
  const code = farCode(scripts, ptyDir, 'linux-x64')
  const nodeFolder = `node-v${FAR_NODE.version}-linux-x64`
  let has = [nodeFolder]
  let taken = ''
  const far = machine((command, input) => {
    if (command[2] === LOOK) return { said: `oyakata system: Linux x86_64\noyakata home: /home/me\n${has.map((f) => `oyakata has: ${f}\n`).join('')}` }
    taken = input
    return { said: 'oyakata done\n' }
  })
  const get = () => Promise.reject(new Error('nothing to download'))
  const o = { start: far.start, scripts, ptyDir, cache: join(dir, 'cache'), get, id: '0123456789abcdef' }
  const ready = await prepareFar(o)
  assert.deepEqual(ready, {
    system: 'linux',
    connect: [`/home/me/.oyakata/host/${nodeFolder}/node`, `/home/me/.oyakata/host/${code.folder}/connect.js`, '0123456789abcdef'],
    fingerprint: code.fingerprint,
    helper: [`/home/me/.oyakata/host/${nodeFolder}/node`, `/home/me/.oyakata/host/${code.folder}/far.js`],
    data: '/home/me/.oyakata/data/0123456789abcdef',
  })
  assert.equal(far.commands.length, 2)
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(taken, 'latin1')).toString()), code.files)
  has = [nodeFolder, code.folder]
  assert.deepEqual(await prepareFar(o), ready)
  assert.equal(far.commands.length, 3)
  // Without Node there, it is asked for first.
  has = []
  await assert.rejects(prepareFar(o), (err) => err instanceof FarError && err.problem === 'download' && /nothing to download/.test(err.message))
}))

test('a Windows machine is given what it does not have without a word its shells would read', withFolder(async (dir) => {
  const { scripts, ptyDir } = built(dir)
  const code = farCode(scripts, ptyDir, 'win-x64')
  assert.deepEqual(Object.keys(code.files).filter((path) => path.includes('prebuilds/')), ['conpty.node', 'conpty_console_list.node'].map((part) => `node_modules/node-pty/prebuilds/win32-x64/${part}`))
  assert.equal(Buffer.from(code.files['node_modules/node-pty/lib/index.js']!, 'base64').toString(), '"lib for Windows"')
  const nodeFolder = `node-v${FAR_NODE.version}-win-x64`
  let has = [nodeFolder]
  let taken = ''
  const scriptOf = (command: string[]) => Buffer.from(command.at(-1)!, 'base64').toString('utf16le')
  const far = machine((command, input) => {
    if (command[0] === 'sh') return { code: 1, wrong: "'sh' is not recognized as an internal or external command" }
    if (command[0] !== 'powershell') return ((taken = input), {})
    if (!scriptOf(command).includes('oyakata system')) return { said: 'oyakata done\r\n' }
    return { said: `oyakata system: Windows AMD64\r\noyakata home: C:\\Users\\Some One\r\noyakata tar: C:\\Windows\\System32\\tar.exe\r\n${has.map((f) => `oyakata has: ${f}\r\n`).join('')}` }
  })
  const o = { start: far.start, scripts, ptyDir, cache: join(dir, 'cache'), get: () => Promise.reject(new Error('nothing to download')), id: '0123456789abcdef' }
  const ready = await prepareFar(o)
  assert.deepEqual(ready, {
    system: 'win32',
    connect: [`.oyakata\\host\\${nodeFolder}\\node.exe`, `.oyakata\\host\\${code.folder}\\connect.js`, '0123456789abcdef'],
    fingerprint: code.fingerprint,
    helper: [`.oyakata\\host\\${nodeFolder}\\node.exe`, `.oyakata\\host\\${code.folder}\\far.js`],
    data: 'C:/Users/Some One/.oyakata/data/0123456789abcdef',
  })
  // Looked at twice, then a folder made, the archive opened in it, and its name given.
  assert.deepEqual(far.commands.map((c) => c[0]), ['sh', 'powershell', 'powershell', 'C:\\Windows\\System32\\tar.exe', 'powershell'])
  for (const word of far.commands.slice(1).flat()) assert.match(word, /^[\w.\\:+/=-]+$/)
  assert.ok(gunzipSync(Buffer.from(taken, 'latin1')).includes('"host"'))
  has = [nodeFolder, code.folder]
  far.commands.length = 0
  assert.deepEqual(await prepareFar(o), ready)
  assert.equal(far.commands.length, 2)
}))

test('a Mac gets what it needs as a Linux does', withFolder(async (dir) => {
  const { scripts, ptyDir } = built(dir)
  const code = farCode(scripts, ptyDir, 'darwin-arm64')
  const nodeFolder = `node-v${FAR_NODE.version}-darwin-arm64`
  const far = machine((command) => (command[2] === LOOK ? { said: `oyakata system: Darwin arm64\noyakata home: /Users/me\noyakata has: ${nodeFolder}\n` } : { said: 'oyakata done\n' }))
  const ready = await prepareFar({ start: far.start, scripts, ptyDir, cache: join(dir, 'cache'), get: () => Promise.reject(new Error('nothing to download')), id: '0123456789abcdef' })
  assert.equal(ready.system, 'darwin')
  assert.deepEqual(ready.helper, [`/Users/me/.oyakata/host/${nodeFolder}/node`, `/Users/me/.oyakata/host/${code.folder}/far.js`])
  assert.ok(far.commands[0]!.includes(nodeFolder) && far.commands[0]!.includes(code.folder), 'it is asked for what a Mac needs')
}))

test('nothing is put on a machine for the first time before the person agrees', withFolder(async (dir) => {
  const look = (known: boolean) => machine((command) => (command[2] === LOOK ? { said: `oyakata system: Linux x86_64\noyakata home: /home/me\n${known ? 'oyakata was here\n' : ''}` } : { code: 1, wrong: 'asked to take something' }))
  const o = { ...built(dir), cache: join(dir, 'cache'), get: () => Promise.reject(new Error('asked for Node')), id: 'app', agreed: false }
  const fresh = look(false)
  await assert.rejects(prepareFar({ ...o, start: fresh.start }), (err) => err instanceof FarError && err.problem === 'first')
  // One that has the parts of an earlier version gets the new ones without a question.
  await assert.rejects(prepareFar({ ...o, start: look(true).start }), (err) => err instanceof FarError && err.problem === 'download')
}))

test('what kept a machine from being made ready is told', withFolder(async (dir) => {
  const { scripts, ptyDir } = built(dir)
  const o = { scripts, ptyDir, cache: dir, get: () => Promise.reject(new Error('none')), id: '0123456789abcdef', quietMs: 30 }
  const why = async (start: (command: string[]) => FarProgram): Promise<string> => {
    try {
      await prepareFar({ ...o, start })
      return 'ready'
    } catch (err) {
      return err instanceof FarError ? `${err.problem}: ${err.message}` : String(err)
    }
  }
  assert.equal(await why(machine(() => ({ code: 255, wrong: 'far: Permission denied (publickey).\n' })).start), 'unreachable: far: Permission denied (publickey).')
  assert.equal(await why(machine(() => null).start), 'unreachable: no answer')
  const look = `oyakata system: Linux x86_64\noyakata home: /home/me\noyakata has: node-v${FAR_NODE.version}-linux-x64\n`
  assert.equal(await why(machine((command) => (command[2] === LOOK ? { said: look } : { code: 1, wrong: 'ENOSPC: no space left on device' })).start), 'send: ENOSPC: no space left on device')
}))

test('what is still on its way over a slow line is waited for', async () => {
  // Answers a while after it was given everything, as when the last of it still had to come through.
  const slow = (): FarProgram => {
    const output = new PassThrough()
    let end: (e: { code: number | null }) => void = () => {}
    const ended = new Promise<{ code: number | null }>((done) => (end = done))
    const input = new PassThrough()
    input.resume().on('end', () => setTimeout(() => (output.end('done'), setImmediate(() => end({ code: 0 }))), 300))
    return { input, output, errors: new PassThrough(), ended, stop: () => end({ code: null }) }
  }
  assert.equal((await runFar(slow, ['take'], [Buffer.alloc(16_000)], 50)).said, 'done')
  // With next to nothing to send, it has only the time to answer.
  assert.equal((await runFar(slow, ['take'], ['little'], 50)).wrong, 'no answer')
})

test("this app's name on other machines is made once", withFolder((dir) => {
  const id = farId(join(dir, 'data'))
  assert.match(id, /^[0-9a-f]{16}$/)
  assert.equal(farId(join(dir, 'data')), id)
}))

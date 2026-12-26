// Another machine's session host, reached through one command started there: how the command is
// started on WSL and over SSH, and the greeting, with a stand-in for the connect run here.

import { strict as assert } from 'node:assert'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { machineArgs, machineEnv, shellWord, startOn } = await import('./main/machineStart.ts')
const { openMachineHost } = await import('./main/machineHost.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-machine-')))
/** The stand-ins started: one left by a test that failed keeps the whole run from ending. */
const running: ChildProcess[] = []
after(async () => {
  for (const child of running) child.kill()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

test('WSL runs the command as it is; SSH gives the other shell one line, quoted', () => {
  assert.deepEqual(machineArgs({ kind: 'wsl', name: 'Ubuntu-24.04' }, ['/home/me/.oyakata/node', 'connect.js', 'a b']), {
    file: 'wsl.exe', args: ['-d', 'Ubuntu-24.04', '--exec', '/home/me/.oyakata/node', 'connect.js', 'a b'],
  })
  const ssh = machineArgs({ kind: 'ssh', name: 'me@box' }, ['~/.oyakata/node', "it's", 'a;b'])
  assert.equal(ssh.file, 'ssh')
  assert.deepEqual(ssh.args.slice(-3), ['--', 'me@box', `'~/.oyakata/node' 'it'\\''s' 'a;b'`])
  for (const option of ['BatchMode=yes', 'RemoteCommand=none', 'ClearAllForwardings=yes']) assert.ok(ssh.args.includes(option), option)
  assert.ok(ssh.args.some((a) => a.startsWith('ConnectTimeout=')))
  // With a port led here, which clearing would drop too: at 127.0.0.1 only, and not ended by one of the person's own that is taken.
  const led = machineArgs({ kind: 'ssh', name: 'me@box' }, ['x'], { here: 3001, there: 3000, at: '127.0.0.1' }).args
  assert.equal(led[led.indexOf('-L') + 1], '127.0.0.1:3001:127.0.0.1:3000')
  assert.ok(machineArgs({ kind: 'ssh', name: 'me@box' }, ['x'], { here: 3001, there: 3000, at: '::1' }).args.includes('127.0.0.1:3001:[::1]:3000'))
  assert.ok(led.includes('ExitOnForwardFailure=no') && !led.includes('ClearAllForwardings=yes'))
  assert.equal(machineEnv({ kind: 'wsl', name: 'Ubuntu' }, {}).WSL_UTF8, '1')
  assert.equal(machineEnv({ kind: 'ssh', name: 'box' }, {}).WSL_UTF8, undefined)
  assert.equal(shellWord('plain/path-1.js'), 'plain/path-1.js')
  assert.equal(shellWord(''), `''`)
  // Never a name read as an option, or as more than one word.
  for (const name of ['-oProxyCommand=x', 'a b', 'a;b', '']) assert.throws(() => machineArgs({ kind: 'ssh', name }, ['x']))
  assert.throws(() => machineArgs({ kind: 'wsl', name: 'Ubuntu' }, []))
})

/**
 * A stand-in for a machine's connect: says the host's hello at once (what is in `hello`), writes down
 * every line it is sent, asks the app something through `oyakata` once, and ends when told to stop.
 */
const standIn = (name: string, hello: object): { start: Parameters<typeof openMachineHost>[3]; heard: () => unknown[]; starts: () => number } => {
  const log = join(base, `${name}.log`)
  const script = join(base, `${name}.mjs`)
  writeFileSync(log, '')
  writeFileSync(script, `import { appendFileSync } from 'node:fs'
process.stdout.write(JSON.stringify(${JSON.stringify({ t: 'hello', protocol: 1, pid: 42, ...hello })}) + '\\n' + JSON.stringify({ t: 'cli', rid: 7, sessionId: 's1', payload: {} }) + '\\n')
let got = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (piece) => {
  got += piece
  for (let end = got.indexOf('\\n'); end >= 0; end = got.indexOf('\\n')) {
    const line = got.slice(0, end)
    got = got.slice(end + 1)
    appendFileSync(${JSON.stringify(log)}, line + '\\n')
    if (JSON.parse(line).t === 'stop') process.exit(0)
  }
})
`)
  let count = 0
  const start: Parameters<typeof openMachineHost>[3] = (machine, command) => {
    count++
    return startOn(machine, command, () => {
      const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      running.push(child)
      return child
    })
  }
  const heard = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown)
  return { start, heard, starts: () => count }
}

test('the host’s hello is read first, and nothing is said before it', async () => {
  const host = standIn('same', { fingerprint: 'aaaaaaaaaaaaaaaa', renewal: 2, terminals: [{ id: 's1', pid: 9 }] })
  const opened = await openMachineHost({ kind: 'wsl', name: 'Ubuntu' }, ['connect'], { fingerprint: 'aaaaaaaaaaaaaaaa' }, host.start, 10_000)
  assert.ok(!('error' in opened), JSON.stringify(opened))
  assert.equal(opened.hello.pid, 42)
  assert.deepEqual(opened.hello.terminals, [{ id: 's1', pid: 9 }])
  // What came after the hello is kept for whoever reads on.
  const next = await new Promise<string>((done) => {
    opened.stream.once('data', (piece: string) => done(piece))
    opened.stream.resume()
  })
  assert.match(next, /"t":"cli"/)
  opened.stream.write(JSON.stringify({ t: 'stop' }) + '\n')
  await opened.run.ended
  assert.deepEqual(host.heard(), [{ t: 'stop' }])
  assert.equal(host.starts(), 1)
})

test('one this version cannot go on with, running nothing, is told to stop, and the connect is started again', async () => {
  const host = standIn('older-idle', { fingerprint: 'bbbbbbbbbbbbbbbb', renewal: 1, terminals: [] })
  const opened = await openMachineHost({ kind: 'ssh', name: 'box' }, ['connect'], { fingerprint: 'aaaaaaaaaaaaaaaa' }, host.start, 10_000)
  assert.ok(!('error' in opened), JSON.stringify(opened))
  assert.equal(host.starts(), 2)
  assert.deepEqual(host.heard(), [{ t: 'stop' }])
  opened.run.stop()
})

test('one with sessions running is replaced only when asked: till then, why and how many', async () => {
  const host = standIn('older-busy', { fingerprint: 'bbbbbbbbbbbbbbbb', renewal: 1, terminals: [{ id: 's1', pid: 9 }, { id: 's2', pid: 10 }] })
  const left = await openMachineHost({ kind: 'ssh', name: 'box' }, ['connect'], { fingerprint: 'aaaaaaaaaaaaaaaa' }, host.start, 10_000)
  assert.ok('error' in left && left.replacing?.sessions === 2 && /1 < 2/.test(left.replacing.why), JSON.stringify(left))
  assert.equal(host.starts(), 1)
  assert.deepEqual(host.heard(), [])
  const replaced = await openMachineHost({ kind: 'ssh', name: 'box' }, ['connect'], { fingerprint: 'aaaaaaaaaaaaaaaa', replace: true }, host.start, 10_000)
  assert.ok(!('error' in replaced), JSON.stringify(replaced))
  assert.equal(host.starts(), 3)
  assert.deepEqual(host.heard(), [{ t: 'stop' }])
  replaced.run.stop()
})

test('a connect that says why it cannot, and ends, is answered with that', async () => {
  const script = join(base, 'no.mjs')
  writeFileSync(script, `process.stderr.write('There is no distribution with the supplied name.\\n'); process.exit(1)\n`)
  const opened = await openMachineHost({ kind: 'wsl', name: 'Nowhere' }, ['connect'], { fingerprint: 'a' }, (machine, command) =>
    startOn(machine, command, () => spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })), 10_000)
  assert.deepEqual(opened, { error: 'There is no distribution with the supplied name.', said: 'There is no distribution with the supplied name.\n' })
})

test('what it says on its standard output, as wsl.exe does, is the answer too', async () => {
  const script = join(base, 'no-out.mjs')
  writeFileSync(script, `process.stdout.write('WSL_E_DISTRO_NOT_FOUND\\r\\n'); process.exit(1)\n`)
  const opened = await openMachineHost({ kind: 'wsl', name: 'Nowhere' }, ['connect'], { fingerprint: 'a' }, (machine, command) =>
    startOn(machine, command, () => spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })), 10_000)
  assert.deepEqual(opened, { error: 'WSL_E_DISTRO_NOT_FOUND', said: 'WSL_E_DISTRO_NOT_FOUND\r\n' })
})

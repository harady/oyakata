// The way back from a page to sign in at to a command on a machine over SSH, with a stand-in for
// `ssh -L` run here. "There" is this computer too, so a server there listens at another number than
// the one it is asked for by.

import { strict as assert } from 'node:assert'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { connect, createServer as createTcp, type AddressInfo, type Server, type Socket } from 'node:net'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'
import { quietPort } from './quietPort.ts'

loadAsBuilt()
const { endReturnsOf, leadReturn } = await import('./main/signInReturns.ts')
const { keepPortsTo, portHere } = await import('./main/farPorts.ts')
const { startOn } = await import('./main/machineStart.ts')
type Forward = import('./main/machineStart.ts').Forward
const { FAR_ANSWER } = await import('./shared/farJobs.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-returns-')))
const script = join(base, 'ssh.mjs')
writeFileSync(script, `import { connect, createServer } from 'node:net'
const [here, there, how] = process.argv.slice(2)
if (how === 'away') { console.error('ssh: connect to host box port 22: Connection refused'); process.exit(255) }
createServer((socket) => {
  if (how === 'refuses') { console.error('channel 2: open failed: administratively prohibited: open failed'); return socket.destroy() }
  const far = connect(Number(there), '127.0.0.1')
  socket.pipe(far).pipe(socket)
  for (const s of [socket, far]) s.on('error', () => { socket.destroy(); far.destroy() })
}).listen(Number(here), '127.0.0.1', () => {
  console.log(${JSON.stringify(FAR_ANSWER)} + 'true')
  process.stdin.on('end', () => process.exit(0)).on('data', () => console.log(${JSON.stringify(FAR_ANSWER)} + 'true'))
})
`)
const running: ChildProcess[] = []
const servers: Server[] = []
after(async () => {
  endReturnsOf()
  keepPortsTo()
  for (const child of running) child.kill()
  for (const server of servers) server.close()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const box = { kind: 'ssh', name: 'box' } as const
const never = () => assert.fail('not refused')
const until = async (is: () => boolean | Promise<boolean>, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await is()) return true
  return false
}
const listens = (port: number, at = '127.0.0.1') => new Promise<boolean>((done) => {
  const probe = connect(port, at, () => { probe.destroy(); done(true) })
  probe.on('error', () => done(false))
})
const heldAt = async (port: number, at?: string): Promise<Server> => {
  const server = createTcp()
  servers.push(server)
  await new Promise<void>((done) => server.listen(port, at, done))
  return server
}
/** A command there that waits for the browser at a number free here; what it was asked for. */
async function command(o: { how?: string; answerAfter?: number } = {}) {
  const got: string[] = []
  const server = createServer((req, res) => {
    got.push(req.url!)
    setTimeout(() => res.end('signed in'), o.answerAfter ?? 0)
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const real = (server.address() as AddressInfo).port
  const asked: Forward[] = []
  const on = {
    find: async () => '127.0.0.1' as string | null,
    lead: async (forward: Forward) => {
      asked.push(forward)
      return startOn(box, ['x'], () => {
        const child = spawn(process.execPath, [script, String(forward.here), String(real), o.how ?? ''], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
        running.push(child)
        return child
      }, forward)
    },
  }
  return { port: await quietPort(), on, asked, got }
}
const back = async (port: number, path = '/auth/callback?code=x') => (await fetch(`http://127.0.0.1:${port}${path}`)).text()
const gone = (port: number, ms?: number) => until(async () => !(await listens(port)), ms)
const long = { open: 60_000, quiet: 60_000 }

test('the browser gets back to the command there by the same number, and the port is closed after', async () => {
  const { port, on, asked, got } = await command()
  // Clicked twice while it is made, and once more after.
  assert.deepEqual(await Promise.all([leadReturn(box, port, 's', on, never, { open: 60_000, quiet: 300 }), leadReturn(box, port, 's', on, never)]), ['ready', 'ready'])
  assert.equal(await leadReturn(box, port, 's', on, never), 'ready')
  assert.deepEqual([asked.length, asked[0]!.there], [1, port])
  assert.notEqual(asked[0]!.here, port)
  // A browser that connects ahead of time, and asks nothing, is not back yet.
  assert.ok(await listens(port))
  await new Promise((r) => setTimeout(r, 600))
  assert.ok(await listens(port))
  assert.equal(await back(port), 'signed in')
  // The last page there, asked for right after.
  assert.equal(await back(port, '/success'), 'signed in')
  assert.deepEqual(got, ['/auth/callback?code=x', '/success'])
  assert.ok(await gone(port))
  assert.ok(await until(() => running.at(-1)!.exitCode !== null || running.at(-1)!.signalCode !== null))
})

test('a page opened again right after the browser was back has its whole time once more', async () => {
  const { port, on, got } = await command()
  await leadReturn(box, port, 's', on, never, { open: 60_000, quiet: 400 })
  assert.equal(await back(port, '/auth/callback?error=denied'), 'signed in')
  // Tried again: the person is at the page to sign in at for longer than the port stays after an answer.
  assert.equal(await leadReturn(box, port, 's', on, never), 'ready')
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal(await back(port), 'signed in')
  assert.equal(got.length, 2)
  assert.ok(await gone(port))
})

test('an answer that takes long is waited for', async () => {
  const { port, on } = await command({ answerAfter: 900 })
  await leadReturn(box, port, 's', on, never, { open: 60_000, quiet: 200 })
  assert.equal(await back(port), 'signed in')
  assert.ok(await gone(port))
})

test('it is closed after its time, and as its session or its connection ends', async () => {
  const one = await command()
  await leadReturn(box, one.port, 's', one.on, never, { open: 300, quiet: 60_000 })
  assert.ok(await gone(one.port))
  const two = await command()
  await leadReturn(box, two.port, 'mine', two.on, never, long)
  endReturnsOf('another')
  assert.ok(await listens(two.port))
  endReturnsOf('mine')
  assert.ok(await gone(two.port))
  await leadReturn(box, two.port, 's', two.on, never, long)
  running.at(-1)!.kill()
  assert.ok(await gone(two.port))
  // Ended while it is made: none is left.
  const making = leadReturn(box, two.port, 'mine', two.on, never, long)
  assert.ok(await until(() => two.asked.length === 3))
  endReturnsOf('mine')
  assert.equal(await making, 'none')
  assert.ok(await gone(two.port))
})

test('asked for by two sessions, it stays until both have ended', async () => {
  const { port, on, asked } = await command()
  // One while it is made, one after.
  assert.deepEqual(await Promise.all([leadReturn(box, port, 'one', on, never, long), leadReturn(box, port, 'two', on, never, long)]), ['ready', 'ready'])
  assert.equal(await leadReturn(box, port, 'three', on, never, long), 'ready')
  endReturnsOf('one')
  endReturnsOf('two')
  assert.equal(await back(port), 'signed in')
  assert.equal(asked.length, 1)
  endReturnsOf('three')
  assert.ok(await gone(port))
})

test('a port in use here is said, on whichever address, and nothing is started', async () => {
  const { port, on, asked } = await command()
  for (const at of ['127.0.0.1', '::1', '0.0.0.0']) {
    const other = await heldAt(port, at)
    assert.equal(await leadReturn(box, port, 's', on, never, long), 'in-use', at)
    await new Promise((done) => other.close(done))
  }
  assert.equal(asked.length, 0)
  assert.equal(await leadReturn(box, port, 's', on, never, long), 'ready')
  endReturnsOf()
})

test('where nothing waits there, or a page opened before leads there, no port is made', async () => {
  const { port, on, asked } = await command()
  assert.equal(await leadReturn(box, port, 's', { ...on, find: async () => null }, never, long), 'none')
  assert.deepEqual([asked.length, await listens(port)], [0, false])
  assert.deepEqual(await portHere(box, port, on, never), { ok: true, port })
  assert.equal(await leadReturn(box, port, 's', on, never, long), 'ready')
  assert.equal(asked.length, 1)
  endReturnsOf()
  assert.equal(await back(port), 'signed in')
  keepPortsTo()
})

test('a machine that is away, or lets no port through, is told of, and nothing is left', async () => {
  const away = await command({ how: 'away' })
  const said = await leadReturn(box, away.port, 's', away.on, never, long)
  assert.match((said as { error: string }).error, /Connection refused/)
  assert.ok(await gone(away.port))
  const shut = await command({ how: 'refuses' })
  let told = 0
  await leadReturn(box, shut.port, 's', shut.on, () => told++, long)
  await back(shut.port).catch(() => '')
  assert.ok(await until(() => told === 1))
  assert.ok(await gone(shut.port))
})

test('it answers to this computer only', async () => {
  const { port, on } = await command()
  await leadReturn(box, port, 's', on, never, long)
  // Any other address of it is still free.
  const other: Socket[] = []
  const server = await heldAt(port, '::1')
  server.on('connection', (s) => other.push(s))
  assert.ok(await listens(port, '::1'))
  assert.equal(await back(port), 'signed in')
  endReturnsOf()
})

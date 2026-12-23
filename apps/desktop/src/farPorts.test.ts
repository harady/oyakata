// A port of this computer that leads to one of a machine over SSH, with a stand-in for `ssh -L` run
// here: a small program that listens as ssh would, and says what ssh says.

import { strict as assert } from 'node:assert'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { createServer as createTcp, connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadAsBuilt } from './mainImports.ts'

loadAsBuilt()
const { keepPortsTo, portHere } = await import('./main/farPorts.ts')
const { startOn } = await import('./main/machineStart.ts')
const { FAR_ANSWER } = await import('./shared/farJobs.ts')

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'oyakata-ports-')))
const script = join(base, 'ssh.mjs')
writeFileSync(script, `import { connect, createServer } from 'node:net'
const [here, there, how] = process.argv.slice(2)
if (how === 'away') { console.error('ssh: connect to host box port 22: Connection refused'); process.exit(255) }
if (how === 'clash') console.error('bind [127.0.0.1]:4599: Address already in use\\nchannel_setup_fwd_listener_tcpip: cannot listen to port: 4599\\nCould not request local forwarding.')
const go = () => {
  console.log('Welcome to box')
  console.log(${JSON.stringify(FAR_ANSWER)} + 'true')
  process.stdin.on('end', () => process.exit(0)).resume()
}
if (how === 'taken') { console.error('channel_setup_fwd_listener_tcpip: cannot listen to port: ' + here); setTimeout(go, 100) }
else createServer((socket) => {
  if (how === 'refuses') { console.error('channel 2: open failed: administratively prohibited: open failed'); return socket.destroy() }
  const far = connect(Number(there), '127.0.0.1')
  socket.pipe(far).pipe(socket)
  for (const s of [socket, far]) s.on('error', () => { socket.destroy(); far.destroy() })
}).listen(Number(here), '127.0.0.1', go)
`)
const running: ChildProcess[] = []
const servers: Server[] = []
after(async () => {
  keepPortsTo()
  for (const child of running) child.kill()
  for (const server of servers) server.close()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const box = { kind: 'ssh', name: 'box' } as const
/** Starts the stand-in, in the way named by turn; the last goes on. */
const ssh = (...hows: string[]) => {
  const asked: { here: number; there: number }[] = []
  const start = async (forward: { here: number; there: number }) => {
    const how = hows[Math.min(asked.push(forward), hows.length) - 1] ?? ''
    return startOn(box, ['x'], () => {
      const child = spawn(process.execPath, [script, String(forward.here), String(forward.there), how], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      running.push(child)
      return child
    }, forward)
  }
  return { start, asked }
}
/** A page served "there", and its port. */
const page = async (text: string): Promise<number> => {
  const server = createServer((_req, res) => res.end(text))
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return (server.address() as AddressInfo).port
}
const never = () => assert.fail('not refused')
const read = async (port: number) => (await fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } })).text()
const listens = (port: number) => new Promise<boolean>((done) => {
  const probe = connect(port, '127.0.0.1', () => { probe.destroy(); done(true) })
  probe.on('error', () => done(false))
})
const until = async (is: () => Promise<boolean>) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await is()) return true
  return false
}
const portOf = (way: Awaited<ReturnType<typeof portHere>>) => (way.ok ? way.port : assert.fail(way.message))

test('the page there is read by a port here, one for each port there, made once', async () => {
  const [one, two] = [await page('one'), await page('two')]
  const { start, asked } = ssh()
  // Clicked twice while it is made.
  const [first, again] = await Promise.all([portHere(box, one, start, never), portHere(box, one, start, never)])
  assert.equal(portOf(first), portOf(again))
  assert.equal(asked.length, 1)
  // That number is taken here (by the page itself), so it is another.
  assert.notEqual(portOf(first), one)
  assert.equal(await read(portOf(first)), 'one')
  const second = portOf(await portHere(box, two, start, never))
  assert.equal(await read(second), 'two')
  assert.equal(await read(portOf(first)), 'one')

  // It stays while a session is on that machine, and goes with the last.
  keepPortsTo(new Set(['ssh:box', 'ssh:other']))
  assert.equal(await read(second), 'two')
  keepPortsTo(new Set(['ssh:other', 'wsl:box']))
  assert.ok(await until(async () => !(await listens(second)) && !(await listens(portOf(first)))))
  // Asked for again, it is the one a page still open here has.
  assert.equal(portOf(await portHere(box, two, start, never)), second)
  keepPortsTo()
})

test('the same number is taken where it is free, and a higher one for those below 1024', async () => {
  const probe = createTcp()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const free = (probe.address() as AddressInfo).port
  await new Promise((done) => probe.close(done))
  assert.equal(portOf(await portHere(box, free, ssh().start, never)), free)
  const { start, asked } = ssh()
  portOf(await portHere(box, 80, start, never))
  assert.ok(asked[0]!.here >= 8080 && asked[0]!.there === 80)
  keepPortsTo()
})

test('a forward of the person’s own that is taken does not stop it; ours is looked for anew', async () => {
  const there = await page('still')
  assert.equal(await read(portOf(await portHere(box, there, ssh('clash').start, never))), 'still')
  keepPortsTo()
  const { start, asked } = ssh('taken', '')
  assert.equal(await read(portOf(await portHere(box, there, start, never))), 'still')
  assert.equal(asked.length, 2)
  keepPortsTo()
})

test('what goes wrong is said, and the next click tries again', async () => {
  const there = await page('back')
  const { start } = ssh('away', '')
  const failed = await portHere(box, there, start, never)
  assert.ok(!failed.ok && /Connection refused/.test(failed.message), JSON.stringify(failed))
  assert.equal(await read(portOf(await portHere(box, there, start, never))), 'back')
  // Cut, it is made again when asked for.
  running.at(-1)!.kill()
  const { start: anew, asked } = ssh()
  assert.ok(await until(async () => portOf(await portHere(box, there, anew, never)) > 0 && asked.length === 1))
  assert.equal(await read(portOf(await portHere(box, there, anew, never))), 'back')
  keepPortsTo()
})

test('a server that lets no port through is told of once, and the port is given up', async () => {
  let told = 0
  const port = portOf(await portHere(box, 3000, ssh('refuses').start, () => told++))
  await assert.rejects(read(port))
  assert.ok(await until(async () => told === 1 && !(await listens(port))))
})

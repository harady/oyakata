// The program that joins a connection to the session host of another machine (src/host/connect.ts), run
// here with a home folder of its own: a host that runs there is not taken for gone.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { hostPipePath } from './main/hostFiles.ts'
import { HOST_PROTOCOL } from './shared/hostProtocol.ts'

const home = mkdtempSync(join(tmpdir(), 'oyakata-connect-'))
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const asBuilt = `data:text/javascript,import { loadAsBuilt } from ${JSON.stringify(new URL('./mainImports.ts', import.meta.url).href)}; loadAsBuilt()`

/** What the program says for the app with this ID, until its answer or its end. */
async function connectFor(id: string): Promise<{ out: string; err: string }> {
  const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', asBuilt, join(import.meta.dirname, 'host', 'connect.ts'), id], {
    env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: 'pipe', windowsHide: true,
  })
  let out = ''
  let err = ''
  p.stderr.setEncoding('utf8').on('data', (text: string) => (err += text))
  await new Promise<void>((done) => {
    p.stdout.setEncoding('utf8').on('data', (text: string) => {
      out += text
      if (out.includes('\n')) done()
    })
    p.once('close', () => done())
  })
  p.kill()
  return { out, err }
}
const dataOf = (id: string): string => {
  const data = join(home, '.oyakata', 'data', id)
  mkdirSync(data, { recursive: true })
  return data
}

test('one that closes the connection without an answer, and runs on, is tried again', async () => {
  const id = '1'.repeat(16)
  const data = dataOf(id)
  const pipe = hostPipePath(`oyakata-connect-${process.pid}`, data)
  let came = 0
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('error', () => {})
    // As a host held up while it is greeted does (HELLO_MS in host/index.ts).
    if (++came <= 2) return void setTimeout(() => socket.destroy(), 50)
    socket.once('data', () => socket.write(`${JSON.stringify({ t: 'hello', pid: process.pid, protocol: HOST_PROTOCOL })}\n`))
  })
  await new Promise<void>((done) => server.listen(pipe, done))
  writeFileSync(join(data, 'session-host.json'), JSON.stringify({ pid: process.pid, pipe, protocol: HOST_PROTOCOL, token: 'a'.repeat(64) }))
  const { out, err } = await connectFor(id)
  for (const socket of sockets) socket.destroy()
  server.close()
  assert.deepEqual({ came, pid: out && (JSON.parse(out) as { pid: number }).pid, err }, { came: 3, pid: process.pid, err: '' })
})

test('a note that cannot be read starts nothing, and says why', async () => {
  const id = '2'.repeat(16)
  // A folder in the file's place: there, and not readable as a file, on every system.
  mkdirSync(join(dataOf(id), 'session-host.json'))
  const { out, err } = await connectFor(id)
  assert.equal(out, '')
  assert.match(err, /^oyakata: where the session host there runs could not be read \(EISDIR\)$/m)
})

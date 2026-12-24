// The program at the far end of a connection to another machine (src/host/connect.ts): it goes on with
// the host noted there while that one runs, and with one it starts itself otherwise. The hosts are stand-ins.

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

/** A host that says it is one it was asked to start, and ends with its first client. */
const HOST = `const server = require('net').createServer((s) => {
  s.on('error', () => {}).on('close', () => process.exit()).once('data', () => s.write('{"t":"hello","from":"started"}\\n'))
}).listen(process.env.OYAKATA_HOST_PIPE, () => process.stdout.write('ready\\n'))
setTimeout(() => process.exit(), 60000)`

/** What the app reads first, and what came to the one that listens where the note says, which is of \`pid\`. */
async function joined(pid: number): Promise<{ said: string; got: string }> {
  const home = mkdtempSync(join(tmpdir(), 'oyk-'))
  const id = '0123456789abcdef'
  const data = join(home, '.oyakata', 'data', id)
  mkdirSync(data, { recursive: true })
  writeFileSync(join(home, 'host.js'), HOST)
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\oyakata-test-${process.pid}-${pid}` : join(home, 'noted.sock')
  let got = ''
  const noted = createServer((s) => s.on('error', () => {}).once('data', (d) => { got += d; s.write('{"t":"hello","from":"noted"}\n') }))
  await new Promise<void>((done) => noted.listen(pipe, done))
  writeFileSync(join(data, 'session-host.json'), JSON.stringify({ pid, pipe, protocol: 1, token: 'the token' }))
  const loader = `import { loadAsBuilt } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'mainImports.ts')).href)}; loadAsBuilt(); globalThis.__dirname = ${JSON.stringify(home)}`
  const child = spawn(process.execPath, ['--no-warnings', '--import', `data:text/javascript,${encodeURIComponent(loader)}`, join(import.meta.dirname, 'host', 'connect.ts'), id], {
    env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  try {
    const said = await new Promise<string>((done) => {
      let wrong = ''
      child.stderr.on('data', (d: Buffer) => (wrong += d))
      child.stdout.once('data', (d: Buffer) => done(String(d)))
      child.on('close', () => done(wrong))
    })
    return { said, got }
  } finally {
    const closed = new Promise((done) => child.exitCode === null ? child.once('close', done) : done(null))
    child.kill()
    await closed
    noted.close()
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    assert.ok(!existsSync(home))
  }
}

test('the host noted there is joined while it runs', { timeout: 60_000 }, async () => {
  const { said, got } = await joined(process.pid)
  assert.match(said, /"noted"/)
  assert.match(got, /the token/)
})

test('one that ended is not asked for, and another is started', { skip: process.platform !== 'win32' && 'a socket says whose it is', timeout: 60_000 }, async () => {
  const { pid } = spawnSync(process.execPath, ['-e', ''], { windowsHide: true })
  const { said, got } = await joined(pid)
  assert.equal(got, '')
  assert.match(said, /"started"/)
})

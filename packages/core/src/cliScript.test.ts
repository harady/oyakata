// The `oyakata` command's script (CLI_SCRIPT), run as the launchers run it: with Node, the
// session's variables set, against small local servers standing in for the app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLI_SCRIPT, CLI_SCRIPT_NAME } from './index.ts'

/** A stand-in for the app: answers each request with `status` and a reply, and counts them. */
async function app(status = 200): Promise<{ url: string; asked: () => number; close: () => void }> {
  let asked = 0
  const server: Server = createServer((req, res) => {
    asked++
    req.resume()
    req.on('end', () => {
      if (status === 404) res.writeHead(404).end()
      else res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, message: `answered by ${(server.address() as AddressInfo).port}` }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/cli/token?session=s1`, asked: () => asked, close: () => server.close() }
}

/** An address nothing listens at: a server's, closed. */
async function deadUrl(): Promise<string> {
  const gone = await app()
  gone.close()
  return gone.url
}

function run(env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-cli-'))
  const script = join(dir, CLI_SCRIPT_NAME)
  writeFileSync(script, CLI_SCRIPT)
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, 'session', 'list'], { env: { ...process.env, OYAKATA_SESSION_ID: 's1', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', (code) => {
      rmSync(dir, { recursive: true, force: true })
      resolve({ code, out, err })
    })
  })
}

function urlFile(content: string): { file: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-cli-url-'))
  const file = join(dir, 'cli-url')
  writeFileSync(file, content)
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('the command reaches the app at the address it started with', async () => {
  const now = await app()
  try {
    const r = await run({ OYAKATA_CLI_URL: now.url })
    assert.equal(r.code, 0)
    assert.match(r.out, /answered by/)
  } finally {
    now.close()
  }
})

test('nothing at the old address: the command tries the address the session has now, once', async () => {
  const now = await app()
  const saved = urlFile(`${now.url}\n`)
  try {
    const r = await run({ OYAKATA_CLI_URL: await deadUrl(), OYAKATA_CLI_URL_FILE: saved.file })
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /answered by/)
    assert.equal(now.asked(), 1)
  } finally {
    now.close()
    saved.done()
  }
})

test('the app no longer knows the old address (404): the command tries the newer one', async () => {
  const old = await app(404)
  const now = await app()
  const saved = urlFile(now.url)
  try {
    const r = await run({ OYAKATA_CLI_URL: old.url, OYAKATA_CLI_URL_FILE: saved.file })
    assert.equal(r.code, 0, r.err)
    assert.equal(now.asked(), 1)
  } finally {
    old.close()
    now.close()
    saved.done()
  }
})

test('an answer other than a 404 is not sent again: the app may have acted on it', async () => {
  const old = await app(500)
  const now = await app()
  const saved = urlFile(now.url)
  try {
    const r = await run({ OYAKATA_CLI_URL: old.url, OYAKATA_CLI_URL_FILE: saved.file })
    assert.equal(r.code, 0)
    assert.equal(now.asked(), 0)
  } finally {
    old.close()
    now.close()
    saved.done()
  }
})

test('with no file, the same address, or one off this computer, the command says it cannot reach the app', async () => {
  const dead = await deadUrl()
  for (const content of [null, dead, 'http://192.0.2.1:80/cli/token?session=s1', 'not an address']) {
    const saved = content === null ? null : urlFile(content)
    try {
      const r = await run({ OYAKATA_CLI_URL: dead, ...(saved ? { OYAKATA_CLI_URL_FILE: saved.file } : { OYAKATA_CLI_URL_FILE: join(tmpdir(), 'oyakata-no-such-file') }) })
      assert.equal(r.code, 1)
      assert.match(r.err, /cannot reach the app/)
    } finally {
      saved?.done()
    }
  }
})

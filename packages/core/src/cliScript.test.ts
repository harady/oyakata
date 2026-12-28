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
import { CLI_SCRIPT, CLI_SCRIPT_NAME, CLI_TOKENS_KEPT, withCliTokenHash } from './index.ts'

const PATH = '/cli/0123abcd?session=s1'

/** A stand-in for the app: answers each request with `status`, and keeps the paths it was asked at. */
async function app(status = 200, reply: { ok: boolean; message: string; exitCode?: number } = { ok: true, message: 'answered' }): Promise<{ port: string; url: string; asked: string[]; close: () => void }> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    asked.push(req.url ?? '')
    req.resume()
    req.on('end', () => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply)))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = String((server.address() as AddressInfo).port)
  return { port, url: `http://127.0.0.1:${port}${PATH}`, asked, close: () => server.close() }
}

/** An address nothing listens at: a server's, closed. */
async function deadUrl(): Promise<string> {
  const gone = await app()
  gone.close()
  return gone.url
}

function run(env: Record<string, string>, args = ['session', 'list']): Promise<{ code: number | null; out: string; err: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-cli-'))
  const script = join(dir, CLI_SCRIPT_NAME)
  writeFileSync(script, CLI_SCRIPT)
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, OYAKATA_SESSION_ID: 's1', OYAKATA_CLI_PORT_FILE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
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

function portFile(content: string): { file: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-cli-port-'))
  const file = join(dir, 'cli-port')
  writeFileSync(file, content)
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('the command reaches the app at the address it started with', async () => {
  const now = await app()
  try {
    const r = await run({ OYAKATA_CLI_URL: now.url })
    assert.equal(r.code, 0)
    assert.match(r.out, /answered/)
  } finally {
    now.close()
  }
})

test('nothing at the old port: the command sends once more, its token as it was, to the port the app is on now', async () => {
  const now = await app()
  const saved = portFile(`${now.port}\n`)
  try {
    const r = await run({ OYAKATA_CLI_URL: await deadUrl(), OYAKATA_CLI_PORT_FILE: saved.file })
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(now.asked, [PATH])
  } finally {
    now.close()
    saved.done()
  }
})

test('the port the app is on now is asked', async () => {
  for (const status of [200, 404, 500]) {
    const old = await app(status)
    const now = await app()
    const saved = portFile(now.port)
    try {
      await run({ OYAKATA_CLI_URL: old.url, OYAKATA_CLI_PORT_FILE: saved.file })
      assert.deepEqual(old.asked, [], String(status))
      assert.equal(now.asked.length, 1, String(status))
    } finally {
      old.close()
      now.close()
      saved.done()
    }
  }
})

test('with no file, the same port, or no port in it, the command says it cannot reach the app', async () => {
  const dead = await deadUrl()
  const deadPort = new URL(dead).port
  for (const content of [null, deadPort, 'not a port', '99999', '1.2.3.4:80']) {
    const saved = content === null ? null : portFile(content)
    try {
      const r = await run({ OYAKATA_CLI_URL: dead, OYAKATA_CLI_PORT_FILE: saved ? saved.file : join(tmpdir(), 'oyakata-no-such-file') })
      assert.equal(r.code, 1, String(content))
      assert.match(r.err, /cannot reach the app/)
    } finally {
      saved?.done()
    }
  }
})

test('waiting scripts receive the final answer on stdout and distinct exit codes for failure and timeout', async () => {
  for (const code of [0, 1, 2]) {
    const message = ['Final answer\nSecond line', 'Turn failed', 'Timed out'][code]!
    const server = await app(200, { ok: code === 0, message, exitCode: code })
    try {
      assert.deepEqual(await run({ OYAKATA_CLI_URL: server.url }, ['session', 'send', '--to', 'Docs', '--wait', 'Hi']), {
        code, out: code === 0 ? message + '\n' : '', err: code === 0 ? '' : message + '\n',
      })
    } finally {
      server.close()
    }
  }
})

test('in the process that terminals of Codex share, the command asks for a Codex of its own', async () => {
  const server = await app()
  try {
    const { code, out, err } = await run({ OYAKATA_CLI_URL: server.url, CODEX_DAEMON_SHUTDOWN_SOCKET: '1' })
    assert.deepEqual([code, out, server.asked.length], [1, '', 0])
    assert.match(err, /start it in a session of Oyakata with: codex --no-daemon\n$/)
  } finally {
    server.close()
  }
})

test('a session keeps the hashes of its latest tokens, the newest first, each once', () => {
  const hash = (n: number) => String(n).repeat(64).slice(0, 64)
  assert.equal(withCliTokenHash(null, hash(1)), `${hash(1)}\n`)
  assert.equal(withCliTokenHash(`${hash(1)}\n`, hash(1)), `${hash(1)}\n`)
  let saved: string | null = null
  for (let n = 1; n <= CLI_TOKENS_KEPT + 2; n++) saved = withCliTokenHash(saved, hash(n))
  assert.deepEqual(saved!.trim().split('\n'), [6, 5, 4, 3].map(hash))
  // Anything else in the file (a token written by mistake, say) is not kept.
  assert.equal(withCliTokenHash('0123abcd\nnot a hash\n', hash(2)), `${hash(2)}\n`)
})

test('a waiting send gives --clear beside its arguments, for a host an earlier version left running', async () => {
  const bodies: { args: string[]; clear?: boolean }[] = []
  const server: Server = createServer((req, res) => {
    let text = ''
    req.on('data', (d) => (text += d))
    req.on('end', () => {
      bodies.push(JSON.parse(text))
      res.end(JSON.stringify({ ok: true, message: 'answered' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const env = { OYAKATA_CLI_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}${PATH}` }
  try {
    await run(env, ['session', 'send', '--to', 'Docs', '--clear', '--wait', '--message', '--clear'])
    await run(env, ['session', 'send', '--to', 'Docs', '--wait', '--', '--clear'])
    await run(env, ['session', 'send', '--to', 'Docs', '--clear', 'hello'])
    assert.deepEqual(bodies.map((b) => [b.args.slice(2), b.clear]), [
      [['--to', 'Docs', '--wait', '--message', '--clear'], true],
      [['--to', 'Docs', '--wait', '--', '--clear'], undefined],
      [['--to', 'Docs', '--clear', 'hello'], undefined],
    ])
  } finally {
    server.close()
  }
})

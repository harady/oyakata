import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CLI_SCRIPT, CLI_SESSION_VAR, CLI_URL_VAR } from './cli.ts'
import { parseCliArgs } from './cli.ts'
import { secretReply } from './secretRequest.ts'

test('oyakata secret request reads its words and nothing else', () => {
  assert.deepEqual(parseCliArgs(['secret', 'request', '--label=GitHub token', '--reason', 'To push', '--url=https://github.com/settings/tokens']), {
    kind: 'secret-request',
    label: 'GitHub token',
    reason: 'To push',
    url: 'https://github.com/settings/tokens',
  })
  assert.equal((parseCliArgs(['secret', 'request']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['secret', 'request', '--label', 'x', '--value', 'hunter2']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['secret', 'request', '--label', 'x', '--url', 'javascript:alert(1)']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['secret', 'request', '--label', 'x', '--url', 'https://user:pw@example.com/']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['secret', 'show']) as { ok: boolean }).ok, false)
})

test('the reason keeps its lines and nothing else that controls', () => {
  const read = parseCliArgs(['secret', 'request', '--label', 'Key', '--reason', '1. Open the page \r\n\n\n\n2.\tPress\u0007 New key\n']) as { reason: string }
  assert.equal(read.reason, '1. Open the page\n\n2. Press  New key')
  const long = parseCliArgs(['secret', 'request', '--label', 'Key', '--reason', 'a'.repeat(600)]) as { reason: string }
  assert.equal(long.reason.length, 500)
  assert.ok(long.reason.endsWith('…'))
})

test('the label is one line of plain text', () => {
  const read = parseCliArgs(['secret', 'request', '--label', 'A\nB\u0007C']) as { label: string }
  assert.equal(read.label, 'A B C')
})

test('the reply names a file and says never to print it; a refusal asks not to ask again', () => {
  const saved = secretReply({ saved: '/x/y' })
  assert.equal(saved.ok, true)
  assert.match(saved.message, /\/x\/y/)
  assert.match(saved.message, /never print/)
  for (const outcome of ['declined', 'timed_out', 'cancelled'] as const) {
    const r = secretReply(outcome)
    assert.equal(r.ok, false)
    assert.match(r.message, /Do not ask again/)
  }
})

test('the MCP server lists its one tool and passes a call to the app as words', async (t) => {
  const seen: unknown[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push(JSON.parse(body))
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, message: 'Saved. The value is in the file /tmp/f' }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const dir = mkdtempSync(join(tmpdir(), 'mcp-'))
  const script = join(dir, 'cli.js')
  writeFileSync(script, CLI_SCRIPT)
  const child = spawn(process.execPath, [script, 'mcp'], {
    env: { ...process.env, [CLI_URL_VAR]: `http://127.0.0.1:${port}/cli/token`, [CLI_SESSION_VAR]: 's1', OYAKATA_CLI_PORT_FILE: '' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  // Ended with the test, however it ends: one left keeps the whole run from ending.
  t.after(() => {
    child.kill()
    server.close()
  })
  const lines: Record<string, unknown>[] = []
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (c: string) => {
    buffer += c
    let at: number
    while ((at = buffer.indexOf('\n')) >= 0) {
      lines.push(JSON.parse(buffer.slice(0, at)))
      buffer = buffer.slice(at + 1)
    }
  })
  const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  const until = async (n: number) => {
    for (let i = 0; i < 100 && lines.length < n; i++) await new Promise((r) => setTimeout(r, 50))
    assert.ok(lines.length >= n, 'the server answered')
  }
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
  send({ method: 'notifications/initialized' })
  send({ id: 2, method: 'tools/list' })
  send({ id: 3, method: 'tools/call', params: { name: 'request_secret', arguments: { label: 'Token', reason: 'To push' } } })
  send({ id: 4, method: 'tools/call', params: { name: 'show_html', arguments: { html: '<b>x</b>' } } })
  send({ id: 5, method: 'tools/call', params: { name: 'show_html', arguments: { html: '  ' } } })
  send({ id: 6, method: 'tools/call', params: { name: 'browser_type', arguments: { ref: 3, text: 'hello world' } } })
  send({ id: 7, method: 'tools/call', params: { name: 'browser_open', arguments: { url: 'https://example.com' } } })
  await until(7)
  child.stdin.end()
  server.close()
  const byId = (id: number) => lines.find((l) => l.id === id) as any
  const [init, list, call] = [byId(1), byId(2), byId(3)]
  assert.equal(init.result.serverInfo.name, 'oyakata')
  assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ['request_secret', 'show_html', 'browser_open', 'browser_snapshot', 'browser_click', 'browser_type', 'browser_screenshot'])
  assert.equal(byId(4).result.isError, false, 'a figure is shown')
  assert.equal(byId(5).result.isError, true, 'an empty one is not')
  assert.equal(seen.length, 3, 'showing a figure does not reach the app')
  assert.equal(call.result.isError, false)
  assert.match(call.result.content[0].text, /\/tmp\/f/)
  // The calls reach the app side by side, so in no set order.
  const asked = seen.map((s) => (s as { args: string[] }).args).sort((a, b) => a.join(' ').localeCompare(b.join(' ')))
  assert.deepEqual(asked, [
    // The browser tools pass their words on as one command each.
    ['browser', 'open', 'https://example.com'],
    ['browser', 'type', '3', 'hello world'],
    ['secret', 'request', '--label=Token', '--reason=To push'],
  ])
})

test('the command asks again while the card is open, and no more once the client gave the call up', async (t) => {
  const seen: { args: string[]; polls?: boolean }[] = []
  let cancelled = false
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const asked = JSON.parse(body) as { args: string[]; polls?: boolean }
      seen.push(asked)
      const open = { ok: false, message: 'Still waiting for the person.', pending: '0123456789abcdef' }
      const label = asked.args.find((a) => a.startsWith('--label='))
      // The first request is answered at its third call; the second one stays open.
      const reply = seen.length === 3 ? { ok: true, message: 'Saved. file /tmp/f' } : open
      // Held a moment, so that the cancelling reaches the command before its next answer.
      setTimeout(() => res.end(JSON.stringify(reply)), label === '--label=Two' || cancelled ? 300 : 0)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const script = join(mkdtempSync(join(tmpdir(), 'mcp-')), 'cli.js')
  writeFileSync(script, CLI_SCRIPT)
  const child = spawn(process.execPath, [script, 'mcp'], {
    env: { ...process.env, [CLI_URL_VAR]: `http://127.0.0.1:${(server.address() as { port: number }).port}/cli/token`, [CLI_SESSION_VAR]: 's1', OYAKATA_CLI_PORT_FILE: '' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  t.after(() => {
    child.kill()
    server.close()
  })
  let out = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (c: string) => (out += c))
  const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50))
    assert.ok(ok())
  }
  send({ id: 1, method: 'tools/call', params: { name: 'request_secret', arguments: { label: 'One' } } })
  await until(() => out.includes('"id":1'))
  assert.deepEqual(seen.map((s) => s.args.slice(0, 3)), [['secret', 'request', '--label=One'], ['secret', 'wait', '--id=0123456789abcdef'], ['secret', 'wait', '--id=0123456789abcdef']])
  assert.ok(seen.every((s) => s.polls === true))
  assert.ok(!out.includes('Still waiting'))

  send({ id: 2, method: 'tools/call', params: { name: 'request_secret', arguments: { label: 'Two' } } })
  await until(() => seen.length === 4)
  cancelled = true
  send({ method: 'notifications/cancelled', params: { requestId: 2 } })
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal(seen.length, 4)
  assert.ok(!out.includes('"id":2'))
})

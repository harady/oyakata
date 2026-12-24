// The status line relay, run the way Claude Code runs it: by sh, with the payload
// on its standard input. Skipped where there is no sh with curl.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeStatusLineRelay, codexHookRelay } from './index.ts'

const hasShWithCurl = (() => {
  const r = spawnSync('sh', ['-c', 'command -v curl'], { encoding: 'utf8' })
  return !r.error && r.status === 0
})()

test('the relay prints the user’s status line, then posts every payload, naming its session', { skip: !hasShWithCurl && 'no sh with curl here' }, async () => {
  const received: { url: string; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push({ url: req.url ?? '', body })
      res.writeHead(204).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-relay-'))
  try {
    const { port } = server.address() as AddressInfo
    const endpoint = `http://127.0.0.1:${port}/usage/secret?session=s_1`
    // As the app writes it: the address in a file of its own.
    const files = { script: join(dir, 'statusline.sh'), userScript: join(dir, 'user-statusline.sh'), config: join(dir, 'statusline.curl') }
    const relay = claudeStatusLineRelay(endpoint, { type: 'command', command: 'echo user-line' }, files)!
    assert.ok(!relay.script.includes('secret'))
    writeFileSync(files.config, relay.config!)
    writeFileSync(files.script, relay.script)
    writeFileSync(files.userScript, relay.userScript!)
    // Without usage in it too: the session's model and context are in every payload.
    const payload = JSON.stringify({ model: { id: 'claude-opus-5-5' }, context_window: { context_window_size: 200000 } })
    const printed = await new Promise<string>((resolve, reject) => {
      const child = spawn('sh', [files.script.replace(/\\/g, '/')])
      let out = ''
      child.stdout.on('data', (c) => (out += c))
      child.on('error', reject)
      child.on('close', () => resolve(out))
      child.stdin.end(payload)
    })
    assert.equal(printed.trim(), 'user-line')
    assert.deepEqual(received, [{ url: '/usage/secret?session=s_1', body: payload }])
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a Codex relay of Linux and macOS posts what it is handed, its address read from the file beside it', { skip: !hasShWithCurl && 'no sh with curl here' }, async () => {
  const received: { url: string; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push({ url: req.url ?? '', body })
      res.writeHead(204).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-codex-relay-'))
  try {
    const { port } = server.address() as AddressInfo
    const relay = codexHookRelay(`http://127.0.0.1:${port}/hook/secret/s_1`, 'linux')!
    writeFileSync(join(dir, relay.fileName), relay.content)
    writeFileSync(join(dir, relay.config!.fileName), relay.config!.content)
    await new Promise<void>((resolve, reject) => {
      const child = spawn('sh', [join(dir, relay.fileName).replace(/\\/g, '/')])
      child.on('error', reject)
      child.on('close', () => resolve())
      child.stdin.end('{"hook_event_name":"Stop"}')
    })
    assert.deepEqual(received, [{ url: '/hook/secret/s_1', body: '{"hook_event_name":"Stop"}' }])
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

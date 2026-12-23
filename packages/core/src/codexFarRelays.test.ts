// The relays of a Codex session on another machine, run the way Codex runs a hook there: the
// wrapper for the platform (cmd's for a .cmd, sh's for a .sh), the hook's JSON on its standard
// input, the session's token in a variable. The Node here stands for the one there.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { codexFarRelays, codexHookArgs } from './index.ts'

const TOKEN = 'ab12'.repeat(16)

async function withHost(answer: string, run: (endpoint: string, got: { headers: IncomingHttpHeaders; body: string; url: string }[]) => Promise<void>): Promise<void> {
  const got: { headers: IncomingHttpHeaders; body: string; url: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      got.push({ headers: req.headers, body, url: req.url ?? '' })
      res.writeHead(200, { 'content-type': 'application/json' }).end(answer)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/hook?session=s_far`, got)
  } finally {
    server.close()
  }
}

/** Puts the relays in a folder and runs one as Codex would, handing it `input`; what it printed. */
async function runRelay(endpoint: string, which: 'status' | 'permission', input: string, node = process.execPath): Promise<{ printed: string; texts: string[] }> {
  const relays = codexFarRelays(endpoint, process.platform, node, 'OYAKATA_HOOK_TOKEN')
  assert.ok(relays)
  const dir = mkdtempSync(join(tmpdir(), 'oyakata far relay '))
  try {
    for (const [name, file] of Object.entries(relays.files)) {
      writeFileSync(join(dir, name), file.text)
      if (file.run && process.platform !== 'win32') chmodSync(join(dir, name), 0o755)
    }
    const path = join(dir, relays[which])
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/c', `"${path}"`], { windowsHide: true, windowsVerbatimArguments: true, env: { ...process.env, ...relays.env, OYAKATA_HOOK_TOKEN: TOKEN } })
      : spawn(path, [], { env: { ...process.env, ...relays.env, OYAKATA_HOOK_TOKEN: TOKEN } })
    let printed = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => (printed += d))
    child.stdin.end(input)
    await new Promise((resolve) => child.on('close', resolve))
    return { printed, texts: Object.values(relays.files).map((f) => f.text) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the status relay posts the hook to the host there, with the token from its variable, and says nothing', async () => {
  await withHost('', async (endpoint, got) => {
    const hook = JSON.stringify({ hook_event_name: 'Stop', session_id: 'conv-1' })
    const { printed, texts } = await runRelay(endpoint, 'status', hook)
    assert.equal(got.length, 1)
    assert.equal(got[0]!.url, '/hook?session=s_far')
    assert.equal(got[0]!.headers.authorization, `Bearer ${TOKEN}`)
    assert.equal(got[0]!.body, hook)
    assert.equal(printed, '')
    assert.ok(texts.every((t) => !t.includes(TOKEN)), 'no file holds the token')
  })
})

test('the permission relay hands Codex what the host answered', async () => {
  const decision = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } })
  await withHost(decision, async (endpoint, got) => {
    const { printed } = await runRelay(endpoint, 'permission', JSON.stringify({ hook_event_name: 'PermissionRequest' }))
    assert.equal(got.length, 1)
    assert.equal(printed, decision)
  })
})

test('on Windows, a Node whose path has letters outside the code page runs them', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  // A folder named as a user's may be, joined to the Node here (a junction needs no rights).
  const dir = mkdtempSync(join(tmpdir(), 'oyakata-node-'))
  const named = join(dir, 'ユーザー')
  symlinkSync(dirname(process.execPath), named, 'junction')
  try {
    await withHost('', async (endpoint, got) => {
      await runRelay(endpoint, 'status', '{"hook_event_name":"Stop"}', join(named, basename(process.execPath)))
      assert.equal(got.length, 1)
      assert.equal(got[0]!.headers.authorization, `Bearer ${TOKEN}`)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('its hooks are given by their paths there, for either platform', () => {
  const hex = () => '0'.repeat(64)
  for (const [platform, folder] of [['linux', '/home/a/.oyakata/host/data/sessions/s_far'], ['win32', 'C:\\Users\\a b\\.oyakata\\host\\data\\sessions\\s_far']] as const) {
    const relays = codexFarRelays('http://127.0.0.1:4100/hook?session=s_far', platform, platform === 'win32' ? 'C:\\Users\\a b\\.oyakata\\host\\node-v24\\node.exe' : '/home/a/.oyakata/host/node-v24/bin/node', 'OYAKATA_HOOK_TOKEN')!
    const sep = platform === 'win32' ? '\\' : '/'
    const args = codexHookArgs(`${folder}${sep}${relays.status}`, platform, hex, `${folder}${sep}${relays.permission}`)
    assert.ok(args && args.some((a) => a.includes(relays.permission)), platform)
  }
})

test('none for what a relay would have to escape', () => {
  assert.equal(codexFarRelays('http://127.0.0.1:4100/hook?session=s_far', 'linux', "/home/it's/node", 'OYAKATA_HOOK_TOKEN'), null)
  assert.equal(codexFarRelays('http://127.0.0.1:4100/hook?session=s_far', 'win32', 'C:\\a"b\\node.exe', 'OYAKATA_HOOK_TOKEN'), null)
  // On Windows the path is given in a variable, which cmd does not read again, so a % in it is fine.
  assert.notEqual(codexFarRelays('http://127.0.0.1:4100/hook?session=s_far', 'win32', 'C:\\100%\\node.exe', 'OYAKATA_HOOK_TOKEN'), null)
  assert.equal(codexFarRelays('http://example.com/hook', 'linux', '/usr/bin/node', 'OYAKATA_HOOK_TOKEN'), null)
  assert.equal(codexFarRelays('http://127.0.0.1:4100/hook?session=s_far', 'linux', '/usr/bin/node', 'token; rm'), null)
})

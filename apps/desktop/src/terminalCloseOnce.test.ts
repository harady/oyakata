// On Windows a terminal is closed once: closing its pseudoconsole a second time, before its program
// has ended, would close it twice (the library is patched: see patches/).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const windows = { skip: process.platform !== 'win32', timeout: 60_000 }
const require = createRequire(import.meta.url)

interface Native { kill(pty: number, useConptyDll: boolean): void }
interface Agent { _ptyNative: Native }

test('a terminal closed again, before and after it has ended, closes its pseudoconsole once', windows, async () => {
  const pty = require('node-pty') as typeof import('node-pty')
  const term = pty.spawn(process.env.ComSpec || 'cmd.exe', '/d /k ver', { cols: 80, rows: 24 })
  let said = ''
  term.onData((d) => (said += d))
  const exit = new Promise<void>((done) => term.onExit(() => done()))
  for (const end = Date.now() + 20_000; !said.includes('Windows'); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, 'it writes')
  const agent = (term as unknown as { _agent: Agent })._agent
  const native = agent._ptyNative
  let closed = 0
  agent._ptyNative = Object.create(native, { kill: { value: (id: number, dll: boolean) => (closed++, native.kill(id, dll)) } }) as Native
  term.kill()
  term.kill()
  await exit
  term.kill()
  assert.equal(closed, 1)
})

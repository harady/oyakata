// On Windows a terminal is spoken to through two pipes, and what it writes is read on another thread.
// The library (patched: see patches/) hands what it read on within the process.

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { IPty } from 'node-pty'

const windows = { skip: process.platform !== 'win32', timeout: 60_000 }
const require = createRequire(import.meta.url)
const PIPES = '\\\\.\\pipe\\'

interface Agent { _conoutSocketWorker: { _conoutPipeName: string; _shared: { worker: import('node:worker_threads').Worker } } }
const connectionOf = (term: IPty) => (term as unknown as { _agent: Agent })._agent._conoutSocketWorker
/** Its pipes' names, without what tells one from the other. */
const pipesOf = (term: IPty) => connectionOf(term)._conoutPipeName.slice(PIPES.length).replace(/-out$/, '')

/** A terminal that is ended with the test, however the test ends: one left keeps the whole run from ending. */
function start(t: TestContext, line: string): { term: IPty; said: () => string; exit: Promise<void> } {
  const pty = require('node-pty') as typeof import('node-pty')
  const term = pty.spawn(process.env.ComSpec || 'cmd.exe', line, { cols: 80, rows: 24 })
  t.after(() => term.kill())
  let said = ''
  term.onData((d) => (said += d))
  return { term, said: () => said, exit: new Promise((done) => term.onExit(() => done())) }
}

const until = async (what: string, is: () => boolean) => {
  for (const end = Date.now() + 20_000; !is(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, what)
}

test('a terminal has its two pipes', windows, async (t) => {
  const { term, said, exit } = start(t, '/d /k ver')
  await until('it writes', () => said().includes('Windows'))
  const name = pipesOf(term)
  assert.deepEqual(readdirSync(PIPES).filter((n) => n.startsWith(name)).sort(), [`${name}-in`, `${name}-out`])
  term.kill()
  await exit
})

test('one that is not read stops, the others go on, and it comes whole once read again', windows, async (t) => {
  const long = start(t, '/d /c "for /L %i in (1,1,9000) do @echo line %i of a long output, and then some more of it"')
  await until('it writes', () => long.said().length > 20_000)
  long.term.pause()
  const at = long.said().length
  const other = start(t, '/d /c echo the other')
  await other.exit
  assert.match(other.said(), /the other/)
  assert.equal(long.said().length, at)
  long.term.resume()
  await long.exit
  assert.match(long.said(), /line 9000 of/)
})

test('should the thread that reads them end, its terminals are told ended, and the next one runs', windows, async (t) => {
  const one = start(t, '/d /k ver')
  await until('it writes', () => one.said().includes('Windows'))
  await connectionOf(one.term)._shared.worker.terminate()
  await one.exit
  try {
    process.kill(one.term.pid)
  } catch {
    // Ended with its terminal.
  }
  const next = start(t, '/d /c echo the next')
  await next.exit
  assert.match(next.said(), /the next/)
})

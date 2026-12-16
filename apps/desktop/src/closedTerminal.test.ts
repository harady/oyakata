// On Windows the terminal library asks another process which programs a terminal it closes still
// holds. The terminal has often gone by then, and five seconds later the library ended the shell by
// its number instead: one that had ended, whose number another program may have by now (patched: see
// patches/).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

test('a terminal closed does not end its shell by number once it has ended', { skip: process.platform !== 'win32', timeout: 60_000 }, async (t) => {
  const pty = require('node-pty') as typeof import('node-pty')
  const ended = new Set<number>()
  const late: number[] = []
  const kill = process.kill.bind(process)
  t.mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    if (!ended.has(pid)) return kill(pid, signal)
    late.push(pid)
    return true
  })
  const start = async (line: string) => {
    const term = pty.spawn(process.env.ComSpec || 'cmd.exe', line, { cols: 80, rows: 24 })
    const exit = new Promise<void>((done) => term.onExit(() => {
      ended.add(term.pid)
      done()
    }))
    await new Promise<void>((done) => term.onData(() => done()))
    return { term, exit }
  }
  // One closed while its shell runs, and one whose shell has ended by itself.
  const open = await start('/d /k ver')
  open.term.kill()
  const over = await start('/d /c ver')
  await over.exit
  over.term.kill()
  await open.exit
  // Longer than the library waits for an answer (5 seconds).
  await new Promise((done) => setTimeout(done, 7000))
  assert.deepEqual(late, [])
})

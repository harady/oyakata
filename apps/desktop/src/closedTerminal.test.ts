// On Windows the terminal library asks another process which programs a terminal it closes still
// holds. The terminal has often gone by then, and five seconds later the library ended the shell by
// its number instead: one that had ended, whose number another program may have by now (patched: see
// patches/).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawnHidden } from './shared/hiddenChild.ts'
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

// Now and then the other process is in time: it names the shell and what runs in it, and the shell ends
// before its answer is read. Here it is stood in for, to answer when the test says.
test('a list read after the shell has ended ends the programs left in it, not the shell’s old number', { skip: process.platform !== 'win32', timeout: 60_000 }, async (t) => {
  const pty = require('node-pty') as typeof import('node-pty')
  const childProcess = require('node:child_process') as typeof import('node:child_process')
  const kill = process.kill.bind(process)
  const told: number[] = []
  t.mock.method(process, 'kill', (pid: number) => {
    told.push(pid)
    return true
  })
  const asked: EventEmitter[] = []
  t.mock.method(childProcess, 'fork', () => {
    const helper = Object.assign(new EventEmitter(), { kill: () => true })
    asked.push(helper)
    return helper
  })
  const start = async (line: string) => {
    const term = pty.spawn(process.env.ComSpec || 'cmd.exe', line, { cols: 80, rows: 24 })
    await new Promise<void>((done) => term.onData(() => done()))
    // onExit may come first: closing the terminal is enough for it, while the shell still runs.
    const agent = (term as unknown as { _agent: { exitCode: number | undefined } })._agent
    const ended = async () => {
      while (agent.exitCode === undefined) await new Promise((done) => setTimeout(done, 10))
    }
    return { term, ended }
  }
  // Stands for a program that outlives the terminal.
  const left = spawnHidden(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => left.kill())

  const late = await start('/d /k ver')
  late.term.kill()
  await late.ended()
  asked[0]!.emit('message', { consoleProcessList: [late.term.pid, left.pid] })
  await new Promise((done) => setImmediate(done))
  assert.deepEqual(told, [left.pid], 'the program left is ended, the shell that ended is not')

  // Read in time, the shell is ended with the rest.
  told.length = 0
  const inTime = await start('/d /k ver')
  inTime.term.kill()
  asked[1]!.emit('message', { consoleProcessList: [inTime.term.pid, left.pid] })
  await new Promise((done) => setImmediate(done))
  assert.deepEqual(told, [inTime.term.pid, left.pid])
  await inTime.ended()

  // One that ended before it was closed is not asked about: its number may be another program's by now.
  const over = await start('/d /c ver')
  await over.ended()
  over.term.kill()
  assert.equal(asked.length, 2)
  assert.doesNotThrow(() => kill(left.pid!, 0))
})

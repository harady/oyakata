import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState, Session } from '@oyakata/core'
import { shownLines, terminalReadCommand } from './main/terminalRead.ts'

const size = { cols: 20, rows: 5 }

test('what a terminal printed is read as it shows it', async () => {
  // A progress bar drawn over itself, colors, and a line longer than the terminal is wide.
  const long = 'x'.repeat(30)
  const shown = await shownLines({ data: `$ build\r\n10%\r90%\r100%\r\n\x1b[31merror\x1b[0m: no\r\n${long} end\r\n\r\n`, size }, 120)
  assert.deepEqual(shown, { lines: ['$ build', '100%', 'error: no', `${long} end`], more: false })
  assert.deepEqual(await shownLines({ data: 'a\r\nb\r\nc\r\n', size }, 2), { lines: ['b', 'c'], more: true })
  assert.deepEqual((await shownLines({ data: 'before\r\n\x1b[2J\x1b[Hafter', size }, 120)).lines.at(-1), 'after')
  assert.deepEqual(await shownLines({ data: '', size }, 120), { lines: [], more: false })
})

test('it says why a terminal cannot be read', async () => {
  const session = { id: 's', title: 'Dev', vendor: 'shell', cwd: '/p' } as unknown as Session
  const state = { sessions: [session] } as unknown as AppState
  const read = (running: { folder: string; terminal: boolean } | undefined, data: string | null, reads = true) =>
    terminalReadCommand({ kind: 'terminal-read', name: 'dev', lines: 5 }, state, () => running, async () => (data === null ? null : { data, size }), () => reads)
  const here = { folder: '/p', terminal: true }
  assert.deepEqual(await read(here, 'hi\r\n'), { ok: true, message: '"Dev", in /p: all of its terminal\n\nhi' })
  const address = `http://127.0.0.1:1/cli/${'a1'.repeat(32)}?session=s`
  assert.match((await read(here, `URL=${address}\r\n`)).message, /URL=http:\/\/127\.0\.0\.1:1\/cli\/\(hidden\)\?session=s$/)
  assert.match((await read(undefined, '')).message, /is not running/)
  assert.match((await read({ folder: '/p', terminal: false }, '')).message, /runs as a chat/)
  assert.match((await read(here, null)).message, /did not answer/)
  assert.match((await read(here, null, false)).message, /earlier version/)
})

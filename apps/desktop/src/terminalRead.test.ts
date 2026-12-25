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

test("the key in a session's address is hidden however the shell shows it", async () => {
  const token = 'a1b2'.repeat(16)
  const address = `http://127.0.0.1:54321/cli/${token}?session=s_abc`
  const shown = async (data: string, count = 120) => (await shownLines({ data, size: { cols: 60, rows: 30 } }, count)).lines.join('\n')
  assert.equal(await shown(`URL=${address}\r\n`), 'URL=http://127.0.0.1:54321/cli/(hidden)?session=s_abc')
  // Broken by the shell itself, at any character and with the next line indented; read whole or from any line on.
  for (let at = 1; at < address.length; at += 3) {
    const broken = `Value : ${address.slice(0, at)}\r\n        ${address.slice(at, at + 40)}\r\n        ${address.slice(at + 40)}\r\n`
    for (const count of [1, 2, 3]) assert.doesNotMatch((await shown(broken, count)).replace(/\s+/g, ''), /(a1b2){2}/, `broken at ${at}, ${count} lines`)
  }
  // Cut short, as in a table.
  assert.equal(await shown(`OYAKATA_CLI_URL  http://127.0.0.1:54321/cli/a1b…\r\n`), 'OYAKATA_CLI_URL  http://127.0.0.1:54321/cli/(hidden)…')
  assert.equal(await shown(`/hook/${token}\r\n`), '/hook/(hidden)')
  // Other paths and hashes stay.
  const other = `src/cli/added.ts\n/usage/feed\ncommit ${token}`
  assert.equal(await shown(other.replaceAll('\n', '\r\n')), other)
})

test('a single clipped line is marked as partial and starts with a whole character', async () => {
  const wide = { cols: 120, rows: 30 }
  const end = 'x'.repeat(99_999)
  const clipped = await shownLines({ data: 'start\u{1f600}' + end, size: wide }, 120)
  assert.equal(clipped.more, true)
  assert.equal(clipped.lines[0]?.length, end.length)
  assert.ok(clipped.lines[0] === end)
  const exact = await shownLines({ data: 'x' + end, size: wide }, 120)
  assert.equal(exact.more, false)
  assert.equal(exact.lines[0]?.length, 100_000)
})

test('long runs of spaces do not hold it up', async () => {
  const wide = { cols: 1000, rows: 5 }
  const started = performance.now()
  for (const start of ['', '/cli/', 'a', 'http://127.0.0.1:1']) await shownLines({ data: `${start}${' '.repeat(200_000)}end\r\n`, size: wide }, 120)
  const took = performance.now() - started
  // What is caught is time that grows with the square of the length; a busy machine takes several times longer than an idle one.
  assert.ok(took < 30_000, `${Math.round(took)} ms`)
})

test('it says why a terminal cannot be read', async () => {
  const session = { id: 's', title: 'Dev', vendor: 'shell', cwd: '/p' } as unknown as Session
  const state = { sessions: [session] } as unknown as AppState
  const read = (running: { folder: string; terminal: boolean } | undefined, data: string | null, reads = true) =>
    terminalReadCommand({ kind: 'terminal-read', name: 'dev', lines: 5 }, state, () => running, async () => (data === null ? null : { data, size }), () => reads)
  const here = { folder: '/p', terminal: true }
  assert.deepEqual(await read(here, 'hi\r\n'), { ok: true, message: '"Dev", in /p: all of its terminal\n\nhi' })
  assert.match((await read(undefined, '')).message, /is not running/)
  assert.match((await read({ folder: '/p', terminal: false }, '')).message, /runs as a chat/)
  assert.match((await read(here, null)).message, /did not answer/)
  assert.match((await read(here, null, false)).message, /earlier version/)
})

// What was kept from before a restart, as the page's terminal draws it: nothing of it may be lost to
// the line that follows it, nor to a new shell that clears its screen.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import xterm from '@xterm/headless'
import { terminalHistoryEnd, terminalHistoryRoom } from '@oyakata/core'

const ROWS = 10
const KEPT = 'one\r\ntwo\r\nthree\r\nfour\r\nfive> '

async function drawn(kept: string): Promise<string[]> {
  const term = new xterm.Terminal({ cols: 40, rows: ROWS, scrollback: 500, allowProposedApi: true })
  await new Promise<void>((done) => term.write(`${kept}${terminalHistoryEnd('restored')}${terminalHistoryRoom(ROWS)}\x1b[2J\x1b[Hnew>`, done))
  const lines: string[] = []
  for (let i = 0; i < term.buffer.active.length; i++) lines.push(term.buffer.active.getLine(i)!.translateToString(true).trim())
  term.dispose()
  return lines.filter(Boolean)
}
const WHOLE = ['one', 'two', 'three', 'four', 'five>', '[restored]', 'new>']

test('all that was kept stays above a new shell', async () => {
  assert.deepEqual(await drawn(KEPT), WHOLE)
})

test('also when a full-screen program was up, its cursor at the top', async () => {
  assert.deepEqual(await drawn(`${KEPT}\x1b[?1049h\x1b[2J\x1b[Hfull screen`), WHOLE)
})

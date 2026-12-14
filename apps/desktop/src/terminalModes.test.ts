import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OutputTail } from './shared/hostProtocol.ts'
import { TerminalInputModes } from './shared/terminalModes.ts'

const BRACKETED_PASTE_ON = '\x1b[?2004h'

/** What a terminal drawn from scratch with this output takes bracketed paste to be. */
function bracketedPaste(output: string): boolean {
  let on = false
  for (const [, modes, turn] of output.matchAll(/\x1b\[\?([\d;]*)([hl])/g)) {
    if (modes!.split(';').includes('2004')) on = turn === 'h'
  }
  return on
}

/** A busy agent's screen, drawn again and again, as a terminal prints it: more than is kept of it. */
function redraw(tail: OutputTail, chars: number): void {
  let piece = ''
  for (let i = 0, added = 0; added < chars; i++) {
    piece += `\x1b[2K\x1b[38;5;${i % 200}m│ line ${i} of the screen\x1b[0m\r\n`
    if (piece.length < 1024) continue
    tail.add(piece)
    added += piece.length
    piece = ''
  }
}

test('an agent that turned bracketed paste on as it started is drawn again with it, long after', () => {
  const tail = new OutputTail(64 * 1024)
  tail.add(`${BRACKETED_PASTE_ON}\x1b[?1004hClaude Code\r\n`)
  redraw(tail, 200 * 1024)
  // The switch has gone out of what is kept: drawn from that alone, a terminal pastes as typed…
  assert.equal(tail.text().includes(BRACKETED_PASTE_ON), false)
  assert.equal(bracketedPaste(tail.text()), false)
  // …but the terminal drawn again from it pastes as the agent expects.
  const again = tail.again()
  assert.ok(again.startsWith(tail.text()))
  assert.equal(bracketedPaste(again), true)
  assert.ok(again.endsWith(`${BRACKETED_PASTE_ON}\x1b[?1004h`))
})

test('a mode turned off later is drawn again off, and nothing is added while the start is kept', () => {
  const tail = new OutputTail(64 * 1024)
  tail.add(`${BRACKETED_PASTE_ON}ready\r\n`)
  assert.equal(tail.again(), tail.text())
  tail.add('\x1b[?2004lbye\r\n')
  redraw(tail, 200 * 1024)
  assert.equal(bracketedPaste(tail.again()), false)
  assert.ok(tail.again().endsWith('\x1b[?2004l'))
})

test('a switch cut between two pieces of output is read', () => {
  const modes = new TerminalInputModes()
  modes.see('ready\x1b[?20')
  modes.see('04h\x1b')
  modes.see('[?1h')
  assert.equal(modes.switches(), '\x1b[?2004h\x1b[?1h')
  const one = new TerminalInputModes()
  for (const ch of `text\x1b[?1000;1006h${BRACKETED_PASTE_ON}more`) one.see(ch)
  assert.equal(one.switches(), `\x1b[?1000h\x1b[?1006h${BRACKETED_PASTE_ON}`)
})

test('only modes that change what is sent are kept, and a full reset turns them off', () => {
  const modes = new TerminalInputModes()
  // The other screen, the cursor shown, and other sequences are left as the output has them.
  modes.see('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H\x1b[38;5;1mred\x1b[0m')
  assert.equal(modes.switches(), '')
  modes.see(`${BRACKETED_PASTE_ON}\x1b[?1h`)
  modes.see('\x1bc')
  assert.equal(modes.switches(), '\x1b[?2004l\x1b[?1l')
  modes.see(BRACKETED_PASTE_ON)
  assert.equal(modes.switches(), `${BRACKETED_PASTE_ON}\x1b[?1l`)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPlainSessionId, TERMINAL_MODES_RESET, terminalHistoryEnd, terminalHistoryRoom, terminalHistoryText } from './index.ts'

test('what a terminal printed is kept to as many lines as it scrolls back', () => {
  assert.equal(terminalHistoryText('a\nb\nc\n', 2), 'c\n')
  assert.equal(terminalHistoryText('a\nb\nc', 2), 'b\nc')
  assert.equal(terminalHistoryText('a\nb\nc', 5), 'a\nb\nc')
  assert.equal(terminalHistoryText('', 5), '')
  const many = Array.from({ length: 12_000 }, (_, i) => `line ${i}`).join('\r\n')
  const kept = terminalHistoryText(many, 5_000)
  assert.equal(kept.split('\n').length, 5_000)
  assert.ok(kept.startsWith('line 7000\r'))
})

test('what was kept is moved up into the scrollback, the new start drawn on an empty screen', () => {
  assert.equal(terminalHistoryRoom(3), '\r\n\n\n\x1b[H')
  assert.equal(terminalHistoryRoom(0), '\r\n\x1b[H')
})

test('only an ID of the app’s names a file', () => {
  assert.equal(isPlainSessionId('s_mx29pdfucfpcbp'), true)
  assert.equal(isPlainSessionId('../state'), false)
  assert.equal(isPlainSessionId(''), false)
  assert.equal(isPlainSessionId(3), false)
})

test('what follows the kept output leaves a full-screen program’s screen and says what is above', () => {
  const end = terminalHistoryEnd('restored')
  assert.ok(end.startsWith(TERMINAL_MODES_RESET))
  for (const mode of ['\x1b[?1047l', '\x1b[!p', '\x1b[?1l', '\x1b[?1004l', '\x1b[?25h']) assert.ok(end.includes(mode), JSON.stringify(mode))
  // Margins set anew would move the cursor home, over what was kept: the soft reset clears them.
  assert.ok(!end.includes('\x1b[r'))
  // 1049 puts the cursor back to a saved place (the top left when none was saved): the label would overwrite the last lines.
  assert.ok(!end.includes('\x1b[?1049l'))
  assert.ok(end.endsWith('\x1b[90m[restored]\x1b[0m\r\n'))
})

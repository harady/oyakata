/**
 * The terminal modes that change what keys, pastes, clicks and focus send to a program: cursor keys
 * (1), mouse reports and their encodings (1000 to 1016), focus reports (1004) and bracketed paste
 * (2004). Not the other screen (47, 1047, 1049): that is what is shown, not what is sent.
 */
const INPUT_MODES = new Set([1, 1000, 1002, 1003, 1004, 1005, 1006, 1015, 1016, 2004])

/** A switch of private modes (CSI ? n ; n h or l), or a full reset (ESC c), which turns them all off. */
// eslint-disable-next-line no-control-regex
const SWITCH = /\x1b(?:\[\?([\d;]*)([hl])|c)/g
/** The start of an escape that could still become a switch, at the end of a piece of output. */
// eslint-disable-next-line no-control-regex
const SWITCH_STARTED = /\x1b(?:\[(?:\?[\d;]*)?)?$/
/** How far back from the end of a piece such a start is looked for: a switch is a few characters. */
const SWITCH_MAX = 64

/**
 * The input modes a program last set, read from its output. A terminal drawn again from the end of
 * that output alone would not have them once the switches have gone out of it: Claude Code turns
 * bracketed paste on once, as it starts, and an image path pasted without it reaches it as typed
 * words, which it keeps as words instead of taking the image in.
 */
export class TerminalInputModes {
  private readonly set = new Map<number, boolean>()
  private started = ''

  /** Reads a piece of output (a switch may be cut between two pieces). */
  see(piece: string): void {
    const text = this.started + piece
    this.started = ''
    if (!text.includes('\x1b')) return
    for (const [whole, modes, turn] of text.matchAll(SWITCH)) {
      if (whole === '\x1bc') {
        for (const mode of this.set.keys()) this.set.set(mode, false)
        continue
      }
      for (const mode of (modes ?? '').split(';').map(Number)) {
        if (INPUT_MODES.has(mode)) this.set.set(mode, turn === 'h')
      }
    }
    this.started = text.slice(-SWITCH_MAX).match(SWITCH_STARTED)?.[0] ?? ''
  }

  /** The switches that put a terminal in the modes read so far (those ever switched). */
  switches(): string {
    return [...this.set].map(([mode, on]) => `\x1b[?${mode}${on ? 'h' : 'l'}`).join('')
  }
}

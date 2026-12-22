/**
 * Splits what arrives on the pipe between the app and the session host into messages, one per
 * line. A line not ended yet is kept as the pieces it came in, and joined once, when it ends: only
 * the new piece is looked through for where a line ends. Joined anew with each piece, a long line
 * was copied whole each time: a terminal's output sent again (up to HOST_REPLAY_CHARS, as a page
 * draws it anew) comes in a hundred pieces or so, and taking it in left 15 to 20 MB of garbage in
 * the main process, and held it up for some 80 ms. A line that is not JSON is dropped.
 */
export class MessageReader {
  private parts: string[] = []
  /** How long the line not ended yet is so far (characters). */
  pending = 0

  read(piece: string): unknown[] {
    const messages: unknown[] = []
    let from = 0
    for (let end = piece.indexOf('\n'); end >= 0; end = piece.indexOf('\n', from)) {
      const tail = piece.slice(from, end)
      const line = this.parts.length ? this.parts.join('') + tail : tail
      this.parts = []
      this.pending = 0
      from = end + 1
      if (!line) continue
      try {
        messages.push(JSON.parse(line))
      } catch {
        // Not one of ours: dropped.
      }
    }
    if (from < piece.length) {
      const left = from === 0 ? piece : piece.slice(from)
      this.parts.push(left)
      this.pending += left.length
    }
    return messages
  }
}

/** The most characters written to a session in one message: written out as JSON, six times as long at worst, still under MAX_LINE. */
export const WRITE_CHARS = 2 * 1024 * 1024

/**
 * What is written to a session, in pieces that each fit in a message. The host closes a connection
 * whose line grows past MAX_LINE, and ends its sessions with it: a chat message with a few large
 * pictures in it is longer than that. No piece ends inside a character.
 */
export function writePieces(data: string, most: number = WRITE_CHARS): string[] {
  if (data.length <= most) return [data]
  const pieces: string[] = []
  for (let from = 0; from < data.length; ) {
    let end = Math.min(from + most, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && end - from > 1 && last >= 0xd800 && last <= 0xdbff) end--
    pieces.push(data.slice(from, end))
    from = end
  }
  return pieces
}

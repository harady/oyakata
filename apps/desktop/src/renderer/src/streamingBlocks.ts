// A reply still being written, cut into parts that are each drawn by themselves: the parts already
// written stay as they are, so each new word reads and draws only the last one, however long the
// reply. Once the reply is whole, it is drawn from its whole text as any message is.

/** A line opening or closing a fenced block (code, or a formula on lines of its own). */
const FENCE = /^ {0,3}(`{3,}|~{3,}|\$\$)/
/** A line that may go on with what is above an empty line: indented, or an item of a list. */
const GOES_ON = /^(\s|([-*+]|\d{1,9}[.)])(\s|$))/
/** Links and footnotes named in one place and said in another: cut apart, they would not be found. */
const REFERS = /^ {0,3}\[[^\]\n]+\]:|\[\^/m

/**
 * The text cut at empty lines outside fenced blocks, where what follows starts anew. Joined with a
 * line break between them, the parts give the text back.
 */
export function streamingBlocks(text: string): string[] {
  if (REFERS.test(text)) return [text]
  const lines = text.split('\n')
  const blocks: string[] = []
  let from = 0
  let fence = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const mark = FENCE.exec(line)?.[1]
    if (fence) {
      // Closed by a line of its own mark, at least as long.
      if (mark && mark.startsWith(fence) && !line.trim().slice(mark.length)) fence = ''
      continue
    }
    if (mark) {
      // `$$ x $$` opens and closes on one line.
      if (!(mark === '$$' && line.trim().length > 2 && line.trim().endsWith('$$'))) fence = mark
      continue
    }
    if (i > from && !line.trim() && i + 1 < lines.length && lines[i + 1]!.trim() && !GOES_ON.test(lines[i + 1]!)) {
      blocks.push(lines.slice(from, i + 1).join('\n'))
      from = i + 1
    }
  }
  blocks.push(lines.slice(from).join('\n'))
  return blocks
}

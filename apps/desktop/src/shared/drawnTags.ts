// The few HTML tags that are drawn in Markdown: folded sections, keys and raised or lowered text, as
// pull request texts and agents' replies write them. Raw HTML is otherwise shown as text and stays
// so: these are made into elements of their own here, with no attribute of theirs, and nothing of
// the text is ever read as HTML.

/** A Markdown tree node, as far as this reads it. */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  data?: { hName: string }
  position?: { start: unknown; end: unknown } | undefined
}

/** One of those tags, opening or closing; what its attributes say is matched and dropped. */
const TAG = /<(\/?)(details|summary|kbd|sub|sup|ins)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi

interface Mark {
  type: 'mark'
  name: string
  close: boolean
  raw: string
  position: MdNode['position']
}

/** A raw piece of an HTML block: words alone are text, which a place that skips HTML keeps. */
function rest(value: string, position: MdNode['position'], out: (MdNode | Mark)[]): void {
  const words = value.trim()
  if (!words) return
  out.push({ type: words.includes('<') ? 'html' : 'text', value: words, position })
}

function piecesOf(node: MdNode, out: (MdNode | Mark)[]): boolean {
  const value = node.type === 'html' ? node.value ?? '' : ''
  let from = 0
  let found = false
  for (const match of value.matchAll(TAG)) {
    if (match[0].endsWith('/>')) continue
    found = true
    rest(value.slice(from, match.index), node.position, out)
    out.push({ type: 'mark', name: match[2]!.toLowerCase(), close: match[1] === '/', raw: match[0], position: node.position })
    from = match.index + match[0].length
  }
  if (!found) out.push(node)
  else rest(value.slice(from), node.position, out)
  return found
}

const isMark = (piece: MdNode | Mark): piece is Mark => piece.type === 'mark' && 'raw' in piece

/** The children with each pair of tags made an element of what is between them; null when there is no pair. */
function paired(children: MdNode[]): MdNode[] | null {
  const pieces: (MdNode | Mark)[] = []
  let marks = false
  for (const child of children) marks = piecesOf(child, pieces) || marks
  if (!marks) return null
  const top: MdNode[] = []
  const open: { mark: Mark; children: MdNode[] }[] = []
  const into = () => open[open.length - 1]?.children ?? top
  const asWritten = (mark: Mark): MdNode => ({ type: 'html', value: mark.raw, position: mark.position })
  /** One never closed stays as written, with what followed it. */
  const leave = () => {
    const frame = open.pop()!
    into().push(asWritten(frame.mark), ...frame.children)
  }
  let made = false
  for (const piece of pieces) {
    if (!isMark(piece)) into().push(piece)
    else if (!piece.close) open.push({ mark: piece, children: [] })
    else if (!open.some((frame) => frame.mark.name === piece.name)) into().push(asWritten(piece))
    else {
      while (open[open.length - 1]!.mark.name !== piece.name) leave()
      const frame = open.pop()!
      const start = frame.mark.position
      into().push({ type: 'tag', data: { hName: piece.name }, children: frame.children, position: start && piece.position ? { start: start.start, end: piece.position.end } : undefined })
      made = true
    }
  }
  while (open.length) leave()
  return made ? top : null
}

export function drawTags(node: MdNode): void {
  if (!node.children) return
  node.children.forEach(drawTags)
  node.children = paired(node.children) ?? node.children
}
